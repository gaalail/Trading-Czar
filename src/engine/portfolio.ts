import { generateRawSeries, resolveSymbolProfile, SYMBOL_LIST } from './data/marketData';
import {
  computeMarketBreadth,
  computeMarketBreadthAtBar,
  computeUniverseSpyCorrelations,
} from './intelligence/breadth';
import {
  getRegimeSleevePriorityOrder,
  stepMetaAllocator,
} from './intelligence/allocator';
import {
  classifyCzarElasticState,
  computeCzarFactor,
  computeCzarFactorRaw,
  computeCzarLegacy,
  computeCzarTailExcess,
  computeCzarViscousElasticPhase,
  enrichMarketIntelligence,
} from './intelligence/indicators';
import {
  computeCausalPriceImpactAt,
  computeCausalSectorResiduals,
  snapshotObservationalTelemetry,
} from './intelligence/observationalTelemetry';
import {
  computeCausalQuantSeriesForPanel,
  computeCrossSectionalQuantSignals,
  extractQuantSnapshotsAtBarPos,
  extractQuantSnapshotsAtTimestamp,
} from './intelligence/quantSignals';
import {
  computeSpectralControlSummary,
  computeSpectralOrderAdjustments,
} from './intelligence/spectral';
import { summarizeWalkForwardCzarDiagnostics } from './intelligence/czarHook';
import {
  buildModelProvenance,
  classifyValidationStatus,
  computeOosSessionAndSharpeDiagnostics,
} from './intelligence/modelProvenance';
import {
  createInitialCompetingRisksState,
  evaluateCompetingRisksShadow,
  updateCompetingRisksShadowState,
} from './intelligence/competingRisks';
import {
  createRiskEvent,
  DEFAULT_RISK_LIMITS,
  evaluateRiskGate,
  isPreCloseFlattenWindow,
} from './risk';
import {
  adaptMetaWeights,
  adaptPerceptronWeights,
  computeAtrScaledRiskGuards,
  computeDynamicVerticalBarrier,
  computeSoftConvictionRank,
  evaluateModel,
  extractModelFeatures,
  getDefaultMetaWeightsForStrategy,
  getDefaultWeightsForStrategy,
  STRATEGIES,
  STRATEGY_LIST,
} from './strategies';
import type {
  BacktestRow,
  Candle,
  CompetingRisksShadowState,
  CzarAdmissionEffect,
  CzarAttributionRecord,
  CzarWalkForwardDiagnostics,
  DeskMetaAllocatorState,
  EntryFeatureSnapshot,
  ModelDecision,
  PortfolioBacktestSummary,
  PortfolioState,
  Position,
  QuantAdmissionEffect,
  QuantSignalSnapshot,
  RawCandle,
  RiskLimits,
  ShadowTrade,
  SpectralControlSummary,
  StrategyConfig,
  StrategyId,
  SymbolId,
  TradeFill,
  ValidationStatus,
} from './types';

/** Minimum net return (+10 bps) required to label an outcome positive during online Meta-Labeler training. */
const META_LABEL_WIN_THRESHOLD_PCT = 0.001;

function snapshotQuantFillTelemetry(
  q?: QuantSignalSnapshot,
  fallbackEntry?: EntryFeatureSnapshot
): Partial<TradeFill> {
  if (q) {
    return {
      rleScore: q.rleRaw,
      rleZ: q.rleZ,
      rleRankPct: q.rleRankPct,
      rlePersistence: q.rlePersistence,
      rleInfoRatio: q.rleInfoRatio,
      laaScore: q.laaScore,
      cisScore: q.cisScore,
      vtpScore: q.vtpScore,
    };
  }
  if (fallbackEntry && typeof fallbackEntry.rleRaw === 'number') {
    return {
      rleScore: fallbackEntry.rleRaw,
      ...(typeof fallbackEntry.rleZ === 'number' ? { rleZ: fallbackEntry.rleZ } : {}),
      ...(typeof fallbackEntry.rleRankPct === 'number' ? { rleRankPct: fallbackEntry.rleRankPct } : {}),
      ...(typeof fallbackEntry.rlePersistence === 'number' ? { rlePersistence: fallbackEntry.rlePersistence } : {}),
      ...(typeof fallbackEntry.rleInfoRatio === 'number' ? { rleInfoRatio: fallbackEntry.rleInfoRatio } : {}),
      ...(typeof fallbackEntry.laaScore === 'number' ? { laaScore: fallbackEntry.laaScore } : {}),
      ...(typeof fallbackEntry.cisScore === 'number' ? { cisScore: fallbackEntry.cisScore } : {}),
      ...(typeof fallbackEntry.vtpScore === 'number' ? { vtpScore: fallbackEntry.vtpScore } : {}),
    };
  }
  return {};
}

function resolveActiveMarketSymbols(marketBySymbol: Record<SymbolId, Candle[]>): SymbolId[] {
  const keys = Object.keys(marketBySymbol).filter((sym) => (marketBySymbol[sym]?.length ?? 0) > 0);
  if (keys.length > 0) return keys;
  const rawKeys = Object.keys(marketBySymbol);
  if (rawKeys.length > 0) return rawKeys;
  return SYMBOL_LIST.map((profile) => profile.id);
}

function getSessionDateKey(timestamp?: string): string {
  if (!timestamp) return 'session';
  const datePart = timestamp.trim().split(/[\sT]+/)[0];
  return datePart || 'session';
}

function getOrInitPosition(
  portfolio: PortfolioState,
  symbol: SymbolId,
  candles?: Candle[]
): Position {
  const existing = portfolio.positions[symbol];
  if (existing) return existing;
  const fallbackPrice =
    candles && candles.length > 0
      ? candles[candles.length - 1].close
      : resolveSymbolProfile(symbol).initialPrice;
  return {
    symbol,
    quantity: 0,
    avgEntryPrice: 0,
    marketPrice: fallbackPrice,
    openedAtIndex: 0,
    unrealizedPnl: 0,
    unrealizedPnlPct: 0,
  };
}

function createEmptyPositions(marketBySymbol: Record<SymbolId, Candle[]>): Record<SymbolId, Position> {
  const positions = {} as Record<SymbolId, Position>;
  const symbols = resolveActiveMarketSymbols(marketBySymbol);
  for (const sym of symbols) {
    const profile = resolveSymbolProfile(sym);
    const candles = marketBySymbol[sym];
    const price = candles && candles.length > 0 ? candles[candles.length - 1].close : profile.initialPrice;
    positions[sym] = {
      symbol: sym,
      quantity: 0,
      avgEntryPrice: 0,
      marketPrice: price,
      openedAtIndex: 0,
      unrealizedPnl: 0,
      unrealizedPnlPct: 0,
    };
  }
  return positions;
}

/**
 * Strictly causal per-symbol Hawkes entry-arrival excitation intensity at bar index `currentIndex`.
 * Uses beta = 0.35 (~2-bar / 30m half-life, matching fitted WFO entry-arrival decay) on prior BUY fills.
 */
function computeHawkesEntryExcitation(
  trades: TradeFill[],
  symbol: SymbolId,
  currentIndex: number,
  beta = 0.35
): number {
  let exc = 0;
  for (let i = trades.length - 1; i >= 0; i--) {
    const t = trades[i];
    if (t.side !== 'BUY' || t.symbol !== symbol) continue;
    const dt = currentIndex - t.candleIndex;
    if (dt <= 0) continue;
    if (dt > 24) break;
    exc += Math.exp(-beta * dt);
  }
  return exc;
}

export function createInitialPortfolio(
  strategyId: StrategyId,
  initialCapital: number,
  marketBySymbol: Record<SymbolId, Candle[]>
): PortfolioState {
  const symbols = resolveActiveMarketSymbols(marketBySymbol);
  const positions = createEmptyPositions(marketBySymbol);
  const benchmarkShares = {} as Record<SymbolId, number>;
  const perSymbolCap = initialCapital / Math.max(1, symbols.length);

  for (const sym of symbols) {
    const profile = resolveSymbolProfile(sym);
    const candles = marketBySymbol[sym];
    const price = candles && candles.length > 0 ? candles[candles.length - 1].close : profile.initialPrice;
    benchmarkShares[sym] = perSymbolCap / Math.max(0.01, price);
  }

  const activeCandle =
    marketBySymbol.NVDA?.[marketBySymbol.NVDA.length - 1] ??
    marketBySymbol.SPY?.[marketBySymbol.SPY.length - 1] ??
    Object.values(marketBySymbol).find((s) => s.length > 0)?.slice(-1)[0];

  return {
    strategyId,
    initialCapital,
    cash: initialCapital,
    realizedPnl: 0,
    totalFees: 0,
    peakEquity: initialCapital,
    maxDrawdownPct: 0,
    sessionDateKey: getSessionDateKey(activeCandle?.timestamp),
    sessionStartEquity: initialCapital,
    cooldownUntilIndexBySymbol: {},
    cooldownTriggeredAtTimestampBySymbol: {},
    positions,
    trades: [],
    riskEvents: [],
    equityCurve: [
      {
        index: activeCandle?.index ?? 0,
        timestamp: activeCandle?.timestamp ?? '--:--',
        equity: initialCapital,
        benchmarkEquity: initialCapital,
        drawdownPct: 0,
      },
    ],
    benchmarkShares,
    weights: getDefaultWeightsForStrategy(strategyId),
    weightUpdates: 0,
    metaWeights: getDefaultMetaWeightsForStrategy(strategyId),
    metaUpdates: 0,
    metaTruePositives: 0,
    metaTotalEvaluated: 0,
    metaBrierSum: 0,
    brierCusum: 0,
    rollingBrierEma: 0.22,
    cusumLocked: false,
    cusumLockTrips: 0,
    shadowTrades: [],
    shadowUpdates: 0,
    shadowEvaluated: 0,
    shadowFalseNegatives: 0,
    shadowBrierSum: 0,
    emaWinRate: 0.5,
    emaAvgWinPct: STRATEGIES[strategyId].takeProfitPct,
    emaAvgLossPct: STRATEGIES[strategyId].stopLossPct,
    resolvedOutcomeCount: 0,
    attributionLog: [],
    competingRisksState: createInitialCompetingRisksState(),
  };
}

export function updateBrierCusumState(
  prev: {
    brierCusum?: number;
    rollingBrierEma?: number;
    cusumLocked?: boolean;
    cusumLockTrips?: number;
  },
  brierScore: number,
  totalEvaluated: number,
  sampleScale = 1
): {
  brierCusum: number;
  rollingBrierEma: number;
  cusumLocked: boolean;
  cusumLockTrips: number;
} {
  const scale = Math.max(0.1, Math.min(1, sampleScale));
  const prevCusum = prev.brierCusum ?? 0;
  const prevEma = prev.rollingBrierEma ?? 0.22;
  const b0 = 0.24;
  const slack = 0.04;
  const nextCusum = Number(
    Math.max(0, prevCusum + scale * (brierScore - b0 - slack)).toFixed(4)
  );
  const alpha = 0.25 * scale;
  const nextEma = Number(((1 - alpha) * prevEma + alpha * brierScore).toFixed(4));
  const wasLocked = Boolean(prev.cusumLocked);
  let nextLocked = wasLocked;
  let nextTrips = prev.cusumLockTrips ?? 0;

  if (!wasLocked && totalEvaluated >= 3 && nextCusum >= 0.45) {
    nextLocked = true;
    nextTrips += 1;
  } else if (wasLocked && nextCusum <= 0.18 && nextEma < 0.23) {
    nextLocked = false;
  }

  return {
    brierCusum: nextCusum,
    rollingBrierEma: nextEma,
    cusumLocked: nextLocked,
    cusumLockTrips: nextTrips,
  };
}

export function computeTotalEquity(
  portfolio: PortfolioState,
  marketBySymbol: Record<SymbolId, Candle[]>
): number {
  let holdings = 0;
  for (const [sym, pos] of Object.entries(portfolio.positions)) {
    if (!pos || pos.quantity <= 0) continue;
    const candles = marketBySymbol[sym];
    const price = candles && candles.length > 0 ? candles[candles.length - 1].close : pos.marketPrice;
    holdings += pos.quantity * price;
  }
  return portfolio.cash + holdings;
}

export function computePriorMarkedEquity(
  portfolio: PortfolioState,
  marketBySymbol: Record<SymbolId, Candle[]>
): number {
  let holdings = 0;
  for (const [sym, pos] of Object.entries(portfolio.positions)) {
    if (!pos || pos.quantity <= 0) continue;
    const mark =
      Number.isFinite(pos.marketPrice) && pos.marketPrice > 0
        ? pos.marketPrice
        : Number.isFinite(pos.avgEntryPrice) && pos.avgEntryPrice > 0
          ? pos.avgEntryPrice
          : (marketBySymbol[sym]?.[marketBySymbol[sym].length - 1]?.close ?? 0);
    holdings += pos.quantity * mark;
  }
  return Math.max(1, Number((portfolio.cash + holdings).toFixed(2)));
}

function computeBenchmarkEquity(
  portfolio: PortfolioState,
  marketBySymbol: Record<SymbolId, Candle[]>
): number {
  let total = 0;
  for (const [sym, shares] of Object.entries(portfolio.benchmarkShares)) {
    if (!shares) continue;
    const candles = marketBySymbol[sym];
    const price =
      candles && candles.length > 0
        ? candles[candles.length - 1].close
        : portfolio.positions[sym]?.marketPrice ?? resolveSymbolProfile(sym).initialPrice;
    total += shares * price;
  }
  return total > 0 ? total : portfolio.initialCapital;
}

function snapshotCzarFillTelemetry(latest: Candle): Pick<
  TradeFill,
  | 'rawVolume'
  | 'czarFactor'
  | 'czarFactorRaw'
  | 'czarTrend'
  | 'czarTrendChange'
  | 'czarTrendDelta'
  | 'czarImpulse'
  | 'czarLegacy'
  | 'czarPriceZ'
  | 'czarEmaAtr'
  | 'czarVolZ'
  | 'czarVolNormTier'
  | 'czarAtrRatio'
  | 'czarRegimeScale'
  | 'czarTailExcess'
  | 'czarYield'
  | 'czarElasticEnergy'
  | 'czarFracturePower'
  | 'czarLiquidityFriction'
  | 'czarLiquidityRegime'
  | 'czarElasticState'
  | 'er5'
  | 'er20'
  | 'adx14'
  | 'rsi14'
  | 'vwapDistancePct'
  | 'rvol20'
  | 'zScore20'
  | 'volumeZ'
  | 'regime'
> {
  const safeNum = (v: number | undefined, fallback: number, decimals = 3) =>
    Number((typeof v === 'number' && Number.isFinite(v) ? v : fallback).toFixed(decimals));
  const zRaw = safeNum(latest.zScore20, 0, 3);
  const volRaw = safeNum(latest.volumeZ, 0, 3);
  const priceZ = safeNum(latest.czarPriceZ, zRaw, 3);
  const volZ = safeNum(latest.czarVolZ, volRaw, 3);
  const regimeScale = safeNum(latest.czarRegimeScale, 1.0, 4);
  const safeAtr = Math.max(latest.atr14, latest.close * 0.001, 1e-4);
  const emaAtr = safeNum(latest.czarEmaAtr, (latest.ema9 - latest.ema21) / safeAtr, 3);
  const barImpulse = 0.65 * ((latest.close - latest.open) / safeAtr) + 0.35 * (latest.clv ?? 0);
  const czarFactor =
    typeof latest.czarFactor === 'number' && Number.isFinite(latest.czarFactor)
      ? latest.czarFactor
      : computeCzarFactor(priceZ, volZ, regimeScale);
  const czarTrendDelta = safeNum(latest.czarTrendDelta, 0, 3);
  const czarTailExcess =
    typeof latest.czarTailExcess === 'number' && Number.isFinite(latest.czarTailExcess)
      ? latest.czarTailExcess
      : computeCzarTailExcess(priceZ, 3);
  const computedPhase = computeCzarViscousElasticPhase(priceZ, czarTrendDelta, volZ);
  const czarYield =
    typeof latest.czarYield === 'number' && Number.isFinite(latest.czarYield)
      ? latest.czarYield
      : computedPhase.yieldIndex;
  const czarElasticEnergy =
    typeof latest.czarElasticEnergy === 'number' && Number.isFinite(latest.czarElasticEnergy)
      ? latest.czarElasticEnergy
      : computedPhase.elasticEnergy;
  const czarFracturePower =
    typeof latest.czarFracturePower === 'number' && Number.isFinite(latest.czarFracturePower)
      ? latest.czarFracturePower
      : computedPhase.fracturePower;
  const czarLiquidityFriction =
    typeof latest.czarLiquidityFriction === 'number' &&
    Number.isFinite(latest.czarLiquidityFriction)
      ? latest.czarLiquidityFriction
      : computedPhase.liquidityFriction;
  const czarLiquidityRegime = latest.czarLiquidityRegime ?? computedPhase.liquidityRegime;
  const czarElasticState =
    latest.czarElasticState ?? classifyCzarElasticState(czarFactor, priceZ, czarYield);

  return {
    rawVolume: Number.isFinite(latest.volume) ? Math.round(latest.volume) : 0,
    czarFactor,
    czarFactorRaw:
      typeof latest.czarFactorRaw === 'number' && Number.isFinite(latest.czarFactorRaw)
        ? latest.czarFactorRaw
        : computeCzarFactorRaw(priceZ, volZ, regimeScale),
    czarTrend:
      typeof latest.czarTrend === 'number' && Number.isFinite(latest.czarTrend)
        ? latest.czarTrend
        : computeCzarFactor(emaAtr, volZ, regimeScale),
    czarTrendChange: safeNum(latest.czarTrendChange, 0, 3),
    czarTrendDelta,
    czarImpulse:
      typeof latest.czarImpulse === 'number' && Number.isFinite(latest.czarImpulse)
        ? latest.czarImpulse
        : computeCzarFactor(barImpulse, volZ, regimeScale),
    czarLegacy:
      typeof latest.czarLegacy === 'number' && Number.isFinite(latest.czarLegacy)
        ? latest.czarLegacy
        : computeCzarLegacy(zRaw, volRaw, latest.regime),
    czarPriceZ: priceZ,
    czarEmaAtr: emaAtr,
    czarVolZ: volZ,
    czarVolNormTier: latest.czarVolNormTier,
    czarAtrRatio: safeNum(latest.czarAtrRatio, latest.atrPct20Norm ?? 1.0, 4),
    czarRegimeScale: regimeScale,
    czarTailExcess,
    czarYield,
    czarElasticEnergy,
    czarFracturePower,
    czarLiquidityFriction,
    czarLiquidityRegime,
    czarElasticState,
    er5: safeNum(latest.er5, 0.5, 4),
    er20: safeNum(latest.er20, 0.5, 4),
    adx14: safeNum(latest.adx14, 20, 2),
    rsi14: safeNum(latest.rsi14, 50, 2),
    vwapDistancePct: safeNum(latest.vwapDistancePct, 0, 3),
    rvol20: safeNum(latest.rvol20, 1, 3),
    zScore20: zRaw,
    volumeZ: volRaw,
    regime: latest.regime,
  };
}

