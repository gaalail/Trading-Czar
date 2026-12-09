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
  bias: -0.15,
};

export const STRATEGIES: Record<StrategyId, StrategyConfig> = {
  'neural-perceptron': {
    id: 'neural-perceptron',
    version: '1.7.0',
    name: 'Momentum Perceptron',
    summary:
      'Online regularized logistic scorer with Czar Factor 2.1 breakout/stall & pullback filter, ER×ATR chop guard, dynamic ER×RVOL barrier, ATR Chandelier trailing stop, and EV/Kelly gate.',
    confidenceThreshold: 0.62,
    maxPositionPct: 0.3,
    stopLossPct: 0.016,
    takeProfitPct: 0.028,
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
    metaThreshold: 0.54,
    maxHoldingBars: 16,
    czarIntegrationMode: 'active',
  },
  'mean-reversion': {
    id: 'mean-reversion',
    version: '1.7.0',
    name: 'Mean-Reversion Z-Score',
    summary:
      'Statistical arbitrage engine targeting 20-bar, VWAP, and SPY beta-residual dislocations with Czar Factor 2.1 elastic-dip & plastic-fracture protection, dynamic ER×RVOL exits, and EV/Kelly sizing.',
    confidenceThreshold: 0.64,
    maxPositionPct: 0.25,
    stopLossPct: 0.014,
    takeProfitPct: 0.024,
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
    useCzarFactor: true,
    metaThreshold: 0.54,
    maxHoldingBars: 14,
    czarIntegrationMode: 'active',
  },
  'regime-ensemble': {
    id: 'regime-ensemble',
    version: '1.7.0',
    name: 'Regime-Adaptive Ensemble',
    summary:
      'Combines ATR volatility parity, ADX(14), Czar Factor 2.1 elastic/plastic regime routing, ER×ATR chop guard, ATR Chandelier trailing stops, dynamic ER×RVOL barrier, and EV/Kelly gating.',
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
    metaThreshold: 0.54,
    maxHoldingBars: 18,
    czarIntegrationMode: 'active',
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
  const volRatio = atrPct / 0.009;
  const stopScale = Math.max(0.65, Math.min(1.6, volRatio));
  const sizeScale = Math.max(0.25, Math.min(1.0, 0.011 / Math.max(0.004, atrPct)));

  return {
    stopLossPct: Math.max(0.008, Math.min(0.06, config.stopLossPct * stopScale)),
    takeProfitPct: Math.max(0.014, Math.min(0.12, config.takeProfitPct * stopScale)),
    sizeScale,
  };
}

export function extractModelFeatures(
  candles: Candle[],
  breadth?: MarketBreadthSnapshot,
  primaryConfidence?: number,
  metaPassProb?: number
): EntryFeatureSnapshot {
  const current = candles[candles.length - 1];
  const prev = candles[Math.max(0, candles.length - 2)];
  const emaSpread = ((current.ema9 - current.ema21) / Math.max(0.01, current.ema21)) * 100;
  const rsiCentered = (50 - current.rsi14) / 25;
  const macdNorm = (current.macdHist / Math.max(0.01, current.atr14)) * 1.4;
  const macdAccel = ((current.macdHist - prev.macdHist) / Math.max(0.01, current.atr14)) * 1.2;
  const volAligned =
    Math.sign(current.close - current.open) *
    Math.min(2, Math.max(-2, current.volumeZ)) *
    0.5;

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
    isBearishTrend,
    atrPct,
    atrPct20Norm: current.atrPct20Norm ?? 1,
    er5: current.er5 ?? 0.5,
    er20: current.er20 ?? 0.5,
    betaToSpy: breadth?.betaToSpy,
    corrToSpy: breadth?.corrToSpy,
    residualZScore20: breadth?.residualZScore20,
    breadthSupport: breadth ? (breadth.aboveEma21Pct - 50) / 50 : undefined,
    primaryConfidence,
    metaPassProb,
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
    czarElasticState: current.czarElasticState,
  };
}

export interface MetaFeatureVector {
  primaryConviction: number;
  trendRegimeFit: number;
  vwapFairness: number;
  breadthAlignment: number;
  residualSpread: number;
  volatilityPenalty: number;
}

