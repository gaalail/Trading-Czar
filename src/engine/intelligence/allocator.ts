import { computeSpectralControlSummary } from './spectral';
import type {
  Candle,
  DeskMetaAllocatorState,
  DeskRegime,
  PortfolioState,
  SpectralControlSummary,
  StrategyId,
  SymbolId,
} from '../types';

const STRATEGY_IDS: StrategyId[] = ['neural-perceptron', 'mean-reversion', 'regime-ensemble'];
const BARS_PER_YEAR_15M = 252 * 26;
const RF_PER_BAR_15M = 0.045 / BARS_PER_YEAR_15M;

export const DEFAULT_REGIME_PRIORS: Record<DeskRegime, Record<StrategyId, number>> = {
  TREND: {
    'neural-perceptron': 0.46,
    'mean-reversion': 0.18,
    'regime-ensemble': 0.36,
  },
  MEAN_REVERT: {
    'neural-perceptron': 0.18,
    'mean-reversion': 0.52,
    'regime-ensemble': 0.3,
  },
  CHOP: {
    'neural-perceptron': 0.18,
    'mean-reversion': 0.5,
    'regime-ensemble': 0.32,
  },
};

function cloneRegimeWeights(): Record<DeskRegime, Record<StrategyId, number>> {
  return {
    TREND: { ...DEFAULT_REGIME_PRIORS.TREND },
    MEAN_REVERT: { ...DEFAULT_REGIME_PRIORS.MEAN_REVERT },
    CHOP: { ...DEFAULT_REGIME_PRIORS.CHOP },
  };
}

export function detectDeskRegime(marketBySymbol: Record<SymbolId, Candle[]>): DeskRegime {
  let count = 0;
  let adxSum = 0;
  let er20Sum = 0;
  let absZSum = 0;
  let aboveEma21 = 0;

  for (const arr of Object.values(marketBySymbol)) {
    const bar = arr?.[arr.length - 1];
    if (!bar) continue;
    count += 1;
    adxSum += bar.adx14;
    er20Sum += bar.er20 ?? 0.5;
    absZSum += Math.abs(bar.zScore20);
    if (bar.close > bar.ema21) aboveEma21 += 1;
  }

  if (count === 0) return 'CHOP';

  const meanAdx = adxSum / count;
  const meanEr20 = er20Sum / count;
  const meanAbsZ = absZSum / count;
  const breadthPct = (aboveEma21 / count) * 100;

  if (meanAdx >= 23 || (breadthPct >= 66 && meanEr20 >= 0.4)) {
    return 'TREND';
  }
  if (meanAdx < 20 && meanAbsZ >= 0.72) {
    return 'MEAN_REVERT';
  }
  return 'CHOP';
}

export function computeParityWeights(
  rawWeights: Record<StrategyId, number>,
  sleeves?: Record<StrategyId, PortfolioState> | null
): Record<StrategyId, number> {
  const adjusted = {} as Record<StrategyId, number>;
  let sum = 0;
  for (const sid of STRATEGY_IDS) {
    const base = Math.max(0.05, rawWeights[sid] ?? 1 / 3);
    const ddPct = sleeves?.[sid]?.maxDrawdownPct ?? 0;
    const parityScale = 1 / (1 + Math.max(0, ddPct) * 0.35);
    const val = Math.max(0.12, base * parityScale);
    adjusted[sid] = val;
    sum += val;
  }

  const normalized = {} as Record<StrategyId, number>;
  for (const sid of STRATEGY_IDS) {
    normalized[sid] = Number((adjusted[sid] / Math.max(1e-8, sum)).toFixed(4));
  }
  return normalized;
}

export function getRegimeSleevePriorityOrder(
  allocator: DeskMetaAllocatorState | null | undefined
): StrategyId[] {
  if (!allocator?.currentWeights) {
    return [...STRATEGY_IDS];
  }
  return [...STRATEGY_IDS].sort(
    (a, b) => (allocator.currentWeights[b] ?? 0) - (allocator.currentWeights[a] ?? 0)
  );
}