export function executeOrder(
  portfolio: PortfolioState,
  symbol: SymbolId,
  side: 'BUY' | 'SELL',
  candles: Candle[],
  marketBySymbol: Record<SymbolId, Candle[]>,
  config: StrategyConfig,
  origin: 'AI' | 'MANUAL',
  confidence: number | null,
  reason: string,
  limits: RiskLimits = DEFAULT_RISK_LIMITS,
  extraContext?: {
    forceExit?: boolean;
    deskAggregateInvestedRatio?: number;
    deskSymbolStackRatio?: number;
    metaPassProb?: number;
    buyProb?: number;
    effectiveEntryThreshold?: number;
    preCzarBuyProb?: number;
    czarBuyProbDelta?: number;
    preCzarGate?: number;
    czarAdmissionEffect?: CzarAdmissionEffect;
    netEvBps?: number;
    kellyScale?: number;
    czarSizeScale?: number;
    czarMode?: StrategyConfig['czarIntegrationMode'];
    czarAppliedDelta?: number;
    allocatorSizeScale?: number;
    macroExposureScale?: number;
    spectralSizeScale?: number;
    spectralClusterId?: number | null;
    spectralClusterLabel?: string;
    spectralClusterOpenValue?: number;
    quantSignal?: QuantSignalSnapshot;
    preQuantBuyProb?: number;
    postQuantBuyProb?: number;
    quantScoreDelta?: number;
    quantSizeScale?: number;
    quantAdmissionEffect?: QuantAdmissionEffect;
    /** Optional intrabar stop-loss execution price override (used for SELL stops only). */
    executionPriceOverride?: number;
    /** Strictly passive read-only benchmark ETF bars (never alters sizing, risk, or fills). */
    benchmarkBarsBySymbol?: Record<SymbolId, ReadonlyArray<RawCandle>>;
  }
): PortfolioState {
  const latest = candles[candles.length - 1];
  const currentPos = getOrInitPosition(portfolio, symbol, candles);
  const totalEquity = computeTotalEquity(portfolio, marketBySymbol);
  const feeRate = config.feeBps / 10000;

  let quantity = 0;
  if (side === 'BUY') {
    const guards = computeAtrScaledRiskGuards(latest, config);
    const metaSizeScale =
      origin === 'AI' && config.useMetaLabeling && confidence !== null
        ? Math.max(0.7, Math.min(1.1, 0.75 + 0.35 * Math.max(0, (confidence - 0.5) * 2)))
        : 1;
    const kellyMult =
      origin === 'AI' && typeof extraContext?.kellyScale === 'number'
        ? Math.max(0.5, Math.min(1.15, extraContext.kellyScale))
        : 1;
    const czarMult =
      origin === 'AI' && typeof extraContext?.czarSizeScale === 'number'
        ? Math.max(0.75, Math.min(1.12, extraContext.czarSizeScale))
        : 1;
    const allocMult =
      origin === 'AI' && typeof extraContext?.allocatorSizeScale === 'number'
        ? Math.max(0.45, Math.min(1.25, extraContext.allocatorSizeScale))
        : 1;
    const overlapMult =
      origin === 'AI' &&
      typeof extraContext?.deskSymbolStackRatio === 'number' &&
      extraContext.deskSymbolStackRatio > 0
        ? Math.max(0.45, Math.min(1.0, 1 - extraContext.deskSymbolStackRatio * 1.1))
        : 1;
    const macroMult =
      origin === 'AI' && typeof extraContext?.macroExposureScale === 'number'
        ? Math.max(0.55, Math.min(1.05, extraContext.macroExposureScale))
        : 1;
    const spectralMult =
      origin === 'AI' && typeof extraContext?.spectralSizeScale === 'number'
        ? Math.max(0.6, Math.min(1.12, extraContext.spectralSizeScale))
        : 1;
    const quantMult =
      origin === 'AI' &&
      config.useLiveQuantSignals !== false &&
      typeof extraContext?.quantSizeScale === 'number'
        ? Math.max(0.8, Math.min(1.15, extraContext.quantSizeScale))
        : 1;
    const hawkesMult =
      origin === 'AI' && config.id === 'neural-perceptron'
        ? (() => {
            const exc = computeHawkesEntryExcitation(portfolio.trades, symbol, latest.index);
            return exc >= 1.1 ? Math.max(0.65, Math.min(0.85, 1 - 0.14 * (exc - 0.75))) : 1;
          })()
        : 1;
    const combinedNonAtrMult = Math.max(
      0.35,
      Math.min(
        1.08,
        metaSizeScale * kellyMult * czarMult * allocMult * overlapMult * macroMult * spectralMult * quantMult * hawkesMult
      )
    );
    // Single-power 1/ATR risk-parity weight normalizes equity-at-stop (~38 bps); tail damp only activates beyond 1.28x stop cap
    const atrPctEntry = latest.atr14 / Math.max(0.01, latest.close);
    const excessAtrDamp =
      origin === 'AI' && config.useAtrSizingAndStops && atrPctEntry > 0.0135
        ? Math.max(0.55, 0.0135 / atrPctEntry)
        : 1;
    const riskParityBasePct =
      origin === 'AI'
        ? Math.min(
            config.maxPositionPct,
            Math.max(config.maxPositionPct * 0.45, 0.0038 / Math.max(0.005, guards.stopLossPct))
          )
        : config.maxPositionPct;
    const budget = Math.min(
      portfolio.cash * 0.98,
      totalEquity * riskParityBasePct * excessAtrDamp * combinedNonAtrMult
    );
    let targetQty = Math.floor(budget / (latest.close * (1 + feeRate)));
    if (origin === 'AI' && latest.volume > 0 && limits.maxBarVolumePct <= 0.05) {
      const maxThinBarQty = Math.floor(latest.volume * Math.min(limits.maxBarVolumePct, 0.025));
      if (maxThinBarQty > 0) {
        targetQty = Math.min(targetQty, maxThinBarQty);
      }
    }
    quantity = targetQty;
  } else {
    quantity = currentPos.quantity;
  }

  // Spread (~1 bps half-spread) + square-root market impact model scaled by observed IEX bar participation
  const participation = latest.volume > 0 ? quantity / latest.volume : 0;
  const iexParticipationPct =
    latest.volume > 0 ? Number((participation * 100).toFixed(2)) : quantity > 0 ? 100 : 0;
  const impactBps = Number(
    Math.min(25, 1.0 + Math.sqrt(Math.max(0, participation)) * 35).toFixed(2)
  );
  const slippageMult =
    side === 'BUY' ? 1 + impactBps / 10000 : 1 - impactBps / 10000;
  const baseExecutionPrice =
    side === 'SELL' &&
    typeof extraContext?.executionPriceOverride === 'number' &&
    Number.isFinite(extraContext.executionPriceOverride) &&
    extraContext.executionPriceOverride > 0
      ? extraContext.executionPriceOverride
      : latest.close;
  const fillPrice = Number((baseExecutionPrice * slippageMult).toFixed(4));

  const notional = quantity * fillPrice;
  const fee = Number((notional * feeRate).toFixed(2));

  const spyCorrs = computeUniverseSpyCorrelations(marketBySymbol);
  const targetSector = resolveSymbolProfile(symbol).sector;
  let correlatedOpenValue = 0;
  let sectorOpenValue = 0;
  for (const [sym, p] of Object.entries(portfolio.positions)) {
    if (p && p.quantity > 0) {
      const mSeries = marketBySymbol[sym];
      const mPrice = mSeries && mSeries.length > 0 ? mSeries[mSeries.length - 1].close : p.marketPrice;
      const posVal = p.quantity * mPrice;
      if ((spyCorrs[sym] ?? 0) >= 0.65) {
        correlatedOpenValue += posVal;
      }
      if (resolveSymbolProfile(sym).sector === targetSector) {
        sectorOpenValue += posVal;
      }
    }
  }

  const riskResult = evaluateRiskGate({
    portfolio,
    symbol,
    side,
    quantity,
    price: fillPrice,
    fee,
    totalEquity,
    limits,
    latestCandle: latest,
    symbolCorrToSpy: spyCorrs[symbol] ?? 0,
    correlatedOpenValue,
    sectorOpenValue,
    spectralClusterId: extraContext?.spectralClusterId,
    spectralClusterLabel: extraContext?.spectralClusterLabel,
    spectralClusterOpenValue: extraContext?.spectralClusterOpenValue,
    deskAggregateInvestedRatio: extraContext?.deskAggregateInvestedRatio,
    deskSymbolStackRatio: extraContext?.deskSymbolStackRatio,
    forceExit: extraContext?.forceExit,
  });

  const riskEvent = createRiskEvent({
    timestamp: latest.timestamp,
    symbol,
    side,
    origin,
    result: riskResult,
    seq: portfolio.riskEvents.length + 1,
  });

  const updatedRiskEvents = [riskEvent, ...portfolio.riskEvents].slice(0, 120);

  if (!riskResult.approved) {
    return {
      ...portfolio,
      riskEvents: updatedRiskEvents,
    };
  }

  const clientOrderId = `paper-${config.id}-${symbol}-${latest.index}-${side}-${portfolio.trades.length + 1}`;

  if (side === 'BUY') {
    const newQty = currentPos.quantity + quantity;
    const newAvg = (currentPos.quantity * currentPos.avgEntryPrice + notional) / newQty;

    const entryBreadth =
      currentPos.quantity === 0 ? computeMarketBreadth(marketBySymbol, symbol) : undefined;

    const updatedPos: Position = {
      symbol,
      quantity: newQty,
      avgEntryPrice: newAvg,
      marketPrice: latest.close,
      openedAtIndex: currentPos.quantity === 0 ? latest.index : currentPos.openedAtIndex,
      openedAtTimestamp:
        currentPos.quantity === 0 ? latest.timestamp : currentPos.openedAtTimestamp,
      highWaterPrice:
        currentPos.quantity === 0
          ? latest.close
          : Math.max(
              currentPos.highWaterPrice && currentPos.highWaterPrice > 0
                ? currentPos.highWaterPrice
                : newAvg,
              latest.close
            ),
      unrealizedPnl: (latest.close - newAvg) * newQty,
      unrealizedPnlPct: (latest.close - newAvg) / newAvg,
      entryFeesPaid: Number(((currentPos.entryFeesPaid ?? 0) + fee).toFixed(2)),
      entryFeatures:
        currentPos.quantity === 0
          ? extractModelFeatures(
              candles,
              entryBreadth,
              extraContext?.buyProb ?? confidence ?? undefined,
              extraContext?.metaPassProb,
              extraContext?.quantSignal,
              {
                strategyId: config.id,
                useAdxRegimeGate: config.useAdxRegimeGate,
                useLiveQuantSignals: config.useLiveQuantSignals,
              }
            )
          : currentPos.entryFeatures,
    };

    const fill: TradeFill = {
      id: `${symbol}-${latest.index}-${portfolio.trades.length + 1}`,
      clientOrderId,
      strategyId: config.id,
      timestamp: latest.timestamp,
      candleIndex: latest.index,
      symbol,
      side: 'BUY',
      origin,
      quantity,
      price: fillPrice,
      fee,
      impactBps,
      iexParticipationPct,
      realizedPnl: null,
      confidence,
      ...(typeof extraContext?.buyProb === 'number' && Number.isFinite(extraContext.buyProb)
        ? { buyProb: Number(extraContext.buyProb.toFixed(4)) }
        : {}),
      ...(typeof extraContext?.metaPassProb === 'number' && Number.isFinite(extraContext.metaPassProb)
        ? { metaPassProb: Number(extraContext.metaPassProb.toFixed(4)) }
        : {}),
      ...(typeof extraContext?.effectiveEntryThreshold === 'number' &&
      Number.isFinite(extraContext.effectiveEntryThreshold)
        ? { effectiveEntryThreshold: Number(extraContext.effectiveEntryThreshold.toFixed(4)) }
        : {}),
      ...(typeof extraContext?.preCzarBuyProb === 'number' &&
      Number.isFinite(extraContext.preCzarBuyProb)
        ? { preCzarBuyProb: Number(extraContext.preCzarBuyProb.toFixed(4)) }
        : {}),
      ...(typeof extraContext?.czarBuyProbDelta === 'number' &&
      Number.isFinite(extraContext.czarBuyProbDelta)
        ? { czarBuyProbDelta: Number(extraContext.czarBuyProbDelta.toFixed(4)) }
        : {}),
      ...(typeof extraContext?.preCzarGate === 'number' && Number.isFinite(extraContext.preCzarGate)
        ? { preCzarGate: Number(extraContext.preCzarGate.toFixed(4)) }
        : {}),
      ...(extraContext?.czarAdmissionEffect
        ? { czarAdmissionEffect: extraContext.czarAdmissionEffect }
        : {}),
      ...(typeof extraContext?.netEvBps === 'number' && Number.isFinite(extraContext.netEvBps)
        ? { netEvBps: Number(extraContext.netEvBps.toFixed(2)) }
        : {}),
      ...(typeof extraContext?.kellyScale === 'number' && Number.isFinite(extraContext.kellyScale)
        ? { kellyScale: Number(extraContext.kellyScale.toFixed(3)) }
        : {}),
      reason,
      ...snapshotCzarFillTelemetry(latest),
      czarMode:
        extraContext?.czarMode ??
        (config.useCzarFactor === false ? 'observational' : config.czarIntegrationMode),
      ...(typeof extraContext?.czarAppliedDelta === 'number'
        ? { czarAppliedDelta: extraContext.czarAppliedDelta }
        : {}),
      ...(typeof extraContext?.czarSizeScale === 'number'
        ? { czarSizeScale: extraContext.czarSizeScale }
        : {}),
      ...snapshotObservationalTelemetry(
        symbol,
        candles,
        marketBySymbol,
        extraContext?.benchmarkBarsBySymbol
      ),
      ...snapshotQuantFillTelemetry(extraContext?.quantSignal),
      ...(typeof extraContext?.preQuantBuyProb === 'number'
        ? { preQuantBuyProb: extraContext.preQuantBuyProb }
        : {}),
      ...(typeof extraContext?.postQuantBuyProb === 'number'
        ? { postQuantBuyProb: extraContext.postQuantBuyProb }
        : {}),
      ...(typeof extraContext?.quantScoreDelta === 'number'
        ? { quantScoreDelta: extraContext.quantScoreDelta }
        : {}),
      ...(typeof extraContext?.quantSizeScale === 'number'
        ? { quantSizeScale: extraContext.quantSizeScale }
        : {}),
      ...(extraContext?.quantAdmissionEffect
        ? { quantAdmissionEffect: extraContext.quantAdmissionEffect }
        : {}),
    };

    return {
      ...portfolio,
      cash: Number((portfolio.cash - notional - fee).toFixed(2)),
      totalFees: Number((portfolio.totalFees + fee).toFixed(2)),
      positions: {
        ...portfolio.positions,
        [symbol]: updatedPos,
      },
      trades: [fill, ...portfolio.trades],
      riskEvents: updatedRiskEvents,
    };
  }

  const entryFee = Number((currentPos.entryFeesPaid ?? 0).toFixed(2));
  const heldBars = computeBarsHeld(candles, currentPos);
  const realized = Number(
    ((fillPrice - currentPos.avgEntryPrice) * quantity - fee - entryFee).toFixed(2)
  );

  const updatedPos: Position = {
    symbol,
    quantity: 0,
    avgEntryPrice: 0,
    marketPrice: latest.close,
    openedAtIndex: 0,
    openedAtTimestamp: undefined,
    highWaterPrice: 0,
    unrealizedPnl: 0,
    unrealizedPnlPct: 0,
    entryFeesPaid: 0,
    entryFeatures: undefined,
  };

  const tripleBarrierLabel: 0 | 1 = realized > 0 ? 1 : 0;
  const entryMetaProb =
    typeof currentPos.entryFeatures?.metaPassProb === 'number'
      ? currentPos.entryFeatures.metaPassProb
      : typeof currentPos.entryFeatures?.primaryConfidence === 'number'
        ? currentPos.entryFeatures.primaryConfidence
        : 0.6;
  const metaBrierIncrement =
    origin === 'AI' ? (entryMetaProb - tripleBarrierLabel) ** 2 : 0;
  const nextMetaTotalEvaluated =
    origin === 'AI' ? portfolio.metaTotalEvaluated + 1 : portfolio.metaTotalEvaluated;

  const nextCusumState =
    origin === 'AI'
      ? updateBrierCusumState(portfolio, metaBrierIncrement, nextMetaTotalEvaluated, 1)
      : {
          brierCusum: portfolio.brierCusum ?? 0,
          rollingBrierEma: portfolio.rollingBrierEma ?? 0.22,
          cusumLocked: Boolean(portfolio.cusumLocked),
          cusumLockTrips: portfolio.cusumLockTrips ?? 0,
        };

  const entryNotional = Math.max(1, currentPos.avgEntryPrice * quantity);
  const canAdaptPrimary = origin === 'AI' && !nextCusumState.cusumLocked;
  const nextWeights = canAdaptPrimary
    ? adaptPerceptronWeights(
        portfolio.weights,
        currentPos.entryFeatures ?? candles,
        realized,
        config.learningRate,
        1,
        config.id,
        entryNotional
      )
    : portfolio.weights;

  const netRealizedPctForMeta = realized / entryNotional;
  const metaTrainLabel: 0 | 1 = netRealizedPctForMeta > META_LABEL_WIN_THRESHOLD_PCT ? 1 : 0;
  const metaScale = nextCusumState.cusumLocked ? 0.5 : 1;
  const nextMetaWeights =
    origin === 'AI' && config.useMetaLabeling
      ? adaptMetaWeights(
          portfolio.metaWeights,
          currentPos.entryFeatures ?? candles,
          metaTrainLabel,
          Math.max(0.05, config.learningRate),
          realized,
          metaScale,
          config.id,
          entryNotional
        )
      : portfolio.metaWeights;

  const netRealizedPct = realized / entryNotional;
  const prevResolved = portfolio.resolvedOutcomeCount ?? 0;
  const prevEmaWinRate = portfolio.emaWinRate ?? 0.5;
  const prevEmaWinPct = portfolio.emaAvgWinPct ?? config.takeProfitPct;
  const prevEmaLossPct = portfolio.emaAvgLossPct ?? config.stopLossPct;
  const calAlpha = 0.14;
  const nextResolved = origin === 'AI' ? prevResolved + 1 : prevResolved;
  const nextEmaWinRate =
    origin === 'AI'
      ? Number(((1 - calAlpha) * prevEmaWinRate + calAlpha * tripleBarrierLabel).toFixed(4))
      : prevEmaWinRate;
  const nextEmaWinPct =
    origin === 'AI' && netRealizedPct > 0
      ? Number(((1 - calAlpha) * prevEmaWinPct + calAlpha * netRealizedPct).toFixed(5))
      : prevEmaWinPct;
  const nextEmaLossPct =
    origin === 'AI' && netRealizedPct < 0
      ? Number(((1 - calAlpha) * prevEmaLossPct + calAlpha * Math.abs(netRealizedPct)).toFixed(5))
      : prevEmaLossPct;

  const fill: TradeFill = {
    id: `${symbol}-${latest.index}-${portfolio.trades.length + 1}`,
    clientOrderId,
    strategyId: config.id,
    timestamp: latest.timestamp,
    candleIndex: latest.index,
    symbol,
    side: 'SELL',
    origin,
    quantity,
    price: fillPrice,
    fee,
    entryFee,
    entryPrice: Number(currentPos.avgEntryPrice.toFixed(4)),
    ...(currentPos.openedAtTimestamp ? { entryTimestamp: currentPos.openedAtTimestamp } : {}),
    barsHeld: heldBars,
    impactBps,
    iexParticipationPct,
    realizedPnl: realized,
    confidence,
    reason,
    ...snapshotCzarFillTelemetry(latest),
    czarMode:
      extraContext?.czarMode ??
      (config.useCzarFactor === false ? 'observational' : config.czarIntegrationMode),
    ...snapshotObservationalTelemetry(
      symbol,
      candles,
      marketBySymbol,
      extraContext?.benchmarkBarsBySymbol
    ),
    ...snapshotQuantFillTelemetry(extraContext?.quantSignal, currentPos.entryFeatures),
  };

  const nextCooldowns =
    origin === 'AI' && realized < 0
      ? {
          ...(portfolio.cooldownUntilIndexBySymbol ?? {}),
          [symbol]: latest.index + 3,
        }
      : portfolio.cooldownUntilIndexBySymbol;
  const nextCooldownTimestamps =
    origin === 'AI' && realized < 0
      ? {
          ...(portfolio.cooldownTriggeredAtTimestampBySymbol ?? {}),
          [symbol]: latest.timestamp,
        }
      : portfolio.cooldownTriggeredAtTimestampBySymbol;

  return {
    ...portfolio,
    cash: Number((portfolio.cash + notional - fee).toFixed(2)),
    realizedPnl: Number((portfolio.realizedPnl + realized).toFixed(2)),
    totalFees: Number((portfolio.totalFees + fee).toFixed(2)),
    positions: {
      ...portfolio.positions,
      [symbol]: updatedPos,
    },
    ...(nextCooldowns ? { cooldownUntilIndexBySymbol: nextCooldowns } : {}),
    ...(nextCooldownTimestamps
      ? { cooldownTriggeredAtTimestampBySymbol: nextCooldownTimestamps }
      : {}),
    trades: [fill, ...portfolio.trades],
    riskEvents: updatedRiskEvents,
    weights: nextWeights,
    weightUpdates: canAdaptPrimary ? portfolio.weightUpdates + 1 : portfolio.weightUpdates,
    metaWeights: nextMetaWeights,
    metaUpdates:
      origin === 'AI' && config.useMetaLabeling ? portfolio.metaUpdates + 1 : portfolio.metaUpdates,
    metaTruePositives:
      origin === 'AI' ? portfolio.metaTruePositives + tripleBarrierLabel : portfolio.metaTruePositives,
    metaTotalEvaluated: nextMetaTotalEvaluated,
    metaBrierSum: Number(((portfolio.metaBrierSum ?? 0) + metaBrierIncrement).toFixed(6)),
    emaWinRate: nextEmaWinRate,
    emaAvgWinPct: nextEmaWinPct,
    emaAvgLossPct: nextEmaLossPct,
    resolvedOutcomeCount: nextResolved,
    ...nextCusumState,
  };
}

