import { getUsMarketCloseScheduleForTimestamp } from './data/marketCalendar';
import { getEtMinutesFromTimestamp } from './risk';
import type { MarketBreadthSnapshot } from './intelligence/breadth';
import { evaluateCzarAdvisory } from './intelligence/czarHook';
import type {
  Candle,
  CzarAdmissionEffect,
  CzarAttributionSnapshot,
  CzarBlockedStage,
  EntryFeatureSnapshot,
  FeatureContribution,
  MetaLabelWeights,
  ModelDecision,
  QuantAdmissionEffect,
  QuantSignalSnapshot,
  SignalAction,
  StrategyConfig,
  StrategyId,
  StrategyWeights,
} from './types';

export const DEFAULT_WEIGHTS: StrategyWeights = {
  emaCross: 1.15,
  rsi: 0.75,
  macd: 0.95,
  zScore: -0.55,
  volume: 0.4,
  bias: 0.05,
};

export const DEFAULT_META_WEIGHTS: MetaLabelWeights = {
  primaryConviction: 0.95,
  trendRegimeFit: 0.45,
  vwapFairness: 0.35,
  breadthAlignment: 0.4,
  residualSpread: 0.3,
  volatilityPenalty: -0.35,
  overlayAlignment: 0.32,
  bias: -0.15,
};

export const DEFAULT_STRATEGY_WEIGHTS: Record<StrategyId, StrategyWeights> = {
  'neural-perceptron': { ...DEFAULT_WEIGHTS },
  'mean-reversion': {
    emaCross: 0.45,
    rsi: 0.75,
    macd: 0.35,
    zScore: 1.05,
    volume: 0.35,
    bias: -0.05,
  },
  'regime-ensemble': {
    emaCross: 0.85,
    rsi: 0.65,
    macd: 0.75,
    zScore: 0.75,
    volume: 0.4,
    bias: 0.0,
  },
};

export const DEFAULT_STRATEGY_META_WEIGHTS: Record<StrategyId, MetaLabelWeights> = {
  'neural-perceptron': {
    primaryConviction: 0.38,
    trendRegimeFit: 0.2,
    vwapFairness: 0.0,
    breadthAlignment: 0.58,
    residualSpread: 0.2,
    volatilityPenalty: -0.55,
    overlayAlignment: 0.25,
    sessionCensoringPenalty: -1.45,
    bias: -0.41,
  },
  'mean-reversion': {
    primaryConviction: 0.38,
    trendRegimeFit: 0.32,
    vwapFairness: 0.35,
    breadthAlignment: 0.42,
    residualSpread: 0.45,
    volatilityPenalty: -0.5,
    overlayAlignment: 0.24,
    sessionCensoringPenalty: -1.45,
    bias: -0.14,
  },
  'regime-ensemble': {
    primaryConviction: 0.4,
    trendRegimeFit: 0.19,
    vwapFairness: 0.0,
    breadthAlignment: 0.52,
    residualSpread: 0.35,
    volatilityPenalty: -0.55,
    overlayAlignment: 0.26,
    sessionCensoringPenalty: -1.45,
    bias: -0.42,
  },
};

export function getDefaultWeightsForStrategy(strategyId?: StrategyId): StrategyWeights {
  return strategyId && DEFAULT_STRATEGY_WEIGHTS[strategyId]
    ? { ...DEFAULT_STRATEGY_WEIGHTS[strategyId] }
    : { ...DEFAULT_WEIGHTS };
}

export function getDefaultMetaWeightsForStrategy(strategyId?: StrategyId): MetaLabelWeights {
  return strategyId && DEFAULT_STRATEGY_META_WEIGHTS[strategyId]
    ? { ...DEFAULT_STRATEGY_META_WEIGHTS[strategyId] }
    : { ...DEFAULT_META_WEIGHTS };
}

export const STRATEGIES: Record<StrategyId, StrategyConfig> = {
  'neural-perceptron': {
    id: 'neural-perceptron',
    version: '1.9.4',
    name: 'Momentum Perceptron',
    summary:
      'Online regularized logistic scorer with Czar Factor 2.1, live cross-sectional RLE/LAA/CIS/VTP leadership overlay, ER×ATR chop guard, dynamic ER×RVOL barrier, ATR Chandelier trailing stop, and EV/Kelly gate.',
    confidenceThreshold: 0.62,
    maxPositionPct: 0.3,
    stopLossPct: 0.008,
    takeProfitPct: 0.012,
    learningRate: 0.04,
    feeBps: 1,
    useAtrSizingAndStops: true,
    useBreadthFilter: true,
    useTimeOfDayFilter: true,
    useVwapAnchor: true,
    useAdxRegimeGate: true,
    useBetaResidualSpread: true,
    useMetaLabeling: true,
    useEvKellyGate: true,
    useCzarFactor: true,
    useLiveQuantSignals: true,
    metaThreshold: 0.45,
    maxHoldingBars: 16,
    czarIntegrationMode: 'active',
    sleeveMode: 'live',
    evBufferMultiplier: 0.85,
    minEvFloorBps: 12,
  },
  'mean-reversion': {
    id: 'mean-reversion',
    version: '1.9.5',
    name: 'Mean-Reversion Z-Score',
    summary:
      'Live elastic mean-reversion sleeve with Czar Factor observational-only, live RLE/LAA/CIS/VTP overlay, net-positive Meta-Labeler training target, order-flow turn guard, and EV/Kelly gate.',
    confidenceThreshold: 0.6,
    maxPositionPct: 0.25,
    stopLossPct: 0.014,
    // Verified smooth Profit-Factor plateau across 55 real symbols (2.4%->2.8%->3.0%->3.2% rolls over past 3.0%):
    // frozen 50% OOS 3x20D +0.50% (63.9% WR)->+1.13% (64.9% WR), NOV -0.26%->+0.20%, DEC PF 1.22->1.69;
    // IS=99% 40D +0.84% (PF 1.28)->+1.17% (PF 1.34), 10D +1.15% (PF 2.17)->+1.40% (PF 2.32).
    takeProfitPct: 0.03,
    learningRate: 0.03,
    feeBps: 1,
    useAtrSizingAndStops: true,
    useBreadthFilter: true,
    useTimeOfDayFilter: true,
    useVwapAnchor: true,
    useAdxRegimeGate: true,
    useBetaResidualSpread: true,
    useMetaLabeling: true,
    useEvKellyGate: true,
    useCzarFactor: false,
    useLiveQuantSignals: true,
    // Verified across 56 real symbols (5/5 windows improved on return, WR & PF):
    // 3x20D -0.30%->+0.86% (56% WR), 40D +0.02%->+0.80% (64% WR, PF 2.01), DEC +0.21%->+0.67% (74% WR, PF 2.91), 10D 74%->85% WR.
    metaThreshold: 0.58,
    maxHoldingBars: 14,
    czarIntegrationMode: 'observational',
    sleeveMode: 'live',
    evBufferMultiplier: 0.35,
    minEvFloorBps: 5,
  },
  'regime-ensemble': {
    id: 'regime-ensemble',
    version: '1.9.4',
    name: 'Regime-Adaptive Ensemble',
    summary:
      'Reference live sleeve combining ATR volatility parity, ADX(14), Czar Factor 2.1 routing, damp-only RLE/LAA/CIS/VTP live overlay, ER×ATR chop guard, ATR Chandelier trailing stops, and EV/Kelly gating.',
    confidenceThreshold: 0.6,
    maxPositionPct: 0.35,
    stopLossPct: 0.016,
    takeProfitPct: 0.032,
    learningRate: 0.04,
    feeBps: 1,
    useAtrSizingAndStops: true,
    useBreadthFilter: true,
    useTimeOfDayFilter: true,
    useVwapAnchor: true,
    useAdxRegimeGate: true,
    useBetaResidualSpread: true,
    useMetaLabeling: true,
    useEvKellyGate: true,
    useCzarFactor: true,
    useLiveQuantSignals: true,
    // Verified across 56 real symbols (smooth plateau 0.45->0.50->0.52, matching live ledgers where meta>=0.50 won 70.6% WR):
    // 3x20D -3.63%->+0.08% (+3.71%), 40D -2.35%->+0.11% (+2.46%), DEC -0.49%->+0.41% (70% WR, PF 1.40).
    metaThreshold: 0.52,
    maxHoldingBars: 18,
    czarIntegrationMode: 'observational',
    sleeveMode: 'live',
    evBufferMultiplier: 0.35,
    minEvFloorBps: 5,
  },
};

export const STRATEGY_LIST: StrategyConfig[] = Object.values(STRATEGIES);

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-Math.max(-10, Math.min(10, x))));
}