export function createInitialMetaAllocator(
  initialCapital: number,
  marketBySymbol: Record<SymbolId, Candle[]>,
  sleeves?: Record<StrategyId, PortfolioState> | null,
  activeSymbol: SymbolId = 'NVDA',
  spectralSummaryOverride?: SpectralControlSummary | null
): DeskMetaAllocatorState {
  const regimeWeights = cloneRegimeWeights();
  const activeRegime = detectDeskRegime(marketBySymbol);
  const currentWeights = computeParityWeights(regimeWeights[activeRegime], sleeves);
  const spectralSummary =
    spectralSummaryOverride !== undefined
      ? spectralSummaryOverride
      : computeSpectralControlSummary(marketBySymbol, { lookbackBars: 120 });

  const activeCandle =
    marketBySymbol[activeSymbol]?.[marketBySymbol[activeSymbol].length - 1] ??
    Object.values(marketBySymbol).find((arr) => arr.length > 0)?.slice(-1)[0];

  const refSleeve = sleeves?.['neural-perceptron'];
  const refLastPoint = refSleeve?.equityCurve?.[refSleeve.equityCurve.length - 1];

  return {
    initialCapital,
    equity: initialCapital,
    peakEquity: initialCapital,
    maxDrawdownPct: 0,
    activeRegime,
    regimeWeights,
    currentWeights,
    equityCurve: [
      {
        index: activeCandle?.index ?? refLastPoint?.index ?? 0,
        timestamp: activeCandle?.timestamp ?? refLastPoint?.timestamp ?? '--:--',
        equity: initialCapital,
        benchmarkEquity: refLastPoint?.benchmarkEquity ?? initialCapital,
        drawdownPct: 0,
      },
    ],
    updates: 0,
    spectralSummary,
  };
}

export function stepMetaAllocator(
  prevState: DeskMetaAllocatorState | null | undefined,
  preEquities: Record<StrategyId, number>,
  postSleeves: Record<StrategyId, PortfolioState>,
  postEquities: Record<StrategyId, number>,
  marketBySymbol: Record<SymbolId, Candle[]>,
  activeSymbol: SymbolId = 'NVDA',
  options?: {
    spectralSummary?: SpectralControlSummary | null;
    enableSpectralControl?: boolean;
  }
): DeskMetaAllocatorState {
  const base =
    prevState ??
    createInitialMetaAllocator(
      postSleeves['neural-perceptron']?.initialCapital ?? 100000,
      marketBySymbol,
      postSleeves,
      activeSymbol,
      options?.spectralSummary
    );

  // Strictly causal: multiply pre-bar weights w_t by realized sleeve returns r_{t+1}
  const realizedReturns = {} as Record<StrategyId, number>;
  let blendedReturn = 0;
  for (const sid of STRATEGY_IDS) {
    const prevEq = Math.max(1, preEquities[sid] ?? base.initialCapital);
    const nextEq = postEquities[sid] ?? prevEq;
    const ret = (nextEq - prevEq) / prevEq;
    realizedReturns[sid] = ret;
    blendedReturn += (base.currentWeights[sid] ?? 1 / 3) * ret;
  }

  const nextEquity = Number((base.equity * (1 + blendedReturn)).toFixed(2));
  const peakEquity = Math.max(base.peakEquity, nextEquity);
  const drawdownPct = peakEquity > 0 ? ((peakEquity - nextEquity) / peakEquity) * 100 : 0;
  const maxDrawdownPct = Math.max(base.maxDrawdownPct, drawdownPct);

  const activeCandle = marketBySymbol[activeSymbol]?.[marketBySymbol[activeSymbol].length - 1];
  const refCurve = postSleeves['neural-perceptron']?.equityCurve ?? [];
  const refLast = refCurve[refCurve.length - 1];
  const timestamp = activeCandle?.timestamp ?? refLast?.timestamp ?? '--:--';
  const benchmarkEquity = refLast?.benchmarkEquity ?? base.initialCapital;

  const prevCurve = base.equityCurve;
  const sameBarUpdate =
    prevCurve.length > 0 && prevCurve[prevCurve.length - 1].timestamp === timestamp;

  // Online Exponential Weights (Hedge) and regime rebalancing run once per new bar, never on intrabar poll noise
  let nextRegimeWeights = base.regimeWeights;
  let nextRegime = base.activeRegime;
  let nextCurrentWeights = base.currentWeights;
  let nextUpdates = base.updates;
  let nextSpectralSummary =
    options?.spectralSummary !== undefined ? options.spectralSummary : (base.spectralSummary ?? null);

  if (!sameBarUpdate) {
    const eta = 0.45;
    const decay = 0.985;
    const regimeBucket = base.activeRegime;
    const prevBucketWeights =
      base.regimeWeights[regimeBucket] ?? DEFAULT_REGIME_PRIORS[regimeBucket];
    const updatedBucketRaw = {} as Record<StrategyId, number>;
    let rawSum = 0;

    for (const sid of STRATEGY_IDS) {
      const retBpsPct = Math.max(-3, Math.min(3, realizedReturns[sid] * 100));
      const hedgeUpdated = (prevBucketWeights[sid] ?? 1 / 3) * Math.exp(eta * retBpsPct);
      const meanReverted =
        hedgeUpdated * decay + DEFAULT_REGIME_PRIORS[regimeBucket][sid] * (1 - decay);
      updatedBucketRaw[sid] = Math.max(0.08, meanReverted);
      rawSum += updatedBucketRaw[sid];
    }

    const normalizedBucket = {} as Record<StrategyId, number>;
    for (const sid of STRATEGY_IDS) {
      normalizedBucket[sid] = Number((updatedBucketRaw[sid] / Math.max(1e-8, rawSum)).toFixed(4));
    }

    nextRegimeWeights = {
      TREND: { ...base.regimeWeights.TREND },
      MEAN_REVERT: { ...base.regimeWeights.MEAN_REVERT },
      CHOP: { ...base.regimeWeights.CHOP },
      [regimeBucket]: normalizedBucket,
    };

    nextRegime = detectDeskRegime(marketBySymbol);
    nextCurrentWeights = computeParityWeights(nextRegimeWeights[nextRegime], postSleeves);
    if (options?.spectralSummary === undefined) {
      nextSpectralSummary = computeSpectralControlSummary(marketBySymbol, { lookbackBars: 120 });
    }
    if (
      options?.enableSpectralControl !== false &&
      nextSpectralSummary &&
      nextSpectralSummary.diversificationScale < 0.92
    ) {
      // Under elevated correlation crowding, pull sleeve weights gently toward balanced parity
      const blendAlpha = Math.min(0.25, (0.92 - nextSpectralSummary.diversificationScale) * 0.9);
      const smoothed = {} as Record<StrategyId, number>;
      let sSum = 0;
      for (const sid of STRATEGY_IDS) {
        const val = nextCurrentWeights[sid] * (1 - blendAlpha) + (1 / STRATEGY_IDS.length) * blendAlpha;
        smoothed[sid] = val;
        sSum += val;
      }
      for (const sid of STRATEGY_IDS) {
        nextCurrentWeights[sid] = Number((smoothed[sid] / Math.max(1e-8, sSum)).toFixed(4));
      }
    }
    const hasNonZeroReturn = Object.values(realizedReturns).some((r) => Math.abs(r) > 1e-8);
    if (hasNonZeroReturn) {
      nextUpdates = base.updates + 1;
    }
  }

  const nextPoint = {
    index: activeCandle?.index ?? refLast?.index ?? base.equityCurve.length,
    timestamp,
    equity: nextEquity,
    benchmarkEquity,
    drawdownPct: Number(drawdownPct.toFixed(2)),
  };

  const nextCurve = sameBarUpdate
    ? [...prevCurve.slice(0, -1), nextPoint]
    : [...prevCurve.slice(-399), nextPoint];

  return {
    initialCapital: base.initialCapital,
    equity: nextEquity,
    peakEquity,
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(4)),
    activeRegime: nextRegime,
    regimeWeights: nextRegimeWeights,
    currentWeights: nextCurrentWeights,
    equityCurve: nextCurve,
    updates: nextUpdates,
    spectralSummary: nextSpectralSummary,
  };
}