export function markToMarketAndRecord(
  portfolio: PortfolioState,
  marketBySymbol: Record<SymbolId, Candle[]>,
  activeSymbol: SymbolId
): PortfolioState {
  const nextPositions = { ...portfolio.positions };
  for (const sym of resolveActiveMarketSymbols(marketBySymbol)) {
    const candles = marketBySymbol[sym];
    if (!candles || candles.length === 0) continue;
    const pos = getOrInitPosition(portfolio, sym, candles);
    const latestPrice = candles[candles.length - 1].close;
    const unrealized = pos.quantity > 0 ? (latestPrice - pos.avgEntryPrice) * pos.quantity : 0;
    const unrealizedPct =
      pos.quantity > 0 && pos.avgEntryPrice > 0 ? (latestPrice - pos.avgEntryPrice) / pos.avgEntryPrice : 0;

    nextPositions[sym] = {
      ...pos,
      marketPrice: latestPrice,
      highWaterPrice:
        pos.quantity > 0
          ? Math.max(
              pos.highWaterPrice && pos.highWaterPrice > 0 ? pos.highWaterPrice : pos.avgEntryPrice,
              latestPrice
            )
          : 0,
      unrealizedPnl: unrealized,
      unrealizedPnlPct: unrealizedPct,
    };
  }

  const nextPortfolio: PortfolioState = {
    ...portfolio,
    positions: nextPositions,
  };

  const equity = computeTotalEquity(nextPortfolio, marketBySymbol);
  const benchmarkEquity = computeBenchmarkEquity(nextPortfolio, marketBySymbol);
  const peakEquity = Math.max(portfolio.peakEquity, equity);
  const drawdownPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
  const maxDrawdownPct = Math.max(portfolio.maxDrawdownPct, drawdownPct);
  const activeCandle =
    marketBySymbol[activeSymbol]?.[marketBySymbol[activeSymbol].length - 1] ??
    Object.values(marketBySymbol).find((arr) => arr.length > 0)?.slice(-1)[0];

  if (!activeCandle) {
    return {
      ...nextPortfolio,
      peakEquity,
      maxDrawdownPct,
    };
  }

  const currentDayKey = getSessionDateKey(activeCandle.timestamp);
  const sessionChanged = !portfolio.sessionDateKey || portfolio.sessionDateKey !== currentDayKey;
  const sessionDateKey = sessionChanged ? currentDayKey : portfolio.sessionDateKey;
  const sessionStartEquity =
    sessionChanged || !portfolio.sessionStartEquity
      ? Number(equity.toFixed(2))
      : portfolio.sessionStartEquity;

  const nextPoint = {
    index: activeCandle.index,
    timestamp: activeCandle.timestamp,
    equity: Number(equity.toFixed(2)),
    benchmarkEquity: Number(benchmarkEquity.toFixed(2)),
    drawdownPct: Number(drawdownPct.toFixed(2)),
  };

  const prevCurve = portfolio.equityCurve;
  const sameBarUpdate =
    prevCurve.length > 0 && prevCurve[prevCurve.length - 1].timestamp === activeCandle.timestamp;
  const nextCurve = sameBarUpdate
    ? [...prevCurve.slice(0, -1), nextPoint]
    : [...prevCurve.slice(-399), nextPoint];

  return {
    ...nextPortfolio,
    peakEquity,
    maxDrawdownPct,
    sessionDateKey,
    sessionStartEquity,
    equityCurve: nextCurve,
  };
}

export function applyInProgressMarkToCandles(
  completedBySymbol: Record<SymbolId, Candle[]>,
  inProgressBySymbol: Record<SymbolId, RawCandle>
): Record<SymbolId, Candle[]> {
  const marked: Record<SymbolId, Candle[]> = { ...completedBySymbol };
  for (const [sym, liveBar] of Object.entries(inProgressBySymbol)) {
    const series = completedBySymbol[sym];
    if (!series || series.length === 0) continue;
    if (!Number.isFinite(liveBar.close) || liveBar.close <= 0) continue;
    const tail = series[series.length - 1];
    if (liveBar.timestamp === tail.timestamp) {
      const patchedTail: Candle = {
        ...tail,
        barEpochMs: liveBar.barEpochMs ?? tail.barEpochMs,
        isRegularHours: liveBar.isRegularHours,
        close: liveBar.close,
        high: Math.max(tail.high, liveBar.close),
        low: Math.min(tail.low, liveBar.close),
      };
      marked[sym] = [...series.slice(0, -1), patchedTail];
    } else {
      const nextLiveBar: Candle = {
        ...tail,
        index: tail.index + 1,
        timestamp: liveBar.timestamp,
        barEpochMs: liveBar.barEpochMs ?? tail.barEpochMs,
        isRegularHours: liveBar.isRegularHours,
        open: liveBar.open > 0 ? liveBar.open : liveBar.close,
        high: Math.max(liveBar.high > 0 ? liveBar.high : liveBar.close, liveBar.close),
        low: Math.min(liveBar.low > 0 ? liveBar.low : liveBar.close, liveBar.close),
        close: liveBar.close,
        volume: liveBar.volume >= 0 ? liveBar.volume : tail.volume,
      };
      marked[sym] = [...series, nextLiveBar];
    }
  }
  return marked;
}

export function computeBarsHeld(candles: Candle[], pos: Position): number {
  if (pos.quantity <= 0 || candles.length === 0) return 0;
  const latestBar = candles[candles.length - 1];
  const indexDelta = Math.max(0, latestBar.index - pos.openedAtIndex);
  if (pos.openedAtTimestamp) {
    for (let i = candles.length - 1; i >= 0; i--) {
      if (candles[i].timestamp === pos.openedAtTimestamp) {
        const dist = Math.max(0, candles.length - 1 - i);
        return Math.max(dist, indexDelta);
      }
    }
    // If entry timestamp sits inside a non-wrapping window (e.g., missed/replaced bar), count bars after entry instead of full buffer length
    if (
      candles[0].timestamp <= latestBar.timestamp &&
      pos.openedAtTimestamp >= candles[0].timestamp &&
      pos.openedAtTimestamp <= latestBar.timestamp
    ) {
      let barsAfter = 0;
      for (let i = candles.length - 1; i >= 0; i--) {
        if (candles[i].timestamp > pos.openedAtTimestamp) {
          barsAfter++;
        } else {
          break;
        }
      }
      return Math.max(barsAfter, indexDelta);
    }
    return Math.max(candles.length, indexDelta);
  }
  return indexDelta;
}

function findLastRegularBarForSession(
  candles: Candle[],
  sessionDay: string,
  enforceMarketHours: boolean
): Candle | undefined {
  for (let i = candles.length - 1; i >= 0; i--) {
    const c = candles[i];
    if (getSessionDateKey(c.timestamp) === sessionDay && (!enforceMarketHours || c.isRegularHours)) {
      return c;
    }
  }
  return undefined;
}

function evaluateShadowCloseOnBar(
  shadow: ShadowTrade,
  bar: Candle,
  config: StrategyConfig,
  limits: RiskLimits,
  forceEod = false
): {
  closed: boolean;
  nextHeld: number;
  virtualPnlPct: number;
} {
  const sameAsEntryBar = bar.timestamp === shadow.openedAtTimestamp;
  const sameAsLastEval = bar.timestamp === shadow.lastEvaluatedTimestamp;
  const nextHeld =
    sameAsEntryBar || sameAsLastEval ? Math.max(1, shadow.barsHeld) : shadow.barsHeld + 1;
  const feeDrag = (2 * config.feeBps) / 10000;
  const shadowStopPrice = shadow.entryPrice * (1 - shadow.stopLossPct);
  const validShadowLow =
    !sameAsEntryBar &&
    bar.low > 0 &&
    bar.low <= bar.high &&
    (bar.open <= 0 || bar.low <= bar.open);
  const intrabarShadowStop = validShadowLow && bar.low <= shadowStopPrice;
  const rawExitBase = intrabarShadowStop
    ? bar.open > 0 && bar.open < shadowStopPrice
      ? bar.open
      : shadowStopPrice
    : bar.close;
  const exitFill = rawExitBase * (1 - 2.5 / 10000);
  const virtualPnlPct = (exitFill - shadow.entryPrice) / Math.max(0.01, shadow.entryPrice) - feeDrag;

  const hitSl = intrabarShadowStop || virtualPnlPct <= -shadow.stopLossPct;
  const hitTp = !hitSl && virtualPnlPct >= shadow.takeProfitPct;
  const { effectiveMaxBars: shadowDynamicMaxBars } = computeDynamicVerticalBarrier(
    bar,
    config.maxHoldingBars
  );
  const hitVertical = nextHeld >= shadowDynamicMaxBars;
  const hitEod = forceEod || (limits.flattenBeforeClose && isPreCloseFlattenWindow(bar));

  return {
    closed: hitSl || hitTp || hitVertical || hitEod,
    nextHeld,
    virtualPnlPct,
  };
}

function evaluateAttributionOnBar(
  rec: CzarAttributionRecord,
  bar: Candle,
  config: StrategyConfig,
  limits: RiskLimits,
  forceEod = false
): {
  resolved: boolean;
  nextHeld: number;
  resolvedRecord?: CzarAttributionRecord;
} {
  const sameAsEntryBar = bar.timestamp === rec.openedAtTimestamp;
  const sameAsLastEval = bar.timestamp === rec.lastEvaluatedTimestamp;
  const nextHeld =
    sameAsEntryBar || sameAsLastEval ? Math.max(1, rec.barsHeld) : rec.barsHeld + 1;
  const feeDrag = (2 * config.feeBps) / 10000;
  const attrStopPrice = rec.entryPrice * (1 - rec.stopLossPct);
  const validAttrLow =
    !sameAsEntryBar &&
    bar.low > 0 &&
    bar.low <= bar.high &&
    (bar.open <= 0 || bar.low <= bar.open);
  const intrabarAttrStop = validAttrLow && bar.low <= attrStopPrice;
  const attrExitBase = intrabarAttrStop
    ? bar.open > 0 && bar.open < attrStopPrice
      ? bar.open
      : attrStopPrice
    : bar.close;
  const exitFill = attrExitBase * (1 - 2.5 / 10000);
  const virtualPnlPct = (exitFill - rec.entryPrice) / Math.max(0.01, rec.entryPrice) - feeDrag;

  const hitSl = intrabarAttrStop || virtualPnlPct <= -rec.stopLossPct;
  const hitTp = !hitSl && virtualPnlPct >= rec.takeProfitPct;
  const { effectiveMaxBars } = computeDynamicVerticalBarrier(bar, config.maxHoldingBars);
  const hitVertical = nextHeld >= Math.max(4, effectiveMaxBars);
  const hitEod = forceEod || (limits.flattenBeforeClose && isPreCloseFlattenWindow(bar));

  if (!(hitSl || hitTp || hitVertical || hitEod)) {
    return { resolved: false, nextHeld };
  }

  const exitReason: CzarAttributionRecord['exitReason'] = hitSl
    ? 'SL'
    : hitTp
      ? 'TP'
      : hitEod
        ? 'EOD'
        : 'VERTICAL';
  return {
    resolved: true,
    nextHeld,
    resolvedRecord: {
      ...rec,
      status: 'RESOLVED',
      barsHeld: nextHeld,
      exitTimestamp: bar.timestamp,
      exitPrice: Number(exitFill.toFixed(4)),
      exitReason,
      virtualNetPnlPct: Number((virtualPnlPct * 100).toFixed(3)),
      outcomeLabel: virtualPnlPct > 0 ? 1 : 0,
    },
  };
}

function advanceAndRecordShadowTrades(
  portfolio: PortfolioState,
  marketBySymbol: Record<SymbolId, Candle[]>,
  config: StrategyConfig,
  evaluated: Array<{ symbol: SymbolId; candles: Candle[]; decision: ModelDecision }>,
  limits: RiskLimits
): PortfolioState {
  let weights = portfolio.weights;
  let metaWeights = portfolio.metaWeights;
  let shadowUpdates = portfolio.shadowUpdates ?? 0;
  let shadowEvaluated = portfolio.shadowEvaluated ?? 0;
  let shadowFalseNegatives = portfolio.shadowFalseNegatives ?? 0;
  let shadowBrierSum = portfolio.shadowBrierSum ?? 0;
  let cusumState = {
    brierCusum: portfolio.brierCusum ?? 0,
    rollingBrierEma: portfolio.rollingBrierEma ?? 0.22,
    cusumLocked: Boolean(portfolio.cusumLocked),
    cusumLockTrips: portfolio.cusumLockTrips ?? 0,
  };
  const remainingShadows: ShadowTrade[] = [];

  for (const shadow of portfolio.shadowTrades ?? []) {
    const candles = marketBySymbol[shadow.symbol];
    if (!candles || candles.length === 0) {
      remainingShadows.push(shadow);
      continue;
    }
    const latestBar = candles[candles.length - 1];
    const openedDay = getSessionDateKey(shadow.openedAtTimestamp);
    const latestDay = getSessionDateKey(latestBar.timestamp);
    const crossedSession =
      openedDay !== 'session' && latestDay !== 'session' && openedDay !== latestDay;

    let evalBar: Candle | undefined = latestBar;
    let forceCrossSessionEod = false;
    if (crossedSession) {
      const sameDayBar = findLastRegularBarForSession(
        candles,
        openedDay,
        limits.enforceMarketHours
      );
      if (!sameDayBar || sameDayBar.timestamp === shadow.openedAtTimestamp) {
        // Never leak an overnight gap into intraday Meta/Perceptron weights
        continue;
      }
      evalBar = sameDayBar;
      forceCrossSessionEod = true;
    } else if (
      latestBar.timestamp === shadow.openedAtTimestamp ||
      latestBar.timestamp === shadow.lastEvaluatedTimestamp ||
      (limits.enforceMarketHours && !latestBar.isRegularHours)
    ) {
      remainingShadows.push(shadow);
      continue;
    }

    const outcome = evaluateShadowCloseOnBar(
      shadow,
      evalBar,
      config,
      limits,
      forceCrossSessionEod
    );

    if (outcome.closed) {
      const label: 0 | 1 = outcome.virtualPnlPct > 0 ? 1 : 0;
      const brierInc = (shadow.predictedProb - label) ** 2;
      shadowEvaluated += 1;
      if (label === 1) shadowFalseNegatives += 1;
      shadowBrierSum += brierInc;

      const dedupScale = 0.25 / Math.max(1, shadow.maxOverlap);
      cusumState = updateBrierCusumState(
        cusumState,
        brierInc,
        portfolio.metaTotalEvaluated + shadowEvaluated,
        dedupScale
      );

      const metaTrainLabel: 0 | 1 =
        outcome.virtualPnlPct > META_LABEL_WIN_THRESHOLD_PCT ? 1 : 0;
      const virtualRealized = outcome.virtualPnlPct * 20000;
      if (config.useMetaLabeling) {
        metaWeights = adaptMetaWeights(
          metaWeights,
          shadow.entryFeatures,
          metaTrainLabel,
          Math.max(0.05, config.learningRate),
          virtualRealized,
          dedupScale * (cusumState.cusumLocked ? 0.5 : 1),
          config.id,
          20000
        );
      }
      if (!cusumState.cusumLocked) {
        weights = adaptPerceptronWeights(
          weights,
          shadow.entryFeatures,
          virtualRealized,
          config.learningRate,
          dedupScale,
          config.id,
          20000
        );
      }
      shadowUpdates += 1;
    } else {
      remainingShadows.push({
        ...shadow,
        barsHeld: outcome.nextHeld,
        lastEvaluatedTimestamp: evalBar.timestamp,
      });
    }
  }

  for (const item of evaluated) {
    const pos = getOrInitPosition(portfolio, item.symbol, item.candles);
    if (pos.quantity > 0) continue;
    const latestBar = item.candles[item.candles.length - 1];
    if (!latestBar.isRegularHours) continue;
    if (limits.flattenBeforeClose && isPreCloseFlattenWindow(latestBar)) continue;

    const isMetaVeto = item.decision.metaVetoed === true;
    const buyProb = item.decision.buyProb ?? item.decision.confidence;
    const isNearMiss =
      !isMetaVeto &&
      !item.decision.czarVetoed &&
      item.decision.czarAttribution?.blockedStage !== 'OPEN_STABILIZATION' &&
      item.decision.action === 'HOLD' &&
      buyProb >= 0.5;

    if (!isMetaVeto && !isNearMiss) continue;

    const alreadyTracked = remainingShadows.some(
      (s) => s.symbol === item.symbol && s.openedAtTimestamp === latestBar.timestamp
    );
    if (alreadyTracked) continue;

    const sameSymbolOpen = remainingShadows.filter((s) => s.symbol === item.symbol);
    const concurrentOverlap = sameSymbolOpen.length + 1;
    for (let i = 0; i < remainingShadows.length; i++) {
      if (remainingShadows[i].symbol === item.symbol) {
        remainingShadows[i] = {
          ...remainingShadows[i],
          maxOverlap: Math.max(remainingShadows[i].maxOverlap, concurrentOverlap),
        };
      }
    }

    const guards = computeAtrScaledRiskGuards(latestBar, config);
    const { effectiveMaxBars } = computeDynamicVerticalBarrier(latestBar, config.maxHoldingBars);
    const entryBreadth = computeMarketBreadth(marketBySymbol, item.symbol);
    remainingShadows.push({
      id: `shadow-${config.id}-${item.symbol}-${latestBar.timestamp}-${shadowEvaluated + remainingShadows.length + 1}`,
      symbol: item.symbol,
      source: isMetaVeto ? 'META_VETO' : 'CONFIDENCE_GATE',
      openedAtTimestamp: latestBar.timestamp,
      openedAtIndex: latestBar.index,
      barsHeld: 0,
      entryPrice: Number((latestBar.close * (1 + 2.5 / 10000)).toFixed(4)),
      stopLossPct: guards.stopLossPct,
      takeProfitPct: guards.takeProfitPct,
      maxHoldingBars: Math.max(4, effectiveMaxBars),
      predictedProb: item.decision.metaPassProb ?? buyProb,
      maxOverlap: concurrentOverlap,
      entryFeatures: extractModelFeatures(
        item.candles,
        entryBreadth,
        buyProb,
        item.decision.metaPassProb,
        item.decision.quantSignal,
        {
          strategyId: config.id,
          useAdxRegimeGate: config.useAdxRegimeGate,
          useLiveQuantSignals: config.useLiveQuantSignals,
        }
      ),
    });
  }

  return {
    ...portfolio,
    weights,
    metaWeights,
    ...cusumState,
    shadowTrades: remainingShadows.slice(-60),
    shadowUpdates,
    shadowEvaluated,
    shadowFalseNegatives,
    shadowBrierSum: Number(shadowBrierSum.toFixed(6)),
  };
}

