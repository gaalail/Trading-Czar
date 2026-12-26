import { normalizeUsTicker } from '../engine/data/marketData';
import { computeAtrScaledRiskGuards, STRATEGY_LIST } from '../engine/strategies';
import type {
  AdoptedBrokerPosition,
  Candle,
  OmsPositionDiff,
  OmsReconciliationSnapshot,
  PortfolioState,
  RiskLimits,
  StrategyConfig,
  StrategyId,
  SymbolId,
  TradeFill,
} from '../engine/types';
import {
  type AlpacaPaperConfig,
  PAPER_BASE_URL,
  readUpstreamJson,
  sanitizeClientOrderId,
} from './config';
import type { SqlitePersistence } from './persistence';

export interface AlpacaAccountPayload {
  status?: string;
  equity?: string;
  last_equity?: string;
  long_market_value?: string;
  short_market_value?: string;
  cash?: string;
  buying_power?: string;
}

export interface AlpacaPositionPayload {
  symbol: string;
  qty: string;
  side?: string;
  avg_entry_price?: string;
  current_price?: string;
  market_value?: string;
  unrealized_pl?: string;
  unrealized_intraday_pl?: string;
}

export interface AlpacaOrderPayload {
  id?: string;
  client_order_id?: string;
  symbol: string;
  side: string;
  type: string;
  qty?: string;
  filled_qty?: string;
  filled_avg_price?: string | null;
  stop_price?: string | null;
  status?: string;
  created_at?: string;
  updated_at?: string;
}

export interface DeskSymbolTarget {
  symbol: SymbolId;
  deskQty: number;
  weightedEntryPrice: number;
  protectiveStopPrice: number | null;
}

function roundStopTick(price: number): number {
  if (price >= 1) {
    return Number(price.toFixed(2));
  }
  return Number(price.toFixed(4));
}

export function parseOriginStrategyFromClientOrderId(
  clientOrderId: string | null | undefined
): StrategyId | null {
  if (!clientOrderId) return null;
  const match = clientOrderId.match(/^paper-(neural-perceptron|mean-reversion|regime-ensemble)-/);
  if (!match) return null;
  return match[1] as StrategyId;
}

export function aggregateDeskTargetPositions(
  sleeves: Record<StrategyId, PortfolioState> | null | undefined,
  marketBySymbol: Record<SymbolId, Candle[]> | null | undefined,
  strategyConfigs: Record<StrategyId, StrategyConfig>
): Record<SymbolId, DeskSymbolTarget> {
  const targets: Record<SymbolId, DeskSymbolTarget> = {};
  if (!sleeves) return targets;

  const stopPctCandidates: Record<SymbolId, number[]> = {};
  const weightedNotional: Record<SymbolId, number> = {};

  for (const strat of STRATEGY_LIST) {
    const pf = sleeves[strat.id];
    const cfg = strategyConfigs[strat.id];
    if (!pf || !cfg || cfg.sleeveMode === 'shadow-only') continue;

    for (const [sym, pos] of Object.entries(pf.positions)) {
      if (!pos || pos.quantity <= 0 || pos.avgEntryPrice <= 0) continue;
      const latestCandle = marketBySymbol?.[sym]?.[marketBySymbol[sym].length - 1];
      const guards = latestCandle
        ? computeAtrScaledRiskGuards(latestCandle, cfg)
        : { stopLossPct: cfg.stopLossPct, takeProfitPct: cfg.takeProfitPct, sizeScale: 1 };

      const prev = targets[sym];
      const qty = Math.floor(pos.quantity);
      if (qty <= 0) continue;

      weightedNotional[sym] = (weightedNotional[sym] ?? 0) + qty * pos.avgEntryPrice;
      const stopList = stopPctCandidates[sym] ?? (stopPctCandidates[sym] = []);
      stopList.push(guards.stopLossPct);

      if (!prev) {
        targets[sym] = {
          symbol: sym,
          deskQty: qty,
          weightedEntryPrice: pos.avgEntryPrice,
          protectiveStopPrice: null,
        };
      } else {
        targets[sym] = {
          ...prev,
          deskQty: prev.deskQty + qty,
        };
      }
    }
  }

  for (const sym of Object.keys(targets)) {
    const t = targets[sym];
    const avgEntry = weightedNotional[sym] / Math.max(1, t.deskQty);
    const tightestStopPct = Math.min(...(stopPctCandidates[sym] ?? [0.016]));
    t.weightedEntryPrice = Number(avgEntry.toFixed(4));
    t.protectiveStopPrice = roundStopTick(Math.max(0.01, avgEntry * (1 - tightestStopPct)));
  }

  return targets;
}