export function computeErAtrChopPenalty(er5 = 0.5, er20 = 0.5, atrNorm = 1): number {
  const erBlend = 0.6 * er5 + 0.4 * er20;
  // Penalize low-efficiency dead chop even when ATR is compressed (<0.85x), plus amplify high-ATR chop
  const deadChop = Math.max(0, 0.55 - erBlend) * 1.4;
  const highVolChop = Math.max(0, atrNorm - 0.9) * (1 - erBlend) * 1.5;
  return clampValue(deadChop + highVolChop, 0, 2.2);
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
  } = params;

  // 15-minute bars are timestamped by bar start; add 15m so finalized bars measure time remaining from actual close
  const minsEt = getEtMinutesFromTimestamp(candle.timestamp);
  const minsCloseEt = minsEt !== null ? minsEt + 15 : null;
  const remainingSessionBars =
    flattenBeforeClose && candle.isRegularHours && minsCloseEt !== null
      ? Math.max(0, Math.floor((15 * 60 + 45 - minsCloseEt) / 15))
      : effectiveMaxBars;

  const horizonFactor = Math.min(
    1,
    Math.pow(Math.max(0.25, remainingSessionBars) / Math.max(1, effectiveMaxBars), 0.75)
  );

  const estShares = Math.floor(
    (assumedEquity * config.maxPositionPct * guards.sizeScale) / Math.max(0.01, candle.close)
  );
  const participation = candle.volume > 0 ? estShares / candle.volume : 0;
  const estImpactBps = Math.min(25, 1.0 + Math.sqrt(Math.max(0, participation)) * 35);
  const roundTripCostBps = 2 * config.feeBps + 2 * estImpactBps;

  const pWin = clampValue(winProb, 0.05, 0.95);
  const er5 = candle.er5 ?? 0.5;
  const rewardBps = guards.takeProfitPct * 10000 * horizonFactor * (0.65 + 0.55 * er5);
  const riskBps = guards.stopLossPct * 10000;
  const grossEvBps = pWin * rewardBps - (1 - pWin) * riskBps;
  const netEvBps = Number((grossEvBps - roundTripCostBps).toFixed(2));
  const evFloorBps = Number(Math.max(6, roundTripCostBps * 0.4).toFixed(2));

  const odds = Math.max(0.25, rewardBps / Math.max(1, riskBps));
  const fullKelly = (pWin * odds - (1 - pWin)) / odds;
  const kellyScale = Number(
    clampValue(0.55 + 0.5 * (Math.max(0, fullKelly) / 0.22), 0.55, 1.15).toFixed(3)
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
  breadth?: MarketBreadthSnapshot
): MetaFeatureVector {
  const er5 = candle.er5 ?? 0.5;
  const er20 = candle.er20 ?? 0.5;
  const atrNorm = candle.atrPct20Norm ?? 1;
  const volatilityPenalty = computeErAtrChopPenalty(er5, er20, atrNorm);
  const emaSpreadPct = ((candle.ema9 - candle.ema21) / Math.max(0.01, candle.ema21)) * 100;
  const isBearishTrend = emaSpreadPct < -0.25 && candle.minusDi14 > candle.plusDi14;
  const corrConfidence = breadth
    ? clampValue((Math.abs(breadth.corrToSpy) - 0.15) / 0.35, 0, 1)
    : 1;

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
    volatilityPenalty,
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
    metaWeights.bias;
  return sigmoid(logit);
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
    assumedEquity?: number;
  }
): ModelDecision {
  const current = candles[candles.length - 1];
  const guards = computeAtrScaledRiskGuards(current, config);

  // Triple-Barrier 1: Lower Stop-Loss Barrier (never vetoed)
  if (hasOpenPosition && unrealizedPnlPct <= -guards.stopLossPct) {
    return {
      symbol,
      candleIndex: current.index,
      timestamp: current.timestamp,
      action: 'SELL',
      confidence: 0.96,
      score: -2.5,
      rationale: `${config.useAtrSizingAndStops ? 'ATR-adjusted stop-loss' : 'Stop-loss'} triggered at ${(unrealizedPnlPct * 100).toFixed(2)}% (limit -${(guards.stopLossPct * 100).toFixed(2)}%).`,
      contributions: [
        { label: 'Risk Guard', rawValue: `${(unrealizedPnlPct * 100).toFixed(2)}%`, contribution: -2.5 },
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
  const barsHeld = metaContext?.barsHeld;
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

  // ATR Chandelier Trailing Stop (Momentum & Ensemble): locks gains without 1-bar micro-dip whipsaws
  const highWaterPrice = metaContext?.highWaterPrice;
  const avgEntryPrice = metaContext?.avgEntryPrice;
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
    if (
      peakGainPct >= guards.stopLossPct * 0.6 &&
      drawFromPeakPct >= atrTrailPct * 0.72 &&
      (barsHeld === undefined || barsHeld >= 1)
    ) {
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

  const features = extractModelFeatures(candles, breadth);
  const { emaSpread, rsiCentered, macdNorm, zScore20, volAligned } = features;
  const zNeg = -zScore20 / 2;

  // Session, ADX & Breadth interaction multipliers (entry logic only — never impairs protective exits)
  let trendScale = 1;
  let revertScale = 1;
  let todTrendScale = 1;
  let todRevertScale = 1;
  let entryThresholdShift = 0;

  if (config.useTimeOfDayFilter && !hasOpenPosition) {
    if (current.sessionWindow === 'Open Drive') {
      todTrendScale = 1.2;
      todRevertScale = 0.78;
      trendScale *= 1.2;
      revertScale *= 0.78;
      entryThresholdShift -= 0.01;
    } else if (current.sessionWindow === 'Midday Chop') {
      todTrendScale = 0.68;
      todRevertScale = 1.18;
      trendScale *= 0.68;
      revertScale *= 1.18;
      entryThresholdShift += 0.04;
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
  if (config.useAdxRegimeGate && !hasOpenPosition) {
    if (current.adx14 >= 25) {
      adxLabel = isBearishTrend ? 'Downtrend' : 'Trend';
      if (config.id === 'mean-reversion') {
        revertScale *= isBearishTrend ? 0.55 : 0.72;
        entryThresholdShift += isBearishTrend ? 0.06 : 0.03;
        adxDelta = isBearishTrend ? -0.55 : -0.22;
      } else {
        trendScale *= 1.18;
        revertScale *= 0.78;
        if (isBearishTrend) {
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
      entryThresholdShift += 0.02;
      adxDelta = config.id === 'mean-reversion' ? 0.15 : -0.18;
    }
  }

  const hlSpan = current.high - current.low;
  const barClv = clampValue(
    current.clv ??
      (hlSpan > 1e-6 ? ((current.close - current.low) - (current.high - current.close)) / hlSpan : 0),
    -1,
    1
  );
  const barRvol = current.rvol20 ?? Math.max(0.25, 1 + (current.volumeZ ?? 0) * 0.35);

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
      entryThresholdShift += 0.04;
      breadthDelta = config.id === 'mean-reversion' ? -0.18 : -0.4;
      if (breadth.corrToSpy >= 0.75) {
        entryThresholdShift += 0.03;
        corrPenalty = -0.35;
      }
    } else if (strongTape) {
      trendScale *= 1.12;
      entryThresholdShift -= 0.01;
      breadthDelta = 0.2;
    }
  }

  let vwapDelta = 0;
  if (config.useVwapAnchor && !hasOpenPosition) {
    const atrPctSafe = Math.max(0.25, (current.atr14 / Math.max(0.01, current.close)) * 100);
    const vwapZ = Math.max(-2.5, Math.min(2.5, current.vwapDistancePct / atrPctSafe));

    if (config.id === 'mean-reversion') {
      vwapDelta = -vwapZ * 0.28 * revertScale;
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

  if (config.id === 'neural-perceptron') {
    const cEma = emaSpread * weights.emaCross * trendScale;
    const cRsi = -rsiCentered * weights.rsi * 0.65;
    const cMacd = macdNorm * weights.macd * trendScale;
    const cZ = zNeg * weights.zScore * revertScale;
    const cVol = volAligned * weights.volume * (current.sessionWindow === 'Power Hour' ? 1.15 : 1);
    const squeezeBreakout =
      (current.atrPct20Norm ?? 1) <= 0.85 && barClv >= 0.3 && barRvol >= 1.1 && emaSpread >= 0;
    const microEdge =
      (current.vwapReclaim ? 0.32 : 0) + (squeezeBreakout ? 0.3 : 0) + barClv * 0.22;

    rawScore =
      cEma +
      cRsi +
      cMacd +
      cZ +
      cVol +
      weights.bias +
      breadthDelta +
      corrPenalty +
      vwapDelta +
      adxDelta +
      residualDelta +
      microEdge;
    contributions = [
      { label: 'EMA 9/21 Spread', rawValue: `${emaSpread >= 0 ? '+' : ''}${emaSpread.toFixed(2)}%`, contribution: cEma },
      { label: 'RSI(14) Momentum', rawValue: current.rsi14.toFixed(1), contribution: cRsi },
      { label: 'MACD Acceleration', rawValue: current.macdHist.toFixed(3), contribution: cMacd },
      { label: 'Bollinger Z-Score', rawValue: zScore20.toFixed(2), contribution: cZ },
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
    const zEff = clampValue(-zScore20, -2.5, 2.2);
    const cZ = zEff * 1.1 * revertScale;
    const cRsi = rsiCentered * 1.0 * revertScale;
    const fallingKnife =
      emaSpread < -0.25 &&
      (current.adx14 >= 20 || current.regime === 'Trend Down' || (current.er5 ?? 0.5) >= 0.42);
    const cTrendFilter =
      emaSpread < 0
        ? emaSpread * (fallingKnife ? 0.95 : 0.4) * Math.max(0.85, trendScale)
        : -emaSpread * 0.15 * trendScale;
    const collinearDipOverlap =
      zScore20 < -1.5 && current.rsi14 < 38 && current.vwapDistancePct < -0.75
        ? -clampValue((-zScore20 - 1.5) * 0.3, 0.1, 0.55)
        : 0;

    let microReclaimDelta = 0;
    let microReclaimLabel = 'CLV Absorption';
    if (current.liquiditySweepReclaim) {
      microReclaimDelta = 0.75;
      microReclaimLabel = 'Sweep Reclaim';
    } else if (current.vwapReclaim) {
      microReclaimDelta = 0.55;
      microReclaimLabel = 'VWAP Reclaim';
    } else if (zScore20 < -0.75 && barClv >= 0.3 && barRvol >= 1.1) {
      microReclaimDelta = 0.42;
      microReclaimLabel = 'CLV Absorption';
    } else if (zScore20 < -0.9 && barClv < -0.15) {
      microReclaimDelta = -0.65;
      microReclaimLabel = 'Weak-Close Reject';
      entryThresholdShift += 0.05;
    }

    rawScore =
      cZ +
      cRsi +
      cTrendFilter +
      collinearDipOverlap +
      microReclaimDelta +
      breadthDelta +
      corrPenalty +
      vwapDelta +
      adxDelta +
      residualDelta;
    contributions = [
      { label: '20-Bar Z-Score', rawValue: zScore20.toFixed(2), contribution: cZ },
      { label: 'RSI Reversal', rawValue: current.rsi14.toFixed(1), contribution: cRsi },
      {
        label: microReclaimLabel,
        rawValue: `${barClv >= 0 ? '+' : ''}${(barClv * 100).toFixed(0)}% · ${barRvol.toFixed(2)}x`,
        contribution: microReclaimDelta,
      },
      {
        label: fallingKnife ? 'Downtrend Knife Guard' : 'Trend Dampener',
        rawValue: `${emaSpread.toFixed(2)}%`,
        contribution: cTrendFilter + collinearDipOverlap,
      },
    ];
  } else {
    const volRatio = current.atr14 / current.close;
    const isTrending =
      current.regime === 'Trend Up' ||
      current.regime === 'Trend Down' ||
      (config.useAdxRegimeGate && current.adx14 >= 25) ||
      Math.abs(emaSpread) > 0.65 ||
      volRatio > 0.022;
    isTrendingEnsemble = isTrending;
    const trendScore = (emaSpread * 1.1 + macdNorm * 0.9 + volAligned * 0.4) * trendScale;
    const revertScore = (-zScore20 * 1.1 + rsiCentered * 0.9) * revertScale;
    const squeezeBreakout =
      (current.atrPct20Norm ?? 1) <= 0.85 && barClv >= 0.3 && barRvol >= 1.1 && emaSpread >= 0;
    const microEdge =
      (current.liquiditySweepReclaim ? 0.42 : current.vwapReclaim ? 0.34 : 0) +
      (squeezeBreakout ? 0.28 : 0) +
      barClv * 0.24;

    rawScore =
      (isTrending ? trendScore * 0.78 + revertScore * 0.22 : revertScore * 0.72 + trendScore * 0.28) +
      breadthDelta +
      corrPenalty +
      vwapDelta +
      adxDelta +
      residualDelta +
      microEdge;
    contributions = [
      { label: 'Regime Mode', rawValue: isTrending ? 'Trend Bias' : 'Mean Revert', contribution: isTrending ? trendScore * 0.78 : revertScore * 0.72 },
      { label: 'EMA 9/21 Spread', rawValue: `${emaSpread.toFixed(2)}%`, contribution: emaSpread * 0.6 * trendScale },
      { label: '20-Bar Z-Score', rawValue: zScore20.toFixed(2), contribution: -zScore20 * 0.5 * revertScale },
      { label: 'ATR Volatility', rawValue: `${(volRatio * 100).toFixed(2)}%`, contribution: volRatio * 10 },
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
  const preCzarBuyProb = sigmoid(preCzarScore * 0.78);

  // Apply bounded Czar Factor 2.1 elastic-strain / yield-fracture scoring on entries only
  if (czarPreEval.applied && !hasOpenPosition) {
    rawScore += czarPreEval.shadowScoreDelta;
    entryThresholdShift += czarPreEval.thresholdShift;
    const cf = czarPreEval.context.czarFactor;
    const y = czarPreEval.context.czarYield;
    contributions.push({
      label: 'Czar Factor 2.1',
      rawValue: `CF₂ ${cf >= 0 ? '+' : ''}${cf.toFixed(2)} · Y ${y.toFixed(3)} (${czarPreEval.context.elasticState})`,
      contribution: czarPreEval.shadowScoreDelta,
    });
  }

  const effectiveEntryThreshold = Math.max(
    0.52,
    Math.min(0.85, config.confidenceThreshold + entryThresholdShift)
  );
  // Dampen collinear momentum/reversion feature overlap before sigmoid calibration
  const buyProb = sigmoid(rawScore * 0.78);
  const sellProb = 1 - buyProb;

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
  let metaVetoed: boolean | undefined;
  let czarVetoed: boolean | undefined;
  let kellyScale: number | undefined;
  let czarSizeScale: number | undefined = czarPreEval.applied ? czarPreEval.sizeScale : undefined;
  let netEvBps: number | undefined;

  const minsEt = getEtMinutesFromTimestamp(current.timestamp);
  const isOpeningGapBar =
    config.useTimeOfDayFilter &&
    !hasOpenPosition &&
    current.isRegularHours &&
    minsEt !== null &&
    minsEt >= 9 * 60 + 30 &&
    minsEt < 9 * 60 + 45;

  const effMetaThreshold = metaContext?.cusumLocked
    ? Math.min(0.75, config.metaThreshold + 0.02)
    : config.metaThreshold;

  if (buyProb >= effectiveEntryThreshold && !hasOpenPosition) {
    if (isOpeningGapBar) {
      action = 'HOLD';
      blockedStage = 'OPEN_STABILIZATION';
      confidence = 0.5;
      contributions.push({
        label: 'Open Stabilization',
        rawValue: current.timestamp,
        contribution: -1.0,
      });
      rationale = `Opening-bell stabilization guard (${current.timestamp} ET): waiting for overnight gap & initial VWAP to settle.`;
    } else {
      action = 'BUY';
      confidence = buyProb;
      rationale = `Bullish composite score (+${rawScore.toFixed(2)}) cleared ${(effectiveEntryThreshold * 100).toFixed(0)}% gate in ${current.regime} (${current.sessionWindow}).`;

      if (config.useMetaLabeling) {
        const metaWeights = metaContext?.metaWeights ?? DEFAULT_META_WEIGHTS;
        const metaFeatures = extractMetaFeatures(current, buyProb, breadth);
        metaPassProb = evaluateMetaProbability(metaWeights, metaFeatures);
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
          rationale = `Meta-Labeler vetoed primary BUY (pass prob ${(metaPassProb * 100).toFixed(0)}% < ${(effMetaThreshold * 100).toFixed(0)}% precision gate; chop=${metaFeatures.volatilityPenalty.toFixed(2)}).`;
        } else {
          metaVetoed = false;
          contributions.push({
            label: 'Triple-Barrier Meta',
            rawValue: `P=${(metaPassProb * 100).toFixed(0)}% PASS`,
            contribution: (metaPassProb - 0.5) * 0.8,
          });
          rationale = `Bullish primary (+${rawScore.toFixed(2)}) & Meta-Labeler (${(metaPassProb * 100).toFixed(0)}% pass prob, ER5 ${(er5 * 100).toFixed(0)}%) approved in ${current.regime}.`;
        }
      }

      if (action === 'BUY' && czarPreEval.applied && czarPreEval.vetoReason) {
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
        const winProbForEv = metaPassProb !== undefined ? 0.45 * buyProb + 0.55 * metaPassProb : buyProb;
        const evKelly = computeSessionEvAndKelly({
          candle: current,
          config,
          guards,
          winProb: winProbForEv,
          effectiveMaxBars,
          flattenBeforeClose: metaContext?.flattenBeforeClose ?? true,
          assumedEquity: metaContext?.assumedEquity ?? 100000,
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
    }
  } else if (hasOpenPosition) {
    // Decoupled asymmetric exit rules (avoids 1 - buyProb clipping small bounces or dumping dip entries)
    if (config.id === 'mean-reversion') {
      const elasticRallyLock =
        czarPreEval.applied &&
        czarPreEval.context.elasticState === 'elastic-stall' &&
        unrealizedPnlPct >= 0.002;
      const reversionHit =
        (zScore20 >= 0.35 && unrealizedPnlPct >= 0.0025) || zScore20 >= 0.9 || elasticRallyLock;
      if (reversionHit) {
        action = 'SELL';
        confidence = Math.max(0.68, sellProb);
        rationale = elasticRallyLock
          ? `Czar 2.1 elastic rally stall exit (CF₂=+${czarPreEval.context.czarFactor.toFixed(2)}, Y=${czarPreEval.context.czarYield.toFixed(3)}, P&L +${(unrealizedPnlPct * 100).toFixed(2)}%); locking reversion profit.`
          : `Mean-reversion target cleared (z=${zScore20.toFixed(2)}, P&L +${(unrealizedPnlPct * 100).toFixed(2)}%); locking reversion profit.`;
      }
    } else {
      const momentumFading = current.macdHist < prevBar.macdHist;
      const heldSufficient = barsHeld === undefined || barsHeld >= 2;
      const trendBroken =
        heldSufficient &&
        current.close < current.ema21 &&
        emaSpread < -0.25 &&
        macdNorm < -0.45 &&
        momentumFading &&
        (config.id === 'neural-perceptron' || current.adx14 >= 22);
      if (trendBroken) {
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

  const czarAttribution: CzarAttributionSnapshot | undefined = !hasOpenPosition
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
    metaVetoed,
    czarVetoed,
    kellyScale,
    czarSizeScale,
    netEvBps,
    czarAdvisory,
    czarAttribution,
  };
}

export function adaptPerceptronWeights(
  weights: StrategyWeights,
  entrySnapshotOrCandles: EntryFeatureSnapshot | Candle[],
  realizedPnl: number,
  learningRate: number,
  weightScale = 1
): StrategyWeights {
  const features = Array.isArray(entrySnapshotOrCandles)
    ? extractModelFeatures(entrySnapshotOrCandles)
    : entrySnapshotOrCandles;

  const reward = Math.tanh(realizedPnl / 400);
  const scale = clampValue(weightScale, 0.05, 1);
  const effLr = learningRate * 0.65 * scale;
  const shrink = 1 - 0.015 * scale;
  const prior = 1 - shrink;
  const clamp = (v: number) => Number(Math.max(-2.5, Math.min(2.5, v)).toFixed(3));

  return {
    emaCross: clamp(
      weights.emaCross * shrink +
        DEFAULT_WEIGHTS.emaCross * prior +
        effLr * reward * clampValue(features.emaSpread, -1.5, 1.5)
    ),
    rsi: clamp(
      weights.rsi * shrink +
        DEFAULT_WEIGHTS.rsi * prior +
        effLr * reward * clampValue(features.rsiCentered, -1.5, 1.5)
    ),
    macd: clamp(
      weights.macd * shrink +
        DEFAULT_WEIGHTS.macd * prior +
        effLr * reward * clampValue(features.macdNorm, -1.5, 1.5)
    ),
    zScore: clamp(
      weights.zScore * shrink +
        DEFAULT_WEIGHTS.zScore * prior -
        effLr * reward * clampValue(features.zScore20, -2, 2) * 0.5
    ),
    volume: clamp(
      weights.volume * shrink +
        DEFAULT_WEIGHTS.volume * prior +
        effLr * reward * clampValue(features.volAligned, -1.5, 1.5) * 0.5
    ),
    bias: clamp(
      weights.bias * shrink + DEFAULT_WEIGHTS.bias * prior + effLr * reward * 0.2
    ),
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
  realizedPnl?: number,
  weightScale = 1
): MetaLabelWeights {
  let metaFeatures: MetaFeatureVector;
  if (Array.isArray(entrySnapshotOrCandles)) {
    const last = entrySnapshotOrCandles[entrySnapshotOrCandles.length - 1];
    metaFeatures = extractMetaFeatures(last, 0.65);
  } else {
    const s = entrySnapshotOrCandles;
    const er5 = s.er5 ?? 0.5;
    const er20 = s.er20 ?? 0.5;
    const atrNorm = s.atrPct20Norm ?? (typeof s.atrPct === 'number' ? clampValue(s.atrPct / 1.2, 0.4, 2.5) : 1);
    const volatilityPenalty = computeErAtrChopPenalty(er5, er20, atrNorm);
    const adx = s.adx14 ?? 20;
    const isBearish = s.isBearishTrend ?? false;
    const corrConfidence =
      typeof s.corrToSpy === 'number'
        ? clampValue((Math.abs(s.corrToSpy) - 0.15) / 0.35, 0, 1)
        : 1;
    metaFeatures = {
      primaryConviction: clampValue(((s.primaryConfidence ?? 0.65) - 0.5) * 2, 0, 1),
      trendRegimeFit: isBearish
        ? -clampValue((adx - 20) / 15, 0, 1.2)
        : clampValue((adx - 20) / 15, -1, 1.5),
      vwapFairness: clampValue(-Math.abs(s.vwapDistPct ?? 0) / 2.5 + 0.4, -1, 0.6),
      breadthAlignment: clampValue(s.breadthSupport ?? 0, -1, 1),
      residualSpread: clampValue(-(s.residualZScore20 ?? 0) / 2, -1.5, 1.5) * corrConfidence,
      volatilityPenalty,
    };
  }

  const pred = evaluateMetaProbability(metaWeights, metaFeatures);
  const payoffWeight =
    typeof realizedPnl === 'number'
      ? clampValue(Math.abs(realizedPnl) / 150, 0.35, 1.5)
      : 1;
  const error = (tripleBarrierLabel - pred) * payoffWeight;
  const scale = clampValue(weightScale, 0.05, 1);
  const effLr = learningRate * 0.5 * scale;
  const shrink = 1 - 0.012 * scale;
  const prior = 1 - shrink;
  const clamp = (v: number) => Number(Math.max(-2.5, Math.min(2.5, v)).toFixed(3));

  return {
    primaryConviction: clamp(
      metaWeights.primaryConviction * shrink +
        DEFAULT_META_WEIGHTS.primaryConviction * prior +
        effLr * error * metaFeatures.primaryConviction
    ),
    trendRegimeFit: clamp(
      metaWeights.trendRegimeFit * shrink +
        DEFAULT_META_WEIGHTS.trendRegimeFit * prior +
        effLr * error * metaFeatures.trendRegimeFit
    ),
    vwapFairness: clamp(
      metaWeights.vwapFairness * shrink +
        DEFAULT_META_WEIGHTS.vwapFairness * prior +
        effLr * error * metaFeatures.vwapFairness
    ),
    breadthAlignment: clamp(
      metaWeights.breadthAlignment * shrink +
        DEFAULT_META_WEIGHTS.breadthAlignment * prior +
        effLr * error * metaFeatures.breadthAlignment
    ),
    residualSpread: clamp(
      metaWeights.residualSpread * shrink +
        DEFAULT_META_WEIGHTS.residualSpread * prior +
        effLr * error * metaFeatures.residualSpread
    ),
    volatilityPenalty: clamp(
      metaWeights.volatilityPenalty * shrink +
        DEFAULT_META_WEIGHTS.volatilityPenalty * prior +
        effLr * error * metaFeatures.volatilityPenalty
    ),
    bias: clamp(
      metaWeights.bias * shrink + DEFAULT_META_WEIGHTS.bias * prior + effLr * error * 0.4
    ),
  };
}