/**
 * Strictly passive intervention-attribution counterfactual tracker.
 * Logs every entry candidate that clears either the pre-Czar or post-Czar threshold (plus any
 * Czar/Meta/EV-vetoed candidate) and tracks virtual Triple-Barrier outcomes through exit without
 * touching strategy weights, meta-weights, CUSUM, sizing, or fills.
 */
function advanceAndRecordCzarAttribution(
  portfolio: PortfolioState,
  marketBySymbol: Record<SymbolId, Candle[]>,
  config: StrategyConfig,
  evaluated: Array<{
    symbol: SymbolId;
    candles: Candle[];
    decision: ModelDecision;
    breadth?: ReturnType<typeof computeMarketBreadth>;
  }>,
  limits: RiskLimits,
  benchmarkBarsBySymbol?: Record<SymbolId, ReadonlyArray<RawCandle>>,
  maxResolvedRecords = 240,
  resolvedSink?: CzarAttributionRecord[]
): {
  attributionLog: CzarAttributionRecord[];
  competingRisksState: CompetingRisksShadowState;
} {
  const updated: CzarAttributionRecord[] = [];
  const seenKeys = new Set<string>();
  let nextCrState: CompetingRisksShadowState =
    portfolio.competingRisksState ?? createInitialCompetingRisksState();

  for (const rec of portfolio.attributionLog ?? []) {
    if (rec.status === 'RESOLVED') {
      if (resolvedSink) {
        resolvedSink.push(rec);
      } else {
        seenKeys.add(`${rec.symbol}|${rec.openedAtTimestamp}`);
        updated.push(rec);
      }
      continue;
    }
    const candles = marketBySymbol[rec.symbol];
    if (!candles || candles.length === 0) {
      seenKeys.add(`${rec.symbol}|${rec.openedAtTimestamp}`);
      updated.push(rec);
      continue;
    }
    const latestBar = candles[candles.length - 1];
    const openedDay = getSessionDateKey(rec.openedAtTimestamp);
    const latestDay = getSessionDateKey(latestBar.timestamp);
    const crossedSession =
      openedDay !== 'session' && latestDay !== 'session' && openedDay !== latestDay;

    if (crossedSession) {
      const sameDayBar = findLastRegularBarForSession(
        candles,
        openedDay,
        limits.enforceMarketHours
      );
      let resolvedItem: CzarAttributionRecord;
      if (sameDayBar && sameDayBar.timestamp !== rec.openedAtTimestamp) {
        const res = evaluateAttributionOnBar(rec, sameDayBar, config, limits, true);
        resolvedItem = res.resolvedRecord!;
      } else {
        resolvedItem = {
          ...rec,
          status: 'RESOLVED',
          barsHeld: Math.max(1, rec.barsHeld),
          exitTimestamp: rec.lastEvaluatedTimestamp ?? rec.openedAtTimestamp,
          exitPrice: Number(rec.entryPrice.toFixed(4)),
          exitReason: 'EOD',
          virtualNetPnlPct: 0,
          outcomeLabel: 0,
        };
      }
      nextCrState = updateCompetingRisksShadowState(nextCrState, resolvedItem, config.id);
      if (resolvedSink) {
        resolvedSink.push(resolvedItem);
      } else {
        seenKeys.add(`${rec.symbol}|${rec.openedAtTimestamp}`);
        updated.push(resolvedItem);
      }
      continue;
    }

    if (
      latestBar.timestamp === rec.openedAtTimestamp ||
      latestBar.timestamp === rec.lastEvaluatedTimestamp ||
      (limits.enforceMarketHours && !latestBar.isRegularHours)
    ) {
      seenKeys.add(`${rec.symbol}|${rec.openedAtTimestamp}`);
      updated.push(rec);
      continue;
    }

    const evalRes = evaluateAttributionOnBar(rec, latestBar, config, limits, false);
    if (evalRes.resolved && evalRes.resolvedRecord) {
      nextCrState = updateCompetingRisksShadowState(nextCrState, evalRes.resolvedRecord, config.id);
      if (resolvedSink) {
        resolvedSink.push(evalRes.resolvedRecord);
      } else {
        seenKeys.add(`${rec.symbol}|${rec.openedAtTimestamp}`);
        updated.push(evalRes.resolvedRecord);
      }
    } else {
      seenKeys.add(`${rec.symbol}|${rec.openedAtTimestamp}`);
      updated.push({
        ...rec,
        barsHeld: evalRes.nextHeld,
        lastEvaluatedTimestamp: latestBar.timestamp,
      });
    }
  }

  for (const item of evaluated) {
    const pos = getOrInitPosition(portfolio, item.symbol, item.candles);
    if (pos.quantity > 0) continue;
    const latestBar = item.candles[item.candles.length - 1];
    if (!latestBar.isRegularHours) continue;
    if (limits.flattenBeforeClose && isPreCloseFlattenWindow(latestBar)) continue;

    const attr = item.decision.czarAttribution;
    if (!attr) continue;
    const interesting =
      item.decision.action === 'BUY' ||
      attr.admissionEffect === 'admitted-by-czar' ||
      attr.admissionEffect === 'rejected-by-czar-score' ||
      attr.blockedStage === 'CZAR_HARD_VETO' ||
      attr.blockedStage === 'LIQUIDITY_CHOP_GUARD' ||
      attr.blockedStage === 'META_LABELER' ||
      attr.blockedStage === 'EV_GATE' ||
      attr.preCzarBuyProb >= attr.preCzarGate;
    if (!interesting) continue;

    const entryKey = `${item.symbol}|${latestBar.timestamp}`;
    if (seenKeys.has(entryKey)) continue;
    seenKeys.add(entryKey);

    const guards = computeAtrScaledRiskGuards(latestBar, config);
    const { effectiveMaxBars } = computeDynamicVerticalBarrier(latestBar, config.maxHoldingBars);
    const priceImpact = computeCausalPriceImpactAt(item.candles, item.candles.length - 1);
    const sectorObs = computeCausalSectorResiduals(
      item.symbol,
      item.candles,
      marketBySymbol,
      benchmarkBarsBySymbol
    );
    const breadthObs = item.breadth ?? computeMarketBreadth(marketBySymbol, item.symbol);

    const breadthTotal = breadthObs.advancingCount + breadthObs.decliningCount;
    const breadthUpRatio =
      breadthTotal > 0 ? breadthObs.advancingCount / breadthTotal : 0.5;

    const estSharesForCr = Math.floor(
      (100000 * config.maxPositionPct * guards.sizeScale) / Math.max(0.01, latestBar.close)
    );
    const estPartForCr = latestBar.volume > 0 ? estSharesForCr / latestBar.volume : 0;
    const estRoundTripCostBps =
      2 * config.feeBps + 2 * Math.min(25, 1.0 + Math.sqrt(Math.max(0, estPartForCr)) * 35);
    const competingRisksShadow = evaluateCompetingRisksShadow({
      candle: latestBar,
      config,
      guards,
      effectiveMaxBars: Math.max(4, effectiveMaxBars),
      postCzarBuyProb: attr.postCzarBuyProb,
      metaPassProb: item.decision.metaPassProb,
      roundTripCostBps: estRoundTripCostBps,
      flattenBeforeClose: limits.flattenBeforeClose,
      quantSignal: item.decision.quantSignal,
      state: nextCrState,
    });

    updated.push({
      id: `attr-${config.id}-${item.symbol}-${latestBar.timestamp}`,
      strategyId: config.id,
      symbol: item.symbol,
      openedAtTimestamp: latestBar.timestamp,
      openedAtIndex: latestBar.index,
      status: 'OPEN',
      finalAction: item.decision.action,
      blockedStage: attr.blockedStage,
      admissionEffect: attr.admissionEffect,
      preCzarBuyProb: attr.preCzarBuyProb,
      postCzarBuyProb: attr.postCzarBuyProb,
      buyProbDelta: attr.buyProbDelta,
      preCzarGate: attr.preCzarGate,
      postCzarGate: attr.postCzarGate,
      gateShift: attr.gateShift,
      czarScoreDelta: attr.scoreDelta,
      czarSizeScale: attr.sizeScale,
      metaPassProb: item.decision.metaPassProb,
      metaUncensoredProb: item.decision.metaUncensoredProb,
      metaSessionCensoring: item.decision.metaSessionCensoring,
      czarVetoOnlyAction: item.decision.czarVetoed ? 'HOLD' : 'PASS',
      netEvBps: item.decision.netEvBps,
      kellyScale: item.decision.kellyScale,
      czarFactor: latestBar.czarFactor,
      czarYield: latestBar.czarYield,
      czarElasticEnergy: latestBar.czarElasticEnergy,
      czarFracturePower: latestBar.czarFracturePower,
      czarLiquidityFriction: latestBar.czarLiquidityFriction,
      czarLiquidityRegime: latestBar.czarLiquidityRegime,
      czarElasticState: latestBar.czarElasticState,
      czarVolZ: latestBar.czarVolZ,
      czarTrendDelta: latestBar.czarTrendDelta,
      czarRegimeScale: latestBar.czarRegimeScale,
      regime: latestBar.regime,
      atrPct20Norm: latestBar.atrPct20Norm,
      breadthSupport: Number(breadthUpRatio.toFixed(4)),
      volumeSource: latestBar.volumeSource,
      metaThreshold: config.metaThreshold,
      obsRangeImpactZ: priceImpact.obsRangeImpactZ,
      obsReturnImpactZ: priceImpact.obsReturnImpactZ,
      obsSectorBench: sectorObs.obsSectorBench,
      obsSectorRes4Bps: sectorObs.obsSectorRes4Bps,
      ...(item.decision.quantSignal
        ? {
            rleRaw: item.decision.quantSignal.rleRaw,
            rleZ: item.decision.quantSignal.rleZ,
            rleRankPct: item.decision.quantSignal.rleRankPct,
            rlePersistence: item.decision.quantSignal.rlePersistence,
            rleInfoRatio: item.decision.quantSignal.rleInfoRatio,
            laaScore: item.decision.quantSignal.laaScore,
            cisScore: item.decision.quantSignal.cisScore,
            vtpScore: item.decision.quantSignal.vtpScore,
            preQuantBuyProb: item.decision.preQuantBuyProb,
            postQuantBuyProb: item.decision.postQuantBuyProb,
            quantScoreDelta: item.decision.quantScoreDelta,
            quantSizeScale: item.decision.quantSizeScale,
            quantAdmissionEffect: item.decision.quantAdmissionEffect,
          }
        : {}),
      entryPrice: Number((latestBar.close * (1 + 2.5 / 10000)).toFixed(4)),
      stopLossPct: guards.stopLossPct,
      takeProfitPct: guards.takeProfitPct,
      maxHoldingBars: Math.max(4, effectiveMaxBars),
      barsHeld: 0,
      competingRisksShadow,
    });
  }

  const openRecs = updated.filter((r) => r.status === 'OPEN');
  const resolvedRecs = updated
    .filter((r) => r.status === 'RESOLVED')
    .slice(-Math.max(1, maxResolvedRecords));
  return {
    attributionLog: [...resolvedRecs, ...openRecs],
    competingRisksState: nextCrState,
  };
}

export function resolveEodOpenTelemetry(
  portfolio: PortfolioState,
  marketBySymbol: Record<SymbolId, Candle[]>,
  config: StrategyConfig,
  limits: RiskLimits = DEFAULT_RISK_LIMITS,
  maxResolvedRecords = 240,
  resolvedSink?: CzarAttributionRecord[]
): PortfolioState {
  const hasOpenAttr = (portfolio.attributionLog ?? []).some((r) => r.status === 'OPEN');
  const hasOpenShadow = (portfolio.shadowTrades?.length ?? 0) > 0;
  if (!hasOpenAttr && !hasOpenShadow) {
    return portfolio;
  }

  let weights = portfolio.weights;
  let metaWeights = portfolio.metaWeights;
  let shadowUpdates = portfolio.shadowUpdates ?? 0;
  let shadowEvaluated = portfolio.shadowEvaluated ?? 0;
  let shadowFalseNegatives = portfolio.shadowFalseNegatives ?? 0;
  let shadowBrierSum = portfolio.shadowBrierSum ?? 0;
  let cusumState = {
    brierCusum: portfolio.brierCusum ?? 0,
    rollingBrierEma: portfolio.rollingBrierEma ?? 0.22,
    cusumLocked: Boolean(portfolio.cusumLocked),
    cusumLockTrips: portfolio.cusumLockTrips ?? 0,
  };
  const remainingShadows: ShadowTrade[] = [];

  for (const shadow of portfolio.shadowTrades ?? []) {
    const candles = marketBySymbol[shadow.symbol];
    if (!candles || candles.length === 0) {
      remainingShadows.push(shadow);
      continue;
    }
    const openedDay = getSessionDateKey(shadow.openedAtTimestamp);
    const latestRaw = candles[candles.length - 1];
    const sameDayBar =
      openedDay !== 'session'
        ? findLastRegularBarForSession(candles, openedDay, limits.enforceMarketHours)
        : undefined;
    const settleBar =
      sameDayBar ??
      (!limits.enforceMarketHours || latestRaw.isRegularHours
        ? latestRaw
        : [...candles].reverse().find((c) => c.isRegularHours));

    if (!settleBar) {
      remainingShadows.push(shadow);
      continue;
    }

    const settleDay = getSessionDateKey(settleBar.timestamp);
    if (openedDay !== 'session' && settleDay !== 'session' && openedDay !== settleDay) {
      // Stale cross-session shadow without a matching prior-day settle bar: drop without gap leak
      continue;
    }

    const outcome = evaluateShadowCloseOnBar(shadow, settleBar, config, limits, true);
    const label: 0 | 1 = outcome.virtualPnlPct > 0 ? 1 : 0;
    const brierInc = (shadow.predictedProb - label) ** 2;
    shadowEvaluated += 1;
    if (label === 1) shadowFalseNegatives += 1;
    shadowBrierSum += brierInc;

    const dedupScale = 0.25 / Math.max(1, shadow.maxOverlap);
    cusumState = updateBrierCusumState(
      cusumState,
      brierInc,
      portfolio.metaTotalEvaluated + shadowEvaluated,
      dedupScale
    );

    const metaTrainLabel: 0 | 1 =
      outcome.virtualPnlPct > META_LABEL_WIN_THRESHOLD_PCT ? 1 : 0;
    const virtualRealized = outcome.virtualPnlPct * 20000;
    if (config.useMetaLabeling) {
      metaWeights = adaptMetaWeights(
        metaWeights,
        shadow.entryFeatures,
        metaTrainLabel,
        Math.max(0.05, config.learningRate),
        virtualRealized,
        dedupScale * (cusumState.cusumLocked ? 0.5 : 1),
        config.id,
        20000
      );
    }
    if (!cusumState.cusumLocked) {
      weights = adaptPerceptronWeights(
        weights,
        shadow.entryFeatures,
        virtualRealized,
        config.learningRate,
        dedupScale,
        config.id,
        20000
      );
    }
    shadowUpdates += 1;
  }

  const nextAttrLog: CzarAttributionRecord[] = [];
  let nextCrState = portfolio.competingRisksState ?? createInitialCompetingRisksState();
  for (const rec of portfolio.attributionLog ?? []) {
    if (rec.status === 'RESOLVED') {
      if (resolvedSink) {
        resolvedSink.push(rec);
      } else {
        nextAttrLog.push(rec);
      }
      continue;
    }

    const candles = marketBySymbol[rec.symbol];
    if (!candles || candles.length === 0) {
      nextAttrLog.push(rec);
      continue;
    }

    const openedDay = getSessionDateKey(rec.openedAtTimestamp);
    const latestRaw = candles[candles.length - 1];
    const sameDayBar =
      openedDay !== 'session'
        ? findLastRegularBarForSession(candles, openedDay, limits.enforceMarketHours)
        : undefined;
    const settleBar =
      sameDayBar ??
      (!limits.enforceMarketHours || latestRaw.isRegularHours
        ? latestRaw
        : [...candles].reverse().find((c) => c.isRegularHours));

    if (!settleBar) {
      nextAttrLog.push(rec);
      continue;
    }

    const settleDay = getSessionDateKey(settleBar.timestamp);
    let resolvedItem: CzarAttributionRecord;
    if (openedDay !== 'session' && settleDay !== 'session' && openedDay !== settleDay) {
      resolvedItem = {
        ...rec,
        status: 'RESOLVED',
        barsHeld: Math.max(1, rec.barsHeld),
        exitTimestamp: rec.lastEvaluatedTimestamp ?? rec.openedAtTimestamp,
        exitPrice: Number(rec.entryPrice.toFixed(4)),
        exitReason: 'EOD',
        virtualNetPnlPct: 0,
        outcomeLabel: 0,
      };
    } else {
      const res = evaluateAttributionOnBar(rec, settleBar, config, limits, true);
      resolvedItem = res.resolvedRecord!;
    }

    nextCrState = updateCompetingRisksShadowState(nextCrState, resolvedItem, config.id);
    if (resolvedSink) {
      resolvedSink.push(resolvedItem);
    } else {
      nextAttrLog.push(resolvedItem);
    }
  }

  const openRecs = nextAttrLog.filter((r) => r.status === 'OPEN');
  const resolvedRecs = nextAttrLog
    .filter((r) => r.status === 'RESOLVED')
    .slice(-Math.max(1, maxResolvedRecords));

  return {
    ...portfolio,
    weights,
    metaWeights,
    ...cusumState,
    shadowTrades: remainingShadows.slice(-60),
    shadowUpdates,
    shadowEvaluated,
    shadowFalseNegatives,
    shadowBrierSum: Number(shadowBrierSum.toFixed(6)),
    attributionLog: [...resolvedRecs, ...openRecs],
    competingRisksState: nextCrState,
  };
}

export function flattenPortfolioPositions(
  portfolio: PortfolioState,
  marketBySymbol: Record<SymbolId, Candle[]>,
  config: StrategyConfig,
  limits: RiskLimits = DEFAULT_RISK_LIMITS,
  reason = 'Emergency position reduction: flattening all open long exposure.',
  benchmarkBarsBySymbol?: Record<SymbolId, ReadonlyArray<RawCandle>>,
  quantSignalsBySymbol?: Record<SymbolId, QuantSignalSnapshot>
): PortfolioState {
  let nextPortfolio = portfolio;
  for (const sym of Object.keys(nextPortfolio.positions)) {
    const pos = nextPortfolio.positions[sym];
    const candles = marketBySymbol[sym];
    if (pos && pos.quantity > 0 && candles && candles.length > 0) {
      nextPortfolio = executeOrder(
        nextPortfolio,
        sym,
        'SELL',
        candles,
        marketBySymbol,
        config,
        'AI',
        0.99,
        reason,
        limits,
        {
          forceExit: true,
          benchmarkBarsBySymbol,
          quantSignal: quantSignalsBySymbol?.[sym],
        }
      );
    }
  }
  return nextPortfolio;
}