export function computeAllocatorStats(allocator: DeskMetaAllocatorState) {
  const totalReturnPct =
    ((allocator.equity - allocator.initialCapital) / Math.max(1, allocator.initialCapital)) * 100;
  const curve = allocator.equityCurve;
  const benchStart = curve[0]?.benchmarkEquity ?? allocator.initialCapital;
  const benchEnd = curve[curve.length - 1]?.benchmarkEquity ?? allocator.initialCapital;
  const benchmarkReturnPct =
    benchStart > 0 ? ((benchEnd - benchStart) / benchStart) * 100 : 0;
  const alphaPct = totalReturnPct - benchmarkReturnPct;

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
  if (sharpeSampleReady) {
    const excess = returns.map((r) => r - RF_PER_BAR_15M);
    const mean = excess.reduce((s, r) => s + r, 0) / excess.length;
    const variance =
      excess.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, excess.length - 1);
    const std = Math.max(Math.sqrt(variance), 0.00025);
    sharpeRatio = (mean / std) * Math.sqrt(BARS_PER_YEAR_15M);
  }

  return {
    totalReturnPct,
    benchmarkReturnPct,
    alphaPct,
    sharpeRatio,
    sharpeSampleReady,
    sharpeSampleCount: returns.length,
    sharpeActiveBars: activeReturnBars,
  };
}
