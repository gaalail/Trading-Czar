import express from 'express';
import { normalizeUsTicker, resolveSymbolProfile } from '../../engine/data/marketData';
import { computeSessionNormalizedRvol } from '../../engine/intelligence/discovery';
import { submitAlpacaPaperOrder } from '../alpacaOms';
import {
  DATA_BASE_URL,
  etFormatter,
  FALLBACK_LIQUID_WATCHPOOL,
  getAlpacaPaperConfig,
  getCurrentEtClock,
  mapWithConcurrency,
  MOVER_SYMBOL_REGEX,
  PAPER_BASE_URL,
  readUpstreamJson,
} from '../config';
import type { LiveDeskEngine } from '../liveEngine';
import type { SqlitePersistence } from '../persistence';

export function registerAlpacaRoutes(
  app: express.Express,
  engine: LiveDeskEngine,
  persistence: SqlitePersistence
): void {
  app.get('/api/alpaca/status', (_req, res) => {
    const cfg = getAlpacaPaperConfig();
    res.json({
      configured: cfg.configured,
      paperOnlyLocked: cfg.isPaperUrl,
      feed: cfg.feed,
      allowedSymbols: engine.getActiveSymbols(),
    });
  });

  app.get('/api/alpaca/account', async (_req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        connected: false,
        paperOnlyLocked: false,
        error: 'Fail-closed guard: non-paper Alpaca URLs are blocked.',
      });
    }
    if (!cfg.configured) {
      return res.json({
        connected: false,
        paperOnlyLocked: true,
        error: 'Alpaca paper API keys are not configured.',
      });
    }

    try {
      const response = await fetch(`${PAPER_BASE_URL}/v2/account`, {
        headers: {
          'APCA-API-KEY-ID': cfg.apiKey,
          'APCA-API-SECRET-KEY': cfg.apiSecret,
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) {
        const text = await response.text();
        return res.status(response.status).json({
          connected: false,
          paperOnlyLocked: true,
          error: `Alpaca account check failed (${response.status}): ${text.slice(0, 160)}`,
        });
      }
      const account = await readUpstreamJson<{
        status?: string;
        equity?: string;
        last_equity?: string;
        long_market_value?: string;
        short_market_value?: string;
        buying_power?: string;
        cash?: string;
      }>(response, 'Alpaca account API');
      const equity = Number(account.equity ?? 0);
      const lastEquity =
        account.last_equity !== undefined ? Number(account.last_equity) : null;
      const dayPnl =
        lastEquity !== null && Number.isFinite(lastEquity)
          ? Number((equity - lastEquity).toFixed(2))
          : null;
      const dayPnlPct =
        dayPnl !== null && lastEquity !== null && lastEquity > 0
          ? Number(((dayPnl / lastEquity) * 100).toFixed(3))
          : null;
      return res.json({
        connected: true,
        paperOnlyLocked: true,
        status: account.status ?? 'UNKNOWN',
        equity,
        lastEquity,
        dayPnl,
        dayPnlPct,
        longMarketValue:
          account.long_market_value !== undefined
            ? Number(account.long_market_value)
            : null,
        shortMarketValue:
          account.short_market_value !== undefined
            ? Number(account.short_market_value)
            : null,
        buyingPower: Number(account.buying_power ?? 0),
        cash: Number(account.cash ?? 0),
      });
    } catch (err) {
      return res.status(502).json({
        connected: false,
        paperOnlyLocked: true,
        error: err instanceof Error ? err.message : 'Unable to reach Alpaca paper account API.',
      });
    }
  });

  app.get('/api/alpaca/bars', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        error: 'Fail-closed guard: ALPACA_BASE_URL must be https://paper-api.alpaca.markets.',
      });
    }
    if (!cfg.configured) {
      return res.status(503).json({
        configured: false,
        error: 'Alpaca paper API keys are not configured in server environment.',
      });
    }

    const rawSymbol = normalizeUsTicker(String(req.query.symbol || 'NVDA'));
    if (!rawSymbol) {
      return res.status(400).json({
        error: `Unsupported symbol ${String(req.query.symbol || '')}. US equities/ETFs only.`,
      });
    }

    const limit = Math.min(500, Math.max(60, Number(req.query.limit || 240)));

    try {
      const bars = await engine.fetchSymbolBars(rawSymbol, limit, cfg);
      return res.json({
        symbol: rawSymbol,
        feed: cfg.feed,
        fingerprint: `alpaca-${cfg.feed}-${rawSymbol.toLowerCase()}-${bars.length}b`,
        bars,
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch Alpaca market data.',
      });
    }
  });

  app.get('/api/alpaca/discover-bars', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        error: 'Fail-closed guard: ALPACA_BASE_URL must be https://paper-api.alpaca.markets.',
      });
    }
    if (!cfg.configured) {
      return res.status(503).json({
        configured: false,
        error: 'Alpaca paper API keys are not configured in server environment.',
      });
    }

    const rawSymbol = String(req.query.symbol || '').trim().toUpperCase();
    if (!MOVER_SYMBOL_REGEX.test(rawSymbol)) {
      return res.status(400).json({
        error: 'Invalid ticker format. Only 1-5 letter US equity/ETF tickers are permitted.',
      });
    }

    const limit = Math.min(240, Math.max(60, Number(req.query.limit || 140)));

    try {
      const bars = await engine.fetchSymbolBars(rawSymbol, limit, cfg);
      return res.json({
        symbol: rawSymbol,
        feed: cfg.feed,
        readOnly: true,
        fingerprint: `alpaca-discover-${cfg.feed}-${rawSymbol.toLowerCase()}-${bars.length}b`,
        bars,
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch discovered ticker bars.',
      });
    }
  });

  app.get('/api/alpaca/universe-bars', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        error: 'Fail-closed guard: ALPACA_BASE_URL must be https://paper-api.alpaca.markets.',
      });
    }
    if (!cfg.configured) {
      return res.status(503).json({
        configured: false,
        error: 'Alpaca paper API keys are not configured in server environment.',
      });
    }

    const limit = Math.min(240, Math.max(60, Number(req.query.limit || 140)));

    try {
      const symbols = engine.getActiveSymbols();
      const entries = await mapWithConcurrency(
        symbols,
        6,
        async (sym) => [sym, await engine.fetchSymbolBars(sym, limit, cfg)] as const
      );
      const barsBySymbol = Object.fromEntries(entries);
      return res.json({
        feed: cfg.feed,
        fetchedAt: new Date().toISOString(),
        barsBySymbol,
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch Alpaca universe bars.',
      });
    }
  });

  app.get('/api/alpaca/movers', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        error: 'Fail-closed guard: ALPACA_BASE_URL must be https://paper-api.alpaca.markets.',
      });
    }
    if (!cfg.configured) {
      return res.status(503).json({
        configured: false,
        error: 'Alpaca paper API keys are not configured in server environment.',
      });
    }

    const headers = {
      'APCA-API-KEY-ID': cfg.apiKey,
      'APCA-API-SECRET-KEY': cfg.apiSecret,
    };

    try {
      const [moversRes, activesRes] = await Promise.all([
        fetch(`${DATA_BASE_URL}/v1beta1/screener/stocks/movers?top=25`, {
          headers,
          signal: AbortSignal.timeout(12000),
        }),
        fetch(`${DATA_BASE_URL}/v1beta1/screener/stocks/most-actives?by=volume&top=25`, {
          headers,
          signal: AbortSignal.timeout(12000),
        }),
      ]);

      const activeExcluded = new Set<string>(engine.getActiveSymbols());
      const queryExclude = String(req.query.exclude || '')
        .split(',')
        .map((s) => normalizeUsTicker(s))
        .filter((s): s is string => Boolean(s));
      for (const s of queryExclude) {
        activeExcluded.add(s);
      }

      const sourceTags = new Map<string, Set<string>>();
      const addSource = (sym: string, tag: string) => {
        const clean = String(sym || '').trim().toUpperCase();
        const isWarrantOrUnit = clean.length === 5 && /[WRU]$/.test(clean);
        if (!MOVER_SYMBOL_REGEX.test(clean) || isWarrantOrUnit || activeExcluded.has(clean)) {
          return;
        }
        const set = sourceTags.get(clean) ?? new Set<string>();
        set.add(tag);
        sourceTags.set(clean, set);
      };

      let screenerLiveCount = 0;

      if (activesRes.ok) {
        const activesData = await readUpstreamJson<{
          most_actives?: Array<{ symbol?: string }>;
        }>(activesRes, 'Alpaca most-actives API');
        for (const item of (activesData.most_actives ?? []).slice(0, 15)) {
          if (item.symbol) {
            addSource(item.symbol, 'Most Active');
            screenerLiveCount++;
          }
        }
      }

      if (moversRes.ok) {
        const moversData = await readUpstreamJson<{
          gainers?: Array<{ symbol?: string }>;
          losers?: Array<{ symbol?: string }>;
        }>(moversRes, 'Alpaca movers API');
        for (const item of (moversData.gainers ?? []).slice(0, 12)) {
          if (item.symbol) {
            addSource(item.symbol, 'Top Gainer');
            screenerLiveCount++;
          }
        }
        for (const item of (moversData.losers ?? []).slice(0, 6)) {
          if (item.symbol) {
            addSource(item.symbol, 'Top Mover');
            screenerLiveCount++;
          }
        }
      }

      for (const sym of FALLBACK_LIQUID_WATCHPOOL) {
        if (!sourceTags.has(sym)) {
          addSource(sym, 'Watchpool Snapshot');
        }
      }

      const candidateSymbols = Array.from(sourceTags.keys()).slice(0, 42);
      if (candidateSymbols.length === 0) {
        return res.json({
          feed: cfg.feed,
          sourceSummary: 'No external candidates returned',
          fetchedAt: new Date().toISOString(),
          movers: [],
        });
      }

      const snapUrl = `${DATA_BASE_URL}/v2/stocks/snapshots?symbols=${encodeURIComponent(
        candidateSymbols.join(',')
      )}&feed=${cfg.feed}`;
      const snapRes = await fetch(snapUrl, { headers, signal: AbortSignal.timeout(12000) });
      if (!snapRes.ok) {
        const text = await snapRes.text();
        throw new Error(`Alpaca snapshots error (${snapRes.status}): ${text.slice(0, 160)}`);
      }

      const snapshots = await readUpstreamJson<
        Record<
          string,
          {
            latestTrade?: { p?: number };
            latestQuote?: { bp?: number; ap?: number };
            dailyBar?: { t?: string; o?: number; h?: number; l?: number; c?: number; v?: number };
            prevDailyBar?: { c?: number; v?: number };
          }
        >
      >(snapRes, 'Alpaca snapshots API');

      const etClock = getCurrentEtClock();
      const isRegularNow = etClock.isWeekday && etClock.mins >= 570 && etClock.mins < 960;
      const maxSpreadBps = 35;

      const movers = candidateSymbols
        .map((symbol) => {
          const snap = snapshots[symbol];
          if (!snap) return null;
          const price = Number(snap.latestTrade?.p ?? snap.dailyBar?.c ?? 0);
          const prevClose = Number(snap.prevDailyBar?.c ?? snap.dailyBar?.o ?? price);
          const dailyHigh = Number(snap.dailyBar?.h ?? price);
          const dailyLow = Number(snap.dailyBar?.l ?? price);
          const volume = Number(snap.dailyBar?.v ?? 0);
          const prevVolume = Number(snap.prevDailyBar?.v ?? 0);
          if (!Number.isFinite(price) || price <= 0) return null;

          let dailyBarDateKey: string | undefined;
          if (snap.dailyBar?.t) {
            const parsedBarDate = new Date(snap.dailyBar.t);
            if (Number.isFinite(parsedBarDate.getTime())) {
              const barParts = Object.fromEntries(
                etFormatter.formatToParts(parsedBarDate).map((p) => [p.type, p.value])
              );
              if (barParts.month && barParts.day) {
                dailyBarDateKey = `${barParts.month}-${barParts.day}`;
              }
            }
          }

          const changePct = prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0;
          const rangePct = price > 0 ? ((dailyHigh - dailyLow) / price) * 100 : 0;
          const closeInRangePct =
            dailyHigh > dailyLow
              ? Number(
                  Math.max(
                    0,
                    Math.min(100, ((price - dailyLow) / (dailyHigh - dailyLow)) * 100)
                  ).toFixed(1)
                )
              : 50;

          const rawRvol =
            prevVolume > 0 ? Number(Math.max(0, volume / prevVolume).toFixed(2)) : 1;
          const rvol = computeSessionNormalizedRvol(
            volume,
            prevVolume,
            etClock.mins,
            etClock.isWeekday,
            dailyBarDateKey,
            etClock.dateKey
          );
          const dollarVolume = price * volume;

          let spreadBps: number | undefined;
          if (isRegularNow) {
            const bidPx = Number(snap.latestQuote?.bp ?? 0);
            const askPx = Number(snap.latestQuote?.ap ?? 0);
            if (
              Number.isFinite(bidPx) &&
              Number.isFinite(askPx) &&
              bidPx > 0 &&
              askPx >= bidPx
            ) {
              const mid = (bidPx + askPx) / 2;
              if (mid > 0) {
                spreadBps = Number((((askPx - bidPx) / mid) * 10000).toFixed(1));
              }
            }
          }

          const tags = Array.from(sourceTags.get(symbol) ?? ['Snapshot']);
          const sourceLabel = tags.join(' + ');
          const sector = resolveSymbolProfile(symbol).sector;

          let passedLiquidityGate = true;
          let filterReason =
            spreadBps !== undefined
              ? `Meets price, volume & ${spreadBps.toFixed(1)} bps spread limits`
              : 'Meets price & volume liquidity standards';
          if (price < 10) {
            passedLiquidityGate = false;
            filterReason = `Filtered: price $${price.toFixed(2)} below $10.00 minimum`;
          } else if (volume < 500000 && dollarVolume < 10000000) {
            passedLiquidityGate = false;
            filterReason = `Filtered: daily volume ${(volume / 1000).toFixed(0)}k below 500k liquidity floor`;
          } else if (isRegularNow && spreadBps !== undefined && spreadBps > maxSpreadBps) {
            passedLiquidityGate = false;
            filterReason = `Filtered: bid-ask spread ${spreadBps.toFixed(1)} bps exceeds ${maxSpreadBps} bps max`;
          }

          return {
            symbol,
            price,
            prevClose,
            changePct,
            volume,
            prevVolume,
            rvol,
            rawRvol,
            rangePct,
            closeInRangePct,
            spreadBps,
            dollarVolume,
            sector,
            sourceLabel,
            passedLiquidityGate,
            filterReason,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      return res.json({
        feed: cfg.feed,
        sourceSummary:
          screenerLiveCount > 0
            ? 'Alpaca Screener Movers + Most Actives + Snapshots'
            : 'Alpaca Liquid Watchpool Snapshots (Market Closed / Holiday)',
        fetchedAt: new Date().toISOString(),
        movers,
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to scan market-wide movers.',
      });
    }
  });

  app.post('/api/alpaca/paper-order', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        error: 'Fail-closed guard: non-paper Alpaca endpoints are prohibited.',
      });
    }
    if (!cfg.configured) {
      return res.status(503).json({
        configured: false,
        error: 'Alpaca paper API keys are not configured in server environment.',
      });
    }

    const { symbol, side, qty, clientOrderId } = req.body as {
      symbol?: string;
      side?: string;
      qty?: number;
      clientOrderId?: string;
    };

    const sym = normalizeUsTicker(String(symbol || ''));
    const orderSide = String(side || '').toLowerCase();
    const orderQty = Math.floor(Number(qty));

    if (!sym) {
      return res.status(400).json({
        error: `Unsupported symbol: ${String(symbol || '')}. US equities/ETFs only.`,
      });
    }
    if (orderSide !== 'buy' && orderSide !== 'sell') {
      return res.status(400).json({ error: 'Order side must be buy or sell.' });
    }
    if (!Number.isFinite(orderQty) || orderQty <= 0 || orderQty > 5000) {
      return res
        .status(400)
        .json({ error: 'Order quantity must be between 1 and 5000 shares.' });
    }

    try {
      const orderPayload = await submitAlpacaPaperOrder({
        cfg,
        persistence,
        symbol: sym,
        side: orderSide,
        qty: orderQty,
        orderType: 'market',
        timeInForce: 'day',
        clientOrderId,
      });
      return res.json(orderPayload);
    } catch (err) {
      return res.status(502).json({
        error:
          err instanceof Error ? err.message : 'Failed to submit paper order to Alpaca.',
      });
    }
  });

  app.get('/api/alpaca/reconcile', async (_req, res) => {
    try {
      const snapshot = await engine.reconcileBrokerOms(false);
      return res.json({
        omsStatus: snapshot,
        recentOrders: persistence.listRecentOmsOrders(25),
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to reconcile broker OMS.',
      });
    }
  });

  app.post('/api/alpaca/reconcile', async (req, res) => {
    const syncStops = (req.body as { syncProtectiveStops?: boolean } | undefined)?.syncProtectiveStops !== false;
    try {
      const snapshot = await engine.reconcileBrokerOms(syncStops);
      return res.json({
        omsStatus: snapshot,
        recentOrders: persistence.listRecentOmsOrders(25),
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to reconcile broker OMS.',
      });
    }
  });

  app.post('/api/alpaca/adopt-orphans', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        error: 'Fail-closed guard: non-paper Alpaca endpoints are prohibited.',
      });
    }
    if (!cfg.configured) {
      return res.status(503).json({
        error: 'Alpaca paper API keys are not configured in server environment.',
      });
    }
    const body = (req.body ?? {}) as {
      placeGtcStops?: boolean;
      catastropheStopPct?: number;
    };
    const rawPct = Number(body.catastropheStopPct ?? 0.015);
    const catastropheStopPct = Number.isFinite(rawPct)
      ? Math.min(0.08, Math.max(0.005, rawPct))
      : 0.015;
    try {
      const result = await engine.adoptOrphanPositions({
        placeGtcStops: body.placeGtcStops !== false,
        catastropheStopPct,
      });
      return res.json(result);
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to adopt orphan broker positions.',
      });
    }
  });
}