export function stepAISignals(
  portfolio: PortfolioState,
  marketBySymbol: Record<SymbolId, Candle[]>,
  config: StrategyConfig,
  autoExecute: boolean,
  limits: RiskLimits = DEFAULT_RISK_LIMITS,
  options?: {
    entriesEnabled?: boolean;
    recordAttributionLog?: boolean;
    maxResolvedAttributionRecords?: number;
    attributionResolvedSink?: CzarAttributionRecord[];
    allocatorSizeScale?: number;
    macroExposureScale?: number;
    spectralSummary?: SpectralControlSummary | null;
    resolveSpectralSummary?: () => SpectralControlSummary | null;
    quantSignalsBySymbol?: Record<SymbolId, QuantSignalSnapshot>;
    deskExposures?: {
      totalInvestedRatio: number;
      symbolStackRatio: Record<SymbolId, number>;
    };
    /** Strictly passive read-only benchmark ETF bars attached only to recorded TradeFills. */
    benchmarkBarsBySymbol?: Record<SymbolId, ReadonlyArray<RawCandle>>;
  }
): { portfolio: PortfolioState; decisions: Record<SymbolId, ModelDecision> } {
  const entriesEnabled = options?.entriesEnabled !== false;
  let nextPortfolio = portfolio;
  const decisions = {} as Record<SymbolId, ModelDecision>;

  const activeSymbols = resolveActiveMarketSymbols(marketBySymbol).filter(
    (sym) => (marketBySymbol[sym]?.length ?? 0) > 0
  );

  const resolvedQuantBySymbol =
    options?.quantSignalsBySymbol !== undefined
      ? options.quantSignalsBySymbol
      : activeSymbols.length >= 2
        ? computeCrossSectionalQuantSignals(marketBySymbol, {
            skipHorizonValidation: true,
          }).symbols
        : undefined;

  // Ensure new universe additions have initialized position slots AND causally refresh
  // open positions to the current bar's close before evaluating exits (matches WFO parity).
  let positionsChanged = false;
  const syncedPositions = { ...nextPortfolio.positions };
  for (const sym of activeSymbols) {
    const series = marketBySymbol[sym];
    const latestPx = series[series.length - 1].close;
    const existing = syncedPositions[sym];
    if (!existing) {
      syncedPositions[sym] = getOrInitPosition(nextPortfolio, sym, series);
      positionsChanged = true;
    } else if (existing.quantity > 0 && existing.avgEntryPrice > 0) {
      const nextHigh = Math.max(
        existing.highWaterPrice && existing.highWaterPrice > 0
          ? existing.highWaterPrice
          : existing.avgEntryPrice,
        latestPx
      );
      const nextUnrealized = (latestPx - existing.avgEntryPrice) * existing.quantity;
      const nextUnrealizedPct = (latestPx - existing.avgEntryPrice) / existing.avgEntryPrice;
      if (
        existing.marketPrice !== latestPx ||
        existing.highWaterPrice !== nextHigh ||
        existing.unrealizedPnl !== nextUnrealized ||
        existing.unrealizedPnlPct !== nextUnrealizedPct
      ) {
        syncedPositions[sym] = {
          ...existing,
          marketPrice: latestPx,
          highWaterPrice: nextHigh,
          unrealizedPnl: nextUnrealized,
          unrealizedPnlPct: nextUnrealizedPct,
        };
        positionsChanged = true;
      }
    }
  }
  if (positionsChanged) {
    nextPortfolio = { ...nextPortfolio, positions: syncedPositions };
  }

  // Phase 1: Evaluate all symbols cross-sectionally before allocating capital
  const currentEquity = computeTotalEquity(nextPortfolio, marketBySymbol);
  const refBar = activeSymbols.length > 0 ? marketBySymbol[activeSymbols[0]].slice(-1)[0] : undefined;
  const currentDayKey = getSessionDateKey(refBar?.timestamp);
  if (
    refBar &&
    (!nextPortfolio.sessionDateKey || nextPortfolio.sessionDateKey !== currentDayKey || !nextPortfolio.sessionStartEquity)
  ) {
    nextPortfolio = {
      ...nextPortfolio,
      sessionDateKey: currentDayKey,
      sessionStartEquity: Number(currentEquity.toFixed(2)),
    };
  }
  const evaluated = activeSymbols.map((sym) => {
    const candles = marketBySymbol[sym];
    const latestBar = candles[candles.length - 1];
    const pos = getOrInitPosition(nextPortfolio, sym, candles);
    const breadth = computeMarketBreadth(marketBySymbol, sym);
    const barsHeld = computeBarsHeld(candles, pos);
    let decision = evaluateModel(
      sym,
      candles,
      config,
      nextPortfolio.weights,
      pos.quantity > 0,
      pos.unrealizedPnlPct,
      breadth,
      {
        metaWeights: nextPortfolio.metaWeights,
        barsHeld,
        highWaterPrice: pos.highWaterPrice ?? pos.avgEntryPrice,
        avgEntryPrice: pos.avgEntryPrice,
        cusumLocked: nextPortfolio.cusumLocked,
        flattenBeforeClose: limits.flattenBeforeClose,
        enforceMarketHours: limits.enforceMarketHours,
        assumedEquity: currentEquity,
        quantSignal: resolvedQuantBySymbol?.[sym],
        calibration: {
          winRate: nextPortfolio.emaWinRate,
          avgWinPct: nextPortfolio.emaAvgWinPct,
          avgLossPct: nextPortfolio.emaAvgLossPct,
          sampleCount: nextPortfolio.resolvedOutcomeCount,
        },
      }
    );

    if (limits.flattenBeforeClose && pos.quantity > 0 && isPreCloseFlattenWindow(latestBar)) {
      decision = {
        symbol: sym,
        candleIndex: latestBar.index,
        timestamp: latestBar.timestamp,
        action: 'SELL',
        confidence: 0.98,
        score: -3.0,
        rationale: `Pre-close flatten guard triggered at ${latestBar.timestamp} ET to avoid overnight gap exposure.`,
        contributions: [
          { label: 'Pre-Close Flatten', rawValue: latestBar.timestamp, contribution: -3.0 },
        ],
      };
    }

    decisions[sym] = decision;
    return { symbol: sym, candles, decision, breadth };
  });

  nextPortfolio = advanceAndRecordShadowTrades(
    nextPortfolio,
    marketBySymbol,
    config,
    entriesEnabled ? evaluated : [],
    limits
  );
  if (options?.recordAttributionLog !== false) {
    const nextAttr = advanceAndRecordCzarAttribution(
      nextPortfolio,
      marketBySymbol,
      config,
      entriesEnabled ? evaluated : [],
      limits,
      options?.benchmarkBarsBySymbol,
      options?.maxResolvedAttributionRecords,
      options?.attributionResolvedSink
    );
    nextPortfolio = {
      ...nextPortfolio,
      attributionLog: nextAttr.attributionLog,
      competingRisksState: nextAttr.competingRisksState,
    };
  }

  if (autoExecute) {
    // Phase 2: Execute all protective/signal SELL exits first to free cash & cross-sleeve headroom
    for (const item of evaluated) {
      if (item.decision.action === 'SELL') {
        const beforeTrades = nextPortfolio.trades.length;
        const sellContext =
          options?.benchmarkBarsBySymbol ||
          item.decision.executionPriceOverride !== undefined ||
          resolvedQuantBySymbol?.[item.symbol]
            ? {
                ...(options?.benchmarkBarsBySymbol
                  ? { benchmarkBarsBySymbol: options.benchmarkBarsBySymbol }
                  : {}),
                ...(item.decision.executionPriceOverride !== undefined
                  ? { executionPriceOverride: item.decision.executionPriceOverride }
                  : {}),
                ...(resolvedQuantBySymbol?.[item.symbol]
                  ? { quantSignal: resolvedQuantBySymbol[item.symbol] }
                  : {}),
              }
            : undefined;
        nextPortfolio = executeOrder(
          nextPortfolio,
          item.symbol,
          'SELL',
          item.candles,
          marketBySymbol,
          config,
          'AI',
          item.decision.confidence,
          item.decision.rationale,
          limits,
          sellContext
        );
        if (options?.deskExposures && nextPortfolio.trades.length > beforeTrades) {
          const fill = nextPortfolio.trades[0];
          const eq = Math.max(1, computeTotalEquity(nextPortfolio, marketBySymbol));
          const freedWeight = (fill.quantity * fill.price) / eq;
          options.deskExposures.totalInvestedRatio = Math.max(
            0,
            options.deskExposures.totalInvestedRatio - freedWeight
          );
          options.deskExposures.symbolStackRatio[item.symbol] = Math.max(
            0,
            (options.deskExposures.symbolStackRatio[item.symbol] ?? 0) - freedWeight
          );
        }
      }
    }

    // Phase 3: Rank BUY candidates cross-sectionally by highest conviction & score (eliminates NVDA-first bias)
    // Shadow-only sleeves keep shadow labeling & attribution active above, but never open live BUY positions.
    const isShadowOnlyLane = config.sleeveMode === 'shadow-only';
    if (entriesEnabled && !isShadowOnlyLane) {
      const cooldownSkippedSymbols = new Set<SymbolId>();
      const riskRejectedSymbols = new Set<SymbolId>();
      const buyCandidates = evaluated
        .filter((item) => {
          if (item.decision.action !== 'BUY') return false;
          const latestBar = item.candles[item.candles.length - 1];
          const cooldownTs = nextPortfolio.cooldownTriggeredAtTimestampBySymbol?.[item.symbol];
          let passedCooldown = true;
          if (cooldownTs) {
            let triggeredPos = -1;
            for (let k = item.candles.length - 1; k >= 0; k--) {
              if (item.candles[k].timestamp === cooldownTs) {
                triggeredPos = k;
                break;
              }
            }
            if (triggeredPos >= 0) {
              passedCooldown = (item.candles.length - 1) - triggeredPos > 3;
            }
          } else {
            const cooldownUntil = nextPortfolio.cooldownUntilIndexBySymbol?.[item.symbol] ?? -1;
            passedCooldown = latestBar.index > cooldownUntil;
          }
          if (!passedCooldown) {
            cooldownSkippedSymbols.add(item.symbol);
          }
          return passedCooldown;
        })
        .sort((a, b) => {
          const rankProb = (item: (typeof evaluated)[number]) =>
            config.id === 'regime-ensemble'
              ? item.decision.confidence
              : computeSoftConvictionRank(item.decision.confidence);
          const hawkesPenalty = (item: (typeof evaluated)[number]) => {
            if (config.id !== 'neural-perceptron') return 0;
            const latestBar = item.candles[item.candles.length - 1];
            const exc = computeHawkesEntryExcitation(nextPortfolio.trades, item.symbol, latestBar.index);
            return exc >= 1.1 ? -0.05 : 0;
          };
          const liquidityQualityNudge = (item: (typeof evaluated)[number]) => {
            const bar = item.candles[item.candles.length - 1];
            let adj = 0;
            if (bar.czarLiquidityRegime === 'fragile-vacuum') adj -= 0.025;
            else if (bar.czarLiquidityRegime === 'participation') adj += 0.015;
            if ((bar.czarFactor ?? 0) > 0.5 && (bar.czarFracturePower ?? 0) >= 0.2) adj -= 0.015;
            return adj;
          };
          const scoreA =
            rankProb(a) +
            (config.useLiveQuantSignals !== false ? (a.decision.quantSignal?.quantConvictionNudge ?? 0) : 0) +
            hawkesPenalty(a) +
            liquidityQualityNudge(a);
          const scoreB =
            rankProb(b) +
            (config.useLiveQuantSignals !== false ? (b.decision.quantSignal?.quantConvictionNudge ?? 0) : 0) +
            hawkesPenalty(b) +
            liquidityQualityNudge(b);
          const confDiff = scoreB - scoreA;
          return Math.abs(confDiff) > 1e-6 ? confDiff : b.decision.score - a.decision.score;
        });

      const spectralSummaryForBuys =
        buyCandidates.length > 0 && limits.enableSpectralControl !== false
          ? options?.spectralSummary !== undefined
            ? options.spectralSummary
            : options?.resolveSpectralSummary
              ? options.resolveSpectralSummary()
              : computeSpectralControlSummary(marketBySymbol, { lookbackBars: 120 })
          : null;

      for (const item of buyCandidates) {
        const beforeTrades = nextPortfolio.trades.length;
        const eqForSpec = Math.max(1, computeTotalEquity(nextPortfolio, marketBySymbol));
        const spectralAdj = spectralSummaryForBuys
          ? computeSpectralOrderAdjustments(
              spectralSummaryForBuys,
              nextPortfolio.positions,
              eqForSpec,
              item.symbol,
              marketBySymbol
            )
          : null;
        nextPortfolio = executeOrder(
          nextPortfolio,
          item.symbol,
          'BUY',
          item.candles,
          marketBySymbol,
          config,
          'AI',
          item.decision.confidence,
          item.decision.rationale,
          limits,
          {
            metaPassProb: item.decision.metaPassProb,
            buyProb: item.decision.buyProb,
            effectiveEntryThreshold: item.decision.effectiveEntryThreshold,
            preCzarBuyProb: item.decision.czarAttribution?.preCzarBuyProb,
            czarBuyProbDelta: item.decision.czarAttribution?.buyProbDelta,
            preCzarGate: item.decision.czarAttribution?.preCzarGate,
            czarAdmissionEffect: item.decision.czarAttribution?.admissionEffect,
            netEvBps: item.decision.netEvBps,
            kellyScale: item.decision.kellyScale,
            czarSizeScale: item.decision.czarSizeScale,
            czarMode: item.decision.czarAdvisory?.mode,
            czarAppliedDelta: item.decision.czarAdvisory?.applied
              ? item.decision.czarAdvisory.shadowScoreDelta
              : 0,
            allocatorSizeScale: options?.allocatorSizeScale,
            macroExposureScale: options?.macroExposureScale,
            spectralSizeScale: spectralAdj?.spectralSizeScale,
            spectralClusterId: spectralAdj?.clusterId,
            spectralClusterLabel: spectralAdj?.clusterLabel,
            spectralClusterOpenValue: spectralAdj?.clusterOpenValue,
            quantSignal: item.decision.quantSignal ?? resolvedQuantBySymbol?.[item.symbol],
            preQuantBuyProb: item.decision.preQuantBuyProb,
            postQuantBuyProb: item.decision.postQuantBuyProb,
            quantScoreDelta: item.decision.quantScoreDelta,
            quantSizeScale: item.decision.quantSizeScale,
            quantAdmissionEffect: item.decision.quantAdmissionEffect,
            benchmarkBarsBySymbol: options?.benchmarkBarsBySymbol,
            ...(options?.deskExposures
              ? {
                  deskAggregateInvestedRatio: options.deskExposures.totalInvestedRatio,
                  deskSymbolStackRatio: options.deskExposures.symbolStackRatio[item.symbol],
                }
              : {}),
          }
        );
        if (nextPortfolio.trades.length === beforeTrades) {
          riskRejectedSymbols.add(item.symbol);
        } else if (options?.deskExposures) {
          const fill = nextPortfolio.trades[0];
          const eq = Math.max(1, computeTotalEquity(nextPortfolio, marketBySymbol));
          const addedWeight = (fill.quantity * fill.price) / eq;
          options.deskExposures.totalInvestedRatio += addedWeight;
          options.deskExposures.symbolStackRatio[item.symbol] =
            (options.deskExposures.symbolStackRatio[item.symbol] ?? 0) + addedWeight;
        }
      }

      if (
        options?.recordAttributionLog !== false &&
        (cooldownSkippedSymbols.size > 0 || riskRejectedSymbols.size > 0) &&
        nextPortfolio.attributionLog &&
        nextPortfolio.attributionLog.length > 0
      ) {
        nextPortfolio = {
          ...nextPortfolio,
          attributionLog: nextPortfolio.attributionLog.map((rec) => {
            if (rec.status !== 'OPEN' || rec.finalAction !== 'BUY') return rec;
            const latestTs = marketBySymbol[rec.symbol]?.slice(-1)[0]?.timestamp;
            if (!latestTs || rec.openedAtTimestamp !== latestTs) return rec;
            if (cooldownSkippedSymbols.has(rec.symbol)) {
              return { ...rec, finalAction: 'HOLD', blockedStage: 'COOLDOWN_GUARD' };
            }
            if (riskRejectedSymbols.has(rec.symbol)) {
              return { ...rec, finalAction: 'HOLD', blockedStage: 'RISK_GATEWAY' };
            }
            return rec;
          }),
        };
      }
    }
  }

  return {
    portfolio: nextPortfolio,
    decisions,
  };
}

export function stepDeskSleeves(
  sleeves: Record<StrategyId, PortfolioState>,
  marketBySymbol: Record<SymbolId, Candle[]>,
  strategyConfigs: Record<StrategyId, StrategyConfig>,
  autoExecute: boolean,
  limits: RiskLimits = DEFAULT_RISK_LIMITS,
  options?: {
    entriesEnabled?: boolean;
    activeSymbol?: SymbolId;
    metaAllocator?: DeskMetaAllocatorState | null;
    macroExposureScale?: number;
    spectralSummary?: SpectralControlSummary | null;
    quantSignalsBySymbol?: Record<SymbolId, QuantSignalSnapshot>;
    maxResolvedAttributionRecords?: number;
    /** Strictly passive read-only benchmark ETF bars attached only to recorded TradeFills. */
    benchmarkBarsBySymbol?: Record<SymbolId, ReadonlyArray<RawCandle>>;
  }
): {
  sleeves: Record<StrategyId, PortfolioState>;
  decisionsByStrategy: Record<StrategyId, Record<SymbolId, ModelDecision>>;
  metaAllocator: DeskMetaAllocatorState;
  quantSignalsBySymbol?: Record<SymbolId, QuantSignalSnapshot>;
} {
  const recomputeDeskExposures = (
    currentSleeves: Record<StrategyId, PortfolioState>
  ): { totalInvestedRatio: number; symbolStackRatio: Record<SymbolId, number> } => {
    const nextExp = {
      totalInvestedRatio: 0,
      symbolStackRatio: {} as Record<SymbolId, number>,
    };
    for (const strat of STRATEGY_LIST) {
      if (strategyConfigs[strat.id]?.sleeveMode === 'shadow-only') continue;
      const pf = currentSleeves[strat.id];
      const eq = Math.max(1, computeTotalEquity(pf, marketBySymbol));
      nextExp.totalInvestedRatio += Math.max(0, eq - pf.cash) / eq;
      for (const [sym, pos] of Object.entries(pf.positions)) {
        if (!pos || pos.quantity <= 0) continue;
        const series = marketBySymbol[sym];
        const px = series && series.length > 0 ? series[series.length - 1].close : pos.marketPrice;
        nextExp.symbolStackRatio[sym] =
          (nextExp.symbolStackRatio[sym] ?? 0) + (pos.quantity * px) / eq;
      }
    }
    return nextExp;
  };

  let deskExposures = recomputeDeskExposures(sleeves);
  const preEquities = {} as Record<StrategyId, number>;
  for (const strat of STRATEGY_LIST) {
    // Capture prior-bar marked equity before bar t's closes/fills settle so allocator observes true MTM + trade returns
    preEquities[strat.id] = computePriorMarkedEquity(sleeves[strat.id], marketBySymbol);
  }

  const nextSleeves = { ...sleeves };
  const decisionsByStrategy = {} as Record<StrategyId, Record<SymbolId, ModelDecision>>;
  const fallbackSymbol = resolveActiveMarketSymbols(marketBySymbol)[0] ?? 'NVDA';
  const activeSymbol =
    options?.activeSymbol && (marketBySymbol[options.activeSymbol]?.length ?? 0) > 0
      ? options.activeSymbol
      : fallbackSymbol;

  const sharedSpectralSummary =
    options?.spectralSummary !== undefined
      ? options.spectralSummary
      : computeSpectralControlSummary(marketBySymbol, { lookbackBars: 120 });

  const sharedQuantSignals =
    options?.quantSignalsBySymbol !== undefined
      ? options.quantSignalsBySymbol
      : Object.keys(marketBySymbol).length >= 2
        ? computeCrossSectionalQuantSignals(marketBySymbol, {
            skipHorizonValidation: true,
          }).symbols
        : undefined;

  // Priority order determined causally by Regime-Conditioned Meta-Allocator weights under contention
  const priorityOrder = getRegimeSleevePriorityOrder(options?.metaAllocator);
  const liveSleeveCount = Math.max(
    1,
    STRATEGY_LIST.filter((s) => strategyConfigs[s.id]?.sleeveMode !== 'shadow-only').length
  );
  const postEquities = {} as Record<StrategyId, number>;

  for (const sid of priorityOrder) {
    const isShadowOnly = strategyConfigs[sid]?.sleeveMode === 'shadow-only';
    const allocWeight = options?.metaAllocator?.currentWeights?.[sid];
    const allocatorSizeScale = isShadowOnly
      ? 0
      : typeof allocWeight === 'number'
        ? Math.max(0.45, Math.min(1.25, allocWeight / (1 / liveSleeveCount)))
        : 1;
    const stepped = stepAISignals(
      sleeves[sid],
      marketBySymbol,
      strategyConfigs[sid],
      autoExecute,
      limits,
      {
        entriesEnabled: options?.entriesEnabled,
        deskExposures: isShadowOnly ? undefined : deskExposures,
        allocatorSizeScale,
        macroExposureScale: options?.macroExposureScale,
        spectralSummary: sharedSpectralSummary,
        quantSignalsBySymbol: sharedQuantSignals,
        maxResolvedAttributionRecords: options?.maxResolvedAttributionRecords,
        benchmarkBarsBySymbol: options?.benchmarkBarsBySymbol,
      }
    );
    nextSleeves[sid] = markToMarketAndRecord(stepped.portfolio, marketBySymbol, activeSymbol);
    postEquities[sid] = computeTotalEquity(nextSleeves[sid], marketBySymbol);
    decisionsByStrategy[sid] = stepped.decisions;
    // Update shared desk exposures before lower-priority live sleeves evaluate on the same bar
    if (!isShadowOnly) {
      deskExposures = recomputeDeskExposures(nextSleeves);
    }
  }

  const nextAllocator = stepMetaAllocator(
    options?.metaAllocator,
    preEquities,
    nextSleeves,
    postEquities,
    marketBySymbol,
    activeSymbol,
    {
      spectralSummary: sharedSpectralSummary,
      enableSpectralControl: limits.enableSpectralControl !== false,
      strategyConfigs,
    }
  );

  return {
    sleeves: nextSleeves,
    decisionsByStrategy,
    metaAllocator: nextAllocator,
    quantSignalsBySymbol: sharedQuantSignals,
  };
}