function clampValue(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function computeAtrScaledRiskGuards(
  candle: Candle,
  config: StrategyConfig
): { stopLossPct: number; takeProfitPct: number; sizeScale: number } {
  if (!config.useAtrSizingAndStops) {
    return {
      stopLossPct: config.stopLossPct,
      takeProfitPct: config.takeProfitPct,
      sizeScale: 1,
    };
  }
  const atrPct = candle.atr14 / Math.max(0.01, candle.close);
  // 1.05% reflects real 15-min large-cap US equity ATR baseline; 0.75x stop floor (pre-ADR-0011) keeps stops/targets proportional to calm intraday ranges
  const volRatio = atrPct / 0.0105;
  const maxStopScale = config.id === 'mean-reversion' ? 1.38 : 1.28;
  const stopScale = Math.max(0.75, Math.min(maxStopScale, volRatio));
  const sizeScale = Math.max(0.3, Math.min(1.0, 0.0095 / Math.max(0.005, atrPct)));

  return {
    stopLossPct: Math.max(0.005, Math.min(0.05, config.stopLossPct * stopScale)),
    takeProfitPct: Math.max(0.009, Math.min(0.09, config.takeProfitPct * stopScale)),
    sizeScale,
  };
}

export function computeSmoothedVolumeBaseline(candles: Candle[], latest: Candle): number {
  const recentVols: number[] = [];
  const start = Math.max(0, candles.length - 21);
  for (let i = start; i < candles.length - 1; i++) {
    const bar = candles[i];
    if (bar && bar.volume > 0 && (!latest.isRegularHours || bar.isRegularHours)) {
      recentVols.push(bar.volume);
    }
  }
  if (recentVols.length === 0) {
    return Math.max(0, latest.volume);
  }
  recentVols.sort((a, b) => a - b);
  const mid = Math.floor(recentVols.length / 2);
  const medianVol =
    recentVols.length % 2 === 1
      ? recentVols[mid]
      : 0.5 * (recentVols[mid - 1] + recentVols[mid]);
  if (latest.volume <= 0) {
    return medianVol;
  }
  return Math.max(1, 0.7 * medianVol + 0.3 * latest.volume);
}

export function isEnsembleTrendingCandle(
  current: Candle,
  emaSpreadPct: number,
  useAdxRegimeGate = true
): boolean {
  const volRatio = current.atr14 / Math.max(0.01, current.close);
  return (
    current.regime === 'Trend Up' ||
    current.regime === 'Trend Down' ||
    (useAdxRegimeGate && current.adx14 >= 25) ||
    Math.abs(emaSpreadPct) > 0.65 ||
    volRatio > 0.022
  );
}

export function extractModelFeatures(
  candles: Candle[],
  breadth?: MarketBreadthSnapshot,
  primaryConfidence?: number,
  metaPassProb?: number,
  quantSignal?: QuantSignalSnapshot,
  options?: {
    strategyId?: StrategyId;
    isTrendingEnsemble?: boolean;
    useAdxRegimeGate?: boolean;
    useLiveQuantSignals?: boolean;
  }
): EntryFeatureSnapshot {
  const current = candles[candles.length - 1];
  const prev = candles[Math.max(0, candles.length - 2)];
  const emaSpread = ((current.ema9 - current.ema21) / Math.max(0.01, current.ema21)) * 100;
  const rsiCentered = (50 - current.rsi14) / 25;
  const macdNorm = (current.macdHist / Math.max(0.01, current.atr14)) * 1.4;
  const macdAccel = ((current.macdHist - prev.macdHist) / Math.max(0.01, current.atr14)) * 1.2;
  const barDir = Math.sign(current.close - current.open);
  const clampedVolZ = Math.min(2, Math.max(-2, current.volumeZ));
  const volAligned =
    barDir < 0 && clampedVolZ < 0
      ? 0
      : barDir === 0
        ? Math.min(0, clampedVolZ * 0.25)
        : barDir * clampedVolZ * 0.5;

  const hlSpan = current.high - current.low;
  const clv = clampValue(
    current.clv ??
      (hlSpan > 1e-6 ? ((current.close - current.low) - (current.high - current.close)) / hlSpan : 0),
    -1,
    1
  );
  const rvol20 = current.rvol20 ?? Math.max(0.25, 1 + (current.volumeZ ?? 0) * 0.35);

  const atrPct = (current.atr14 / Math.max(0.01, current.close)) * 100;
  const isBearishTrend = emaSpread < -0.25 && current.minusDi14 > current.plusDi14;

  return {
    emaSpread,
    rsiCentered,
    macdNorm: macdNorm + macdAccel * 0.5,
    zScore20: current.zScore20,
    volAligned,
    vwapDistPct: current.vwapDistancePct,
    adx14: current.adx14,
    plusDi14: current.plusDi14,
    minusDi14: current.minusDi14,
    regime: current.regime,
    macdHist: current.macdHist,
    breadthRollingTop: Boolean(
      breadth && breadth.aboveEma21Pct >= 62 && breadth.advancingCount < breadth.decliningCount
    ),
    isBearishTrend,
    atrPct,
    atrPct20Norm: current.atrPct20Norm ?? 1,
    er5: current.er5 ?? 0.5,
    er20: current.er20 ?? 0.5,
    betaToSpy: breadth?.betaToSpy,
    corrToSpy: breadth?.corrToSpy,
    residualZScore20: breadth?.residualZScore20,
    intradayRelStrengthVsSpy: breadth?.intradayRelStrengthVsSpy,
    breadthSupport: breadth ? (breadth.aboveEma21Pct - 50) / 50 : undefined,
    clv,
    rvol20,
    obsRangeImpactZ: current.obsRangeImpactZ,
    vwapReclaim: Boolean(current.vwapReclaim),
    liquiditySweepReclaim: Boolean(current.liquiditySweepReclaim),
    primaryConfidence,
    metaPassProb,
    sessionCensoring: computeSessionCensoring(
      current.timestamp,
      current.isRegularHours,
      12,
      typeof current.barEpochMs === 'number' && Number.isFinite(current.barEpochMs)
        ? new Date(current.barEpochMs).getUTCFullYear()
        : undefined
    ),
    czarFactor: current.czarFactor,
    czarFactorRaw: current.czarFactorRaw,
    czarTrend: current.czarTrend,
    czarTrendDelta: current.czarTrendDelta,
    czarImpulse: current.czarImpulse,
    czarVolZ: current.czarVolZ,
    czarVolNormTier: current.czarVolNormTier,
    czarRegimeScale: current.czarRegimeScale,
    czarTailExcess: current.czarTailExcess,
    czarYield: current.czarYield,
    czarElasticEnergy: current.czarElasticEnergy,
    czarFracturePower: current.czarFracturePower,
    czarLiquidityFriction: current.czarLiquidityFriction,
    czarLiquidityRegime: current.czarLiquidityRegime,
    czarElasticState: current.czarElasticState,
    ...(quantSignal
      ? {
          rleRaw: quantSignal.rleRaw,
          rleZ: quantSignal.rleZ,
          rleRankPct: quantSignal.rleRankPct,
          rlePersistence: quantSignal.rlePersistence,
          rleInfoRatio: quantSignal.rleInfoRatio,
          laaScore: quantSignal.laaScore,
          cisScore: quantSignal.cisScore,
          vtpScore: quantSignal.vtpScore,
          quantScoreDelta: quantSignal.quantScoreDelta,
          quantSizeScale: quantSignal.quantSizeScale,
        }
      : {}),
    overlayAlignment: (() => {
      const includeQuant = options?.useLiveQuantSignals !== false;
      const resolvedTrending =
        options?.strategyId === 'regime-ensemble'
          ? (options.isTrendingEnsemble ??
            isEnsembleTrendingCandle(current, emaSpread, options.useAdxRegimeGate ?? true))
          : options?.strategyId === 'neural-perceptron'
            ? true
            : options?.strategyId === 'mean-reversion'
              ? false
              : options?.isTrendingEnsemble;
      return computeOverlayAlignmentFromPrimitives(
        {
          czarFactor: current.czarFactor,
          czarPriceZ: current.czarPriceZ,
          czarTrend: current.czarTrend,
          czarTrendDelta: current.czarTrendDelta,
          czarYield: current.czarYield,
          czarFracturePower: current.czarFracturePower,
          czarLiquidityRegime: current.czarLiquidityRegime,
          obsRangeImpactZ: current.obsRangeImpactZ,
          clv,
          rleZ: includeQuant ? quantSignal?.rleZ : undefined,
          rlePersistence: includeQuant ? quantSignal?.rlePersistence : undefined,
          laaScore: includeQuant ? quantSignal?.laaScore : undefined,
          vtpScore: includeQuant ? quantSignal?.vtpScore : undefined,
        },
        options?.strategyId,
        resolvedTrending
      );
    })(),
  };
}

export interface MetaFeatureVector {
  primaryConviction: number;
  trendRegimeFit: number;
  vwapFairness: number;
  breadthAlignment: number;
  residualSpread: number;
  volatilityPenalty: number;
  overlayAlignment?: number;
  sessionCensoring?: number;
}

/**
 * Causal EOD-horizon censoring factor in [0, 1].
 * Zero when >= 12 regular-session 15m intervals (3 hours) remain before 15:45 ET;
 * rises smoothly as 1 - sqrt(remaining / 12) when approaching EOD flatten, capturing
 * square-root dispersion compression against fixed round-trip transaction costs.
 */
export function computeSessionCensoring(
  timestamp?: string,
  isRegularHours = true,
  refBars = 12,
  explicitYear?: number
): number {
  if (!isRegularHours || !timestamp) return 0;
  const minsEt = getEtMinutesFromTimestamp(timestamp);
  if (minsEt === null) return 0;
  const minsCloseEt = minsEt + 15;
  const { flattenMins } = getUsMarketCloseScheduleForTimestamp(timestamp, explicitYear);
  const remainingBars = Math.max(0, Math.floor((flattenMins - minsCloseEt) / 15));
  if (remainingBars >= refBars) return 0;
  return Number(clampValue(1 - Math.sqrt(remainingBars / Math.max(1, refBars)), 0, 1).toFixed(4));
}

export function computeOverlayAlignmentFromPrimitives(
  input: {
    czarFactor?: number;
    czarPriceZ?: number;
    czarTrend?: number;
    czarTrendDelta?: number;
    czarYield?: number;
    czarFracturePower?: number;
    czarLiquidityRegime?: Candle['czarLiquidityRegime'];
    obsRangeImpactZ?: number;
    clv?: number;
    rleZ?: number;
    rlePersistence?: number;
    laaScore?: number;
    vtpScore?: number;
  },
  strategyId?: StrategyId,
  isTrendingEnsemble?: boolean
): number {
  const cf2 = input.czarFactor ?? 0;
  const zp = input.czarPriceZ ?? 0;
  const cTrend = input.czarTrend ?? 0;
  const cDelta = input.czarTrendDelta ?? 0;
  const cYield = input.czarYield ?? 0;
  const cPower = input.czarFracturePower;
  const cLiqRegime = input.czarLiquidityRegime;
  const clv = input.clv ?? 0;
  const impactZ = input.obsRangeImpactZ;
  const rleZ = input.rleZ;
  const rlePers = input.rlePersistence ?? 0.5;
  const laa = input.laaScore;
  const vtp = input.vtpScore;

  const isRevertMode =
    strategyId === 'mean-reversion' || (strategyId === 'regime-ensemble' && !isTrendingEnsemble);

  let czarAlign = 0;
  if (isRevertMode) {
    if (zp < 0 && cYield >= 0.18) {
      czarAlign = -0.68;
    } else if (
      (cf2 <= -0.8 && cYield < 0.12 && cDelta > 0) ||
      (zp <= -0.5 && typeof cPower === 'number' && cPower <= -0.06 && cLiqRegime !== 'fragile-vacuum')
    ) {
      czarAlign = cLiqRegime === 'absorption' ? 0.26 : 0.22;
    } else if (cf2 >= 1.25 && cYield < 0.05) {
      czarAlign = -0.42;
    }
  } else {
    if (zp < 0 && cYield >= 0.18) {
      czarAlign = -0.62;
    } else if (cTrend >= 0.4 && cf2 <= -0.55 && cYield < 0.12 && clv >= 0) {
      czarAlign = 0.22;
    } else if (cf2 >= 1.4 && cYield < 0.05) {
      czarAlign = -0.55;
    } else if (cf2 >= 1.0 && typeof cPower === 'number' && cPower <= -0.06) {
      czarAlign = -0.28;
    }
  }

  let quantAlign = 0;
  if (typeof rleZ === 'number') {
    if (isRevertMode) {
      if (rleZ < -0.25 && rlePers < 0.72 && clv >= 0.1) {
        quantAlign += 0.14 * clampValue((-rleZ - 0.2) / 1.1, 0, 1);
      } else if (rleZ > 0.55) {
        quantAlign -= 0.34 * clampValue((rleZ - 0.55) / 1.0, 0, 1);
      }
      if (typeof laa === 'number') {
        const laaL8 = -laa - 0.15 * laa * laa;
        if (laaL8 < -0.05) {
          quantAlign += clampValue(laaL8 * 0.65, -0.22, 0);
        } else if (laaL8 > 0.05) {
          quantAlign += clampValue(laaL8 * 0.35, 0, 0.12);
        }
      }
      if (typeof vtp === 'number' && vtp > 0.25) {
        quantAlign -= 0.22;
      }
    } else {
      // Remove rleZ >= 0.2 && rlePers >= 0.6 chase boost (RLE_Pers >= 0.50 loses across both WFO & Live).
      if (rlePers >= 0.5) {
        quantAlign -= 0.22 * clampValue((rlePers - 0.5) / 0.25, 0.25, 1);
      }
      if (rleZ > 1.05) {
        quantAlign -= 0.24 * clampValue((rleZ - 1.05) / 1.0, 0, 1);
      }
      if (typeof laa === 'number') {
        const laaL8 = -laa - 0.15 * laa * laa;
        if (laaL8 < -0.05) {
          quantAlign += clampValue(laaL8 * 0.65, -0.22, 0);
        } else if (laaL8 > 0.05) {
          quantAlign += clampValue(laaL8 * 0.3, 0, 0.1);
        }
      }
      if (typeof vtp === 'number' && vtp > 0.35 && (impactZ ?? 0) > 0.65) {
        quantAlign -= 0.26;
      }
    }
  }

  // Microstructure impact penalty is captured inside volatilityPenalty; overlayAlignment captures cross-overlay agreement (CF2.1 + Quant)
  const severeImpactDivergence =
    typeof impactZ === 'number' && impactZ > 1.1 && (rleZ ?? 0) <= 0
      ? -clampValue((impactZ - 1.1) * 0.25, 0, 0.35)
      : 0;

  return Number(clampValue(czarAlign + quantAlign + severeImpactDivergence, -1.35, 0.45).toFixed(4));
}

export function computeErAtrChopPenalty(er5 = 0.5, er20 = 0.5, atrNorm = 1): number {
  const erBlend = 0.6 * er5 + 0.4 * er20;
  // Penalize severe dead chop (<0.44 ER) and expanded-ATR volatility spikes (>0.95x ATR) without punishing calm consolidation
  const deadChop = Math.max(0, 0.44 - erBlend) * 1.65;
  const highVolChop = Math.max(0, atrNorm - 0.95) * (0.28 + 1.45 * (1 - erBlend));
  return clampValue(deadChop + highVolChop, 0, 2.2);
}

/**
 * P4 soft conviction ceiling for cross-sectional BUY ranking:
 * Keeps probability logging/gates intact while penalizing extreme extended blow-offs above 0.64
 * (CPCV + live holdout tournament: LIVE_t = +3.01 vs legacy linear -2.78).
 */
export function computeSoftConvictionRank(prob: number, ceiling = 0.64): number {
  if (!Number.isFinite(prob)) return 0;
  return Math.min(prob, ceiling) - 2 * Math.max(0, prob - ceiling);
}

export function computeDynamicVerticalBarrier(
  candle: Candle,
  baseMaxHoldingBars: number
): { effectiveMaxBars: number; rvol: number; erBlend: number } {
  const er5 = candle.er5 ?? 0.5;
  const er20 = candle.er20 ?? 0.5;
  const erBlend = 0.6 * er5 + 0.4 * er20;
  const rvol = candle.rvol20 ?? Math.max(0.25, 1 + (candle.volumeZ ?? 0) * 0.35);

  let scale = 1.0;
  if (erBlend >= 0.58 && rvol >= 1.25) {
    scale = 1.25;
  } else if (erBlend < 0.32) {
    scale = rvol >= 1.25 ? 0.52 : 0.62;
  } else if (erBlend < 0.45) {
    scale = 0.78;
  }

  const minBars = Math.max(4, Math.round(baseMaxHoldingBars * 0.45));
  const maxBars = Math.min(36, Math.round(baseMaxHoldingBars * 1.35));
  const effectiveMaxBars = Math.max(
    minBars,
    Math.min(maxBars, Math.round(baseMaxHoldingBars * scale))
  );

  return { effectiveMaxBars, rvol, erBlend };
}

export function computeSessionEvAndKelly(params: {
  candle: Candle;
  config: StrategyConfig;
  guards: { stopLossPct: number; takeProfitPct: number; sizeScale: number };
  winProb: number;
  effectiveMaxBars: number;
  flattenBeforeClose?: boolean;
  assumedEquity?: number;
  smoothedVolume?: number;
  calibration?: {
    winRate?: number;
    avgWinPct?: number;
    avgLossPct?: number;
    sampleCount?: number;
  };
}): {
  netEvBps: number;
  evFloorBps: number;
  roundTripCostBps: number;
  kellyScale: number;
  remainingSessionBars: number;
} {
  const {
    candle,
    config,
    guards,
    winProb,
    effectiveMaxBars,
    flattenBeforeClose = true,
    assumedEquity = 100000,
    smoothedVolume,
    calibration,
  } = params;

  // 15-minute bars are timestamped by bar start; add 15m so finalized bars measure time remaining from actual close
  const minsEt = getEtMinutesFromTimestamp(candle.timestamp);
  const minsCloseEt = minsEt !== null ? minsEt + 15 : null;
  const { flattenMins } = getUsMarketCloseScheduleForTimestamp(
    candle.timestamp,
    typeof candle.barEpochMs === 'number' && Number.isFinite(candle.barEpochMs)
      ? new Date(candle.barEpochMs).getUTCFullYear()
      : undefined
  );
  const remainingSessionBars =
    flattenBeforeClose && candle.isRegularHours && minsCloseEt !== null
      ? Math.max(0, Math.floor((flattenMins - minsCloseEt) / 15))
      : effectiveMaxBars;

  const horizonRatio = Math.max(0.25, remainingSessionBars) / Math.max(1, effectiveMaxBars);
  const symHorizonFactor =
    remainingSessionBars >= 2
      ? Math.min(1, Math.max(0.58, Math.pow(horizonRatio, 0.42)))
      : Math.min(1, Math.max(0.42, Math.pow(horizonRatio, 0.55)));
  const rewardHorizonFactor =
    remainingSessionBars <= 1 ? Math.min(1, Math.pow(horizonRatio, 0.68)) : symHorizonFactor;
  const riskHorizonFactor =
    remainingSessionBars <= 1
      ? Math.min(1, Math.max(0.48, Math.pow(horizonRatio, 0.45)))
      : symHorizonFactor;

  const estShares = Math.floor(
    (assumedEquity * config.maxPositionPct * guards.sizeScale) / Math.max(0.01, candle.close)
  );
  // Use smoothed baseline volume (when provided) blended with bar volume to resist single-venue IEX flicker
  const effectiveVolume =
    typeof smoothedVolume === 'number' && smoothedVolume > 0
      ? Math.max(1, candle.volume > 0 ? Math.min(smoothedVolume, candle.volume * 3.5) : smoothedVolume)
      : candle.volume;
  const participation = effectiveVolume > 0 ? estShares / effectiveVolume : 0;
  const estImpactBps = Math.min(25, 1.0 + Math.sqrt(Math.max(0, participation)) * 35);
  const atrNorm = candle.atrPct20Norm ?? 1;
  const rangeImpactZ = typeof candle.obsRangeImpactZ === 'number' ? candle.obsRangeImpactZ : 0;
  // Expanded-ATR / wide-impact bars suffer materially higher adverse selection & stop-out slippage
  const volFrictionBps = Math.min(
    32,
    Math.max(0, atrNorm - 1.0) * 18 + Math.max(0, rangeImpactZ - 0.35) * 14
  );
  const roundTripCostBps = 2 * config.feeBps + 2 * estImpactBps;

  // Bounded Beta-Binomial empirical shrinkage prevents short morning cold streaks from locking out calm afternoon edges
  const rawModelProb = clampValue(winProb, 0.25, 0.72);
  const sampleCount = calibration?.sampleCount ?? 0;
  const empWeight = sampleCount > 0 ? Math.min(0.22, sampleCount / (sampleCount + 28)) : 0;
  const empWinRate = clampValue(calibration?.winRate ?? 0.5, 0.38, 0.68);
  const blendedProb = (1 - empWeight) * rawModelProb + empWeight * empWinRate;
  const highVolProbTrim = atrNorm > 1.05 ? clampValue((atrNorm - 1.05) * 0.06, 0, 0.04) : 0;
  const pWin = clampValue(0.88 * blendedProb + 0.12 * 0.5 - highVolProbTrim, 0.05, 0.78);

  // Align expected reward & risk bps fairly without deflating calm-ER afternoon targets
  const er5 = candle.er5 ?? 0.5;
  const mrExpectedTargetPct = Math.min(
    guards.takeProfitPct,
    Math.max(guards.stopLossPct * 1.15, guards.takeProfitPct * 0.72)
  );
  const baseTargetPct =
    config.id === 'mean-reversion'
      ? mrExpectedTargetPct * (0.88 + 0.12 * er5)
      : guards.takeProfitPct * (0.86 + 0.14 * er5);
  const boundedCalWin =
    calibration?.avgWinPct && calibration.avgWinPct > 0
      ? clampValue(calibration.avgWinPct, guards.stopLossPct * 0.95, guards.takeProfitPct * 1.15)
      : baseTargetPct;
  const boundedCalLoss =
    calibration?.avgLossPct && calibration.avgLossPct > 0
      ? clampValue(calibration.avgLossPct, guards.stopLossPct * 0.75, guards.stopLossPct * 1.2)
      : guards.stopLossPct;
  const empRewardPct =
    calibration?.avgWinPct && calibration.avgWinPct > 0
      ? (1 - empWeight) * baseTargetPct + empWeight * boundedCalWin
      : baseTargetPct;
  const empLossPct =
    calibration?.avgLossPct && calibration.avgLossPct > 0
      ? (1 - empWeight) * guards.stopLossPct + empWeight * boundedCalLoss
      : guards.stopLossPct;

  const rewardBps = empRewardPct * 10000 * rewardHorizonFactor;
  const riskBps = Math.max(25, empLossPct * 10000 * riskHorizonFactor);
  const grossEvBps = pWin * rewardBps - (1 - pWin) * riskBps;
  const netEvBps = Number((grossEvBps - roundTripCostBps - volFrictionBps).toFixed(2));
  const evFloorMult =
    typeof config.evBufferMultiplier === 'number' && Number.isFinite(config.evBufferMultiplier)
      ? Math.max(0.1, config.evBufferMultiplier)
      : 0.35;
  const evFloorMin =
    typeof config.minEvFloorBps === 'number' && Number.isFinite(config.minEvFloorBps)
      ? Math.max(0, config.minEvFloorBps)
      : 5;
  const evFloorBps = Number(Math.max(evFloorMin, roundTripCostBps * evFloorMult).toFixed(2));

  // True cost-adjusted half-Kelly scaling across [0.55, 1.15] proportional to net edge per unit reward
  const netEdgeFraction = Math.max(0, netEvBps / Math.max(1, rewardBps));
  const halfKelly = 0.5 * netEdgeFraction;
  const kellyScale = Number(
    clampValue(0.55 + (halfKelly / 0.22) * 0.6, 0.55, 1.15).toFixed(3)
  );

  return {
    netEvBps,
    evFloorBps,
    roundTripCostBps: Number(roundTripCostBps.toFixed(2)),
    kellyScale,
    remainingSessionBars,
  };
}

export function extractMetaFeatures(
  candle: Candle,
  primaryConfidence: number,
  breadth?: MarketBreadthSnapshot,
  strategyId?: StrategyId,
  overlayOptions?: {
    quantSignal?: QuantSignalSnapshot;
    isTrendingEnsemble?: boolean;
  }
): MetaFeatureVector {
  const er5 = candle.er5 ?? 0.5;
  const er20 = candle.er20 ?? 0.5;
  const atrNorm = candle.atrPct20Norm ?? 1;
  const baseChop = computeErAtrChopPenalty(er5, er20, atrNorm);
  const rvol20 = candle.rvol20 ?? Math.max(0.25, 1 + (candle.volumeZ ?? 0) * 0.35);
  const hlSpan = candle.high - candle.low;
  const clv = clampValue(
    candle.clv ??
      (hlSpan > 1e-6 ? ((candle.close - candle.low) - (candle.high - candle.close)) / hlSpan : 0),
    -1,
    1
  );
  const emaSpreadPct = ((candle.ema9 - candle.ema21) / Math.max(0.01, candle.ema21)) * 100;
  const isBearishTrend = emaSpreadPct < -0.25 && candle.minusDi14 > candle.plusDi14;
  const corrConfidence = breadth
    ? clampValue((Math.abs(breadth.corrToSpy) - 0.15) / 0.35, 0, 1)
    : 1;

  // Legacy/strategy-agnostic fallback preserves sign invariants for direct unit tests omitting strategyId
  if (!strategyId) {
    return {
      primaryConviction: clampValue((primaryConfidence - 0.5) * 2, 0, 1),
      trendRegimeFit: isBearishTrend
        ? -clampValue((candle.adx14 - 20) / 15, 0, 1.2)
        : clampValue((candle.adx14 - 20) / 15, -1, 1.5),
      vwapFairness: clampValue(-Math.abs(candle.vwapDistancePct) / 2.5 + 0.4, -1, 0.6),
      breadthAlignment: breadth ? clampValue((breadth.aboveEma21Pct - 50) / 50, -1, 1) : 0,
      residualSpread: breadth
        ? clampValue(-(breadth.residualZScore20 ?? 0) / 2, -1.5, 1.5) * corrConfidence
        : 0,
      volatilityPenalty: baseChop,
    };
  }

  const erBlend = 0.6 * er5 + 0.4 * er20;
  const thinLiquidityPenalty = rvol20 < 0.7 ? clampValue((0.7 - rvol20) * 1.1, 0, 0.55) : 0;
  const atrExpansionPenalty = atrNorm > 1.0 ? clampValue((atrNorm - 1.0) * 1.25, 0, 0.72) : 0;
  const impactPenalty =
    typeof candle.obsRangeImpactZ === 'number' && candle.obsRangeImpactZ > 0.5
      ? clampValue((candle.obsRangeImpactZ - 0.5) * 0.35, 0, 0.45)
      : 0;
  const sessionCensoring = computeSessionCensoring(
    candle.timestamp,
    candle.isRegularHours,
    12,
    typeof candle.barEpochMs === 'number' && Number.isFinite(candle.barEpochMs)
      ? new Date(candle.barEpochMs).getUTCFullYear()
      : undefined
  );
  const calmChopDiscount = atrNorm < 0.9 && erBlend >= 0.2 ? 0.42 : 1.0;
  // Damp calmVolBonus as EOD approaches so dying afternoon U-shape volatility is not mistaken for calm trend continuation
  const calmVolBonus =
    atrNorm < 0.92 ? clampValue((0.92 - atrNorm) * 2.2, 0, 0.48) * (1 - sessionCensoring) : 0;

  const volatilityPenalty = clampValue(
    baseChop * calmChopDiscount + atrExpansionPenalty + impactPenalty + thinLiquidityPenalty,
    0,
    2.4
  );
  // Cap primary conviction boost at 0.70 so parabolic >=0.72 primary chases do not inflate Meta pass probability
  const primaryConviction = clampValue((Math.min(primaryConfidence, 0.7) - 0.54) * 1.8, 0, 0.55);

  const rangeVolChop = clampValue(
    Math.max(0, atrNorm - 1.0) * (1 - erBlend) * 1.5 + Math.max(0, 0.22 - erBlend) * 0.4,
    0,
    2.2
  );

  if (strategyId === 'mean-reversion') {
    const confirmedBounce =
      clv >= 0.15 || Boolean(candle.vwapReclaim) || Boolean(candle.liquiditySweepReclaim);
    let trendRegimeFit = 0;
    if (isBearishTrend || candle.regime === 'Trend Down') {
      trendRegimeFit = -clampValue(0.35 + Math.max(0, candle.adx14 - 16) / 14, 0.35, 1.35);
    } else if (candle.adx14 >= 26) {
      trendRegimeFit = -clampValue((candle.adx14 - 24) / 14, 0, 0.9) + calmVolBonus * 0.45;
    } else {
      trendRegimeFit =
        clampValue((26 - candle.adx14) / 14, 0, 0.85) +
        (confirmedBounce ? 0.25 : 0) +
        calmVolBonus * 0.75;
    }
    if (clv < -0.25 && !candle.vwapReclaim && !candle.liquiditySweepReclaim) {
      trendRegimeFit -= 0.45;
    }

    const vwapFairness =
      candle.vwapDistancePct < 0
        ? confirmedBounce
          ? clampValue(-candle.vwapDistancePct / 2.2, 0, 0.65)
          : clampValue(candle.vwapDistancePct / 2.2, -0.75, 0)
        : clampValue(0.25 - candle.vwapDistancePct / 2.0, -0.6, 0.3);

    const mrVolPenalty = clampValue(
      (atrNorm < 0.9 ? rangeVolChop * 0.45 : confirmedBounce ? rangeVolChop * 0.75 : rangeVolChop) +
        1.1 * atrExpansionPenalty +
        0.65 * impactPenalty +
        thinLiquidityPenalty,
      0,
      2.4
    );

    const overlayAlignment = computeOverlayAlignmentFromPrimitives(
      {
        czarFactor: candle.czarFactor,
        czarPriceZ: candle.czarPriceZ,
        czarTrend: candle.czarTrend,
        czarTrendDelta: candle.czarTrendDelta,
        czarYield: candle.czarYield,
        czarFracturePower: candle.czarFracturePower,
        czarLiquidityRegime: candle.czarLiquidityRegime,
        obsRangeImpactZ: candle.obsRangeImpactZ,
        clv,
        rleZ: overlayOptions?.quantSignal?.rleZ,
        rlePersistence: overlayOptions?.quantSignal?.rlePersistence,
        laaScore: overlayOptions?.quantSignal?.laaScore,
        vtpScore: overlayOptions?.quantSignal?.vtpScore,
      },
      strategyId,
      false
    );

    return {
      primaryConviction,
      trendRegimeFit: clampValue(trendRegimeFit, -1.5, 1.25),
      vwapFairness,
      breadthAlignment: breadth ? clampValue((breadth.aboveEma21Pct - 45) / 55, -1, 1) : 0,
      residualSpread: breadth
        ? clampValue(-(breadth.residualZScore20 ?? 0) / 2, -1.2, 1.2) * corrConfidence
        : 0,
      volatilityPenalty: mrVolPenalty,
      overlayAlignment,
      sessionCensoring,
    };
  }

  const breadthRollingTop =
    Boolean(breadth) &&
    breadth!.aboveEma21Pct >= 62 &&
    breadth!.advancingCount < breadth!.decliningCount;
  const rawBreadthAlign = breadth ? clampValue((breadth.aboveEma21Pct - 50) / 50, -1, 1) : 0;
  const adjustedBreadthAlign = breadthRollingTop ? -0.22 : rawBreadthAlign;

  if (strategyId === 'regime-ensemble') {
    const inUptrend = emaSpreadPct > 0.1 && candle.plusDi14 >= candle.minusDi14;
    const earlyTurnaround =
      !isBearishTrend &&
      (candle.vwapReclaim ||
        candle.liquiditySweepReclaim ||
        ((candle.czarTrendDelta ?? 0) >= 0.08 &&
          clv >= 0.2 &&
          candle.macdHist > 0 &&
          candle.plusDi14 >= candle.minusDi14 - 4));
    let trendRegimeFit = 0;
    if (earlyTurnaround && candle.regime === 'Trend Down') {
      trendRegimeFit = 0.05;
    } else if (isBearishTrend || candle.regime === 'Trend Down') {
      trendRegimeFit = -clampValue(0.4 + Math.max(0, candle.adx14 - 16) / 15, 0.4, 1.3);
    } else if (inUptrend) {
      const healthyPullback = candle.zScore20 >= -1.5 && candle.zScore20 <= 1.15 && clv >= -0.05;
      const extendedChase = candle.zScore20 > 1.45 || candle.vwapDistancePct > 1.75;
      const stretchPenalty = extendedChase
        ? -clampValue(
            0.35 +
              Math.max(0, candle.zScore20 - 1.4) * 0.55 +
              Math.max(0, candle.vwapDistancePct - 1.6) * 0.25,
            0.35,
            1.05
          )
        : 0;
      trendRegimeFit =
        clampValue((candle.adx14 - 18) / 16, 0, 0.85) +
        (healthyPullback ? 0.3 : stretchPenalty) +
        calmVolBonus;
    } else if (candle.regime === 'High Volatility') {
      trendRegimeFit = (clv >= 0.2 && candle.adx14 >= 18 ? 0.08 : -0.18) + calmVolBonus * 0.5;
    } else {
      trendRegimeFit =
        clampValue((22 - candle.adx14) / 18, -0.45, 0.35) +
        (clv >= 0.15 ? 0.15 : -0.25) +
        calmVolBonus;
    }

    const vwapFairness = clampValue(
      0.42 - Math.abs(candle.vwapDistancePct + 0.1) / 2.0,
      -0.9,
      0.55
    );
    const ensOverlayAlignment = computeOverlayAlignmentFromPrimitives(
      {
        czarFactor: candle.czarFactor,
        czarPriceZ: candle.czarPriceZ,
        czarTrend: candle.czarTrend,
        czarTrendDelta: candle.czarTrendDelta,
        czarYield: candle.czarYield,
        czarFracturePower: candle.czarFracturePower,
        czarLiquidityRegime: candle.czarLiquidityRegime,
        obsRangeImpactZ: candle.obsRangeImpactZ,
        clv,
        rleZ: overlayOptions?.quantSignal?.rleZ,
        rlePersistence: overlayOptions?.quantSignal?.rlePersistence,
        laaScore: overlayOptions?.quantSignal?.laaScore,
        vtpScore: overlayOptions?.quantSignal?.vtpScore,
      },
      strategyId,
      overlayOptions?.isTrendingEnsemble ?? inUptrend
    );

    return {
      primaryConviction,
      trendRegimeFit: clampValue(trendRegimeFit, -1.4, 1.35),
      vwapFairness,
      breadthAlignment: adjustedBreadthAlign,
      residualSpread: inUptrend
        ? breadth
          ? clampValue((breadth.intradayRelStrengthVsSpy ?? 0) / 1.5, -1.0, 1.0)
          : 0
        : breadth
          ? clampValue(-(breadth.residualZScore20 ?? 0) / 2.2, -1.2, 1.2) * corrConfidence
          : 0,
      volatilityPenalty,
      overlayAlignment: ensOverlayAlignment,
      sessionCensoring,
    };
  }

  // Momentum Perceptron meta-features: directional trend quality, calm compression bonus & exhaustion guard
  const overboughtWeak = candle.rsi14 >= 65 && clv <= -0.1;
  const trendOverextended = candle.zScore20 > 1.45 || candle.vwapDistancePct > 1.75;
  const stretchPenalty = trendOverextended
    ? clampValue(
        Math.max(0, candle.zScore20 - 1.35) * 0.58 +
          Math.max(0, candle.vwapDistancePct - 1.55) * 0.24,
        0.2,
        1.05
      )
    : 0;
  const healthyMomentumPullback =
    emaSpreadPct > 0 &&
    candle.plusDi14 >= candle.minusDi14 &&
    candle.zScore20 >= -0.75 &&
    candle.zScore20 <= 1.05 &&
    clv >= 0;
  const momTrendFit = isBearishTrend
    ? -clampValue(0.35 + Math.max(0, candle.adx14 - 16) / 15, 0.35, 1.3)
    : emaSpreadPct > 0 && candle.plusDi14 >= candle.minusDi14
      ? clampValue((candle.adx14 - 18) / 16, -0.25, 1.05) +
        (healthyMomentumPullback ? 0.25 : 0) +
        (overboughtWeak ? 0 : calmVolBonus) -
        stretchPenalty -
        (overboughtWeak ? 0.6 : 0)
      : clampValue((candle.adx14 - 22) / 18, -0.55, 0.5) +
        (overboughtWeak ? 0 : calmVolBonus) -
        stretchPenalty * 0.7 -
        (overboughtWeak ? 0.5 : 0);

  const momVwapFairness =
    candle.vwapDistancePct >= -0.35 && candle.vwapDistancePct <= 0.9
      ? 0.42
      : candle.vwapDistancePct > 0.9
        ? clampValue(0.42 - (candle.vwapDistancePct - 0.9) * 0.55, -0.9, 0.42)
        : clampValue(candle.vwapDistancePct * 0.55, -0.9, 0);

  const momOverlayAlignment = computeOverlayAlignmentFromPrimitives(
    {
      czarFactor: candle.czarFactor,
      czarPriceZ: candle.czarPriceZ,
      czarTrend: candle.czarTrend,
      czarTrendDelta: candle.czarTrendDelta,
      czarYield: candle.czarYield,
      czarFracturePower: candle.czarFracturePower,
      czarLiquidityRegime: candle.czarLiquidityRegime,
      obsRangeImpactZ: candle.obsRangeImpactZ,
      clv,
      rleZ: overlayOptions?.quantSignal?.rleZ,
      rlePersistence: overlayOptions?.quantSignal?.rlePersistence,
      laaScore: overlayOptions?.quantSignal?.laaScore,
      vtpScore: overlayOptions?.quantSignal?.vtpScore,
    },
    strategyId,
    true
  );

  return {
    primaryConviction,
    trendRegimeFit: clampValue(momTrendFit, -1.4, 1.35),
    vwapFairness: momVwapFairness,
    breadthAlignment: adjustedBreadthAlign,
    residualSpread: breadth
      ? clampValue((breadth.intradayRelStrengthVsSpy ?? 0) / 1.5, -1.0, 1.0)
      : 0,
    volatilityPenalty,
    overlayAlignment: momOverlayAlignment,
    sessionCensoring,
  };
}

export function evaluateMetaProbability(
  metaWeights: MetaLabelWeights,
  metaFeatures: MetaFeatureVector
): number {
  const logit =
    metaWeights.primaryConviction * metaFeatures.primaryConviction +
    metaWeights.trendRegimeFit * metaFeatures.trendRegimeFit +
    metaWeights.vwapFairness * metaFeatures.vwapFairness +
    metaWeights.breadthAlignment * metaFeatures.breadthAlignment +
    metaWeights.residualSpread * metaFeatures.residualSpread +
    metaWeights.volatilityPenalty * metaFeatures.volatilityPenalty +
    (metaWeights.overlayAlignment ?? 0) * (metaFeatures.overlayAlignment ?? 0) +
    (metaWeights.sessionCensoringPenalty ?? -1.45) * (metaFeatures.sessionCensoring ?? 0) +
    metaWeights.bias;
  return sigmoid(logit);
}

export function computeBollingerGateMetrics(candles: ReadonlyArray<Candle>): {
  pctB: number;
  bbWidthPct: number;
  bbWidthRank: number;
  bbWidthSlope3Pct: number;
} {
  const current = candles[candles.length - 1];
  const span = current.bbUpper20 - current.bbLower20;
  const pctB = span > 1e-8 ? (current.close - current.bbLower20) / span : 0.5;
  const bbWidthPct =
    current.bbMiddle20 > 0 ? ((current.bbUpper20 - current.bbLower20) / current.bbMiddle20) * 100 : 0;

  const startIdx = Math.max(0, candles.length - 61);
  let leCount = 0;
  let priorCount = 0;
  for (let i = startIdx; i < candles.length - 1; i++) {
    const bc = candles[i];
    const bw = bc.bbMiddle20 > 0 ? ((bc.bbUpper20 - bc.bbLower20) / bc.bbMiddle20) * 100 : 0;
    if (bw <= bbWidthPct) leCount++;
    priorCount++;
  }
  const bbWidthRank = priorCount > 0 ? (100 * leCount) / priorCount : 50;

  const prev3 = candles[candles.length - 4];
  const w3 =
    prev3 && prev3.bbMiddle20 > 0
      ? ((prev3.bbUpper20 - prev3.bbLower20) / prev3.bbMiddle20) * 100
      : bbWidthPct;
  const bbWidthSlope3Pct = w3 > 1e-8 ? ((bbWidthPct - w3) / w3) * 100 : 0;

  return { pctB, bbWidthPct, bbWidthRank, bbWidthSlope3Pct };
}

/**
 * Computes strictly causal intraday session CVD (CLV-weighted signed volume) and its
 * short-horizon turn (`flowTilt`), inspired by Cartea & Jaimungal (2016) order-flow tilting.
 * Matches the validated WFO/CPCV index convention (`cvdSeries[len - 3]` when `len >= 3`).
 */
export function computeSessionOrderFlowMetrics(candles: ReadonlyArray<Candle>): {
  sessionCvd: number;
  flowTilt: number;
  sessionBars: number;
} {
  if (candles.length === 0) {
    return { sessionCvd: 0, flowTilt: 0, sessionBars: 0 };
  }
  const latest = candles[candles.length - 1];
  const dayKey = latest.timestamp.trim().split(/[\sT]+/)[0] ?? '';
  let startIdx = candles.length - 1;
  while (
    startIdx > 0 &&
    (candles[startIdx - 1].timestamp.trim().split(/[\sT]+/)[0] ?? '') === dayKey
  ) {
    startIdx--;
  }
  let cumVol = 0;
  let cumSignedVol = 0;
  const cvdSeries: number[] = [];
  for (let i = startIdx; i < candles.length; i++) {
    const c = candles[i];
    if (i < candles.length - 1 && !c.isRegularHours) continue;
    const range = c.high - c.low;
    const clv = Number.isFinite(c.clv)
      ? (c.clv as number)
      : range > 1e-6
        ? ((c.close - c.low) - (c.high - c.close)) / range
        : 0;
    const vol = Math.max(0, c.volume);
    cumVol += vol;
    cumSignedVol += clv * vol;
    cvdSeries.push(cumVol > 0 ? cumSignedVol / cumVol : 0);
  }
  const sessionCvd = cvdSeries[cvdSeries.length - 1] ?? 0;
  const prevRef =
    cvdSeries.length >= 3 ? cvdSeries[cvdSeries.length - 3] : (cvdSeries[0] ?? 0);
  return {
    sessionCvd,
    flowTilt: sessionCvd - prevRef,
    sessionBars: cvdSeries.length,
  };
}

export function evaluateModel(
  symbol: string,
  candles: Candle[],
  config: StrategyConfig,
  weights: StrategyWeights,
  hasOpenPosition: boolean,
  unrealizedPnlPct: number,
  breadth?: MarketBreadthSnapshot,
  metaContext?: {
    metaWeights?: MetaLabelWeights;
    barsHeld?: number;
    highWaterPrice?: number;
    avgEntryPrice?: number;
    cusumLocked?: boolean;
    flattenBeforeClose?: boolean;
    enforceMarketHours?: boolean;
    assumedEquity?: number;
    quantSignal?: QuantSignalSnapshot;
    calibration?: {
      winRate?: number;
      avgWinPct?: number;
      avgLossPct?: number;
      sampleCount?: number;
    };
  }
): ModelDecision {
  const current = candles[candles.length - 1];
  const guards = computeAtrScaledRiskGuards(current, config);

  const avgEntryPrice = metaContext?.avgEntryPrice;
  const barsHeld = metaContext?.barsHeld;

  // Triple-Barrier 1: Lower Stop-Loss Barrier (intrabar low + close check, never vetoed)
  const stopPrice =
    hasOpenPosition && typeof avgEntryPrice === 'number' && avgEntryPrice > 0
      ? Number((avgEntryPrice * (1 - guards.stopLossPct)).toFixed(4))
      : undefined;
  const validBarRange =
    current.low > 0 && current.low <= current.high && (current.open <= 0 || current.low <= current.open);
  const intrabarStopBreached =
    Boolean(
      stopPrice &&
        typeof barsHeld === 'number' &&
        barsHeld >= 1 &&
        validBarRange &&
        current.low <= stopPrice
    );
  if (hasOpenPosition && (unrealizedPnlPct <= -guards.stopLossPct || intrabarStopBreached)) {
    const executionPriceOverride =
      stopPrice && (barsHeld === undefined || barsHeld >= 1) && validBarRange
        ? current.open > 0 && current.open < stopPrice
          ? Number(current.open.toFixed(4))
          : stopPrice
        : undefined;
    const triggeredPnlPct =
      executionPriceOverride && typeof avgEntryPrice === 'number' && avgEntryPrice > 0
        ? (executionPriceOverride - avgEntryPrice) / avgEntryPrice
        : unrealizedPnlPct;
    const triggerTag = intrabarStopBreached && unrealizedPnlPct > -guards.stopLossPct ? 'Intrabar ' : '';
    return {
      symbol,
      candleIndex: current.index,
      timestamp: current.timestamp,
      action: 'SELL',
      confidence: 0.96,
      score: -2.5,
      ...(executionPriceOverride !== undefined ? { executionPriceOverride } : {}),
      rationale: `${triggerTag}${config.useAtrSizingAndStops ? 'ATR-adjusted stop-loss' : 'Stop-loss'} triggered at ${(triggeredPnlPct * 100).toFixed(2)}% (limit -${(guards.stopLossPct * 100).toFixed(2)}%).`,
      contributions: [
        { label: 'Risk Guard', rawValue: `${(triggeredPnlPct * 100).toFixed(2)}%`, contribution: -2.5 },
      ],
    };
  }

  // Triple-Barrier 2: Upper Take-Profit Barrier (never vetoed)
  if (hasOpenPosition && unrealizedPnlPct >= guards.takeProfitPct) {
    return {
      symbol,
      candleIndex: current.index,
      timestamp: current.timestamp,
      action: 'SELL',
      confidence: 0.92,
      score: -2.1,
      rationale: `${config.useAtrSizingAndStops ? 'ATR-adjusted target' : 'Take-profit target'} reached at +${(unrealizedPnlPct * 100).toFixed(2)}% (goal +${(guards.takeProfitPct * 100).toFixed(2)}%).`,
      contributions: [
        { label: 'Profit Target', rawValue: `+${(unrealizedPnlPct * 100).toFixed(2)}%`, contribution: -2.1 },
      ],
    };
  }

  // Triple-Barrier 3: Dynamic Joint ER × RVOL Vertical Time-Horizon Barrier
  const { effectiveMaxBars, rvol, erBlend } = computeDynamicVerticalBarrier(
    current,
    config.maxHoldingBars
  );
  if (
    hasOpenPosition &&
    config.useMetaLabeling &&
    config.maxHoldingBars > 0 &&
    typeof barsHeld === 'number' &&
    barsHeld >= effectiveMaxBars
  ) {
    return {
      symbol,
      candleIndex: current.index,
      timestamp: current.timestamp,
      action: 'SELL',
      confidence: 0.88,
      score: -1.8,
      rationale: `Triple-Barrier vertical horizon (${barsHeld}/${effectiveMaxBars} bars; ER ${(erBlend * 100).toFixed(0)}%, RVOL ${rvol.toFixed(2)}x) reached; closing to lock outcome label.`,
      contributions: [
        { label: 'Time Barrier', rawValue: `${barsHeld}/${effectiveMaxBars}b`, contribution: -1.8 },
      ],
    };
  }

  // Trailing Profit Lock: protect winning positions when intraday momentum stalls above 55% of target
  const prevBar = candles[Math.max(0, candles.length - 2)];
  if (
    hasOpenPosition &&
    unrealizedPnlPct >= guards.takeProfitPct * 0.55 &&
    ((current.macdHist < prevBar.macdHist && current.close < current.ema9) ||
      (current.zScore20 > 1.75 && current.rsi14 > 72))
  ) {
    return {
      symbol,
      candleIndex: current.index,
      timestamp: current.timestamp,
      action: 'SELL',
      confidence: 0.9,
      score: -1.9,
      rationale: `Trailing profit lock triggered at +${(unrealizedPnlPct * 100).toFixed(2)}% as short-term momentum faded above target midpoint.`,
      contributions: [
        { label: 'Trailing Lock', rawValue: `+${(unrealizedPnlPct * 100).toFixed(2)}%`, contribution: -1.9 },
      ],
    };
  }

  // ATR Chandelier Trailing Stop + Breakeven Step-Up (Momentum & Ensemble)
  const highWaterPrice = metaContext?.highWaterPrice;
  if (
    hasOpenPosition &&
    config.id !== 'mean-reversion' &&
    typeof highWaterPrice === 'number' &&
    typeof avgEntryPrice === 'number' &&
    avgEntryPrice > 0 &&
    highWaterPrice > avgEntryPrice
  ) {
    const peakGainPct = (highWaterPrice - avgEntryPrice) / avgEntryPrice;
    const drawFromPeakPct = (highWaterPrice - current.close) / highWaterPrice;
    const atrTrailPct = clampValue(
      Math.max(guards.stopLossPct * 0.85, (current.atr14 / Math.max(0.01, current.close)) * 2.2),
      0.008,
      0.032
    );
    const hitChandelier =
      peakGainPct >= guards.stopLossPct * 0.55 &&
      drawFromPeakPct >= atrTrailPct * 0.72 &&
      (barsHeld === undefined || barsHeld >= 1);
    const hitBreakevenStop =
      peakGainPct >= guards.stopLossPct * 0.75 &&
      unrealizedPnlPct <= 0.001 &&
      (barsHeld === undefined || barsHeld >= 1);
    if (hitChandelier || hitBreakevenStop) {
      return {
        symbol,
        candleIndex: current.index,
        timestamp: current.timestamp,
        action: 'SELL',
        confidence: 0.89,
        score: -1.85,
        rationale: `ATR Chandelier trailing stop exited at ${(unrealizedPnlPct * 100).toFixed(2)}% (pulled back -${(drawFromPeakPct * 100).toFixed(2)}% from +${(peakGainPct * 100).toFixed(2)}% peak).`,
        contributions: [
          {
            label: 'Chandelier Stop',
            rawValue: `-${(drawFromPeakPct * 100).toFixed(2)}%`,
            contribution: -1.85,
          },
        ],
      };
    }
  }

  // Mean-Reversion Peak-Pullback / Breakeven Protection: stop winning dip bounces from reversing to full stop-loss
  if (
    hasOpenPosition &&
    config.id === 'mean-reversion' &&
    typeof highWaterPrice === 'number' &&
    typeof avgEntryPrice === 'number' &&
    avgEntryPrice > 0 &&
    highWaterPrice > avgEntryPrice
  ) {
    const peakGainPct = (highWaterPrice - avgEntryPrice) / avgEntryPrice;
    if (
      peakGainPct >= guards.stopLossPct * 0.7 &&
      unrealizedPnlPct <= Math.max(0.001, peakGainPct * 0.25) &&
      (barsHeld === undefined || barsHeld >= 1)
    ) {
      return {
        symbol,
        candleIndex: current.index,
        timestamp: current.timestamp,
        action: 'SELL',
        confidence: 0.87,
        score: -1.8,
        rationale: `Mean-reversion profit protection exited at +${(unrealizedPnlPct * 100).toFixed(2)}% after +${(peakGainPct * 100).toFixed(2)}% bounce peak.`,
        contributions: [
          {
            label: 'MR Peak Lock',
            rawValue: `+${(peakGainPct * 100).toFixed(2)}%`,
            contribution: -1.8,
          },
        ],
      };
    }
  }

  const features = extractModelFeatures(candles, breadth);
  const { emaSpread, rsiCentered, macdNorm, zScore20, volAligned } = features;
  const zNeg = -zScore20 / 2;

  const hlSpan = current.high - current.low;
  const rawComputedClv =
    hlSpan > 1e-6 ? ((current.close - current.low) - (current.high - current.close)) / hlSpan : 0;
  const closeOutOfRange = current.close > current.high || current.close < current.low;
  const barClv = clampValue(
    closeOutOfRange
      ? Math.sign(current.close - current.open) * 0.5
      : (current.clv ?? rawComputedClv),
    -1,
    1
  );
  const barRvol = current.rvol20 ?? Math.max(0.25, 1 + (current.volumeZ ?? 0) * 0.35);

  // Session, ADX & Breadth interaction multipliers (entry logic only — never impairs protective exits)
  let trendScale = 1;
  let revertScale = 1;
  let todTrendScale = 1;
  let todRevertScale = 1;
  let entryThresholdShift = 0;

  const minsEtForTod = getEtMinutesFromTimestamp(current.timestamp);
  if (config.useTimeOfDayFilter && !hasOpenPosition) {
    if (current.sessionWindow === 'Open Drive') {
      // Avoid 1.2x opening-volatility inflation after 10:00 ET; enforce extra calm confirmation in 10:00-10:29 expansion window
      const isEarlyPostOpen = minsEtForTod !== null && minsEtForTod >= 10 * 60 && minsEtForTod < 10 * 60 + 30;
      todTrendScale = isEarlyPostOpen ? 0.9 : 0.96;
      todRevertScale = isEarlyPostOpen ? 0.78 : 0.84;
      trendScale *= todTrendScale;
      revertScale *= todRevertScale;
      if (
        barRvol < 0.85 ||
        barClv < 0.15 ||
        (current.atrPct20Norm ?? 1) > (isEarlyPostOpen ? 1.02 : 1.15) ||
        (typeof current.obsRangeImpactZ === 'number' && current.obsRangeImpactZ >= 0.75) ||
        current.regime === 'High Volatility'
      ) {
        entryThresholdShift += isEarlyPostOpen ? 0.045 : 0.025;
      }
    } else if (current.sessionWindow === 'Midday Chop') {
      todTrendScale = 0.74;
      todRevertScale = 1.18;
      trendScale *= 0.74;
      revertScale *= 1.18;
      if (config.id !== 'mean-reversion') {
        entryThresholdShift += 0.03;
      }
    } else if (current.sessionWindow === 'Power Hour') {
      todTrendScale = 1.15;
      todRevertScale = 0.95;
      trendScale *= 1.15;
      revertScale *= 0.95;
    }
  }

  let adxLabel = 'Mixed';
  let adxDelta = 0;
  const isBearishTrend = emaSpread < -0.25 && current.minusDi14 > current.plusDi14;
  const isBearishDiDominant =
    isBearishTrend ||
    current.regime === 'Trend Down' ||
    (current.minusDi14 > current.plusDi14 + 2 && emaSpread < 0.05);
  if (config.useAdxRegimeGate && !hasOpenPosition) {
    if (
      current.adx14 >= 25 ||
      (config.id === 'mean-reversion' && isBearishTrend && current.adx14 >= 21)
    ) {
      adxLabel = isBearishDiDominant ? 'Downtrend' : 'Trend';
      if (config.id === 'mean-reversion') {
        revertScale *= isBearishDiDominant ? 0.55 : 0.78;
        entryThresholdShift += isBearishDiDominant ? 0.06 : 0.025;
        adxDelta = isBearishDiDominant ? -0.55 : -0.18;
      } else {
        trendScale *= 1.18;
        revertScale *= 0.78;
        if (isBearishDiDominant) {
          entryThresholdShift += 0.04;
          adxDelta = -0.35;
        } else {
          entryThresholdShift -= 0.01;
          adxDelta = 0.18;
        }
      }
    } else if (current.adx14 < 18) {
      adxLabel = 'Chop';
      trendScale *= 0.72;
      revertScale *= 1.15;
      if (config.id === 'mean-reversion') {
        adxDelta = 0.2;
      } else {
        entryThresholdShift += 0.02;
        adxDelta = -0.18;
      }
    }
  }

  let breadthDelta = 0;
  let corrPenalty = 0;
  let leaderBypassActive = false;
  const relStrengthVsSpy = breadth?.intradayRelStrengthVsSpy ?? 0;
  if (config.useBreadthFilter && breadth && !hasOpenPosition) {
    const weakTape =
      breadth.aboveEma21Pct < 35 ||
      (breadth.aboveEma21Pct < 45 && breadth.advancingCount < breadth.decliningCount) ||
      breadth.meanRsi14 < 40;
    const strongTape = breadth.aboveEma21Pct >= 65;

    leaderBypassActive =
      weakTape &&
      symbol !== 'SPY' &&
      relStrengthVsSpy >= 0.65 &&
      current.vwapDistancePct >= 0 &&
      barRvol >= 1.1 &&
      barClv >= 0.15;

    if (leaderBypassActive) {
      entryThresholdShift -= 0.01;
      breadthDelta = 0.35;
    } else if (weakTape) {
      trendScale *= 0.72;
      const mrConfirmedAbsorption =
        config.id === 'mean-reversion' &&
        !isBearishTrend &&
        (Boolean(current.vwapReclaim) || Boolean(current.liquiditySweepReclaim) || barClv >= 0.25);
      if (mrConfirmedAbsorption) {
        entryThresholdShift += 0.015;
        breadthDelta = -0.08;
        if (breadth.corrToSpy >= 0.75) {
          entryThresholdShift += 0.015;
          corrPenalty = -0.15;
        }
      } else {
        entryThresholdShift += 0.04;
        breadthDelta = config.id === 'mean-reversion' ? -0.18 : -0.4;
        if (breadth.corrToSpy >= 0.75) {
          entryThresholdShift += 0.03;
          corrPenalty = -0.35;
        }
      }
    } else if (strongTape) {
      if (config.id !== 'neural-perceptron') {
        trendScale *= 1.08;
        breadthDelta = 0.15;
      }
      entryThresholdShift -= 0.01;
    }
  }

  let vwapDelta = 0;
  if (config.useVwapAnchor && !hasOpenPosition) {
    const atrPctSafe = Math.max(0.25, (current.atr14 / Math.max(0.01, current.close)) * 100);
    const vwapZ = Math.max(-2.5, Math.min(2.5, current.vwapDistancePct / atrPctSafe));

    if (config.id === 'mean-reversion') {
      vwapDelta = -vwapZ * 0.28 * revertScale;
    } else if (config.id === 'neural-perceptron') {
      if (current.vwapDistancePct >= 0 && current.vwapDistancePct <= 3.0) {
        vwapDelta = 0.22 + clampValue(current.vwapDistancePct * 0.06, 0, 0.16);
      } else if (current.vwapDistancePct > 3.0) {
        vwapDelta = barClv >= 0.15 ? 0.12 : -clampValue((current.vwapDistancePct - 3.0) * 0.18, 0.1, 0.45);
      } else if (current.vwapDistancePct > -0.6) {
        vwapDelta = 0.02;
      } else {
        vwapDelta = clampValue(current.vwapDistancePct * 0.16, -0.28, -0.08);
      }
    } else {
      if (current.vwapDistancePct > 2.2) {
        vwapDelta = -0.3;
      } else if (current.vwapDistancePct >= 0) {
        vwapDelta = 0.22;
      } else if (current.vwapDistancePct > -0.6) {
        vwapDelta = 0.02;
      } else {
        vwapDelta = clampValue(current.vwapDistancePct * 0.16, -0.28, -0.08);
      }
    }
  }

  // Cross-Asset SPY Beta-Residual Mean Reversion (gated by actual SPY correlation coupling)
  let residualDelta = 0;
  const residualZ = breadth?.residualZScore20 ?? 0;
  const betaToSpy = breadth?.betaToSpy ?? 1;
  const corrToSpy = breadth?.corrToSpy ?? 0;
  const corrConfidence = clampValue((Math.abs(corrToSpy) - 0.15) / 0.35, 0, 1);
  if (config.useBetaResidualSpread && breadth && symbol !== 'SPY' && !hasOpenPosition) {
    const coeff =
      config.id === 'mean-reversion' ? 0.42 : config.id === 'regime-ensemble' ? 0.28 : 0.22;
    residualDelta = clampValue(-residualZ * coeff * revertScale * corrConfidence, -0.85, 0.85);
  }

  let rawScore = 0;
  let isTrendingEnsemble = false;
  let contributions: FeatureContribution[] = [];

  // Causal entry volatility & microstructure quality calibration (fixes primary probability inversion)
  const atrNormEntry = current.atrPct20Norm ?? 1;
  const erBlendEntry = 0.5 * ((current.er5 ?? 0.5) + (current.er20 ?? 0.5));
  const chopAtrAtten =
    erBlendEntry >= 0.65 && barClv >= 0 ? clampValue(1.3 - erBlendEntry * 1.1, 0.25, 1.0) : 1.0;
  const rangeImpactEntry = typeof current.obsRangeImpactZ === 'number' ? current.obsRangeImpactZ : 0;
  // Strategy-specific entry volatility calibration (verified across 56 real symbols, both 99% & frozen 50% OOS):
  // - regime-ensemble retains calm-ATR preference (<0.94 bonus, >1.02 penalty).
  // - neural-perceptron & mean-reversion perform best in active ATR (0.95-1.20+); drop dead-ATR <0.94 bonus & widen band to [0.72, 1.18].
  const entryVolQuality =
    config.id === 'regime-ensemble'
      ? atrNormEntry < 0.94
        ? clampValue((0.94 - atrNormEntry) * 1.6, 0, 0.42)
        : atrNormEntry > 1.02
          ? -clampValue((atrNormEntry - 1.02) * 1.05 * chopAtrAtten, 0, 0.55)
          : 0
      : atrNormEntry < 0.72
        ? -clampValue((0.72 - atrNormEntry) * 1.0, 0, 0.3)
        : atrNormEntry > 1.18
          ? -clampValue((atrNormEntry - 1.18) * 1.05 * chopAtrAtten, 0, 0.55)
          : 0;
  const entryImpactQuality =
    rangeImpactEntry < -0.1
      ? clampValue((-0.1 - rangeImpactEntry) * 0.08, 0, 0.1)
      : rangeImpactEntry > 0.55
        ? -clampValue((rangeImpactEntry - 0.55) * 0.1, 0, 0.12)
        : 0;
  const entryQualityAdj = hasOpenPosition ? 0 : entryVolQuality + entryImpactQuality;

  if (config.id === 'neural-perceptron') {
    // Orthogonal Momentum Breakout & Relative-Strength Engine (rewards orderly ADX, MACD accel, CLV, and positive Z breakouts)
    const effEmaSpread =
      emaSpread > 1.4 ? 1.4 + Math.log1p(emaSpread - 1.4) * 0.55 : emaSpread;
    const cEma = effEmaSpread * weights.emaCross * 0.72 * trendScale;
    const clampedRsiTerm =
      current.rsi14 > 66
        ? -((50 - 66) / 25) - ((current.rsi14 - 66) / 25) * 0.35
        : -rsiCentered;
    const cRsi = clampedRsiTerm * weights.rsi * 0.5;
    const cMacd = macdNorm * weights.macd * 1.15 * trendScale;
    const rawTrendImpulse = cEma + cRsi + cMacd;
    const compressedTrend = 1.95 * Math.tanh(rawTrendImpulse / 1.95);

    const adxMomentumBoost =
      current.adx14 > 24 ? clampValue((current.adx14 - 24) * 0.032, 0, 0.55) : 0;
    const healthyBreakoutZ =
      zScore20 > 0 && zScore20 <= 2.15 && barClv >= -0.05
        ? clampValue(zScore20 * 0.22, 0, 0.42)
        : 0;
    const isParabolicExhaustion =
      (zScore20 > 2.25 && barClv < 0.05) || (current.rsi14 >= 74 && current.vwapDistancePct >= 2.6);
    const blowoffPenalty = isParabolicExhaustion
      ? -clampValue(
          Math.max(
            zScore20 > 2.25 ? (zScore20 - 2.15) * (barClv < 0 ? 0.65 : 0.4) : 0,
            current.rsi14 >= 74 && current.vwapDistancePct >= 2.6
              ? (current.rsi14 - 72) * 0.055 + (current.vwapDistancePct - 2.4) * 0.08
              : 0
          ),
          0,
          0.95
        )
      : 0;
    const zTerm =
      emaSpread < 0 && zScore20 < -1.0
        ? zNeg * weights.zScore * 0.45
        : healthyBreakoutZ + blowoffPenalty;

    const rsBonus =
      breadth && symbol !== 'SPY'
        ? clampValue(relStrengthVsSpy * 0.06, -0.1, 0.1)
        : 0;
    const cVol = volAligned * weights.volume * 0.8 * (current.sessionWindow === 'Power Hour' ? 1.15 : 1);
    const squeezeBreakout =
      atrNormEntry <= 0.88 && barClv >= 0.25 && barRvol >= 1.0 && emaSpread >= 0;
    const microEdge =
      (current.vwapReclaim ? 0.34 : 0) + (squeezeBreakout ? 0.32 : 0) + barClv * 0.32;

    const contextBlock =
      1.0 * Math.tanh((vwapDelta + adxDelta + breadthDelta + corrPenalty + adxMomentumBoost) / 1.0);

    rawScore =
      compressedTrend +
      zTerm +
      cVol +
      rsBonus +
      weights.bias +
      contextBlock +
      microEdge +
      entryQualityAdj;
    contributions = [
      { label: 'EMA 9/21 Spread', rawValue: `${emaSpread >= 0 ? '+' : ''}${emaSpread.toFixed(2)}%`, contribution: cEma },
      { label: 'RSI(14) Momentum', rawValue: current.rsi14.toFixed(1), contribution: cRsi },
      { label: 'MACD Acceleration', rawValue: current.macdHist.toFixed(3), contribution: cMacd },
      { label: 'Bollinger Z-Score', rawValue: zScore20.toFixed(2), contribution: zTerm },
      { label: 'Volume Impulse', rawValue: `${current.volumeZ.toFixed(2)}σ`, contribution: cVol },
      {
        label: current.vwapReclaim
          ? 'VWAP Reclaim'
          : squeezeBreakout
            ? 'Squeeze Breakout'
            : 'Bar Absorption CLV',
        rawValue: `${barClv >= 0 ? '+' : ''}${(barClv * 100).toFixed(0)}% · ${barRvol.toFixed(2)}x`,
        contribution: microEdge,
      },
    ];
  } else if (config.id === 'mean-reversion') {
    // Orthogonal Statistical Dislocation Engine: eliminates unconfirmed falling-knife ATR chases
    const mrZWeight = weights.zScore < 0 ? Math.abs(weights.zScore) : weights.zScore;
    const zCap = atrNormEntry > 1.05 && barClv < 0.15 ? 1.55 : 2.35;
    const zEff = clampValue(-zScore20, -2.4, zCap);
    const rawDisloc =
      (zEff * 0.62 * mrZWeight + rsiCentered * 0.38 * weights.rsi) * revertScale;
    const dislocationBlock = 1.55 * Math.tanh(rawDisloc / 1.55);

    const fairValueBlock = 0.75 * Math.tanh((vwapDelta + residualDelta) / 0.75);
    const cMacdTurn = clampValue(macdNorm * weights.macd * 0.35, -0.45, 0.45);
    const cVol = clampValue(volAligned * weights.volume * 0.5, -0.35, 0.35);

    const fallingKnife =
      emaSpread < -0.25 &&
      (current.adx14 >= 20 || current.regime === 'Trend Down' || (current.er5 ?? 0.5) >= 0.42);
    const cTrendFilter =
      emaSpread < 0
        ? emaSpread * weights.emaCross * (fallingKnife ? 1.45 : 0.26) * Math.max(0.85, trendScale)
        : -emaSpread * 0.15 * trendScale;

    let microReclaimDelta = 0;
    let microReclaimLabel = 'CLV Absorption';
    if (current.liquiditySweepReclaim) {
      microReclaimDelta = 0.72;
      microReclaimLabel = 'Sweep Reclaim';
    } else if (current.vwapReclaim) {
      microReclaimDelta = 0.52;
      microReclaimLabel = 'VWAP Reclaim';
    } else if (zScore20 < -0.75 && barClv >= 0.3 && barRvol >= 1.0) {
      microReclaimDelta = 0.4;
      microReclaimLabel = 'CLV Absorption';
    } else if (!fallingKnife && zScore20 < -0.9 && barClv >= 0.18) {
      microReclaimDelta = 0.22;
      microReclaimLabel = 'CLV Stabilization';
    } else if (zScore20 < -0.9 && barClv < -0.15) {
      microReclaimDelta = -1.15;
      microReclaimLabel = 'Weak-Close Reject';
      entryThresholdShift += 0.08;
    }

    let downtrendKnifeDelta = 0;
    if (
      !hasOpenPosition &&
      ((current.regime === 'Trend Down' || (isBearishTrend && current.adx14 >= 21)) &&
        barClv < -0.1 &&
        !current.vwapReclaim &&
        !current.liquiditySweepReclaim)
    ) {
      downtrendKnifeDelta = -1.45;
      entryThresholdShift += 0.1;
    } else if (
      !hasOpenPosition &&
      (current.regime === 'High Volatility' || atrNormEntry > 1.12 || (current.czarTrendDelta ?? 0) < -0.05) &&
      emaSpread < -0.12 &&
      !current.vwapReclaim &&
      !current.liquiditySweepReclaim &&
      barClv < 0.25
    ) {
      downtrendKnifeDelta = -0.42;
    }

    rawScore =
      dislocationBlock +
      fairValueBlock +
      cMacdTurn +
      cVol +
      weights.bias +
      cTrendFilter +
      microReclaimDelta +
      downtrendKnifeDelta +
      breadthDelta +
      corrPenalty +
      adxDelta +
      entryQualityAdj * 1.15;
    contributions = [
      { label: '20-Bar Z-Score', rawValue: zScore20.toFixed(2), contribution: dislocationBlock * 0.62 },
      { label: 'RSI Reversal', rawValue: current.rsi14.toFixed(1), contribution: dislocationBlock * 0.38 },
      {
        label: microReclaimLabel,
        rawValue: `${barClv >= 0 ? '+' : ''}${(barClv * 100).toFixed(0)}% · ${barRvol.toFixed(2)}x`,
        contribution: microReclaimDelta,
      },
      ...(downtrendKnifeDelta < 0
        ? [
            {
              label: 'Downtrend Knife Reject',
              rawValue: `${current.regime} · CLV ${(barClv * 100).toFixed(0)}%`,
              contribution: downtrendKnifeDelta,
            },
          ]
        : []),
      {
        label: fallingKnife ? 'Downtrend Knife Guard' : 'Trend Dampener',
        rawValue: `${emaSpread.toFixed(2)}%`,
        contribution: cTrendFilter,
      },
    ];
  } else {
    // Regime-Adaptive Ensemble: Uptrend Pullbacks + Calm Correlated Range (stops treating High Volatility as calm range)
    const volRatio = current.atr14 / current.close;
    const isUptrend =
      emaSpread > 0.1 &&
      current.plusDi14 >= current.minusDi14 &&
      (current.regime === 'Trend Up' || current.adx14 >= 20);
    const isTrending = isEnsembleTrendingCandle(
      current,
      emaSpread,
      Boolean(config.useAdxRegimeGate)
    );
    isTrendingEnsemble = isTrending;

    let ensembleCore = 0;
    const ensZWeight = weights.zScore < 0 ? Math.abs(weights.zScore) : weights.zScore;
    if (isUptrend) {
      // Uptrend Mode: reward healthy pullbacks (-1.6 <= Z <= 0.25) and orderly continuations (0.25 < Z <= 1.25), reject Z > 1.65 blowoff chases
      const pullbackZ =
        zScore20 <= 0.25
          ? clampValue(-zScore20, -0.1, 1.8) * ensZWeight * 0.75
          : zScore20 <= 1.25
            ? barClv >= 0.15
              ? 0.16
              : 0.04
            : zScore20 <= 1.65
              ? -clampValue((zScore20 - 1.25) * 0.65, 0, 0.35)
              : -clampValue(0.5 + (zScore20 - 1.65) * 1.45, 0.5, 2.0);
      const extDamp = zScore20 > 1.65 ? clampValue(1 - (zScore20 - 1.65) * 0.75, 0.15, 1) : 1;
      const trendBase = clampValue(emaSpread * weights.emaCross * 0.65, 0, 1.3) * extDamp;
      const macdLift = clampValue(macdNorm * weights.macd * 0.3, -0.5, 0.7) * extDamp;
      const vwapSweetSpot =
        current.vwapDistancePct >= -0.85 && current.vwapDistancePct <= 0.95
          ? 0.35
          : current.vwapDistancePct > 1.45
            ? -0.35
            : 0;
      const pullbackAbsorptionGuard =
        barClv < -0.22 && !current.vwapReclaim && !current.liquiditySweepReclaim ? -0.45 : 0;
      ensembleCore =
        1.65 *
        Math.tanh(
          (trendBase + pullbackZ + macdLift + vwapSweetSpot + pullbackAbsorptionGuard) / 1.65
        );
    } else {
      // Consolidation / Range Mode: correlated beta-residual catch-up with buyer absorption & High Volatility protection
      const bearPenalty =
        (isBearishTrend || (current.minusDi14 > current.plusDi14 + 4 && emaSpread < -0.05)) &&
        !current.vwapReclaim &&
        !current.liquiditySweepReclaim
          ? -0.95
          : 0;
      const highVolRangePenalty =
        (current.regime === 'High Volatility' || atrNormEntry >= 1.1) &&
        !current.vwapReclaim &&
        !current.liquiditySweepReclaim &&
        barClv < 0.35
          ? -0.48
          : 0;
      const weakMomentumPenalty =
        emaSpread < -0.1 &&
        macdNorm < -0.2 &&
        !current.vwapReclaim &&
        !current.liquiditySweepReclaim
          ? -0.45
          : 0;
      const weakClosePenalty =
        barClv < -0.2 && !current.vwapReclaim && !current.liquiditySweepReclaim ? -0.4 : 0;
      const lagCatchup =
        corrToSpy >= 0.35 && residualZ < -0.45
          ? clampValue(-residualZ * 0.55 * corrConfidence, 0, 1.15)
          : clampValue(-zScore20 * 0.4 * ensZWeight + rsiCentered * 0.3 * weights.rsi, -1.0, 0.9);
      ensembleCore =
        1.55 *
        Math.tanh(
          (lagCatchup + bearPenalty + highVolRangePenalty + weakMomentumPenalty + weakClosePenalty) / 1.55
        );
    }

    const cVol = clampValue(volAligned * weights.volume * 0.6, -0.45, 0.55);
    const squeezeBreakout =
      atrNormEntry <= 0.85 && barClv >= 0.3 && barRvol >= 1.1 && emaSpread >= 0;
    const microEdge =
      (current.liquiditySweepReclaim ? 0.42 : current.vwapReclaim ? 0.34 : 0) +
      (squeezeBreakout ? 0.25 : 0) +
      barClv * 0.24;
    const contextBlock = 0.9 * Math.tanh((breadthDelta + corrPenalty + vwapDelta * 0.5 + adxDelta) / 0.9);

    rawScore = ensembleCore + cVol + weights.bias + contextBlock + microEdge + entryQualityAdj;
    contributions = [
      { label: 'Regime Mode', rawValue: isUptrend ? 'Uptrend Pullback' : 'Correlated Range', contribution: ensembleCore },
      { label: 'EMA 9/21 Spread', rawValue: `${emaSpread.toFixed(2)}%`, contribution: emaSpread * 0.45 * trendScale },
      { label: '20-Bar Z-Score', rawValue: zScore20.toFixed(2), contribution: -zScore20 * 0.35 * revertScale },
      { label: 'ATR Volatility', rawValue: `${(volRatio * 100).toFixed(2)}%`, contribution: entryVolQuality },
      {
        label: current.liquiditySweepReclaim
          ? 'Sweep Reclaim'
          : current.vwapReclaim
            ? 'VWAP Reclaim'
            : squeezeBreakout
              ? 'Squeeze Breakout'
              : 'Bar Absorption CLV',
        rawValue: `${barClv >= 0 ? '+' : ''}${(barClv * 100).toFixed(0)}% · ${barRvol.toFixed(2)}x`,
        contribution: microEdge,
      },
    ];
  }

  if (config.useVwapAnchor && !hasOpenPosition) {
    contributions.push({
      label: 'Session VWAP Anchor',
      rawValue: `${current.vwapDistancePct >= 0 ? '+' : ''}${current.vwapDistancePct.toFixed(2)}%`,
      contribution: vwapDelta,
    });
  }

  if (config.useAdxRegimeGate && !hasOpenPosition) {
    contributions.push({
      label: 'ADX(14) Trend Gate',
      rawValue: `${current.adx14.toFixed(1)} (${adxLabel})`,
      contribution: adxDelta,
    });
  }

  if (config.useBetaResidualSpread && breadth && symbol !== 'SPY' && !hasOpenPosition) {
    contributions.push({
      label: 'SPY Beta-Residual',
      rawValue: `fade −resZ · β=${betaToSpy.toFixed(2)} (${residualZ >= 0 ? '+' : ''}${residualZ.toFixed(2)}σ · r=${corrToSpy.toFixed(2)})`,
      contribution: residualDelta,
    });
  }

  if (config.useBreadthFilter && breadth && !hasOpenPosition) {
    contributions.push({
      label: leaderBypassActive ? 'Rel Strength Lead' : 'Market Breadth',
      rawValue: leaderBypassActive
        ? `${relStrengthVsSpy >= 0 ? '+' : ''}${relStrengthVsSpy.toFixed(2)}% vs SPY`
        : `${breadth.aboveEma21Pct.toFixed(0)}% > EMA21`,
      contribution: breadthDelta,
    });
    if (corrPenalty !== 0) {
      contributions.push({
        label: 'SPY Beta Caution',
        rawValue: `r=${breadth.corrToSpy.toFixed(2)}`,
        contribution: corrPenalty,
      });
    }
  }

  if (config.useTimeOfDayFilter && !hasOpenPosition) {
    contributions.push({
      label: 'Time-of-Day',
      rawValue: `${current.sessionWindow} (${todTrendScale.toFixed(2)}x/${todRevertScale.toFixed(2)}x)`,
      contribution: (todTrendScale - todRevertScale) * 0.3,
    });
  }

  // Resolve effective Czar Factor 2.1 integration mode (`useCzarFactor === false` overrides to observational)
  const effectiveCzarMode =
    config.useCzarFactor === false
      ? 'observational'
      : (config.czarIntegrationMode ?? 'observational');
  const czarPreEval = evaluateCzarAdvisory(current, config.id, 'HOLD', effectiveCzarMode, {
    isTrendingEnsemble,
  });

  // Snapshot pre-Czar probability & entry gate strictly for passive attribution logging
  const preCzarScore = rawScore;
  const preCzarGate = Math.max(
    0.52,
    Math.min(0.85, config.confidenceThreshold + entryThresholdShift)
  );
  const preCzarBuyProb = sigmoid(clampValue(preCzarScore, -4.5, 4.5) * 0.48);

  // Apply bounded Czar Factor 2.1 elastic-strain / yield-fracture scoring on entries only
  if (czarPreEval.applied && !hasOpenPosition) {
    rawScore += czarPreEval.shadowScoreDelta;
    entryThresholdShift += czarPreEval.thresholdShift;
    const cf = czarPreEval.context.czarFactor;
    const e = czarPreEval.context.czarElasticEnergy;
    const p = czarPreEval.context.czarFracturePower;
    const liq = czarPreEval.context.czarLiquidityRegime;
    contributions.push({
      label: 'Czar Factor 2.1',
      rawValue: `CF₂ ${cf >= 0 ? '+' : ''}${cf.toFixed(2)} · E ${e.toFixed(2)} · P ${p >= 0 ? '+' : ''}${p.toFixed(2)} (${liq})`,
      contribution: czarPreEval.shadowScoreDelta,
    });
  }

  // Apply live cross-sectional RLE / LAA / CIS / VTP overlay on entries when enabled
  const quantSignal = metaContext?.quantSignal;
  const quantGateAtPre = Math.max(
    0.52,
    Math.min(0.85, config.confidenceThreshold + entryThresholdShift)
  );
  const preQuantBuyProb = sigmoid(clampValue(rawScore, -4.5, 4.5) * 0.48);
  let appliedQuantScoreDelta = 0;
  let appliedQuantSizeScale: number | undefined;
  if (config.useLiveQuantSignals !== false && quantSignal && !hasOpenPosition) {
    if (config.id === 'mean-reversion' || (config.id === 'regime-ensemble' && !isTrendingEnsemble)) {
      // Mean-Reversion & non-trending Ensemble favor calm negative-RLE pullbacks with L8 anti-exhaustion LAA, avoiding VTP expansion spikes
      const revRleDelta =
        quantSignal.rleZ < -0.15 && quantSignal.rlePersistence < 0.78 && barClv >= 0
          ? 0.08 * clampValue((-quantSignal.rleZ - 0.1) / 1.2, 0, 1)
          : quantSignal.rleZ > 0.65
            ? -0.14 * clampValue((quantSignal.rleZ - 0.65) / 1.0, 0, 1)
            : 0;
      const laaL8 = -quantSignal.laaScore - 0.15 * quantSignal.laaScore * quantSignal.laaScore;
      const revLaaDelta =
        quantSignal.laaScore > 0.02
          ? -0.04 * clampValue(-laaL8 / 0.25, 0, 1)
          : quantSignal.laaScore < -0.04
            ? 0.035 * clampValue(laaL8 / 0.28, 0, 1)
            : 0;
      const revVtpDelta = quantSignal.vtpScore > 0.25 ? -0.07 : 0;
      const rawRevDelta = clampValue(revRleDelta + revLaaDelta + revVtpDelta, -0.2, 0.12);
      appliedQuantScoreDelta = Number(
        (config.id === 'regime-ensemble'
          ? clampValue(rawRevDelta, -0.22, 0)
          : rawRevDelta
        ).toFixed(3)
      );
      const rawRevSize = clampValue(
        1.0 +
          (revRleDelta + revLaaDelta > 0.04 ? 0.05 : revRleDelta + revVtpDelta < -0.05 ? -0.08 : 0),
        0.85,
        1.08
      );
      appliedQuantSizeScale = Number(
        (config.id === 'regime-ensemble' ? Math.min(1.0, rawRevSize) : rawRevSize).toFixed(3)
      );
    } else if (config.id === 'regime-ensemble') {
      // Damp-only live Quant on Ensemble: live replay kept 12/12 real wins & rejected 34.5%/-0.155% losers,
      // while positive boosts over 0.60 went 0/4 (-0.550% avg).
      appliedQuantScoreDelta = Number(
        clampValue(quantSignal.quantScoreDelta, -0.22, 0).toFixed(3)
      );
      appliedQuantSizeScale = Number(Math.min(1.0, quantSignal.quantSizeScale).toFixed(3));
    } else {
      appliedQuantScoreDelta = quantSignal.quantScoreDelta;
      appliedQuantSizeScale = quantSignal.quantSizeScale;
    }
    rawScore += appliedQuantScoreDelta;
    contributions.push({
      label: 'Live RLE / LAA / VTP',
      rawValue: `RLE ${quantSignal.rleRaw >= 0 ? '+' : ''}${quantSignal.rleRaw.toFixed(2)} (Z=${quantSignal.rleZ >= 0 ? '+' : ''}${quantSignal.rleZ.toFixed(2)}) · LAA ${quantSignal.laaScore >= 0 ? '+' : ''}${quantSignal.laaScore.toFixed(2)} · VTP ${quantSignal.vtpScore >= 0 ? '+' : ''}${quantSignal.vtpScore.toFixed(2)}`,
      contribution: appliedQuantScoreDelta,
    });
  }

  const effectiveEntryThreshold = Math.max(
    0.52,
    Math.min(0.85, config.confidenceThreshold + entryThresholdShift)
  );
  // Temperature-calibrated sigmoid prevents stacked scores from faking 95%+ certainties
  const buyProb = sigmoid(clampValue(rawScore, -4.5, 4.5) * 0.48);
  const sellProb = 1 - buyProb;

  const preQuantPassed = preQuantBuyProb >= quantGateAtPre;
  const postQuantPassed = buyProb >= effectiveEntryThreshold;
  const quantAdmissionEffect: QuantAdmissionEffect | undefined = quantSignal && !hasOpenPosition
    ? !preQuantPassed && postQuantPassed
      ? 'admitted-by-quant'
      : preQuantPassed && !postQuantPassed
        ? 'rejected-by-quant'
        : preQuantPassed && postQuantPassed
          ? 'pass-unchanged'
          : 'fail-unchanged'
    : undefined;

  const prePassedGate = preCzarBuyProb >= preCzarGate;
  const postPassedGate = buyProb >= effectiveEntryThreshold;
  const czarAdmissionEffect: CzarAdmissionEffect =
    !prePassedGate && postPassedGate
      ? 'admitted-by-czar'
      : prePassedGate && !postPassedGate
        ? 'rejected-by-czar-score'
        : prePassedGate && postPassedGate
          ? 'pass-unchanged'
          : 'fail-unchanged';
  let blockedStage: CzarBlockedStage = postPassedGate ? 'NONE' : 'CONFIDENCE_GATE';

  let action: SignalAction = 'HOLD';
  let confidence = Math.max(buyProb, sellProb);
  const baseGatePct = (config.confidenceThreshold * 100).toFixed(0);
  const effGatePct = (effectiveEntryThreshold * 100).toFixed(0);
  const gateShiftNote = effGatePct !== baseGatePct ? ` (base ${baseGatePct}% + regime shift)` : '';
  let rationale = hasOpenPosition
    ? `Holding open ${symbol} position (buy prob ${(buyProb * 100).toFixed(0)}%).`
    : `Buy probability ${(buyProb * 100).toFixed(0)}% is below the ${effGatePct}% effective gate${gateShiftNote}; holding flat.`;
  let metaPassProb: number | undefined;
  let metaUncensoredProb: number | undefined;
  let metaSessionCensoring: number | undefined;
  let metaVetoed: boolean | undefined;
  let czarVetoed: boolean | undefined;
  let kellyScale: number | undefined;
  let czarSizeScale: number | undefined = czarPreEval.applied ? czarPreEval.sizeScale : undefined;
  let netEvBps: number | undefined;

  const isRestrictedExtendedHours =
    !hasOpenPosition && Boolean(metaContext?.enforceMarketHours) && !current.isRegularHours;

  const minsEt = getEtMinutesFromTimestamp(current.timestamp);
  const isOpeningGapBar =
    config.useTimeOfDayFilter &&
    !hasOpenPosition &&
    current.isRegularHours &&
    minsEt !== null &&
    minsEt >= 9 * 60 + 30 &&
    minsEt < 10 * 60;

  const effRvolForGuard =
    current.volumeZ >= 0.8 ? Math.max(barRvol, 1 + current.volumeZ * 0.35) : barRvol;
  const clockVolZ = current.czarVolZ;
  const barRangeImpactZ = current.obsRangeImpactZ;
  const isDepthConfirmedHealthy =
    config.id === 'regime-ensemble' &&
    current.czarLiquidityRegime !== 'fragile-vacuum' &&
    typeof barRangeImpactZ === 'number' &&
    barRangeImpactZ < -0.15 &&
    current.adx14 >= 20;
  const isChronicallyThin =
    !isDepthConfirmedHealthy &&
    ((barRvol < 0.3 && (typeof clockVolZ === 'number' ? clockVolZ < -1.0 : true)) ||
      (effRvolForGuard < 0.45 &&
        (typeof clockVolZ === 'number' ? clockVolZ < -2.2 : true) &&
        (current.adx14 < 25 || (current.er20 ?? 0.5) < 0.28)));
  // Extreme safety circuit-breaker only: moderate impact & early-open expansion risk are adjudicated jointly by the unified Meta-Labeler
  const isFragileImpactSpike =
    config.id !== 'mean-reversion' &&
    typeof barRangeImpactZ === 'number' &&
    barRangeImpactZ >= 1.60 &&
    !current.vwapReclaim &&
    !current.liquiditySweepReclaim;
  const isEarlyOpenExpansionChase =
    config.id !== 'mean-reversion' &&
    config.useTimeOfDayFilter &&
    current.isRegularHours &&
    minsEt !== null &&
    minsEt >= 10 * 60 &&
    minsEt < 10 * 60 + 30 &&
    (current.atrPct20Norm ?? 1) >= 1.15 &&
    ((typeof barRangeImpactZ === 'number' && barRangeImpactZ >= 0.95) || barClv < 0.05);
  const isDeadVolumeOrChopChase =
    !hasOpenPosition &&
    config.id !== 'mean-reversion' &&
    config.useAdxRegimeGate &&
    config.useMetaLabeling &&
    (isChronicallyThin ||
      isFragileImpactSpike ||
      isEarlyOpenExpansionChase ||
      ((current.er5 ?? 0.5) < 0.14 && (current.er20 ?? 0.5) < 0.22) ||
      (current.rsi14 >= 68 && barClv <= -0.25));

  const effMetaThreshold = metaContext?.cusumLocked
    ? Math.min(0.75, config.metaThreshold + 0.02)
    : config.metaThreshold;

  const isExtremeCzarVeto =
    czarPreEval.applied &&
    Boolean(czarPreEval.vetoReason) &&
    (czarPreEval.wouldFlagDipFracture ||
      czarPreEval.context.czarFactor >= 1.65 ||
      !config.useMetaLabeling);
  const vetoedOnPreCzarPass =
    !hasOpenPosition && prePassedGate && isExtremeCzarVeto;

  if (isRestrictedExtendedHours) {
    action = 'HOLD';
    blockedStage = 'NONE';
    confidence = 0.5;
    rationale = `Regular-session guard (${current.timestamp} ET): new entries restricted to 09:30–16:00 ET.`;
  } else if ((buyProb >= effectiveEntryThreshold || vetoedOnPreCzarPass) && !hasOpenPosition) {
    if (isOpeningGapBar) {
      action = 'HOLD';
      blockedStage = 'OPEN_STABILIZATION';
      confidence = 0.5;
      contributions.push({
        label: 'Open Stabilization',
        rawValue: current.timestamp,
        contribution: -1.0,
      });
      rationale = `Opening-bell stabilization guard (${current.timestamp} ET): waiting until 10:00 ET for opening spread & initial VWAP to settle.`;
    } else if (isDeadVolumeOrChopChase) {
      action = 'HOLD';
      blockedStage = 'LIQUIDITY_CHOP_GUARD';
      confidence = clampValue(buyProb * 0.85, 0.5, 0.62);
      contributions.push({
        label: 'Liquidity/Chop Guard',
        rawValue: `RVOL ${barRvol.toFixed(2)}x · ER5 ${((current.er5 ?? 0.5) * 100).toFixed(0)}% · RSI ${current.rsi14.toFixed(0)}`,
        contribution: -1.1,
      });
      rationale = isFragileImpactSpike
        ? `Momentum quality guard blocked fragile price-impact spike (ImpactZ ${(barRangeImpactZ ?? 0).toFixed(2)}, RVOL ${barRvol.toFixed(2)}x, CLV ${barClv.toFixed(2)}).`
        : `Momentum quality guard blocked thin/choppy chase (RVOL ${barRvol.toFixed(2)}x, ER5 ${((current.er5 ?? 0.5) * 100).toFixed(0)}%, CLV ${barClv.toFixed(2)}, RSI ${current.rsi14.toFixed(1)}).`;
    } else if (!postPassedGate && vetoedOnPreCzarPass) {
      action = 'HOLD';
      czarVetoed = true;
      blockedStage = 'CZAR_HARD_VETO';
      confidence = clampValue(buyProb * 0.78, 0.5, 0.6);
      contributions.push({
        label: 'Czar Fracture/Stall Gate',
        rawValue: czarPreEval.context.elasticState,
        contribution: -0.9,
      });
      rationale = `Czar Factor 2.1 blocked BUY: ${czarPreEval.vetoReason}.`;
    } else {
      action = 'BUY';
      confidence = buyProb;
      rationale = `Bullish composite score (+${rawScore.toFixed(2)}) cleared ${(effectiveEntryThreshold * 100).toFixed(0)}% gate in ${current.regime} (${current.sessionWindow}).`;

      if (config.useMetaLabeling) {
        const metaWeights = metaContext?.metaWeights ?? getDefaultMetaWeightsForStrategy(config.id);
        const metaFeatures = extractMetaFeatures(current, buyProb, breadth, config.id, {
          quantSignal: config.useLiveQuantSignals !== false ? quantSignal : undefined,
          isTrendingEnsemble,
        });
        metaPassProb = evaluateMetaProbability(metaWeights, metaFeatures);
        metaSessionCensoring = metaFeatures.sessionCensoring ?? 0;
        metaUncensoredProb = evaluateMetaProbability(metaWeights, {
          ...metaFeatures,
          sessionCensoring: 0,
        });
        const er5 = current.er5 ?? 0.5;
        const er20 = current.er20 ?? 0.5;
        const atrNorm = current.atrPct20Norm ?? 1;

        contributions.push({
          label: 'ER×ATR Chop Filter',
          rawValue: `ER5 ${(er5 * 100).toFixed(0)}% / ER20 ${(er20 * 100).toFixed(0)}% · ${atrNorm.toFixed(2)}x`,
          contribution: metaWeights.volatilityPenalty * metaFeatures.volatilityPenalty,
        });

        if (metaPassProb < effMetaThreshold) {
          action = 'HOLD';
          metaVetoed = true;
          blockedStage = 'META_LABELER';
          confidence = metaPassProb;
          contributions.push({
            label: 'Triple-Barrier Meta',
            rawValue: `P=${(metaPassProb * 100).toFixed(0)}% < ${(effMetaThreshold * 100).toFixed(0)}%`,
            contribution: -(effMetaThreshold - metaPassProb) * 2,
          });
          rationale = `Meta-Labeler vetoed primary BUY (pass prob ${(metaPassProb * 100).toFixed(0)}% < ${(effMetaThreshold * 100).toFixed(0)}% precision gate; chop=${metaFeatures.volatilityPenalty.toFixed(2)}, align=${(metaFeatures.overlayAlignment ?? 0).toFixed(2)}).`;
        } else {
          metaVetoed = false;
          contributions.push({
            label: 'Triple-Barrier Meta',
            rawValue: `P=${(metaPassProb * 100).toFixed(0)}% PASS`,
            contribution: (metaPassProb - 0.5) * 0.8,
          });
          rationale = `Bullish primary (+${rawScore.toFixed(2)}) & unified Meta-Labeler (${(metaPassProb * 100).toFixed(0)}% pass prob, align=${(metaFeatures.overlayAlignment ?? 0).toFixed(2)}) approved in ${current.regime}.`;
        }
      }

      if (action === 'BUY' && isExtremeCzarVeto) {
        action = 'HOLD';
        czarVetoed = true;
        blockedStage = 'CZAR_HARD_VETO';
        confidence = clampValue(buyProb * 0.78, 0.5, 0.6);
        contributions.push({
          label: 'Czar Fracture/Stall Gate',
          rawValue: czarPreEval.context.elasticState,
          contribution: -0.9,
        });
        rationale = `Czar Factor 2.1 blocked BUY: ${czarPreEval.vetoReason}.`;
      }

      if (action === 'BUY' && config.useEvKellyGate !== false) {
        const cappedBuyProb = Math.min(buyProb, 0.7);
        // On mean-reversion, primary dislocation buyProb carries ~zero incremental edge after metaProb
        // (true-ET multivariate t_cl=-0.02), while metaPassProb stays significant (t_cl=+1.98, 15/15 CPCV).
        // Keep trend sleeves on the 0.25/0.75 blend.
        const winProbForEv =
          metaPassProb !== undefined
            ? config.id === 'mean-reversion'
              ? metaPassProb
              : 0.25 * cappedBuyProb + 0.75 * metaPassProb
            : cappedBuyProb;
        const smoothedVolume = computeSmoothedVolumeBaseline(candles, current);
        const evKelly = computeSessionEvAndKelly({
          candle: current,
          config,
          guards,
          winProb: winProbForEv,
          effectiveMaxBars,
          flattenBeforeClose: metaContext?.flattenBeforeClose ?? true,
          assumedEquity: metaContext?.assumedEquity ?? 100000,
          smoothedVolume,
          calibration: metaContext?.calibration,
        });
        netEvBps = evKelly.netEvBps;
        kellyScale = evKelly.kellyScale;

        contributions.push({
          label: 'Cost-Cleared EV',
          rawValue: `${evKelly.netEvBps >= 0 ? '+' : ''}${evKelly.netEvBps.toFixed(0)}bps · ${evKelly.kellyScale.toFixed(2)}x`,
          contribution: clampValue(evKelly.netEvBps / 120, -1.2, 0.8),
        });

        if (evKelly.netEvBps < evKelly.evFloorBps) {
          action = 'HOLD';
          blockedStage = 'EV_GATE';
          confidence = clampValue(buyProb * 0.82, 0.5, 0.61);
          rationale = `Session-Horizon EV Gate blocked BUY (Net EV ${evKelly.netEvBps >= 0 ? '+' : ''}${evKelly.netEvBps.toFixed(1)} bps < +${evKelly.evFloorBps.toFixed(1)} bps cost floor; ${evKelly.remainingSessionBars}b to EOD).`;
        }
      }

      // WFO/CPCV-verified Bollinger admission guard:
      // - mean-reversion: skip wide bands (BBW rank > 60th) & collapsing squeezes (3b slope <= -5%).
      // - regime-ensemble: require upper-band strength (%B >= 0.75, equiv. Z >= +1.0); live ledgers earned
      //   +$1,814 / 76.9% WR / PF 15.74 at %B >= 0.75 vs +$69 / 50.0% WR below, and WFO DEC held 74% WR / PF 4.21 vs 64% / 3.35.
      if (action === 'BUY' && candles.length >= 65 && (config.id === 'mean-reversion' || config.id === 'regime-ensemble')) {
        const bb = computeBollingerGateMetrics(candles);
        if (config.id === 'mean-reversion' && (bb.bbWidthRank > 60 || bb.bbWidthSlope3Pct <= -5)) {
          action = 'HOLD';
          blockedStage = 'BOLLINGER_GATE';
          confidence = clampValue(buyProb * 0.85, 0.5, 0.61);
          rationale = `Bollinger Bandwidth Guard blocked BUY (BBW rank ${bb.bbWidthRank.toFixed(0)}th pct, 3b slope ${bb.bbWidthSlope3Pct >= 0 ? '+' : ''}${bb.bbWidthSlope3Pct.toFixed(1)}%; requires <=60th & >-5%).`;
        } else if (config.id === 'regime-ensemble' && bb.pctB < 0.75) {
          action = 'HOLD';
          blockedStage = 'BOLLINGER_GATE';
          confidence = clampValue(buyProb * 0.85, 0.5, 0.61);
          rationale = `Bollinger %B Guard blocked BUY (%B ${bb.pctB.toFixed(2)} < 0.75; requires upper-band strength).`;
        }
      }

      // WFO/CPCV-verified order-flow turn guard on mean-reversion (shadow-only):
      // Validated across 80-stock 60d/15m (15/15 CPCV), 59 unseen stocks 60d/15m (15/15 CPCV,
      // 3/3 months positive), and 2y/1h stress test (+$3,567 saved, 15/15 CPCV avg bps).
      if (action === 'BUY' && config.id === 'mean-reversion') {
        const flow = computeSessionOrderFlowMetrics(candles);
        if (!current.vwapReclaim && flow.flowTilt < 0.05) {
          action = 'HOLD';
          blockedStage = 'ORDER_FLOW_GATE';
          confidence = clampValue(buyProb * 0.85, 0.5, 0.61);
          rationale = `Order-Flow Turn Guard blocked BUY (no VWAP reclaim & session CVD tilt ${flow.flowTilt >= 0 ? '+' : ''}${flow.flowTilt.toFixed(3)} < +0.050).`;
        }
      }

      // Afternoon entry cutoff on regime-ensemble (13:30+ ET):
      // Verified across 56 real symbols (smooth plateau across 13:00-14:00 ET; 13:30 lifted 40D +0.11%->+0.82% / PF 1.89,
      // 10D +0.06%->+0.58% / PF 1.99, frozen-OOS 40D 61%->75% WR, matching live ledgers: 75% WR pre-13:00 vs 42.9% WR 13:00+).
      if (
        action === 'BUY' &&
        config.id === 'regime-ensemble' &&
        config.useTimeOfDayFilter &&
        minsEtForTod !== null &&
        minsEtForTod >= 13 * 60 + 30
      ) {
        action = 'HOLD';
        blockedStage = 'LIQUIDITY_CHOP_GUARD';
        confidence = clampValue(buyProb * 0.85, 0.5, 0.61);
        rationale = 'Afternoon Cutoff Guard blocked regime-ensemble BUY (13:30+ ET).';
      }
    }
  } else if (hasOpenPosition) {
    // Decoupled asymmetric exit rules (avoids 1 - buyProb clipping small bounces or dumping dip entries)
    if (config.id === 'mean-reversion') {
      const elasticRallyLock =
        czarPreEval.applied &&
        (czarPreEval.context.elasticState === 'elastic-stall' ||
          (czarPreEval.context.czarFactor >= 1.0 &&
            czarPreEval.context.czarFracturePower <= -0.08)) &&
        unrealizedPnlPct >= Math.max(0.006, guards.stopLossPct * 0.55);
      const minMrProfitPct = Math.max(guards.stopLossPct * 1.05, guards.takeProfitPct * 0.55);
      const reversionHit =
        (zScore20 >= 0.45 && unrealizedPnlPct >= minMrProfitPct) ||
        (zScore20 >= 1.15 && unrealizedPnlPct >= Math.max(0.005, guards.stopLossPct * 0.55)) ||
        elasticRallyLock;
      if (reversionHit) {
        action = 'SELL';
        confidence = Math.max(0.68, sellProb);
        rationale = elasticRallyLock
          ? `Czar 2.1 elastic rollover/stall exit (CF₂=+${czarPreEval.context.czarFactor.toFixed(2)}, P=${czarPreEval.context.czarFracturePower >= 0 ? '+' : ''}${czarPreEval.context.czarFracturePower.toFixed(2)}, E=${czarPreEval.context.czarElasticEnergy.toFixed(2)}, P&L +${(unrealizedPnlPct * 100).toFixed(2)}%); locking reversion profit.`
          : `Mean-reversion target cleared (z=${zScore20.toFixed(2)}, P&L +${(unrealizedPnlPct * 100).toFixed(2)}%); locking reversion profit.`;
      }
    } else {
      const momentumFading = current.macdHist < prevBar.macdHist;
      const heldSufficient = barsHeld === undefined || barsHeld >= 2;
      const peakGainPct =
        typeof highWaterPrice === 'number' &&
        typeof avgEntryPrice === 'number' &&
        avgEntryPrice > 0
          ? (highWaterPrice - avgEntryPrice) / avgEntryPrice
          : Math.max(0, unrealizedPnlPct);
      const earlyInvalidation =
        typeof barsHeld === 'number' &&
        barsHeld >= 3 &&
        peakGainPct < guards.stopLossPct * 0.4 &&
        unrealizedPnlPct <= -guards.stopLossPct * 0.58 &&
        current.close < current.ema9 &&
        current.ema9 < prevBar.ema9 &&
        current.close < current.vwap &&
        momentumFading &&
        barClv < -0.25;
      const trendBroken =
        heldSufficient &&
        current.close < current.ema21 &&
        emaSpread < -0.25 &&
        macdNorm < -0.45 &&
        momentumFading &&
        (config.id === 'neural-perceptron' || current.adx14 >= 22);
      if (earlyInvalidation) {
        action = 'SELL';
        confidence = Math.max(sellProb, 0.74);
        rationale = `Early thesis invalidation after ${barsHeld} bars (${(unrealizedPnlPct * 100).toFixed(2)}%, close < EMA9 & VWAP, fading MACD).`;
      } else if (trendBroken) {
        action = 'SELL';
        confidence = Math.max(sellProb, 0.72);
        rationale = `Confirmed trend breakdown (close < EMA21, EMA ${emaSpread.toFixed(2)}%, MACD ${macdNorm.toFixed(2)}) triggered exit.`;
      } else if (buyProb >= config.confidenceThreshold) {
        rationale = `Bullish continuation (+${rawScore.toFixed(2)}) confirms holding existing ${symbol} position.`;
      }
    }
  }

  const czarAdvisory = evaluateCzarAdvisory(
    current,
    config.id,
    czarVetoed ? 'BUY' : action,
    effectiveCzarMode,
    { isTrendingEnsemble }
  );

  const czarAttribution: CzarAttributionSnapshot | undefined =
    !hasOpenPosition && !isRestrictedExtendedHours
      ? {
          preCzarBuyProb: Number(preCzarBuyProb.toFixed(4)),
          postCzarBuyProb: Number(buyProb.toFixed(4)),
          buyProbDelta: Number((buyProb - preCzarBuyProb).toFixed(4)),
          preCzarGate: Number(preCzarGate.toFixed(4)),
          postCzarGate: Number(effectiveEntryThreshold.toFixed(4)),
          gateShift: Number((effectiveEntryThreshold - preCzarGate).toFixed(4)),
          scoreDelta: czarPreEval.applied ? czarPreEval.shadowScoreDelta : 0,
          sizeScale: czarSizeScale ?? 1,
          admissionEffect: czarAdmissionEffect,
          blockedStage,
        }
      : undefined;

  return {
    symbol,
    candleIndex: current.index,
    timestamp: current.timestamp,
    action,
    confidence,
    score: rawScore,
    rationale,
    contributions,
    buyProb,
    effectiveEntryThreshold: Number(effectiveEntryThreshold.toFixed(4)),
    metaPassProb,
    metaUncensoredProb,
    metaSessionCensoring,
    metaVetoed,
    czarVetoed,
    kellyScale,
    czarSizeScale,
    netEvBps,
    czarAdvisory,
    czarAttribution,
    ...(quantSignal
      ? {
          quantSignal,
          preQuantBuyProb: Number(preQuantBuyProb.toFixed(4)),
          postQuantBuyProb: Number(buyProb.toFixed(4)),
          quantScoreDelta: appliedQuantScoreDelta,
          quantSizeScale: appliedQuantSizeScale ?? 1,
          quantAdmissionEffect,
        }
      : {}),
  };
}

export function adaptPerceptronWeights(
  weights: StrategyWeights,
  entrySnapshotOrCandles: EntryFeatureSnapshot | Candle[],
  realizedPnl: number,
  learningRate: number,
  weightScale = 1,
  strategyId?: StrategyId,
  entryNotional?: number
): StrategyWeights {
  const features = Array.isArray(entrySnapshotOrCandles)
    ? extractModelFeatures(entrySnapshotOrCandles)
    : entrySnapshotOrCandles;

  const priorWeights = getDefaultWeightsForStrategy(strategyId);
  const reward =
    typeof entryNotional === 'number' && entryNotional > 0
      ? Math.tanh(realizedPnl / entryNotional / 0.02)
      : Math.tanh(realizedPnl / 400);
  const scale = clampValue(weightScale, 0.05, 1);
  const effLr = learningRate * 0.65 * scale;
  const shrink = 1 - 0.015 * scale;
  const prior = 1 - shrink;
  const clamp = (v: number) => Number(Math.max(-2.5, Math.min(2.5, v)).toFixed(3));

  const emaClamped = clampValue(features.emaSpread, -1.5, 1.5);
  const rsiClamped = clampValue(features.rsiCentered, -1.5, 1.5);
  const macdClamped = clampValue(features.macdNorm, -1.5, 1.5);
  const zClamped = clampValue(features.zScore20, -2, 2);
  const volClamped = clampValue(features.volAligned, -1.5, 1.5);

  // Align partial derivative signs d(rawScore)/d(w_k) exactly with each sleeve's forward scorer
  let dEma = emaClamped;
  let dRsi = -rsiClamped * 0.55;
  let dMacd = macdClamped;
  let dZ =
    features.emaSpread < 0 && features.zScore20 < -1.0 ? (-zClamped / 2) * 0.45 : 0;
  let dVol = volClamped * 0.5;

  if (strategyId === 'mean-reversion') {
    const zAbsSign = weights.zScore < 0 ? -1 : 1;
    const fallingKnife =
      features.emaSpread < -0.25 &&
      ((features.adx14 ?? 20) >= 20 ||
        Boolean(features.isBearishTrend) ||
        (features.er5 ?? 0.5) >= 0.42);
    dEma = features.emaSpread < 0 ? emaClamped * (fallingKnife ? 1.45 : 0.26) : 0;
    dRsi = rsiClamped * 0.38;
    dMacd = macdClamped * 0.35;
    dZ = -zClamped * 0.62 * zAbsSign;
    dVol = volClamped * 0.5;
  } else if (strategyId === 'regime-ensemble') {
    const zAbsSign = weights.zScore < 0 ? -1 : 1;
    const hasDi =
      typeof features.plusDi14 === 'number' && typeof features.minusDi14 === 'number';
    const isUptrendEntry =
      features.emaSpread > 0.1 &&
      (!hasDi || features.plusDi14! >= features.minusDi14!) &&
      (features.regime === 'Trend Up' ||
        (features.regime === undefined && features.adx14 === undefined) ||
        (features.adx14 ?? 0) >= 20);
    if (isUptrendEntry) {
      const extDamp =
        features.zScore20 > 1.65 ? clampValue(1 - (features.zScore20 - 1.65) * 0.75, 0.15, 1) : 1;
      dEma = emaClamped * 0.65 * extDamp;
      dRsi = 0;
      dMacd = macdClamped * 0.3 * extDamp;
      dZ =
        features.zScore20 <= 0.25
          ? clampValue(-zClamped, -0.1, 1.8) * 0.75 * zAbsSign
          : 0;
    } else {
      const isLagCatchup =
        (features.corrToSpy ?? 0) >= 0.35 && (features.residualZScore20 ?? 0) < -0.45;
      dEma = 0;
      dRsi = isLagCatchup ? 0 : rsiClamped * 0.3;
      dMacd = 0;
      dZ = isLagCatchup ? 0 : -zClamped * 0.4 * zAbsSign;
    }
    dVol = volClamped * 0.6;
  }

  return {
    emaCross: clamp(weights.emaCross * shrink + priorWeights.emaCross * prior + effLr * reward * dEma),
    rsi: clamp(weights.rsi * shrink + priorWeights.rsi * prior + effLr * reward * dRsi),
    macd: clamp(weights.macd * shrink + priorWeights.macd * prior + effLr * reward * dMacd),
    zScore: clamp(weights.zScore * shrink + priorWeights.zScore * prior + effLr * reward * dZ),
    volume: clamp(weights.volume * shrink + priorWeights.volume * prior + effLr * reward * dVol),
    bias: clamp(weights.bias * shrink + priorWeights.bias * prior + effLr * reward * 0.2),
  };
}

/**
 * Causal Online Triple-Barrier Meta-Label Updater:
 * Trains the secondary precision filter purely from resolved round-trip outcomes:
 * label = 1 (Upper Take-Profit / profitable exit before Stop-Loss or Vertical Time Barrier)
 * label = 0 (Lower Stop-Loss / Time-Horizon / losing exit)
 */
export function adaptMetaWeights(
  metaWeights: MetaLabelWeights,
  entrySnapshotOrCandles: EntryFeatureSnapshot | Candle[],
  tripleBarrierLabel: 0 | 1,
  learningRate: number,
  _realizedPnl?: number,
  weightScale = 1,
  strategyId?: StrategyId,
  _entryNotional?: number
): MetaLabelWeights {
  let metaFeatures: MetaFeatureVector;
  if (Array.isArray(entrySnapshotOrCandles)) {
    const last = entrySnapshotOrCandles[entrySnapshotOrCandles.length - 1];
    metaFeatures = extractMetaFeatures(last, 0.65, undefined, strategyId);
  } else {
    const s = entrySnapshotOrCandles;
    const er5 = s.er5 ?? 0.5;
    const er20 = s.er20 ?? 0.5;
    const atrNorm = s.atrPct20Norm ?? (typeof s.atrPct === 'number' ? clampValue(s.atrPct / 1.2, 0.4, 2.5) : 1);
    const baseChop = computeErAtrChopPenalty(er5, er20, atrNorm);
    const rvol20 = s.rvol20 ?? 1;
    const clv = s.clv ?? 0;
    const adx = s.adx14 ?? 20;
    const isBearish = s.isBearishTrend ?? false;
    const corrConfidence =
      typeof s.corrToSpy === 'number'
        ? clampValue((Math.abs(s.corrToSpy) - 0.15) / 0.35, 0, 1)
        : 1;

    if (!strategyId) {
      metaFeatures = {
        primaryConviction: clampValue(((s.primaryConfidence ?? 0.65) - 0.5) * 2, 0, 1),
        trendRegimeFit: isBearish
          ? -clampValue((adx - 20) / 15, 0, 1.2)
          : clampValue((adx - 20) / 15, -1, 1.5),
        vwapFairness: clampValue(-Math.abs(s.vwapDistPct ?? 0) / 2.5 + 0.4, -1, 0.6),
        breadthAlignment: clampValue(s.breadthSupport ?? 0, -1, 1),
        residualSpread: clampValue(-(s.residualZScore20 ?? 0) / 2, -1.5, 1.5) * corrConfidence,
        volatilityPenalty: baseChop,
      };
    } else {
      const erBlendSnap = 0.6 * er5 + 0.4 * er20;
      const thinLiq = rvol20 < 0.7 ? clampValue((0.7 - rvol20) * 1.1, 0, 0.55) : 0;
      const atrExpansionPenalty = atrNorm > 1.0 ? clampValue((atrNorm - 1.0) * 1.25, 0, 0.72) : 0;
      const impactPenalty =
        typeof s.obsRangeImpactZ === 'number' && s.obsRangeImpactZ > 0.5
          ? clampValue((s.obsRangeImpactZ - 0.5) * 0.35, 0, 0.45)
          : 0;
      const sessionCensoring = s.sessionCensoring ?? 0;
      const calmChopDiscount = atrNorm < 0.9 && erBlendSnap >= 0.2 ? 0.42 : 1.0;
      const calmVolBonus =
        atrNorm < 0.92 ? clampValue((0.92 - atrNorm) * 2.2, 0, 0.48) * (1 - sessionCensoring) : 0;
      const volatilityPenalty = clampValue(
        baseChop * calmChopDiscount + atrExpansionPenalty + impactPenalty + thinLiq,
        0,
        2.4
      );
      const primaryConviction = clampValue(
        (Math.min(s.primaryConfidence ?? 0.62, 0.7) - 0.54) * 1.8,
        0,
        0.55
      );
      const vwapDist = s.vwapDistPct ?? 0;

      if (strategyId === 'mean-reversion') {
        const confirmedBounceSnap =
          clv >= 0.15 || Boolean(s.vwapReclaim) || Boolean(s.liquiditySweepReclaim);
        const rangeVolChopSnap = clampValue(
          Math.max(0, atrNorm - 1.0) * (1 - erBlendSnap) * 1.5 +
            Math.max(0, 0.22 - erBlendSnap) * 0.4,
          0,
          2.2
        );
        const mrVolPenalty = clampValue(
          (atrNorm < 0.9
            ? rangeVolChopSnap * 0.45
            : confirmedBounceSnap
              ? rangeVolChopSnap * 0.75
              : rangeVolChopSnap) +
            1.1 * atrExpansionPenalty +
            0.65 * impactPenalty +
            thinLiq,
          0,
          2.4
        );
        let trendRegimeFit = isBearish
          ? -clampValue(0.35 + Math.max(0, adx - 16) / 14, 0.35, 1.35)
          : adx >= 26
            ? -clampValue((adx - 24) / 14, 0, 0.9) + calmVolBonus * 0.45
            : clampValue((26 - adx) / 14, 0, 0.85) +
              (confirmedBounceSnap ? 0.25 : 0) +
              calmVolBonus * 0.75;
        if (clv < -0.25 && !s.vwapReclaim && !s.liquiditySweepReclaim) {
          trendRegimeFit -= 0.45;
        }
        const vwapFairness =
          vwapDist < 0
            ? confirmedBounceSnap
              ? clampValue(-vwapDist / 2.2, 0, 0.65)
              : clampValue(vwapDist / 2.2, -0.75, 0)
            : clampValue(0.25 - vwapDist / 2.0, -0.6, 0.3);
        const overlayAlignSnap =
          s.overlayAlignment ??
          computeOverlayAlignmentFromPrimitives(s, strategyId, false);
        metaFeatures = {
          primaryConviction,
          trendRegimeFit: clampValue(trendRegimeFit, -1.5, 1.25),
          vwapFairness,
          breadthAlignment: clampValue(s.breadthSupport ?? 0, -1, 1),
          residualSpread: clampValue(-(s.residualZScore20 ?? 0) / 2, -1.2, 1.2) * corrConfidence,
          volatilityPenalty: mrVolPenalty,
          overlayAlignment: overlayAlignSnap,
          sessionCensoring,
        };
      } else if (strategyId === 'regime-ensemble') {
        const hasDiSnap = typeof s.plusDi14 === 'number' && typeof s.minusDi14 === 'number';
        const inUptrendSnap = s.emaSpread > 0.1 && (!hasDiSnap || s.plusDi14! >= s.minusDi14!);
        const earlyTurnaroundSnap =
          !isBearish &&
          (Boolean(s.vwapReclaim) ||
            Boolean(s.liquiditySweepReclaim) ||
            ((s.czarTrendDelta ?? 0) >= 0.08 &&
              clv >= 0.2 &&
              (s.macdHist ?? 0) > 0 &&
              hasDiSnap &&
              s.plusDi14! >= s.minusDi14! - 4));
        let trendRegimeFit = 0;
        if (earlyTurnaroundSnap && s.regime === 'Trend Down') {
          trendRegimeFit = 0.05;
        } else if (isBearish || s.regime === 'Trend Down') {
          trendRegimeFit = -clampValue(0.4 + Math.max(0, adx - 16) / 15, 0.4, 1.3);
        } else if (inUptrendSnap) {
          const healthyPullback = s.zScore20 >= -1.5 && s.zScore20 <= 1.15 && clv >= -0.05;
          const extendedChase = s.zScore20 > 1.45 || vwapDist > 1.75;
          const stretchPen = extendedChase
            ? -clampValue(
                0.35 + Math.max(0, s.zScore20 - 1.4) * 0.55 + Math.max(0, vwapDist - 1.6) * 0.25,
                0.35,
                1.05
              )
            : 0;
          trendRegimeFit =
            clampValue((adx - 18) / 16, 0, 0.85) +
            (healthyPullback ? 0.3 : stretchPen) +
            calmVolBonus;
        } else if (s.regime === 'High Volatility') {
          trendRegimeFit = (clv >= 0.2 && adx >= 18 ? 0.08 : -0.18) + calmVolBonus * 0.5;
        } else {
          trendRegimeFit =
            clampValue((22 - adx) / 18, -0.45, 0.35) +
            (clv >= 0.15 ? 0.15 : -0.25) +
            calmVolBonus;
        }
        const adjustedBreadthSnap = s.breadthRollingTop
          ? -0.22
          : clampValue(s.breadthSupport ?? 0, -1, 1);
        metaFeatures = {
          primaryConviction,
          trendRegimeFit: clampValue(trendRegimeFit, -1.4, 1.35),
          vwapFairness: clampValue(0.42 - Math.abs(vwapDist + 0.1) / 2.0, -0.9, 0.55),
          breadthAlignment: adjustedBreadthSnap,
          residualSpread: inUptrendSnap
            ? typeof s.intradayRelStrengthVsSpy === 'number'
              ? clampValue(s.intradayRelStrengthVsSpy / 1.5, -1.0, 1.0)
              : 0
            : clampValue(-(s.residualZScore20 ?? 0) / 2.2, -1.2, 1.2) * corrConfidence,
          volatilityPenalty,
          overlayAlignment:
            s.overlayAlignment ??
            computeOverlayAlignmentFromPrimitives(s, strategyId, inUptrendSnap),
          sessionCensoring,
        };
      } else {
        const stretchPen =
          s.zScore20 > 1.45 || vwapDist > 1.75
            ? clampValue(
                Math.max(0, s.zScore20 - 1.35) * 0.58 + Math.max(0, vwapDist - 1.55) * 0.24,
                0.2,
                1.05
              )
            : 0;
        const trendRegimeFit = isBearish
          ? -clampValue(0.35 + Math.max(0, adx - 16) / 15, 0.35, 1.3)
          : s.emaSpread > 0
            ? clampValue((adx - 18) / 16, -0.25, 1.05) + calmVolBonus - stretchPen
            : clampValue((adx - 22) / 18, -0.55, 0.5) + calmVolBonus - stretchPen * 0.7;
        const vwapFairness =
          vwapDist >= -0.35 && vwapDist <= 0.9
            ? 0.42
            : vwapDist > 0.9
              ? clampValue(0.42 - (vwapDist - 0.9) * 0.55, -0.9, 0.42)
              : clampValue(vwapDist * 0.55, -0.9, 0);
        metaFeatures = {
          primaryConviction,
          trendRegimeFit: clampValue(trendRegimeFit, -1.4, 1.35),
          vwapFairness,
          breadthAlignment: clampValue(s.breadthSupport ?? 0, -1, 1),
          residualSpread:
            typeof s.intradayRelStrengthVsSpy === 'number'
              ? clampValue(s.intradayRelStrengthVsSpy / 1.5, -1.0, 1.0)
              : 0,
          volatilityPenalty,
          overlayAlignment:
            s.overlayAlignment ??
            computeOverlayAlignmentFromPrimitives(s, strategyId, true),
          sessionCensoring,
        };
      }
    }
  }

  const priorMeta = getDefaultMetaWeightsForStrategy(strategyId);
  const pred = evaluateMetaProbability(metaWeights, metaFeatures);
  const error = tripleBarrierLabel - pred;
  const scale = clampValue(weightScale, 0.05, 1);
  const effLr = learningRate * 0.5 * scale;
  const shrink = 1 - 0.012 * scale;
  const prior = 1 - shrink;
  const clamp = (v: number) => Number(Math.max(-2.5, Math.min(2.5, v)).toFixed(3));

  const nextOverlayWeight =
    typeof metaWeights.overlayAlignment === 'number' || typeof metaFeatures.overlayAlignment === 'number'
      ? {
          overlayAlignment: clamp(
            (metaWeights.overlayAlignment ?? priorMeta.overlayAlignment ?? 0.32) * shrink +
              (priorMeta.overlayAlignment ?? 0.32) * prior +
              effLr * error * (metaFeatures.overlayAlignment ?? 0)
          ),
        }
      : {};

  const priorCensor = priorMeta.sessionCensoringPenalty ?? -1.45;
  const nextCensorWeight =
    typeof metaWeights.sessionCensoringPenalty === 'number' ||
    typeof metaFeatures.sessionCensoring === 'number'
      ? {
          sessionCensoringPenalty: Number(
            clampValue(
              (metaWeights.sessionCensoringPenalty ?? priorCensor) * shrink +
                priorCensor * prior +
                effLr * error * (metaFeatures.sessionCensoring ?? 0),
              -2.5,
              0
            ).toFixed(3)
          ),
        }
      : {};

  return {
    primaryConviction: clamp(
      metaWeights.primaryConviction * shrink +
        priorMeta.primaryConviction * prior +
        effLr * error * metaFeatures.primaryConviction
    ),
    trendRegimeFit: clamp(
      metaWeights.trendRegimeFit * shrink +
        priorMeta.trendRegimeFit * prior +
        effLr * error * metaFeatures.trendRegimeFit
    ),
    vwapFairness: clamp(
      metaWeights.vwapFairness * shrink +
        priorMeta.vwapFairness * prior +
        effLr * error * metaFeatures.vwapFairness
    ),
    breadthAlignment: clamp(
      metaWeights.breadthAlignment * shrink +
        priorMeta.breadthAlignment * prior +
        effLr * error * metaFeatures.breadthAlignment
    ),
    residualSpread: clamp(
      metaWeights.residualSpread * shrink +
        priorMeta.residualSpread * prior +
        effLr * error * metaFeatures.residualSpread
    ),
    volatilityPenalty: clamp(
      metaWeights.volatilityPenalty * shrink +
        priorMeta.volatilityPenalty * prior +
        effLr * error * metaFeatures.volatilityPenalty
    ),
    ...nextOverlayWeight,
    ...nextCensorWeight,
    bias: clamp(metaWeights.bias * shrink + priorMeta.bias * prior + effLr * error),
  };
}

/**
 * Batch L2-regularized logistic calibration (ridge toward priorMetaWeights).
 * Minimizes weighted binary cross-entropy + 0.5 * ridgeLambda * ||w - w_prior||^2
 * over resolved in-sample outcomes so stacked gating overlays generalize without OOS drift.
 */
export function fitRegularizedMetaWeights(
  samples: ReadonlyArray<{
    features: MetaFeatureVector;
    label: 0 | 1;
    sampleWeight?: number;
  }>,
  priorWeights: MetaLabelWeights = DEFAULT_META_WEIGHTS,
  ridgeLambda = 0.08,
  epochs = 36,
  stepSize = 0.14
): MetaLabelWeights {
  if (samples.length === 0) {
    return { ...priorWeights };
  }
  const priorOverlay = priorWeights.overlayAlignment ?? 0.32;
  const priorCensor = priorWeights.sessionCensoringPenalty ?? -1.45;
  let w: Required<MetaLabelWeights> = {
    primaryConviction: priorWeights.primaryConviction,
    trendRegimeFit: priorWeights.trendRegimeFit,
    vwapFairness: priorWeights.vwapFairness,
    breadthAlignment: priorWeights.breadthAlignment,
    residualSpread: priorWeights.residualSpread,
    volatilityPenalty: priorWeights.volatilityPenalty,
    overlayAlignment: priorOverlay,
    sessionCensoringPenalty: priorCensor,
    bias: priorWeights.bias,
  };

  const totalWeight = samples.reduce((s, item) => s + Math.max(0.1, item.sampleWeight ?? 1), 0);
  const invTotal = 1 / Math.max(1e-6, totalWeight);

  for (let epoch = 0; epoch < epochs; epoch++) {
    let gPrimary = 0;
    let gTrend = 0;
    let gVwap = 0;
    let gBreadth = 0;
    let gResidual = 0;
    let gVol = 0;
    let gOverlay = 0;
    let gCensor = 0;
    let gBias = 0;

    for (const sample of samples) {
      const sw = Math.max(0.1, sample.sampleWeight ?? 1);
      const pred = evaluateMetaProbability(w, sample.features);
      const err = (sample.label - pred) * sw;
      gPrimary += err * sample.features.primaryConviction;
      gTrend += err * sample.features.trendRegimeFit;
      gVwap += err * sample.features.vwapFairness;
      gBreadth += err * sample.features.breadthAlignment;
      gResidual += err * sample.features.residualSpread;
      gVol += err * sample.features.volatilityPenalty;
      gOverlay += err * (sample.features.overlayAlignment ?? 0);
      gCensor += err * (sample.features.sessionCensoring ?? 0);
      gBias += err;
    }

    const lr = stepSize / (1 + epoch * 0.05);
    w = {
      primaryConviction: clampValue(
        w.primaryConviction +
          lr * (gPrimary * invTotal - ridgeLambda * (w.primaryConviction - priorWeights.primaryConviction)),
        -2.5,
        2.5
      ),
      trendRegimeFit: clampValue(
        w.trendRegimeFit +
          lr * (gTrend * invTotal - ridgeLambda * (w.trendRegimeFit - priorWeights.trendRegimeFit)),
        -2.5,
        2.5
      ),
      vwapFairness: clampValue(
        w.vwapFairness +
          lr * (gVwap * invTotal - ridgeLambda * (w.vwapFairness - priorWeights.vwapFairness)),
        -2.5,
        2.5
      ),
      breadthAlignment: clampValue(
        w.breadthAlignment +
          lr * (gBreadth * invTotal - ridgeLambda * (w.breadthAlignment - priorWeights.breadthAlignment)),
        -2.5,
        2.5
      ),
      residualSpread: clampValue(
        w.residualSpread +
          lr * (gResidual * invTotal - ridgeLambda * (w.residualSpread - priorWeights.residualSpread)),
        -2.5,
        2.5
      ),
      volatilityPenalty: clampValue(
        w.volatilityPenalty +
          lr * (gVol * invTotal - ridgeLambda * (w.volatilityPenalty - priorWeights.volatilityPenalty)),
        -2.5,
        2.5
      ),
      overlayAlignment: clampValue(
        w.overlayAlignment +
          lr * (gOverlay * invTotal - ridgeLambda * (w.overlayAlignment - priorOverlay)),
        -2.5,
        2.5
      ),
      sessionCensoringPenalty: clampValue(
        w.sessionCensoringPenalty +
          lr * (gCensor * invTotal - ridgeLambda * (w.sessionCensoringPenalty - priorCensor)),
        -2.5,
        0
      ),
      bias: clampValue(w.bias + lr * (gBias * invTotal - ridgeLambda * (w.bias - priorWeights.bias)), -2.5, 2.5),
    };
  }

  const round3 = (n: number) => Number(n.toFixed(3));
  return {
    primaryConviction: round3(w.primaryConviction),
    trendRegimeFit: round3(w.trendRegimeFit),
    vwapFairness: round3(w.vwapFairness),
    breadthAlignment: round3(w.breadthAlignment),
    residualSpread: round3(w.residualSpread),
    volatilityPenalty: round3(w.volatilityPenalty),
    overlayAlignment: round3(w.overlayAlignment),
    sessionCensoringPenalty: round3(w.sessionCensoringPenalty),
    bias: round3(w.bias),
  };
}