export function reconcileBrokerHoldings(params: {
  deskTargets: Record<SymbolId, DeskSymbolTarget>;
  adoptedBrokerPositions?: ReadonlyArray<AdoptedBrokerPosition>;
  brokerConnected: boolean;
  paperOnlyLocked: boolean;
  brokerAccount?: AlpacaAccountPayload | null;
  brokerPositions?: ReadonlyArray<AlpacaPositionPayload>;
  openBrokerOrders?: ReadonlyArray<AlpacaOrderPayload>;
  allRecentOrders?: ReadonlyArray<AlpacaOrderPayload>;
  routedOrdersCount?: number;
  lastSyncError?: string | null;
}): OmsReconciliationSnapshot {
  const {
    deskTargets,
    adoptedBrokerPositions = [],
    brokerConnected,
    paperOnlyLocked,
    brokerAccount,
    brokerPositions = [],
    openBrokerOrders = [],
    allRecentOrders = [],
    routedOrdersCount = 0,
    lastSyncError = null,
  } = params;

  const adoptedBySym = new Map<SymbolId, AdoptedBrokerPosition>();
  for (const ap of adoptedBrokerPositions) {
    const clean = normalizeUsTicker(ap.symbol);
    if (clean && ap.qty > 0) adoptedBySym.set(clean, ap);
  }

  const brokerBySym = new Map<SymbolId, number>();
  const brokerPosBySym = new Map<SymbolId, AlpacaPositionPayload>();
  for (const pos of brokerPositions) {
    const clean = normalizeUsTicker(pos.symbol);
    if (!clean) continue;
    const rawQty = Number(pos.qty ?? 0);
    const signedQty = pos.side === 'short' ? -Math.abs(rawQty) : rawQty;
    brokerBySym.set(clean, signedQty);
    brokerPosBySym.set(clean, pos);
  }

  const openStopBySym = new Map<SymbolId, { id: string | null; stopPrice: number | null }>();
  let openStopCount = 0;
  for (const ord of openBrokerOrders) {
    if (ord.type === 'stop' && ord.side === 'sell') {
      openStopCount += 1;
      const clean = normalizeUsTicker(ord.symbol);
      if (clean && !openStopBySym.has(clean)) {
        openStopBySym.set(clean, {
          id: ord.id ?? null,
          stopPrice:
            ord.stop_price !== null && ord.stop_price !== undefined
              ? Number(ord.stop_price)
              : null,
        });
      }
    }
  }

  const allSymbols = Array.from(
    new Set([...Object.keys(deskTargets), ...Array.from(brokerBySym.keys())])
  ).sort();

  const positionDiffs: OmsPositionDiff[] = [];
  let discrepancyCount = 0;
  let adoptedCount = 0;

  for (const sym of allSymbols) {
    const deskQty = deskTargets[sym]?.deskQty ?? 0;
    const brokerQty = brokerBySym.get(sym) ?? 0;
    const adopted = adoptedBySym.get(sym);
    const homedQty = deskQty > 0 ? deskQty : adopted ? adopted.qty : 0;
    const deltaQty = Number((homedQty - brokerQty).toFixed(4));
    if (deskQty === 0 && brokerQty === 0) continue;

    let status: OmsPositionDiff['status'] = 'MATCHED';
    if (deskQty > 0 && brokerQty <= 0) {
      status = 'DESK_ONLY';
      discrepancyCount += 1;
    } else if (deskQty === 0 && brokerQty !== 0) {
      if (adopted && Math.abs(adopted.qty - brokerQty) < 1) {
        status = 'ADOPTED';
        adoptedCount += 1;
      } else {
        status = 'BROKER_ONLY';
        discrepancyCount += 1;
      }
    } else if (Math.abs(deltaQty) >= 1) {
      status = 'QTY_MISMATCH';
      discrepancyCount += 1;
    }

    const activeStop = openStopBySym.get(sym);
    const bPos = brokerPosBySym.get(sym);
    const parseOptNum = (v: string | undefined): number | null => {
      if (v === undefined || v === null || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    const curPx = parseOptNum(bPos?.current_price);
    positionDiffs.push({
      symbol: sym,
      deskQty,
      brokerQty,
      deltaQty,
      protectiveStopPrice:
        activeStop?.stopPrice ??
        deskTargets[sym]?.protectiveStopPrice ??
        adopted?.protectiveStopPrice ??
        null,
      protectiveStopOrderId: activeStop?.id ?? null,
      avgEntryPrice: parseOptNum(bPos?.avg_entry_price),
      currentPrice: curPx,
      marketValue: parseOptNum(bPos?.market_value),
      unrealizedPl: parseOptNum(bPos?.unrealized_pl),
      unrealizedIntradayPl: parseOptNum(bPos?.unrealized_intraday_pl),
      originStrategyId: adopted?.originStrategyId ?? null,
      adopted: status === 'ADOPTED',
      belowPriorStop:
        adopted?.belowPriorStop ??
        Boolean(adopted?.priorStopPrice && curPx !== null && curPx < adopted.priorStopPrice),
      status,
    });
  }

  const brokerEquity =
    brokerAccount?.equity !== undefined ? Number(brokerAccount.equity) : null;
  const brokerLastEquity =
    brokerAccount?.last_equity !== undefined ? Number(brokerAccount.last_equity) : null;
  const brokerDayPnl =
    brokerEquity !== null && brokerLastEquity !== null && Number.isFinite(brokerEquity) && Number.isFinite(brokerLastEquity)
      ? Number((brokerEquity - brokerLastEquity).toFixed(2))
      : null;
  const brokerDayPnlPct =
    brokerDayPnl !== null && brokerLastEquity !== null && brokerLastEquity > 0
      ? Number(((brokerDayPnl / brokerLastEquity) * 100).toFixed(3))
      : null;
  const orderDates = allRecentOrders
    .map((o) => (o.created_at ?? '').slice(0, 10))
    .filter((d) => d.length === 10)
    .sort();
  const latestBrokerOrderDate = orderDates.length > 0 ? orderDates[orderDates.length - 1] : null;

  return {
    syncedAtIso: new Date().toISOString(),
    brokerConnected,
    paperOnlyLocked,
    brokerEquity: brokerEquity !== null && Number.isFinite(brokerEquity) ? brokerEquity : null,
    brokerLastEquity:
      brokerLastEquity !== null && Number.isFinite(brokerLastEquity) ? brokerLastEquity : null,
    brokerDayPnl,
    brokerDayPnlPct,
    brokerLongMarketValue:
      brokerAccount?.long_market_value !== undefined
        ? Number(brokerAccount.long_market_value)
        : null,
    brokerShortMarketValue:
      brokerAccount?.short_market_value !== undefined
        ? Number(brokerAccount.short_market_value)
        : null,
    brokerCash:
      brokerAccount?.cash !== undefined ? Number(brokerAccount.cash) : null,
    brokerBuyingPower:
      brokerAccount?.buying_power !== undefined ? Number(brokerAccount.buying_power) : null,
    openOrderCount: openBrokerOrders.length,
    openStopCount,
    discrepancyCount,
    adoptedCount,
    routedOrdersCount,
    latestBrokerOrderDate,
    positionDiffs,
    lastSyncError,
  };
}

function alpacaHeaders(cfg: AlpacaPaperConfig): Record<string, string> {
  return {
    'APCA-API-KEY-ID': cfg.apiKey,
    'APCA-API-SECRET-KEY': cfg.apiSecret,
    'Content-Type': 'application/json',
  };
}

export async function fetchBrokerSnapshot(cfg: AlpacaPaperConfig): Promise<{
  account: AlpacaAccountPayload;
  positions: AlpacaPositionPayload[];
  openOrders: AlpacaOrderPayload[];
  allRecentOrders: AlpacaOrderPayload[];
}> {
  if (!cfg.isPaperUrl) {
    throw new Error('Fail-closed guard: non-paper Alpaca URL blocked.');
  }
  const headers = {
    'APCA-API-KEY-ID': cfg.apiKey,
    'APCA-API-SECRET-KEY': cfg.apiSecret,
  };
  const [acctRes, posRes, openOrdRes, allOrdRes] = await Promise.all([
    fetch(`${PAPER_BASE_URL}/v2/account`, { headers, signal: AbortSignal.timeout(10000) }),
    fetch(`${PAPER_BASE_URL}/v2/positions`, { headers, signal: AbortSignal.timeout(10000) }),
    fetch(`${PAPER_BASE_URL}/v2/orders?status=open&limit=100`, {
      headers,
      signal: AbortSignal.timeout(10000),
    }),
    fetch(`${PAPER_BASE_URL}/v2/orders?status=all&limit=200`, {
      headers,
      signal: AbortSignal.timeout(10000),
    }),
  ]);

  if (!acctRes.ok) {
    const txt = await acctRes.text();
    throw new Error(`Alpaca account fetch failed (${acctRes.status}): ${txt.slice(0, 120)}`);
  }

  const account = await readUpstreamJson<AlpacaAccountPayload>(acctRes, 'Alpaca account');
  const positions = posRes.ok
    ? await readUpstreamJson<AlpacaPositionPayload[]>(posRes, 'Alpaca positions')
    : [];
  const openOrders = openOrdRes.ok
    ? await readUpstreamJson<AlpacaOrderPayload[]>(openOrdRes, 'Alpaca open orders')
    : [];
  const allRecentOrders = allOrdRes.ok
    ? await readUpstreamJson<AlpacaOrderPayload[]>(allOrdRes, 'Alpaca recent orders')
    : openOrders;

  return {
    account,
    positions: Array.isArray(positions) ? positions : [],
    openOrders: Array.isArray(openOrders) ? openOrders : [],
    allRecentOrders: Array.isArray(allRecentOrders) ? allRecentOrders : [],
  };
}

export async function submitAlpacaPaperOrder(params: {
  cfg: AlpacaPaperConfig;
  persistence: SqlitePersistence;
  symbol: string;
  side: 'buy' | 'sell';
  qty: number;
  orderType?: 'market' | 'stop';
  stopPrice?: number;
  timeInForce?: 'day' | 'gtc';
  clientOrderId?: string;
  strategyId?: StrategyId | null;
}): Promise<AlpacaOrderPayload> {
  const {
    cfg,
    persistence,
    symbol,
    side,
    qty,
    orderType = 'market',
    stopPrice,
    timeInForce = 'day',
    clientOrderId,
    strategyId = null,
  } = params;

  if (!cfg.isPaperUrl) {
    throw new Error('Fail-closed guard: non-paper Alpaca endpoints are prohibited.');
  }
  if (!cfg.configured) {
    throw new Error('Alpaca paper API keys are not configured in server environment.');
  }

  const cleanSym = normalizeUsTicker(symbol);
  if (!cleanSym) {
    throw new Error(`Unsupported symbol: ${symbol}. US equities/ETFs only.`);
  }
  const cleanQty = Math.floor(Number(qty));
  if (!Number.isFinite(cleanQty) || cleanQty <= 0 || cleanQty > 5000) {
    throw new Error('Order quantity must be between 1 and 5000 shares.');
  }
  if (orderType === 'stop' && (!stopPrice || !Number.isFinite(stopPrice) || stopPrice <= 0)) {
    throw new Error('Protective stop order requires a positive stop price.');
  }

  const safeClientOrderId = sanitizeClientOrderId(clientOrderId, `czar-${cleanSym}`);
  const existing = persistence.getOmsOrder(safeClientOrderId);
  if (existing && existing.alpacaOrderId && !['rejected', 'canceled', 'expired'].includes(existing.status)) {
    return {
      id: existing.alpacaOrderId,
      client_order_id: existing.clientOrderId,
      symbol: existing.symbol,
      side: existing.side,
      type: existing.orderType,
      qty: String(existing.qty),
      filled_qty: String(existing.filledQty),
      filled_avg_price:
        existing.filledAvgPrice !== null && existing.filledAvgPrice !== undefined
          ? String(existing.filledAvgPrice)
          : null,
      stop_price:
        existing.stopPrice !== null && existing.stopPrice !== undefined
          ? String(existing.stopPrice)
          : null,
      status: existing.status,
    };
  }

  const bodyPayload: Record<string, string> = {
    symbol: cleanSym,
    qty: String(cleanQty),
    side,
    type: orderType,
    time_in_force: timeInForce,
    client_order_id: safeClientOrderId,
  };
  if (orderType === 'stop' && stopPrice) {
    bodyPayload.stop_price = String(roundStopTick(stopPrice));
  }

  const nowIso = new Date().toISOString();
  const response = await fetch(`${PAPER_BASE_URL}/v2/orders`, {
    method: 'POST',
    headers: alpacaHeaders(cfg),
    body: JSON.stringify(bodyPayload),
    signal: AbortSignal.timeout(12000),
  });

  const data = await readUpstreamJson<AlpacaOrderPayload & { message?: string }>(
    response,
    'Alpaca paper order API'
  );
  if (!response.ok) {
    persistence.upsertOmsOrder(
      {
        clientOrderId: safeClientOrderId,
        alpacaOrderId: data.id ?? null,
        strategyId,
        symbol: cleanSym,
        side,
        orderType,
        qty: cleanQty,
        stopPrice: stopPrice ?? null,
        status: 'rejected',
        filledQty: 0,
        filledAvgPrice: null,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      },
      data
    );
    throw new Error(data.message || `Alpaca rejected ${side} ${cleanSym} (${response.status})`);
  }

  persistence.upsertOmsOrder(
    {
      clientOrderId: safeClientOrderId,
      alpacaOrderId: data.id ?? null,
      strategyId,
      symbol: cleanSym,
      side,
      orderType,
      qty: cleanQty,
      stopPrice:
        data.stop_price !== null && data.stop_price !== undefined
          ? Number(data.stop_price)
          : stopPrice ?? null,
      status: data.status ?? 'accepted',
      filledQty: Number(data.filled_qty ?? 0),
      filledAvgPrice:
        data.filled_avg_price !== null && data.filled_avg_price !== undefined
          ? Number(data.filled_avg_price)
          : null,
      createdAt: data.created_at ?? existing?.createdAt ?? nowIso,
      updatedAt: data.updated_at ?? nowIso,
    },
    data
  );

  return data;
}

async function cancelAlpacaOrder(cfg: AlpacaPaperConfig, orderId: string): Promise<boolean> {
  if (!cfg.isPaperUrl || !orderId) return false;
  const response = await fetch(`${PAPER_BASE_URL}/v2/orders/${encodeURIComponent(orderId)}`, {
    method: 'DELETE',
    headers: {
      'APCA-API-KEY-ID': cfg.apiKey,
      'APCA-API-SECRET-KEY': cfg.apiSecret,
    },
    signal: AbortSignal.timeout(8000),
  });
  return response.ok || response.status === 404 || response.status === 422;
}

export async function syncSleeveDeltasWithAlpaca(params: {
  cfg: AlpacaPaperConfig;
  persistence: SqlitePersistence;
  sleeves: Record<StrategyId, PortfolioState> | null;
  adoptedBrokerPositions?: ReadonlyArray<AdoptedBrokerPosition>;
  candlesBySymbol: Record<SymbolId, Candle[]> | null;
  strategyConfigs: Record<StrategyId, StrategyConfig>;
  riskLimits: RiskLimits;
  autoRouteNewFills?: boolean;
  syncProtectiveStops?: boolean;
  newlyGeneratedFills?: ReadonlyArray<TradeFill>;
}): Promise<OmsReconciliationSnapshot> {
  const {
    cfg,
    persistence,
    sleeves,
    adoptedBrokerPositions = [],
    candlesBySymbol,
    strategyConfigs,
    riskLimits,
    autoRouteNewFills = false,
    syncProtectiveStops = false,
    newlyGeneratedFills = [],
  } = params;

  const deskTargets = aggregateDeskTargetPositions(sleeves, candlesBySymbol, strategyConfigs);
  const adoptedBySym = new Map<SymbolId, AdoptedBrokerPosition>();
  for (const ap of adoptedBrokerPositions) {
    const clean = normalizeUsTicker(ap.symbol);
    if (clean && ap.qty > 0) adoptedBySym.set(clean, ap);
  }

  if (!cfg.isPaperUrl || !cfg.configured) {
    return reconcileBrokerHoldings({
      deskTargets,
      adoptedBrokerPositions,
      brokerConnected: false,
      paperOnlyLocked: cfg.isPaperUrl,
      lastSyncError: cfg.isPaperUrl
        ? 'Alpaca paper API keys not configured.'
        : 'Fail-closed guard: non-paper URL blocked.',
    });
  }

  try {
    let routedOrdersCount = 0;

    // 1. Route newly generated live AI fills (strictly idempotent via client_order_id).
    // Guard SELL orders against actual broker held quantity to prevent accidental margin shorts.
    if (autoRouteNewFills && !riskLimits.halted && newlyGeneratedFills.length > 0) {
      const hasSellFills = newlyGeneratedFills.some((f) => f.side === 'SELL' && f.quantity > 0);
      const brokerHeldLongQty = new Map<SymbolId, number>();
      if (hasSellFills) {
        const preSnap = await fetchBrokerSnapshot(cfg).catch(() => null);
        if (preSnap) {
          for (const bp of preSnap.positions) {
            const sym = normalizeUsTicker(bp.symbol);
            const q = Math.floor(Number(bp.qty ?? 0));
            if (sym && q > 0 && bp.side !== 'short') {
              brokerHeldLongQty.set(sym, q);
            }
          }
        }
      }

      for (const fill of newlyGeneratedFills) {
        if (fill.quantity <= 0) continue;
        const cleanSym = normalizeUsTicker(fill.symbol);
        if (!cleanSym) continue;
        const side = fill.side === 'SELL' ? 'sell' : 'buy';
        if (riskLimits.executionMode !== 'PAPER_ONLY' || riskLimits.allowShortSelling) continue;

        const alreadyStored = persistence.getOmsOrder(fill.clientOrderId);
        if (alreadyStored) continue;

        let routeQty = Math.min(5000, Math.floor(fill.quantity));
        if (side === 'sell') {
          const held = brokerHeldLongQty.get(cleanSym) ?? 0;
          if (held <= 0) continue;
          routeQty = Math.min(routeQty, held);
          brokerHeldLongQty.set(cleanSym, Math.max(0, held - routeQty));
        }

        try {
          await submitAlpacaPaperOrder({
            cfg,
            persistence,
            symbol: cleanSym,
            side,
            qty: routeQty,
            orderType: 'market',
            timeInForce: 'day',
            clientOrderId: fill.clientOrderId,
            strategyId: fill.strategyId ?? null,
          });
          routedOrdersCount += 1;
        } catch {
          // Recorded as rejected in oms_orders; surface in snapshot without halting live bar sync
        }
      }
    }

    // 2. Pull authoritative broker state (account, positions, open orders, recent fills)
    const snapshot = await fetchBrokerSnapshot(cfg);
    const nowIso = new Date().toISOString();

    for (const ord of snapshot.allRecentOrders) {
      if (!ord.client_order_id) continue;
      const existing = persistence.getOmsOrder(ord.client_order_id);
      if (existing || ord.client_order_id.startsWith('paper-') || ord.client_order_id.startsWith('czar-')) {
        persistence.upsertOmsOrder(
          {
            clientOrderId: ord.client_order_id,
            alpacaOrderId: ord.id ?? existing?.alpacaOrderId ?? null,
            strategyId: existing?.strategyId ?? null,
            symbol: normalizeUsTicker(ord.symbol) ?? ord.symbol,
            side: ord.side === 'sell' ? 'sell' : 'buy',
            orderType: ord.type === 'stop' ? 'stop' : 'market',
            qty: Number(ord.qty ?? existing?.qty ?? 0),
            stopPrice:
              ord.stop_price !== null && ord.stop_price !== undefined
                ? Number(ord.stop_price)
                : existing?.stopPrice ?? null,
            status: ord.status ?? existing?.status ?? 'unknown',
            filledQty: Number(ord.filled_qty ?? existing?.filledQty ?? 0),
            filledAvgPrice:
              ord.filled_avg_price !== null && ord.filled_avg_price !== undefined
                ? Number(ord.filled_avg_price)
                : existing?.filledAvgPrice ?? null,
            protectiveStopOrderId: existing?.protectiveStopOrderId ?? null,
            createdAt: ord.created_at ?? existing?.createdAt ?? nowIso,
            updatedAt: ord.updated_at ?? nowIso,
          },
          ord
        );
      }
    }

    // 3. Maintain broker-side protective stop orders for long open broker positions
    let finalOpenOrders = snapshot.openOrders;
    const stopErrors: string[] = [];
    if (syncProtectiveStops && !riskLimits.halted) {
      let stopsChanged = false;
      const brokerLongQtyBySym = new Map<SymbolId, number>();
      for (const bp of snapshot.positions) {
        const clean = normalizeUsTicker(bp.symbol);
        const qty = Math.floor(Number(bp.qty ?? 0));
        if (clean && qty > 0 && bp.side !== 'short') {
          brokerLongQtyBySym.set(clean, qty);
        }
      }

      const openStopsBySym = new Map<SymbolId, AlpacaOrderPayload[]>();
      for (const ord of snapshot.openOrders) {
        if (ord.type === 'stop' && ord.side === 'sell') {
          const clean = normalizeUsTicker(ord.symbol);
          if (!clean) continue;
          const arr = openStopsBySym.get(clean) ?? [];
          arr.push(ord);
          openStopsBySym.set(clean, arr);
        }
      }

      // Cancel orphan protective stops for flattened broker positions
      for (const [sym, stopList] of openStopsBySym.entries()) {
        if (!brokerLongQtyBySym.has(sym)) {
          for (const st of stopList) {
            if (st.id) {
              await cancelAlpacaOrder(cfg, st.id);
              stopsChanged = true;
            }
          }
        }
      }

      // Ensure GTC protective stop exists for each open broker long with desk or adopted target
      for (const [sym, brokerQty] of brokerLongQtyBySym.entries()) {
        const target = deskTargets[sym];
        const adopted = adoptedBySym.get(sym);
        const targetStop = target?.protectiveStopPrice ?? adopted?.protectiveStopPrice;
        if (!targetStop || targetStop <= 0) continue;

        const existingStops = openStopsBySym.get(sym) ?? [];
        const hasValidStop = existingStops.some((st) => {
          const stQty = Math.floor(Number(st.qty ?? 0));
          const stPx = Number(st.stop_price ?? 0);
          return stQty === brokerQty && Math.abs(stPx - targetStop) / targetStop <= 0.0025;
        });

        if (!hasValidStop) {
          const priorRollback = existingStops
            .map((st) => ({
              qty: Math.floor(Number(st.qty ?? 0)),
              stopPrice: Number(st.stop_price ?? 0),
            }))
            .filter((st) => st.qty > 0 && Number.isFinite(st.stopPrice) && st.stopPrice > 0)
            .sort((a, b) => b.stopPrice - a.stopPrice)[0];
          for (const st of existingStops) {
            if (st.id) {
              await cancelAlpacaOrder(cfg, st.id);
            }
          }
          try {
            await submitAlpacaPaperOrder({
              cfg,
              persistence,
              symbol: sym,
              side: 'sell',
              qty: brokerQty,
              orderType: 'stop',
              stopPrice: targetStop,
              timeInForce: 'gtc',
              clientOrderId: `czar-stop-${sym}-${brokerQty}-${Math.round(targetStop * 100)}-${Date.now().toString(36)}`,
              strategyId: adopted?.originStrategyId ?? null,
            });
            stopsChanged = true;
          } catch (stopErr) {
            const msg =
              stopErr instanceof Error ? stopErr.message : `Failed to place protective stop for ${sym}.`;
            let rollbackNote = '';
            if (priorRollback) {
              const restoreQty = Math.min(brokerQty, priorRollback.qty);
              if (restoreQty > 0 && Math.abs(priorRollback.stopPrice - targetStop) / targetStop > 0.0005) {
                try {
                  await submitAlpacaPaperOrder({
                    cfg,
                    persistence,
                    symbol: sym,
                    side: 'sell',
                    qty: restoreQty,
                    orderType: 'stop',
                    stopPrice: priorRollback.stopPrice,
                    timeInForce: 'gtc',
                    clientOrderId: `czar-rbstop-${sym}-${restoreQty}-${Math.round(priorRollback.stopPrice * 100)}-${Date.now().toString(36)}`,
                    strategyId: adopted?.originStrategyId ?? null,
                  });
                  stopsChanged = true;
                  rollbackNote = ` (restored prior stop $${priorRollback.stopPrice.toFixed(2)})`;
                } catch {
                  rollbackNote = ' (prior stop rollback also failed — POSITION UNPROTECTED)';
                }
              }
            }
            stopErrors.push(`${sym}: ${msg}${rollbackNote}`);
          }
        }
      }

      if (stopsChanged) {
        const refreshed = await fetchBrokerSnapshot(cfg).catch(() => null);
        if (refreshed) {
          finalOpenOrders = refreshed.openOrders;
        }
      }
    }

    return reconcileBrokerHoldings({
      deskTargets,
      adoptedBrokerPositions,
      brokerConnected: true,
      paperOnlyLocked: cfg.isPaperUrl,
      brokerAccount: snapshot.account,
      brokerPositions: snapshot.positions,
      openBrokerOrders: finalOpenOrders,
      allRecentOrders: snapshot.allRecentOrders,
      routedOrdersCount,
      lastSyncError:
        stopErrors.length > 0
          ? `Protective stop update failed: ${stopErrors.slice(0, 3).join('; ')}`
          : null,
    });
  } catch (err) {
    return reconcileBrokerHoldings({
      deskTargets,
      adoptedBrokerPositions,
      brokerConnected: false,
      paperOnlyLocked: cfg.isPaperUrl,
      lastSyncError:
        err instanceof Error ? err.message : 'Alpaca two-way OMS reconciliation failed.',
    });
  }
}

export async function adoptOrphanBrokerPositions(params: {
  cfg: AlpacaPaperConfig;
  persistence: SqlitePersistence;
  sleeves: Record<StrategyId, PortfolioState> | null;
  existingAdopted?: ReadonlyArray<AdoptedBrokerPosition>;
  candlesBySymbol: Record<SymbolId, Candle[]> | null;
  strategyConfigs: Record<StrategyId, StrategyConfig>;
  riskLimits: RiskLimits;
  placeGtcStops?: boolean;
  catastropheStopPct?: number;
}): Promise<{
  adoptedPositions: AdoptedBrokerPosition[];
  omsStatus: OmsReconciliationSnapshot;
  stopsPlacedCount: number;
  belowPriorStopSymbols: SymbolId[];
  stopErrors: Array<{ symbol: SymbolId; error: string }>;
}> {
  const {
    cfg,
    persistence,
    sleeves,
    existingAdopted = [],
    candlesBySymbol,
    strategyConfigs,
    riskLimits,
    placeGtcStops = true,
    catastropheStopPct = 0.015,
  } = params;

  if (!cfg.isPaperUrl || !cfg.configured) {
    throw new Error('Alpaca paper API must be configured and locked to paper-api.alpaca.markets.');
  }

  const deskTargets = aggregateDeskTargetPositions(sleeves, candlesBySymbol, strategyConfigs);
  const snapshot = await fetchBrokerSnapshot(cfg);
  const nowIso = new Date().toISOString();

  // Build maps from broker recent orders: latest originating BUY sleeve + latest expired/open stop
  const sortedOrders = [...snapshot.allRecentOrders].sort((a, b) =>
    String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''))
  );
  const originBySym = new Map<SymbolId, { strategyId: StrategyId; clientOrderId: string }>();
  const priorStopBySym = new Map<SymbolId, number>();

  for (const ord of sortedOrders) {
    const sym = normalizeUsTicker(ord.symbol);
    if (!sym) continue;
    if (
      ord.side === 'buy' &&
      ord.status === 'filled' &&
      !originBySym.has(sym)
    ) {
      const sid = parseOriginStrategyFromClientOrderId(ord.client_order_id);
      if (sid && ord.client_order_id) {
        originBySym.set(sym, { strategyId: sid, clientOrderId: ord.client_order_id });
      }
    }
    if (
      ord.side === 'sell' &&
      ord.type === 'stop' &&
      !priorStopBySym.has(sym)
    ) {
      const px = Number(ord.stop_price ?? 0);
      if (Number.isFinite(px) && px > 0) {
        priorStopBySym.set(sym, px);
      }
    }
  }

  const existingBySym = new Map<SymbolId, AdoptedBrokerPosition>();
  for (const ap of existingAdopted) {
    const sym = normalizeUsTicker(ap.symbol);
    if (sym) existingBySym.set(sym, ap);
  }

  const openStopsBySym = new Map<SymbolId, AlpacaOrderPayload[]>();
  for (const ord of snapshot.openOrders) {
    if (ord.type === 'stop' && ord.side === 'sell') {
      const sym = normalizeUsTicker(ord.symbol);
      if (!sym) continue;
      const arr = openStopsBySym.get(sym) ?? [];
      arr.push(ord);
      openStopsBySym.set(sym, arr);
    }
  }

  const adoptedPositions: AdoptedBrokerPosition[] = [];
  const belowPriorStopSymbols: SymbolId[] = [];
  const stopErrors: Array<{ symbol: SymbolId; error: string }> = [];
  let stopsPlacedCount = 0;

  for (const bp of snapshot.positions) {
    const sym = normalizeUsTicker(bp.symbol);
    const qty = Math.floor(Number(bp.qty ?? 0));
    if (!sym || qty <= 0 || bp.side === 'short') continue;
    // Skip positions already actively managed by live desk targets
    if ((deskTargets[sym]?.deskQty ?? 0) > 0) continue;

    const avgEntryPrice = Number(bp.avg_entry_price ?? 0);
    const curPrice = Number(bp.current_price ?? avgEntryPrice);
    const prev = existingBySym.get(sym);
    const origin = originBySym.get(sym);
    const priorStopPrice = priorStopBySym.get(sym) ?? prev?.priorStopPrice ?? null;

    // Never place a sell-stop above current market price (would trigger immediately at open).
    // If current price already breached the expired stop, flag it and set a safe catastrophe GTC stop below market.
    const belowPriorStop = Boolean(priorStopPrice && curPrice > 0 && curPrice <= priorStopPrice * 1.006);
    if (belowPriorStop) belowPriorStopSymbols.push(sym);

    const safeCatastropheStop =
      curPrice > 0 ? roundStopTick(Math.max(0.01, curPrice * (1 - catastropheStopPct))) : null;
    const protectiveStopPrice = belowPriorStop
      ? safeCatastropheStop
      : priorStopPrice
        ? roundStopTick(priorStopPrice)
        : safeCatastropheStop;

    const record: AdoptedBrokerPosition = {
      symbol: sym,
      qty,
      avgEntryPrice: Number(avgEntryPrice.toFixed(4)),
      originStrategyId: origin?.strategyId ?? prev?.originStrategyId ?? null,
      originClientOrderId: origin?.clientOrderId ?? prev?.originClientOrderId ?? null,
      priorStopPrice: priorStopPrice ? roundStopTick(priorStopPrice) : null,
      protectiveStopPrice,
      belowPriorStop,
      adoptedAtIso: prev?.adoptedAtIso ?? nowIso,
    };
    adoptedPositions.push(record);

    if (placeGtcStops && !riskLimits.halted && protectiveStopPrice && protectiveStopPrice > 0) {
      const existingStops = openStopsBySym.get(sym) ?? [];
      const hasValidGtcStop = existingStops.some((st) => {
        const stQty = Math.floor(Number(st.qty ?? 0));
        const stPx = Number(st.stop_price ?? 0);
        return stQty === qty && Math.abs(stPx - protectiveStopPrice) / protectiveStopPrice <= 0.0025;
      });
      if (!hasValidGtcStop) {
        const priorRollback = existingStops
          .map((st) => ({
            qty: Math.floor(Number(st.qty ?? 0)),
            stopPrice: Number(st.stop_price ?? 0),
          }))
          .filter((st) => st.qty > 0 && Number.isFinite(st.stopPrice) && st.stopPrice > 0)
          .sort((a, b) => b.stopPrice - a.stopPrice)[0];
        for (const st of existingStops) {
          if (st.id) await cancelAlpacaOrder(cfg, st.id);
        }
        try {
          await submitAlpacaPaperOrder({
            cfg,
            persistence,
            symbol: sym,
            side: 'sell',
            qty,
            orderType: 'stop',
            stopPrice: protectiveStopPrice,
            timeInForce: 'gtc',
            clientOrderId: `czar-gtc-${sym}-${qty}-${Math.round(protectiveStopPrice * 100)}-${Date.now().toString(36)}`,
            strategyId: record.originStrategyId,
          });
          stopsPlacedCount += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to place GTC protective stop.';
          let restored = false;
          if (/stop price must be less than/i.test(msg) && safeCatastropheStop && safeCatastropheStop < protectiveStopPrice) {
            const fallbackStop = roundStopTick(Math.max(0.01, Math.min(safeCatastropheStop, protectiveStopPrice * 0.985)));
            try {
              await submitAlpacaPaperOrder({
                cfg,
                persistence,
                symbol: sym,
                side: 'sell',
                qty,
                orderType: 'stop',
                stopPrice: fallbackStop,
                timeInForce: 'gtc',
                clientOrderId: `czar-gtc-${sym}-${qty}-${Math.round(fallbackStop * 100)}-${Date.now().toString(36)}`,
                strategyId: record.originStrategyId,
              });
              record.protectiveStopPrice = fallbackStop;
              record.belowPriorStop = true;
              if (!belowPriorStopSymbols.includes(sym)) belowPriorStopSymbols.push(sym);
              stopsPlacedCount += 1;
              restored = true;
            } catch (retryErr) {
              stopErrors.push({
                symbol: sym,
                error: retryErr instanceof Error ? retryErr.message : msg,
              });
            }
          } else {
            stopErrors.push({ symbol: sym, error: msg });
          }
          if (!restored && priorRollback) {
            const restoreQty = Math.min(qty, priorRollback.qty);
            if (restoreQty > 0 && Math.abs(priorRollback.stopPrice - protectiveStopPrice) / protectiveStopPrice > 0.0005) {
              await submitAlpacaPaperOrder({
                cfg,
                persistence,
                symbol: sym,
                side: 'sell',
                qty: restoreQty,
                orderType: 'stop',
                stopPrice: priorRollback.stopPrice,
                timeInForce: 'gtc',
                clientOrderId: `czar-rbgtc-${sym}-${restoreQty}-${Math.round(priorRollback.stopPrice * 100)}-${Date.now().toString(36)}`,
                strategyId: record.originStrategyId,
              }).catch(() => {});
            }
          }
        }
      }
    }
  }

  adoptedPositions.sort((a, b) => a.symbol.localeCompare(b.symbol));
  const refreshed = await fetchBrokerSnapshot(cfg).catch(() => snapshot);
  const omsStatus = reconcileBrokerHoldings({
    deskTargets,
    adoptedBrokerPositions: adoptedPositions,
    brokerConnected: true,
    paperOnlyLocked: cfg.isPaperUrl,
    brokerAccount: refreshed.account,
    brokerPositions: refreshed.positions,
    openBrokerOrders: refreshed.openOrders,
    allRecentOrders: refreshed.allRecentOrders,
    routedOrdersCount: stopsPlacedCount,
    lastSyncError:
      stopErrors.length > 0
        ? `Protective stop placement failed: ${stopErrors.slice(0, 3).map((e) => `${e.symbol}: ${e.error}`).join('; ')}`
        : null,
  });

  return {
    adoptedPositions,
    omsStatus,
    stopsPlacedCount,
    belowPriorStopSymbols,
    stopErrors,
  };
}