const BARS_PER_YEAR_15M = 252 * 26;
const RF_PER_BAR_15M = 0.045 / BARS_PER_YEAR_15M;

export function computePortfolioStats(portfolio: PortfolioState, totalEquity: number) {
  const closedTrades = portfolio.trades.filter((t) => t.realizedPnl !== null);
  const wins = closedTrades.filter((t) => (t.realizedPnl ?? 0) > 0);
  const losses = closedTrades.filter((t) => (t.realizedPnl ?? 0) < 0);

  const grossProfit = wins.reduce((s, t) => s + (t.realizedPnl ?? 0), 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + (t.realizedPnl ?? 0), 0));
  const winRatePct = closedTrades.length > 0 ? (wins.length / closedTrades.length) * 100 : 0;
  const hasZeroLosses = wins.length > 0 && losses.length === 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 3.5 : 0;

  const unrealizedPnl = Object.values(portfolio.positions).reduce(
    (s, pos) => s + (pos.quantity > 0 ? pos.unrealizedPnl : 0),
    0
  );

  const curve = portfolio.equityCurve;
  const returns: number[] = [];
  for (let i = 1; i < curve.length; i++) {
    const prev = curve[i - 1].equity;
    if (prev > 0) {
      returns.push((curve[i].equity - prev) / prev);
    }
  }

  const activeReturnBars = returns.filter((r) => Math.abs(r) > 1e-8).length;
  const sharpeSampleReady = returns.length >= 52 && activeReturnBars >= 16;

  let sharpeRatio = 0;
  let sortinoRatio = 0;
  if (sharpeSampleReady) {
    const excess = returns.map((r) => r - RF_PER_BAR_15M);
    const mean = excess.reduce((s, r) => s + r, 0) / excess.length;
    const variance =
      excess.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, excess.length - 1);
    const std = Math.max(Math.sqrt(variance), 0.00025);
    sharpeRatio = (mean / std) * Math.sqrt(BARS_PER_YEAR_15M);

    const downsideSq =
      excess.reduce((s, r) => s + (r < 0 ? r * r : 0), 0) / Math.max(1, excess.length - 1);
    const downsideDev = Math.max(Math.sqrt(downsideSq), 0.00025);
    sortinoRatio = (mean / downsideDev) * Math.sqrt(BARS_PER_YEAR_15M);
  }

  const totalReturnPct =
    ((totalEquity - portfolio.initialCapital) / portfolio.initialCapital) * 100;
  const calmarRatio =
    portfolio.maxDrawdownPct > 0.05
      ? totalReturnPct / portfolio.maxDrawdownPct
      : totalReturnPct > 0
        ? totalReturnPct
        : 0;

  const benchStart = curve[0]?.benchmarkEquity ?? portfolio.initialCapital;
  const benchEnd = curve[curve.length - 1]?.benchmarkEquity ?? portfolio.initialCapital;
  const benchmarkReturnPct =
    benchStart > 0 ? ((benchEnd - benchStart) / benchStart) * 100 : 0;
  const alphaPct = totalReturnPct - benchmarkReturnPct;

  return {
    totalReturnPct,
    benchmarkReturnPct,
    alphaPct,
    realizedPnl: portfolio.realizedPnl,
    unrealizedPnl,
    winRatePct,
    profitFactor,
    hasZeroLosses,
    sharpeRatio,
    sortinoRatio,
    sharpeSampleReady,
    sharpeSampleCount: returns.length,
    sharpeActiveBars: activeReturnBars,
    calmarRatio,
    closedCount: closedTrades.length,
  };
}

function calcSharpeFromSeries(series: number[]): number {
  if (series.length < 5) return 0;
  const returns: number[] = [];
  for (let i = 1; i < series.length; i++) {
    if (series[i - 1] > 0) {
      returns.push((series[i] - series[i - 1]) / series[i - 1] - RF_PER_BAR_15M);
    }
  }
  if (returns.length < 4) return 0;
  const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
  const std = Math.sqrt(
    returns.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, returns.length - 1)
  );
  return std > 1e-8 ? (mean / std) * Math.sqrt(BARS_PER_YEAR_15M) : 0;
}

export interface CustomDatasetMap {
  [key: string]: { rawCandles: RawCandle[]; fingerprint: string } | undefined;
}

interface SingleSymbolSimResult {
  horizonBars: number;
  inSampleReturnPct: number;
  outOfSampleReturnPct: number;
  benchmarkOosReturnPct: number;
  inSampleSharpe: number;
  outOfSampleSharpe: number;
  oosBars: number;
  oosActiveBars: number;
  oosSessionCount: number;
  totalSessionCount: number;
  oosGuardedSharpe: number | null;
  oosDailySharpe: number | null;
  oosSharpeSampleReady: boolean;
  oosDailySharpeSampleReady: boolean;
  validationStatus: ValidationStatus;
  maxDrawdownPct: number;
  winRatePct: number;
  profitFactor: number;
  tradeCount: number;
  finalEquity: number;
  validationFlags: string[];
}

function simulateSingleSymbolWalkForward(params: {
  symbol: string;
  candles: Candle[];
  strategy: StrategyConfig;
  initialCapital: number;
  inSamplePct: number;
  limits: RiskLimits;
  minSampleMargin: number;
  minTradesForSample: number;
  breadthAtBar?: (barIndex: number) => ReturnType<typeof computeMarketBreadthAtBar>;
}): SingleSymbolSimResult {
  const {
    symbol,
    candles,
    strategy,
    initialCapital,
    inSamplePct,
    limits,
    minSampleMargin,
    minTradesForSample,
    breadthAtBar,
  } = params;
  const warmup = 25;
  const effectiveBars = candles.length;
  if (effectiveBars <= warmup + 2) {
    return {
      horizonBars: effectiveBars,
      inSampleReturnPct: 0,
      outOfSampleReturnPct: 0,
      benchmarkOosReturnPct: 0,
      inSampleSharpe: 0,
      outOfSampleSharpe: 0,
      oosBars: 0,
      oosActiveBars: 0,
      oosSessionCount: 0,
      totalSessionCount: 0,
      oosGuardedSharpe: null,
      oosDailySharpe: null,
      oosSharpeSampleReady: false,
      oosDailySharpeSampleReady: false,
      validationStatus: 'ENGINEERING_CHECK' as const,
      maxDrawdownPct: 0,
      winRatePct: 0,
      profitFactor: 0,
      tradeCount: 0,
      finalEquity: initialCapital,
      validationFlags: ['Low Sample'],
    };
  }
  const availableBars = effectiveBars - warmup;
  const clampedMargin = Math.min(minSampleMargin, Math.max(2, Math.floor(availableBars / 2)));
  const minSplit = Math.min(effectiveBars - 2, warmup + clampedMargin);
  const maxSplit = Math.max(minSplit, effectiveBars - clampedMargin);
  const splitIndex = Math.max(
    minSplit,
    Math.min(maxSplit, Math.floor((effectiveBars * inSamplePct) / 100))
  );

  let cash = initialCapital;
  let shares = 0;
  let avgEntry = 0;
  let highWaterPrice = 0;
  let openedAtIndex = 0;
  let entryFeatures: EntryFeatureSnapshot | undefined;
  let peak = initialCapital;
  let maxDd = 0;
  let weights = getDefaultWeightsForStrategy(strategy.id);
  let metaWeights = getDefaultMetaWeightsForStrategy(strategy.id);
  let emaWinRate = 0.5;
  let emaAvgWinPct = strategy.takeProfitPct;
  let emaAvgLossPct = strategy.stopLossPct;
  let resolvedOutcomeCount = 0;
  let cusumState = {
    brierCusum: 0,
    rollingBrierEma: 0.22,
    cusumLocked: false,
    cusumLockTrips: 0,
  };
  let metaEvaluatedCount = 0;
  let cooldownUntilBar = -1;
  const closedPnls: number[] = [];
  const isEquitySeries: number[] = [];
  const oosEquitySeries: number[] = [];
  const oosTimestamps: string[] = [];
  const totalTimestamps: string[] = [];
  let oosStartEquity = initialCapital;
  const oosStartPrice = candles[splitIndex]?.close ?? candles[0].close;

  for (let i = warmup; i < effectiveBars; i++) {
    const slice = candles.slice(0, i + 1);
    const bar = candles[i];
    if (shares > 0) {
      highWaterPrice = Math.max(highWaterPrice, bar.close);
    }
    const unrealizedPct = shares > 0 && avgEntry > 0 ? (bar.close - avgEntry) / avgEntry : 0;
    const breadth = breadthAtBar ? breadthAtBar(i) : undefined;
    const barsHeld = shares > 0 ? Math.max(0, bar.index - openedAtIndex) : 0;
    const inOos = i >= splitIndex;
    if (i === splitIndex) {
      oosStartEquity = cash + shares * bar.close;
      // Isolate IS CUSUM lock & collapsed EV priors cleanly at OOS boundary while keeping learned weights frozen
      cusumState = {
        brierCusum: 0,
        rollingBrierEma: 0.22,
        cusumLocked: false,
        cusumLockTrips: 0,
      };
      emaWinRate = 0.5;
      emaAvgWinPct = strategy.takeProfitPct;
      emaAvgLossPct = strategy.stopLossPct;
      resolvedOutcomeCount = 0;
    }

    const currentEq = cash + shares * bar.close;
    let decision = evaluateModel(
      symbol,
      slice,
      strategy,
      weights,
      shares > 0,
      unrealizedPct,
      breadth,
      {
        metaWeights,
        barsHeld,
        highWaterPrice,
        avgEntryPrice: avgEntry,
        cusumLocked: cusumState.cusumLocked,
        flattenBeforeClose: limits.flattenBeforeClose,
        enforceMarketHours: limits.enforceMarketHours,
        assumedEquity: currentEq,
        calibration: {
          winRate: emaWinRate,
          avgWinPct: emaAvgWinPct,
          avgLossPct: emaAvgLossPct,
          sampleCount: resolvedOutcomeCount,
        },
      }
    );

    if (limits.flattenBeforeClose && shares > 0 && isPreCloseFlattenWindow(bar)) {
      decision = { ...decision, action: 'SELL' };
    }

    const blockedPreCloseEntry =
      limits.flattenBeforeClose &&
      bar.isRegularHours &&
      isPreCloseFlattenWindow(bar);

    if (
      bar.isRegularHours &&
      !blockedPreCloseEntry &&
      decision.action === 'BUY' &&
      shares === 0 &&
      bar.index > cooldownUntilBar
    ) {
      const guards = computeAtrScaledRiskGuards(bar, strategy);
      const metaSizeScale = strategy.useMetaLabeling
        ? Math.max(0.7, Math.min(1.1, 0.75 + 0.35 * Math.max(0, (decision.confidence - 0.5) * 2)))
        : 1;
      const kellyMult =
        typeof decision.kellyScale === 'number'
          ? Math.max(0.5, Math.min(1.15, decision.kellyScale))
          : 1;
      const czarMult =
        typeof decision.czarSizeScale === 'number'
          ? Math.max(0.75, Math.min(1.12, decision.czarSizeScale))
          : 1;
      const combinedNonAtrMult = Math.max(
        0.4,
        Math.min(1.08, metaSizeScale * kellyMult * czarMult)
      );
      const atrPctEntry = bar.atr14 / Math.max(0.01, bar.close);
      const excessAtrDamp =
        strategy.useAtrSizingAndStops && atrPctEntry > 0.0135
          ? Math.max(0.55, 0.0135 / atrPctEntry)
          : 1;
      const riskParityPct = Math.min(
        strategy.maxPositionPct,
        Math.max(strategy.maxPositionPct * 0.45, 0.0038 / Math.max(0.005, guards.stopLossPct))
      );
      const budget =
        cash * riskParityPct * 2.2 * excessAtrDamp * combinedNonAtrMult;
      const usable = Math.min(cash * 0.98, budget);
      const feeRate = strategy.feeBps / 10000;
      let qty = Math.floor(usable / (bar.close * (1 + feeRate)));
      if (bar.volume > 0 && limits.maxBarVolumePct <= 0.05) {
        const maxThinBarQty = Math.floor(bar.volume * Math.min(limits.maxBarVolumePct, 0.025));
        if (maxThinBarQty > 0) {
          qty = Math.min(qty, maxThinBarQty);
        }
      }
      if (qty > 0 && (bar.volume === 0 || qty / bar.volume <= Math.max(0.025, limits.maxBarVolumePct))) {
        const participation = bar.volume > 0 ? qty / bar.volume : 0;
        const impactBps = Math.min(25, 1.0 + Math.sqrt(Math.max(0, participation)) * 35);
        const impactMult = 1 + impactBps / 10000;
        const fillPx = bar.close * impactMult;
        const cost = qty * fillPx * (1 + feeRate);
        if (cost <= cash) {
          cash -= cost;
          shares = qty;
          avgEntry = fillPx;
          highWaterPrice = bar.close;
          openedAtIndex = bar.index;
          entryFeatures = extractModelFeatures(
            slice,
            breadth,
            decision.buyProb ?? decision.confidence,
            decision.metaPassProb,
            decision.quantSignal,
            {
              strategyId: strategy.id,
              useAdxRegimeGate: strategy.useAdxRegimeGate,
              useLiveQuantSignals: strategy.useLiveQuantSignals,
            }
          );
        }
      }
    } else if (bar.isRegularHours && decision.action === 'SELL' && shares > 0) {
      const feeRate = strategy.feeBps / 10000;
      const participation = bar.volume > 0 ? shares / bar.volume : 0;
      const impactBps = Math.min(25, 1.0 + Math.sqrt(Math.max(0, participation)) * 35);
      const impactMult = 1 - impactBps / 10000;
      const baseSellPx =
        typeof decision.executionPriceOverride === 'number' &&
        Number.isFinite(decision.executionPriceOverride) &&
        decision.executionPriceOverride > 0
          ? decision.executionPriceOverride
          : bar.close;
      const fillPx = baseSellPx * impactMult;
      const proceeds = shares * fillPx * (1 - feeRate);
      const pnl = proceeds - shares * avgEntry;
      closedPnls.push(pnl);
      if (pnl < 0) {
        cooldownUntilBar = bar.index + 3;
      }
      if (!inOos) {
        const label: 0 | 1 = pnl > 0 ? 1 : 0;
        const predProb = entryFeatures?.metaPassProb ?? entryFeatures?.primaryConfidence ?? 0.6;
        const brier = (predProb - label) ** 2;
        metaEvaluatedCount += 1;
        cusumState = updateBrierCusumState(cusumState, brier, metaEvaluatedCount, 1);
        const posNotional = Math.max(1, shares * avgEntry);

        if (!cusumState.cusumLocked) {
          weights = adaptPerceptronWeights(
            weights,
            entryFeatures ?? slice,
            pnl,
            strategy.learningRate,
            1,
            strategy.id,
            posNotional
          );
        }
        if (strategy.useMetaLabeling) {
          const metaTrainLabel: 0 | 1 =
            pnl / posNotional > META_LABEL_WIN_THRESHOLD_PCT ? 1 : 0;
          metaWeights = adaptMetaWeights(
            metaWeights,
            entryFeatures ?? slice,
            metaTrainLabel,
            Math.max(0.05, strategy.learningRate),
            pnl,
            cusumState.cusumLocked ? 0.5 : 1,
            strategy.id,
            posNotional
          );
        }
        const netRetPct = pnl / Math.max(1, shares * avgEntry);
        resolvedOutcomeCount += 1;
        emaWinRate = (1 - 0.14) * emaWinRate + 0.14 * label;
        if (netRetPct > 0) {
          emaAvgWinPct = (1 - 0.14) * emaAvgWinPct + 0.14 * netRetPct;
        } else if (netRetPct < 0) {
          emaAvgLossPct = (1 - 0.14) * emaAvgLossPct + 0.14 * Math.abs(netRetPct);
        }
      }
      cash += proceeds;
      shares = 0;
      avgEntry = 0;
      highWaterPrice = 0;
      openedAtIndex = 0;
      entryFeatures = undefined;
    }

    const eq = cash + shares * bar.close;
    totalTimestamps.push(bar.timestamp);
    if (i < splitIndex) {
      isEquitySeries.push(eq);
    } else {
      oosEquitySeries.push(eq);
      oosTimestamps.push(bar.timestamp);
    }

    if (eq > peak) peak = eq;
    const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
  }

  const finalEquity = cash + shares * candles[effectiveBars - 1].close;
  const isEndEquity = isEquitySeries[isEquitySeries.length - 1] ?? initialCapital;
  const inSampleReturnPct = ((isEndEquity - initialCapital) / initialCapital) * 100;
  const outOfSampleReturnPct = ((finalEquity - oosStartEquity) / oosStartEquity) * 100;
  const benchmarkOosReturnPct =
    ((candles[effectiveBars - 1].close - oosStartPrice) / Math.max(0.01, oosStartPrice)) * 100;

  const wins = closedPnls.filter((p) => p > 0);
  const losses = closedPnls.filter((p) => p < 0);
  const grossWin = wins.reduce((s, p) => s + p, 0);
  const grossLoss = Math.abs(losses.reduce((s, p) => s + p, 0));
  const winRatePct = closedPnls.length > 0 ? (wins.length / closedPnls.length) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 3.5 : 0;
  const inSampleSharpe = calcSharpeFromSeries(isEquitySeries);
  const outOfSampleSharpe = calcSharpeFromSeries(oosEquitySeries);
  const sharpeDiag = computeOosSessionAndSharpeDiagnostics({
    oosEquitySeries,
    oosTimestamps,
    totalTimestamps,
  });
  const validationStatus = classifyValidationStatus({
    oosSessionCount: sharpeDiag.oosSessionCount,
    tradeCount: closedPnls.length,
  });

  const validationFlags: string[] = [];
  if (closedPnls.length < minTradesForSample) {
    validationFlags.push('Low Sample');
  }
  if (inSampleReturnPct > 1.5 && outOfSampleReturnPct < inSampleReturnPct * 0.3) {
    validationFlags.push('OOS Decay');
  }
  if (outOfSampleReturnPct < benchmarkOosReturnPct - 0.5) {
    validationFlags.push('Trails Benchmark');
  }
  if (closedPnls.length >= minTradesForSample && winRatePct >= 65 && profitFactor < 1.15) {
    validationFlags.push('Win-Rate Trap');
  }
  if (validationFlags.length === 0) {
    validationFlags.push(
      validationStatus === 'STATISTICAL_OOS_READY' ? 'Clean Pass' : 'Short-Horizon Only'
    );
  }

  return {
    horizonBars: effectiveBars,
    inSampleReturnPct,
    outOfSampleReturnPct,
    benchmarkOosReturnPct,
    inSampleSharpe,
    outOfSampleSharpe,
    oosBars: sharpeDiag.oosBars,
    oosActiveBars: sharpeDiag.oosActiveBars,
    oosSessionCount: sharpeDiag.oosSessionCount,
    totalSessionCount: sharpeDiag.totalSessionCount,
    oosGuardedSharpe: sharpeDiag.oosGuardedSharpe,
    oosDailySharpe: sharpeDiag.oosDailySharpe,
    oosSharpeSampleReady: sharpeDiag.oosSharpeSampleReady,
    oosDailySharpeSampleReady: sharpeDiag.oosDailySharpeSampleReady,
    validationStatus,
    maxDrawdownPct: maxDd,
    winRatePct,
    profitFactor,
    tradeCount: closedPnls.length,
    finalEquity,
    validationFlags,
  };
}

export function runWalkForwardMatrix(
  initialCapital = 100000,
  bars = 240,
  inSamplePct = 65,
  feeBpsOverride?: number,
  customDatasets?: CustomDatasetMap,
  strategyConfigsOverride?: Record<StrategyId, StrategyConfig>,
  limits: RiskLimits = DEFAULT_RISK_LIMITS,
  universeSymbols?: SymbolId[]
): BacktestRow[] {
  const rows: BacktestRow[] = [];
  const seed = 409;
  const activeStrategies = strategyConfigsOverride
    ? STRATEGY_LIST.map((s) => strategyConfigsOverride[s.id] ?? STRATEGIES[s.id])
    : STRATEGY_LIST;

  const symbols = Array.from(
    new Set(
      universeSymbols && universeSymbols.length > 0
        ? universeSymbols
        : SYMBOL_LIST.map((p) => p.id)
    )
  );
  // Ensure SPY anchor exists in breadth matrix if calculating SPY beta-residuals
  const breadthUniverse = symbols.includes('SPY') ? symbols : ['SPY', ...symbols];

  const enrichedBySymbol = {} as Record<SymbolId, Candle[]>;
  const fingerprintBySymbol = {} as Record<SymbolId, string>;

  for (const sym of breadthUniverse) {
    const custom = customDatasets?.[sym];
    const rawCandles = custom ? custom.rawCandles : generateRawSeries(sym, bars, seed).rawCandles;
    enrichedBySymbol[sym] = enrichMarketIntelligence(rawCandles);
    fingerprintBySymbol[sym] = custom
      ? custom.fingerprint
      : `sim-15m-${sym.toLowerCase()}-${rawCandles.length}b-s${seed}`;
  }

  for (const sym of symbols) {
    const candles = enrichedBySymbol[sym];
    const datasetFingerprint = fingerprintBySymbol[sym];

    for (const strategy of activeStrategies) {
      const effectiveFeeBps = feeBpsOverride ?? strategy.feeBps;
      const effectiveConfig: StrategyConfig = {
        ...strategy,
        feeBps: effectiveFeeBps,
      };
      const sim = simulateSingleSymbolWalkForward({
        symbol: sym,
        candles,
        strategy: effectiveConfig,
        initialCapital,
        inSamplePct,
        limits,
        minSampleMargin: 15,
        minTradesForSample: 4,
        breadthAtBar:
          effectiveConfig.useBreadthFilter ||
          effectiveConfig.useBetaResidualSpread ||
          effectiveConfig.useMetaLabeling
            ? (i) => computeMarketBreadthAtBar(enrichedBySymbol, sym, i)
            : undefined,
      });

      rows.push({
        strategyId: effectiveConfig.id,
        strategyVersion: effectiveConfig.version,
        strategyName: effectiveConfig.name,
        symbol: sym,
        horizonBars: sim.horizonBars,
        inSamplePct,
        feeBps: effectiveFeeBps,
        inSampleReturnPct: sim.inSampleReturnPct,
        outOfSampleReturnPct: sim.outOfSampleReturnPct,
        benchmarkOosReturnPct: sim.benchmarkOosReturnPct,
        inSampleSharpe: sim.inSampleSharpe,
        outOfSampleSharpe: sim.outOfSampleSharpe,
        oosBars: sim.oosBars,
        oosActiveBars: sim.oosActiveBars,
        oosSessionCount: sim.oosSessionCount,
        totalSessionCount: sim.totalSessionCount,
        oosGuardedSharpe: sim.oosGuardedSharpe,
        oosDailySharpe: sim.oosDailySharpe,
        oosSharpeSampleReady: sim.oosSharpeSampleReady,
        oosDailySharpeSampleReady: sim.oosDailySharpeSampleReady,
        validationStatus: sim.validationStatus,
        modelProvenance: buildModelProvenance(effectiveConfig.version),
        maxDrawdownPct: sim.maxDrawdownPct,
        winRatePct: sim.winRatePct,
        tradeCount: sim.tradeCount,
        profitFactor: sim.profitFactor,
        finalEquity: sim.finalEquity,
        datasetFingerprint,
        validationFlags: sim.validationFlags,
      });
    }
  }

  return rows;
}

function calcSortinoFromSeries(series: number[]): number {
  if (series.length < 5) return 0;
  const rawReturns: number[] = [];
  for (let i = 1; i < series.length; i++) {
    if (series[i - 1] > 0) {
      rawReturns.push((series[i] - series[i - 1]) / series[i - 1]);
    }
  }
  if (rawReturns.length < 4) return 0;
  if (rawReturns.every((r) => Math.abs(r) <= 1e-8)) return 0;
  const returns = rawReturns.map((r) => r - RF_PER_BAR_15M);
  const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
  const downsideSq =
    returns.reduce((s, r) => s + (r < 0 ? r * r : 0), 0) / Math.max(1, returns.length - 1);
  const downsideDev = Math.sqrt(downsideSq);
  return downsideDev > 1e-8
    ? (mean / downsideDev) * Math.sqrt(BARS_PER_YEAR_15M)
    : calcSharpeFromSeries(series);
}

/**
 * Portfolio-Level Multi-Asset Walk-Forward Backtest:
 * Competes the active multi-sector US equity & ETF universe against ONE shared cash pool
 * under full Risk Gateway constraints (portfolio exposure, single-position cap,
 * SPY-correlation cap, liquidity participation, and frozen OOS Perceptron weights).
 */
function executePortfolioWalkForward(
  initialCapital = 100000,
  bars = 240,
  inSamplePct = 65,
  feeBpsOverride: number | undefined,
  customDatasets: CustomDatasetMap | undefined,
  strategyConfigsOverride: Record<StrategyId, StrategyConfig> | undefined,
  limits: RiskLimits,
  universeSymbols: SymbolId[] | undefined,
  collectDiagnostics: boolean,
  diagnosticScope: 'OOS' | 'ALL' = 'OOS'
): {
  summaries: PortfolioBacktestSummary[];
  diagnostics: CzarWalkForwardDiagnostics | null;
} {
  const seed = 409;
  const warmup = 25;
  const activeStrategies = strategyConfigsOverride
    ? STRATEGY_LIST.map((s) => strategyConfigsOverride[s.id] ?? STRATEGIES[s.id])
    : STRATEGY_LIST;

  const symbols = Array.from(
    new Set(
      universeSymbols && universeSymbols.length > 0
        ? universeSymbols
        : SYMBOL_LIST.map((p) => p.id)
    )
  );

  const enrichedBySymbol = {} as Record<SymbolId, Candle[]>;
  let minBars = Infinity;
  for (const sym of symbols) {
    const custom = customDatasets?.[sym];
    const rawCandles = custom ? custom.rawCandles : generateRawSeries(sym, bars, seed).rawCandles;
    enrichedBySymbol[sym] = enrichMarketIntelligence(rawCandles);
    if (enrichedBySymbol[sym].length < minBars) {
      minBars = enrichedBySymbol[sym].length;
    }
  }

  const effectiveBars = Number.isFinite(minBars) ? minBars : 0;
  if (effectiveBars <= warmup + 2) {
    const summaries = activeStrategies.map((strategy) => ({
      strategyId: strategy.id,
      strategyVersion: strategy.version,
      strategyName: strategy.name,
      horizonBars: effectiveBars,
      inSamplePct,
      feeBps: feeBpsOverride ?? strategy.feeBps,
      inSampleReturnPct: 0,
      outOfSampleReturnPct: 0,
      benchmarkOosReturnPct: 0,
      outOfSampleSharpe: 0,
      outOfSampleSortino: 0,
      oosBars: 0,
      oosActiveBars: 0,
      oosSessionCount: 0,
      totalSessionCount: 0,
      oosGuardedSharpe: null,
      oosDailySharpe: null,
      oosSharpeSampleReady: false,
      oosDailySharpeSampleReady: false,
      validationStatus: 'ENGINEERING_CHECK' as const,
      modelProvenance: buildModelProvenance(strategy.version),
      maxDrawdownPct: 0,
      winRatePct: 0,
      profitFactor: 0,
      tradeCount: 0,
      isTradeCount: 0,
      isWinRatePct: 0,
      isProfitFactor: 0,
      oosTradeCount: 0,
      oosEnteredTradeCount: 0,
      oosBoundaryCarryOverCount: 0,
      oosWinRatePct: 0,
      oosProfitFactor: 0,
      oosMaxDrawdownPct: 0,
      oosGrossPnl: 0,
      oosFees: 0,
      oosSlippage: 0,
      oosNetPnl: 0,
      oosDailyReturnMeanPct: null,
      oosDailyReturnStdPct: null,
      oosDailyReturnCount: 0,
      combinedTradeCount: 0,
      combinedWinRatePct: 0,
      combinedProfitFactor: 0,
      isEquityCurve: [],
      oosEquityCurve: [],
      riskBlockedCount: 0,
      finalEquity: initialCapital,
      validationFlags: ['Low Sample'],
    }));
    return {
      summaries,
      diagnostics: collectDiagnostics
        ? summarizeWalkForwardCzarDiagnostics({
            marketBySymbol: enrichedBySymbol,
            attributionRecords: [],
            closedTrades: [],
            splitIndex: warmup,
            scope: diagnosticScope,
          })
        : null,
    };
  }
  const availableBars = effectiveBars - warmup;
  const clampedMargin = Math.min(15, Math.max(2, Math.floor(availableBars / 2)));
  const minSplit = Math.min(effectiveBars - 2, warmup + clampedMargin);
  const maxSplit = Math.max(minSplit, effectiveBars - clampedMargin);
  const splitIndex = Math.max(
    minSplit,
    Math.min(maxSplit, Math.floor((effectiveBars * inSamplePct) / 100))
  );

  const clockSymbol = symbols.includes('SPY') ? 'SPY' : symbols[0];

  // Detect real multi-symbol timestamp misalignment or extended-hours contamination (e.g. Alpaca IEX).
  // When aligned (synthetic series / uniform bars), keep the fast index path; otherwise enforce strict
  // causal timestamp alignment (<= clockTimestamp, RTH-only) so symbols never leak future bars.
  let hasTimestampMismatch = false;
  if (symbols.length >= 2) {
    const refSeries = enrichedBySymbol[clockSymbol] ?? [];
    for (const sym of symbols) {
      if (sym === clockSymbol) continue;
      const s = enrichedBySymbol[sym] ?? [];
      if (s.length !== refSeries.length) {
        hasTimestampMismatch = true;
        break;
      }
      for (let k = 0; k < refSeries.length; k++) {
        if (s[k]?.timestamp !== refSeries[k]?.timestamp) {
          hasTimestampMismatch = true;
          break;
        }
      }
      if (hasTimestampMismatch) break;
    }
  }

  // Build strict timestamp lookup maps per symbol (used for causal alignment AND accurate oosSlippage)
  const symTsIndexMap = new Map<SymbolId, Map<string, number>>();
  for (const sym of symbols) {
    const arr = hasTimestampMismatch
      ? (enrichedBySymbol[sym] ?? []).filter((b) => b.isRegularHours !== false)
      : (enrichedBySymbol[sym] ?? []);
    if (hasTimestampMismatch && arr.length >= 2) {
      enrichedBySymbol[sym] = enrichMarketIntelligence(arr);
    }
    const m = new Map<string, number>();
    const finalArr = enrichedBySymbol[sym] ?? [];
    for (let k = 0; k < finalArr.length; k++) {
      m.set(finalArr[k].timestamp, k);
    }
    symTsIndexMap.set(sym, m);
  }

  // Build aligned clock timeline when symbols are misaligned
  let alignedClockTimestamps: string[] | null = null;
  const epochByClockTs = new Map<string, number>();
  if (hasTimestampMismatch) {
    const tsCounts = new Map<string, number>();
    for (const sym of symbols) {
      for (const b of enrichedBySymbol[sym] ?? []) {
        tsCounts.set(b.timestamp, (tsCounts.get(b.timestamp) ?? 0) + 1);
        if (typeof b.barEpochMs === 'number' && Number.isFinite(b.barEpochMs)) {
          epochByClockTs.set(b.timestamp, b.barEpochMs);
        }
      }
    }
    const minCoverage = Math.max(2, Math.floor(symbols.length * 0.8));
    const refBars = enrichedBySymbol[clockSymbol] ?? [];
    const candidateClock = refBars
      .filter((b) => (tsCounts.get(b.timestamp) ?? 0) >= minCoverage)
      .map((b) => b.timestamp);
    if (candidateClock.length > warmup + 4) {
      alignedClockTimestamps = candidateClock;
    } else {
      const majCoverage = Math.max(2, Math.floor(symbols.length * 0.5));
      const majClock = refBars
        .filter((b) => (tsCounts.get(b.timestamp) ?? 0) >= majCoverage)
        .map((b) => b.timestamp);
      if (majClock.length > warmup + 4) {
        alignedClockTimestamps = majClock;
      }
    }
  }

  const timelineBars = alignedClockTimestamps ? alignedClockTimestamps.length : effectiveBars;
  const availAligned = timelineBars - warmup;
  const alignedMargin = Math.min(15, Math.max(2, Math.floor(availAligned / 2)));
  const effectiveSplitIndex = alignedClockTimestamps
    ? Math.max(
        Math.min(timelineBars - 2, warmup + alignedMargin),
        Math.min(
          Math.max(Math.min(timelineBars - 2, warmup + alignedMargin), timelineBars - alignedMargin),
          Math.floor((timelineBars * inSamplePct) / 100)
        )
      )
    : splitIndex;

  const buildCausalPrefixAtStep = (stepIdx: number): Record<SymbolId, Candle[]> => {
    const pfx = {} as Record<SymbolId, Candle[]>;
    if (!alignedClockTimestamps) {
      for (const sym of symbols) {
        pfx[sym] = enrichedBySymbol[sym].slice(0, stepIdx + 1);
      }
      return pfx;
    }
    const clockTs = alignedClockTimestamps[stepIdx];
    const clockEpoch = epochByClockTs.get(clockTs);
    for (const sym of symbols) {
      const arr = enrichedBySymbol[sym] ?? [];
      const exactIdx = symTsIndexMap.get(sym)?.get(clockTs);
      if (exactIdx !== undefined) {
        pfx[sym] = arr.slice(0, exactIdx + 1);
        continue;
      }
      if (typeof clockEpoch === 'number' && Number.isFinite(clockEpoch)) {
        let lo = 0;
        let hi = arr.length - 1;
        let best = -1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const e = arr[mid].barEpochMs;
          if (typeof e === 'number' && e <= clockEpoch) {
            best = mid;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }
        if (best >= 0) {
          pfx[sym] = arr.slice(0, best + 1);
          continue;
        }
      }
      let bestTsIdx = -1;
      for (let k = arr.length - 1; k >= 0; k--) {
        if (arr[k].timestamp <= clockTs) {
          bestTsIdx = k;
          break;
        }
      }
      if (bestTsIdx >= 0) {
        pfx[sym] = arr.slice(0, bestTsIdx + 1);
      }
    }
    return pfx;
  };

  const allAttributionRecords: CzarAttributionRecord[] = [];
  const allTrades: TradeFill[] = [];
  const anyUsesQuant = activeStrategies.some((s) => s.useLiveQuantSignals !== false);
  const maxSymLen = Math.max(
    effectiveBars,
    ...symbols.map((s) => enrichedBySymbol[s]?.length ?? 0)
  );
  const sharedQuantSeries =
    anyUsesQuant && symbols.length >= 2
      ? computeCausalQuantSeriesForPanel(enrichedBySymbol, { maxTailBars: maxSymLen + 10 }).seriesBySymbol
      : null;
  const quantTsIndexMap = new Map<string, Map<string, number>>();
  if (sharedQuantSeries && alignedClockTimestamps) {
    for (const sym of symbols) {
      const m = new Map<string, number>();
      const pts = sharedQuantSeries[sym] ?? [];
      for (let k = 0; k < pts.length; k++) {
        m.set(pts[k].timestamp, k);
      }
      quantTsIndexMap.set(sym, m);
    }
  }
  const quantSnapshotsByBar = new Map<number, Record<SymbolId, QuantSignalSnapshot>>();
  if (sharedQuantSeries) {
    for (let i = warmup; i < timelineBars; i++) {
      if (alignedClockTimestamps) {
        quantSnapshotsByBar.set(
          i,
          extractQuantSnapshotsAtTimestamp(sharedQuantSeries, alignedClockTimestamps[i], quantTsIndexMap)
        );
      } else {
        quantSnapshotsByBar.set(i, extractQuantSnapshotsAtBarPos(sharedQuantSeries, i));
      }
    }
  }
  const spectralSummaryByBar = new Map<number, SpectralControlSummary | null>();

  const summaries = activeStrategies.map((strategy) => {
    const effectiveFeeBps = feeBpsOverride ?? strategy.feeBps;
    const effectiveConfig: StrategyConfig = { ...strategy, feeBps: effectiveFeeBps };

    const initPrefix = buildCausalPrefixAtStep(warmup);
    let portfolio = createInitialPortfolio(effectiveConfig.id, initialCapital, initPrefix);
    const isEquitySeries: number[] = [];
    const oosEquitySeries: number[] = [];
    const oosTimestamps: string[] = [];
    const totalTimestamps: string[] = [];
    let oosStartEquity = initialCapital;

    const splitPrefixForBench = buildCausalPrefixAtStep(effectiveSplitIndex);
    const endPrefixForBench = buildCausalPrefixAtStep(timelineBars - 1);
    const benchOosReturns = symbols
      .map((sym) => {
        const startArr = splitPrefixForBench[sym];
        const endArr = endPrefixForBench[sym];
        if (!startArr?.length || !endArr?.length) return null;
        const startPx = startArr[startArr.length - 1].close;
        const endPx = endArr[endArr.length - 1].close;
        return ((endPx - startPx) / Math.max(0.01, startPx)) * 100;
      })
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const benchmarkOosReturnPct =
      benchOosReturns.reduce((s, v) => s + v, 0) / Math.max(1, benchOosReturns.length);

    for (let i = warmup; i < timelineBars; i++) {
      const prefixMarket = buildCausalPrefixAtStep(i);
      const inOos = i >= effectiveSplitIndex;
      if (i === effectiveSplitIndex) {
        oosStartEquity = computeTotalEquity(portfolio, prefixMarket);
        // Isolate IS CUSUM lock & collapsed EV calibration from poisoning OOS while keeping learned weights frozen
        portfolio = {
          ...portfolio,
          brierCusum: 0,
          rollingBrierEma: 0.22,
          cusumLocked: false,
          cusumLockTrips: 0,
          emaWinRate: 0.5,
          emaAvgWinPct: effectiveConfig.takeProfitPct,
          emaAvgLossPct: effectiveConfig.stopLossPct,
          resolvedOutcomeCount: 0,
        };
      }

      // Causally update highWaterPrice & markPrice on open positions before evaluating
      const markedPositions = { ...portfolio.positions };
      for (const sym of symbols) {
        const p = markedPositions[sym];
        const symBars = prefixMarket[sym];
        if (p && p.quantity > 0 && symBars && symBars.length > 0) {
          const px = symBars[symBars.length - 1].close;
          markedPositions[sym] = {
            ...p,
            marketPrice: px,
            highWaterPrice: Math.max(p.highWaterPrice ?? p.avgEntryPrice, px),
            unrealizedPnl: (px - p.avgEntryPrice) * p.quantity,
            unrealizedPnlPct: (px - p.avgEntryPrice) / Math.max(0.01, p.avgEntryPrice),
          };
        }
      }
      portfolio = { ...portfolio, positions: markedPositions };

      const prevWeights = portfolio.weights;
      const prevMetaWeights = portfolio.metaWeights;
      const prevMetaUpdates = portfolio.metaUpdates;
      const prevShadowUpdates = portfolio.shadowUpdates;
      const prevShadowEvaluated = portfolio.shadowEvaluated;
      const prevShadowFn = portfolio.shadowFalseNegatives;
      const prevShadowBrier = portfolio.shadowBrierSum;
      const prevCusum = portfolio.brierCusum;
      const prevEma = portfolio.rollingBrierEma;
      const prevLocked = portfolio.cusumLocked;
      const prevTrips = portfolio.cusumLockTrips;
      const prevCalWinRate = portfolio.emaWinRate;
      const prevCalWinPct = portfolio.emaAvgWinPct;
      const prevCalLossPct = portfolio.emaAvgLossPct;
      const prevCalCount = portfolio.resolvedOutcomeCount;
      const prevCrState = portfolio.competingRisksState;
      // Disable live wall-clock bar-staleness checks during offline historical replay
      const replayLimits: RiskLimits =
        limits.maxBarAgeMinutes > 0 ? { ...limits, maxBarAgeMinutes: 0 } : limits;
      const recordAttrThisBar =
        collectDiagnostics && (diagnosticScope === 'ALL' || inOos);
      const quantAtBar = quantSnapshotsByBar.get(i);
      // Offline research replay evaluates each sleeve independently even if parked in shadow-only on the Live Desk.
      const replayConfig: StrategyConfig =
        effectiveConfig.sleeveMode === 'shadow-only'
          ? { ...effectiveConfig, sleeveMode: 'live' }
          : effectiveConfig;
      const stepped = stepAISignals(portfolio, prefixMarket, replayConfig, true, replayLimits, {
        recordAttributionLog: recordAttrThisBar,
        attributionResolvedSink: recordAttrThisBar ? allAttributionRecords : undefined,
        quantSignalsBySymbol: quantAtBar,
        resolveSpectralSummary: () => {
          if (spectralSummaryByBar.has(i)) {
            return spectralSummaryByBar.get(i) ?? null;
          }
          const computed = computeSpectralControlSummary(prefixMarket, { lookbackBars: 120 });
          spectralSummaryByBar.set(i, computed);
          return computed;
        },
      });
      portfolio = inOos
        ? {
            ...stepped.portfolio,
            weights: prevWeights,
            metaWeights: prevMetaWeights,
            metaUpdates: prevMetaUpdates,
            shadowUpdates: prevShadowUpdates,
            shadowEvaluated: prevShadowEvaluated,
            shadowFalseNegatives: prevShadowFn,
            shadowBrierSum: prevShadowBrier,
            brierCusum: prevCusum,
            rollingBrierEma: prevEma,
            cusumLocked: prevLocked,
            cusumLockTrips: prevTrips,
            emaWinRate: prevCalWinRate,
            emaAvgWinPct: prevCalWinPct,
            emaAvgLossPct: prevCalLossPct,
            resolvedOutcomeCount: prevCalCount,
            competingRisksState: prevCrState,
          } // Freeze learned primary & meta-labeler weights + clean OOS priors during OOS validation
        : stepped.portfolio;

      const eq = computeTotalEquity(portfolio, prefixMarket);
      if (eq > portfolio.peakEquity) {
        portfolio = { ...portfolio, peakEquity: eq };
      }
      const dd = portfolio.peakEquity > 0 ? ((portfolio.peakEquity - eq) / portfolio.peakEquity) * 100 : 0;
      if (dd > portfolio.maxDrawdownPct) {
        portfolio = { ...portfolio, maxDrawdownPct: dd };
      }

      const barTs = alignedClockTimestamps
        ? alignedClockTimestamps[i]
        : (enrichedBySymbol[clockSymbol]?.[i]?.timestamp ?? '');
      totalTimestamps.push(barTs);
      if (i < effectiveSplitIndex) {
        isEquitySeries.push(eq);
      } else {
        oosEquitySeries.push(eq);
        oosTimestamps.push(barTs);
      }
    }

    if (collectDiagnostics) {
      allAttributionRecords.push(...(portfolio.attributionLog ?? []));
      allTrades.push(...portfolio.trades);
    }

    const endMarket = buildCausalPrefixAtStep(timelineBars - 1);
    const finalEquity = computeTotalEquity(portfolio, endMarket);
    const isEndEquity = isEquitySeries[isEquitySeries.length - 1] ?? initialCapital;
    const inSampleReturnPct = ((isEndEquity - initialCapital) / initialCapital) * 100;
    const outOfSampleReturnPct = ((finalEquity - oosStartEquity) / oosStartEquity) * 100;

    const computeClosedStats = (subset: TradeFill[]) => {
      const wins = subset.filter((t) => (t.realizedPnl ?? 0) > 0);
      const losses = subset.filter((t) => (t.realizedPnl ?? 0) < 0);
      const grossWin = wins.reduce((s, t) => s + (t.realizedPnl ?? 0), 0);
      const grossLoss = Math.abs(losses.reduce((s, t) => s + (t.realizedPnl ?? 0), 0));
      return {
        count: subset.length,
        winRatePct: subset.length > 0 ? (wins.length / subset.length) * 100 : 0,
        profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 3.5 : 0,
      };
    };

    const barPosByTimestamp = new Map<string, number>();
    if (alignedClockTimestamps) {
      for (let k = 0; k < alignedClockTimestamps.length; k++) {
        barPosByTimestamp.set(alignedClockTimestamps[k], k);
      }
    } else {
      const clockSeries = enrichedBySymbol[clockSymbol] ?? [];
      for (let k = 0; k < clockSeries.length; k++) {
        barPosByTimestamp.set(clockSeries[k].timestamp, k);
      }
    }
    const resolveTradeBarPos = (ts?: string, fallbackIdx?: number): number => {
      if (ts && barPosByTimestamp.has(ts)) return barPosByTimestamp.get(ts)!;
      if (alignedClockTimestamps && ts) {
        for (let k = alignedClockTimestamps.length - 1; k >= 0; k--) {
          if (alignedClockTimestamps[k] <= ts) return k;
        }
      }
      return typeof fallbackIdx === 'number' && Number.isFinite(fallbackIdx) ? fallbackIdx : -1;
    };

    const closed = portfolio.trades.filter((t) => t.realizedPnl !== null);
    const isClosedTrades: TradeFill[] = [];
    const oosClosedTrades: TradeFill[] = [];
    let oosEnteredTradeCount = 0;
    let oosBoundaryCarryOverCount = 0;
    let oosGrossPnl = 0;
    let oosFees = 0;
    let oosSlippage = 0;
    let oosNetPnl = 0;

    // Pair BUY entries chronologically to attribute entry bar & raw close slippage accurately
    const latestBuyBySymbol = new Map<string, TradeFill>();
    const chronTrades = [...portfolio.trades].reverse();
    for (const t of chronTrades) {
      if (t.side === 'BUY') {
        latestBuyBySymbol.set(t.symbol, t);
        continue;
      }
      if (t.realizedPnl === null) continue;
      const matchedEntry = latestBuyBySymbol.get(t.symbol);
      const exitBarPos = resolveTradeBarPos(t.timestamp, t.candleIndex);
      const entryTs = t.entryTimestamp ?? matchedEntry?.timestamp;
      const entryBarPos = t.entryTimestamp
        ? resolveTradeBarPos(t.entryTimestamp, matchedEntry?.candleIndex)
        : resolveTradeBarPos(matchedEntry?.timestamp, matchedEntry?.candleIndex);

      if (exitBarPos >= effectiveSplitIndex) {
        oosClosedTrades.push(t);
        if (entryBarPos >= effectiveSplitIndex) {
          oosEnteredTradeCount += 1;
        } else {
          oosBoundaryCarryOverCount += 1;
        }
        const symSeries = enrichedBySymbol[t.symbol];
        const symMap = symTsIndexMap.get(t.symbol);
        const symEntryIdx =
          entryTs && symMap?.has(entryTs) ? symMap.get(entryTs)! : entryBarPos;
        const symExitIdx =
          t.timestamp && symMap?.has(t.timestamp) ? symMap.get(t.timestamp)! : exitBarPos;
        const entryRawClose =
          symSeries && symEntryIdx >= 0 && symEntryIdx < symSeries.length
            ? symSeries[symEntryIdx].close
            : (t.entryPrice ?? matchedEntry?.price ?? t.price);
        const exitRawClose =
          symSeries && symExitIdx >= 0 && symExitIdx < symSeries.length
            ? symSeries[symExitIdx].close
            : t.price;
        const grossRaw = (exitRawClose - entryRawClose) * t.quantity;
        const tradeFees = (t.entryFee ?? matchedEntry?.fee ?? 0) + t.fee;
        const tradeNet = t.realizedPnl;
        oosGrossPnl += grossRaw;
        oosFees += tradeFees;
        oosSlippage += grossRaw - tradeFees - tradeNet;
        oosNetPnl += tradeNet;
      } else {
        isClosedTrades.push(t);
      }
    }

    const combinedStats = computeClosedStats(closed);
    const isStats = computeClosedStats(isClosedTrades);
    const oosStats = computeClosedStats(oosClosedTrades);
    const winRatePct = combinedStats.winRatePct;
    const profitFactor = combinedStats.profitFactor;

    let oosPeakEq = oosStartEquity;
    let oosMaxDrawdownPct = 0;
    for (const eq of oosEquitySeries) {
      if (eq > oosPeakEq) oosPeakEq = eq;
      const eqDd = oosPeakEq > 0 ? ((oosPeakEq - eq) / oosPeakEq) * 100 : 0;
      if (eqDd > oosMaxDrawdownPct) oosMaxDrawdownPct = eqDd;
    }

    const oosDayMap = new Map<string, { first: number; last: number }>();
    for (let k = 0; k < oosEquitySeries.length; k++) {
      const dk = getSessionDateKey(oosTimestamps[k]);
      const eq = oosEquitySeries[k];
      const existing = oosDayMap.get(dk);
      if (!existing) {
        oosDayMap.set(dk, { first: eq, last: eq });
      } else {
        existing.last = eq;
      }
    }
    const orderedOosDays = Array.from(oosDayMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    const oosDailyRetsPct: number[] = [];
    for (let k = 0; k < orderedOosDays.length; k++) {
      const prevEq = k === 0 ? oosStartEquity : orderedOosDays[k - 1][1].last;
      if (prevEq > 0) {
        oosDailyRetsPct.push(((orderedOosDays[k][1].last - prevEq) / prevEq) * 100);
      }
    }
    const oosDailyReturnCount = oosDailyRetsPct.length;
    const oosDailyReturnMeanPct =
      oosDailyReturnCount > 0
        ? oosDailyRetsPct.reduce((s, v) => s + v, 0) / oosDailyReturnCount
        : null;
    const oosDailyReturnStdPct =
      oosDailyReturnCount >= 2 && oosDailyReturnMeanPct !== null
        ? Math.sqrt(
            oosDailyRetsPct.reduce((s, v) => s + (v - oosDailyReturnMeanPct) ** 2, 0) /
              (oosDailyReturnCount - 1)
          )
        : null;

    const outOfSampleSharpe = calcSharpeFromSeries(oosEquitySeries);
    const outOfSampleSortino = calcSortinoFromSeries(oosEquitySeries);
    const sharpeDiag = computeOosSessionAndSharpeDiagnostics({
      oosEquitySeries,
      oosTimestamps,
      totalTimestamps,
    });
    const validationStatus = classifyValidationStatus({
      oosSessionCount: sharpeDiag.oosSessionCount,
      tradeCount: oosStats.count,
    });
    const riskBlockedCount = portfolio.riskEvents.filter((e) => e.status === 'BLOCKED').length;

    const validationFlags: string[] = [];
    if (oosStats.count < 4) validationFlags.push('Low Sample');
    if (inSampleReturnPct > 1.5 && outOfSampleReturnPct < inSampleReturnPct * 0.3) {
      validationFlags.push('OOS Decay');
    }
    if (outOfSampleReturnPct < benchmarkOosReturnPct - 0.5) {
      validationFlags.push('Trails Benchmark');
    }
    if (oosStats.count >= 4 && oosStats.winRatePct >= 65 && oosStats.profitFactor < 1.15) {
      validationFlags.push('Win-Rate Trap');
    }
    if (validationFlags.length === 0) {
      validationFlags.push(
        validationStatus === 'STATISTICAL_OOS_READY' ? 'Clean Pass' : 'Short-Horizon Only'
      );
    }

    return {
      strategyId: effectiveConfig.id,
      strategyVersion: effectiveConfig.version,
      strategyName: effectiveConfig.name,
      horizonBars: timelineBars,
      inSamplePct,
      feeBps: effectiveFeeBps,
      inSampleReturnPct,
      outOfSampleReturnPct,
      benchmarkOosReturnPct,
      outOfSampleSharpe,
      outOfSampleSortino,
      oosBars: sharpeDiag.oosBars,
      oosActiveBars: sharpeDiag.oosActiveBars,
      oosSessionCount: sharpeDiag.oosSessionCount,
      totalSessionCount: sharpeDiag.totalSessionCount,
      oosGuardedSharpe: sharpeDiag.oosGuardedSharpe,
      oosDailySharpe: sharpeDiag.oosDailySharpe,
      oosSharpeSampleReady: sharpeDiag.oosSharpeSampleReady,
      oosDailySharpeSampleReady: sharpeDiag.oosDailySharpeSampleReady,
      validationStatus,
      modelProvenance: buildModelProvenance(effectiveConfig.version),
      maxDrawdownPct: portfolio.maxDrawdownPct,
      winRatePct,
      profitFactor,
      tradeCount: closed.length,
      isTradeCount: isStats.count,
      isWinRatePct: isStats.winRatePct,
      isProfitFactor: isStats.profitFactor,
      oosTradeCount: oosStats.count,
      oosEnteredTradeCount,
      oosBoundaryCarryOverCount,
      oosWinRatePct: oosStats.winRatePct,
      oosProfitFactor: oosStats.profitFactor,
      oosMaxDrawdownPct,
      oosGrossPnl: Number(oosGrossPnl.toFixed(2)),
      oosFees: Number(oosFees.toFixed(2)),
      oosSlippage: Number(oosSlippage.toFixed(2)),
      oosNetPnl: Number(oosNetPnl.toFixed(2)),
      oosDailyReturnMeanPct:
        oosDailyReturnMeanPct !== null ? Number(oosDailyReturnMeanPct.toFixed(4)) : null,
      oosDailyReturnStdPct:
        oosDailyReturnStdPct !== null ? Number(oosDailyReturnStdPct.toFixed(4)) : null,
      oosDailyReturnCount,
      combinedTradeCount: combinedStats.count,
      combinedWinRatePct: combinedStats.winRatePct,
      combinedProfitFactor: combinedStats.profitFactor,
      isEquityCurve: isEquitySeries,
      oosEquityCurve: oosEquitySeries,
      riskBlockedCount,
      finalEquity,
      validationFlags,
    };
  });

  return {
    summaries,
    diagnostics: collectDiagnostics
      ? summarizeWalkForwardCzarDiagnostics({
          marketBySymbol: enrichedBySymbol,
          attributionRecords: allAttributionRecords,
          closedTrades: allTrades,
          splitIndex: effectiveSplitIndex,
          scope: diagnosticScope,
        })
      : null,
  };
}

/**
 * Portfolio-Level Multi-Asset Walk-Forward Backtest:
 * Competes the active multi-sector US equity & ETF universe against ONE shared cash pool
 * under full Risk Gateway constraints (portfolio exposure, single-position cap,
 * SPY-correlation cap, liquidity participation, and frozen OOS Perceptron weights).
 */
export function runPortfolioWalkForward(
  initialCapital = 100000,
  bars = 240,
  inSamplePct = 65,
  feeBpsOverride?: number,
  customDatasets?: CustomDatasetMap,
  strategyConfigsOverride?: Record<StrategyId, StrategyConfig>,
  limits: RiskLimits = DEFAULT_RISK_LIMITS,
  universeSymbols?: SymbolId[]
): PortfolioBacktestSummary[] {
  return executePortfolioWalkForward(
    initialCapital,
    bars,
    inSamplePct,
    feeBpsOverride,
    customDatasets,
    strategyConfigsOverride,
    limits,
    universeSymbols,
    false
  ).summaries;
}

/**
 * Identical Walk-Forward run with strictly passive Czar 2.1 validation telemetry attached
 * (stall-exit counterfactuals, regime-conditioned elastic-dip & score-delta slices,
 * six-state transition stability, thin-tape/feed attribution, and OOS shadow candidates).
 */
export function runPortfolioWalkForwardWithDiagnostics(
  initialCapital = 100000,
  bars = 240,
  inSamplePct = 65,
  feeBpsOverride?: number,
  customDatasets?: CustomDatasetMap,
  strategyConfigsOverride?: Record<StrategyId, StrategyConfig>,
  limits: RiskLimits = DEFAULT_RISK_LIMITS,
  universeSymbols?: SymbolId[],
  diagnosticScope: 'OOS' | 'ALL' = 'OOS'
): {
  summaries: PortfolioBacktestSummary[];
  diagnostics: CzarWalkForwardDiagnostics;
} {
  const res = executePortfolioWalkForward(
    initialCapital,
    bars,
    inSamplePct,
    feeBpsOverride,
    customDatasets,
    strategyConfigsOverride,
    limits,
    universeSymbols,
    true,
    diagnosticScope
  );
  return {
    summaries: res.summaries,
    diagnostics: res.diagnostics!,
  };
}

export interface DiscoveredWalkForwardCheck {
  symbol: string;
  strategyId: StrategyId;
  strategyName: string;
  strategyVersion: string;
  horizonBars: number;
  inSampleReturnPct: number;
  outOfSampleReturnPct: number;
  benchmarkOosReturnPct: number;
  outOfSampleSharpe: number;
  maxDrawdownPct: number;
  winRatePct: number;
  profitFactor: number;
  tradeCount: number;
  validationFlags: string[];
  datasetFingerprint: string;
}

export function runDiscoveredSymbolWalkForward(
  symbol: string,
  candles: Candle[],
  strategy: StrategyConfig,
  initialCapital = 100000,
  inSamplePct = 65,
  limits: RiskLimits = DEFAULT_RISK_LIMITS
): DiscoveredWalkForwardCheck {
  const sim = simulateSingleSymbolWalkForward({
    symbol,
    candles,
    strategy,
    initialCapital,
    inSamplePct,
    limits,
    minSampleMargin: 10,
    minTradesForSample: 3,
  });

  return {
    symbol,
    strategyId: strategy.id,
    strategyName: strategy.name,
    strategyVersion: strategy.version,
    horizonBars: sim.horizonBars,
    inSampleReturnPct: sim.inSampleReturnPct,
    outOfSampleReturnPct: sim.outOfSampleReturnPct,
    benchmarkOosReturnPct: sim.benchmarkOosReturnPct,
    outOfSampleSharpe: sim.outOfSampleSharpe,
    maxDrawdownPct: sim.maxDrawdownPct,
    winRatePct: sim.winRatePct,
    profitFactor: sim.profitFactor,
    tradeCount: sim.tradeCount,
    validationFlags: sim.validationFlags,
    datasetFingerprint: `discover-15m-${symbol.toLowerCase()}-${sim.horizonBars}b`,
  };
}
