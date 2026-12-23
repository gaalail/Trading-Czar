import type {
  Candle,
  CzarAblationRow,
  CzarElasticState,
  CzarLiquidityRegime,
  CzarViscousElasticPhase,
  CzarVolNormTier,
  MarketRegime,
  RawCandle,
  SessionWindow,
} from '../types';
import {
  computeAbsorptionPrimitivesAt,
  computeCausalPriceImpactSeries,
} from './observationalTelemetry';

/**
 * Pure Market Intelligence Layer:
 * Transforms raw OHLCV data into causal technical indicators and volatility regime labels.
 * Contains zero order-execution, portfolio, or brokerage logic.
 */
function classifySessionWindow(timestamp: string, isRegularHours: boolean): SessionWindow {
  if (!isRegularHours) return 'Extended';
  const match = timestamp.match(/(\d{2}):(\d{2})/);
  if (!match) return 'Open Drive';
  const mins = Number(match[1]) * 60 + Number(match[2]);
  if (mins >= 9 * 60 + 30 && mins < 10 * 60 + 30) return 'Open Drive';
  if (mins >= 14 * 60 + 30 && mins < 16 * 60) return 'Power Hour';
  if (mins >= 10 * 60 + 30 && mins < 14 * 60 + 30) return 'Midday Chop';
  return 'Extended';
}

function extractSessionDateKey(timestamp: string): string {
  const token = timestamp.trim().split(/[\sT]+/)[0];
  return token || 'session';
}

function extractQuarterHourSlot(timestamp: string): number | null {
  const match = timestamp.match(/(\d{2}):(\d{2})/);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return Math.floor((hh * 60 + mm) / 15) * 15;
}

export function classifyRegime(
  emaSpreadPct: number,
  atrPct: number,
  zScore20: number,
  adx14: number
): MarketRegime {
  if (atrPct >= 0.018) {
    return 'High Volatility';
  }
  if (
    (adx14 >= 24 && Math.abs(emaSpreadPct) >= 0.3) ||
    (adx14 >= 30 && Math.abs(emaSpreadPct) >= 0.1) ||
    Math.abs(emaSpreadPct) >= 0.45
  ) {
    return emaSpreadPct >= 0 ? 'Trend Up' : 'Trend Down';
  }
  if (
    (adx14 < 20 && Math.abs(zScore20) >= 1.0) ||
    (adx14 < 28 && Math.abs(zScore20) >= 1.1)
  ) {
    return 'Mean Reverting';
  }
  return 'Consolidation';
}

function computeEfficiencyRatio(rawCandles: RawCandle[], endIdx: number, lookback: number): number {
  if (endIdx < lookback || lookback <= 0) return 0.5;
  const netMove = Math.abs(rawCandles[endIdx].close - rawCandles[endIdx - lookback].close);
  let pathSum = 0;
  for (let k = endIdx - lookback + 1; k <= endIdx; k++) {
    pathSum += Math.abs(rawCandles[k].close - rawCandles[k - 1].close);
  }
  if (pathSum <= 1e-8) return 0.5;
  return Math.max(0, Math.min(1, netMove / pathSum));
}

export function enrichMarketIntelligence(rawCandles: RawCandle[]): Candle[] {
  const result: Candle[] = [];
  const k9 = 2 / (9 + 1);
  const k12 = 2 / (12 + 1);
  const k21 = 2 / (21 + 1);
  const k26 = 2 / (26 + 1);
  const kSig = 2 / (9 + 1);

  let ema9 = rawCandles[0]?.close ?? 100;
  let ema12 = ema9;
  let ema21 = ema9;
  let ema26 = ema9;
  let macdSignal = 0;

  let avgGain = 0;
  let avgLoss = 0;
  let atr14 = 0;
  const atrPctHistory: number[] = [];

  // Same-session rolling bar pools prevent sparse Extended-Hours bars from distorting RTH stats
  const rthCandlesWindow: RawCandle[] = [];
  const extCandlesWindow: RawCandle[] = [];

  // Strictly causal prior-bar log-volume pools for intraday time-slot & session MAD normalization
  const allLogVolHistory: number[] = [];
  const rthLogVolHistory: number[] = [];
  const extLogVolHistory: number[] = [];
  const windowLogVolBuckets: Record<SessionWindow, number[]> = {
    'Open Drive': [],
    'Midday Chop': [],
    'Power Hour': [],
    Extended: [],
  };
  const slotLogVolBuckets = new Map<string, Array<{ idx: number; logVol: number }>>();
  let prevEmaSpreadRaw = 0;
  let prevEmaAtr = 0;
  let prevSafeAtr = 0;

  // Causal Wilder ADX(14) state
  let tr14 = 0;
  let plusDm14 = 0;
  let minusDm14 = 0;
  let adx14 = 20;

  // Causal Session VWAP & regular-open accumulators (reset at new trading day & regular open)
  let currentDayKey = '';
  let cumPV = 0;
  let cumVol = 0;
  let sessionOpen = rawCandles[0]?.open ?? 100;
  let priorRegularClose = rawCandles[0]?.close ?? 100;
  let sessionGapPct = 0;

  // Strictly causal price-impact normalization computed once in O(N) over rawCandles
  const impactSeries = computeCausalPriceImpactSeries(rawCandles);

  for (let i = 0; i < rawCandles.length; i++) {
    const c = rawCandles[i];
    const dayKey = extractSessionDateKey(c.timestamp);
    const crossedIntoRegularOpen =
      i > 0 && !rawCandles[i - 1].isRegularHours && c.isRegularHours;

    if (i === 0 || dayKey !== currentDayKey || crossedIntoRegularOpen) {
      if (i > 0) {
        for (let k = i - 1; k >= 0; k--) {
          if (rawCandles[k].isRegularHours) {
            priorRegularClose = rawCandles[k].close;
            break;
          }
        }
      }
      currentDayKey = dayKey;
      cumPV = 0;
      cumVol = 0;
      sessionOpen = c.open;
      sessionGapPct =
        i > 0 && priorRegularClose > 0
          ? Number((((sessionOpen - priorRegularClose) / priorRegularClose) * 100).toFixed(3))
          : 0;
    }

    const typicalPrice = (c.high + c.low + c.close) / 3;
    const barVol = Math.max(0, c.volume);
    cumPV += typicalPrice * barVol;
    cumVol += barVol;
    const vwap = cumVol > 0 ? cumPV / cumVol : c.close;
    const vwapDistancePct = ((c.close - vwap) / Math.max(0.01, vwap)) * 100;
    const intradayReturnPct = Number(
      (((c.close - sessionOpen) / Math.max(0.01, sessionOpen)) * 100).toFixed(3)
    );

    const hlSpan = c.high - c.low;
    const clv =
      hlSpan > 1e-6
        ? Number((((c.close - c.low) - (c.high - c.close)) / hlSpan).toFixed(3))
        : 0;

    if (i === 0) {
      ema9 = c.close;
      ema12 = c.close;
      ema21 = c.close;
      ema26 = c.close;
      atr14 = c.high - c.low;
      tr14 = Math.max(0.0001, c.high - c.low);
      plusDm14 = 0;
      minusDm14 = 0;
      adx14 = 20;
    } else {
      ema9 = c.close * k9 + ema9 * (1 - k9);
      ema12 = c.close * k12 + ema12 * (1 - k12);
      ema21 = c.close * k21 + ema21 * (1 - k21);
      ema26 = c.close * k26 + ema26 * (1 - k26);

      const prev = rawCandles[i - 1];
      const prevClose = prev.close;
      const delta = c.close - prevClose;
      const gain = delta > 0 ? delta : 0;
      const loss = delta < 0 ? -delta : 0;

      if (i <= 14) {
        avgGain = (avgGain * (i - 1) + gain) / i;
        avgLoss = (avgLoss * (i - 1) + loss) / i;
      } else {
        avgGain = (avgGain * 13 + gain) / 14;
        avgLoss = (avgLoss * 13 + loss) / 14;
      }

      const rawTr = Math.max(
        c.high - c.low,
        Math.abs(c.high - prevClose),
        Math.abs(c.low - prevClose)
      );
      const barRange = Math.max(0.0001, c.high - c.low);
      // Bound overnight cross-session gap expansion in Wilder ATR/TR at the 09:30 ET open
      const tr = crossedIntoRegularOpen
        ? Math.max(barRange, Math.min(rawTr, barRange * 1.35))
        : rawTr;
      atr14 = i <= 14 ? (atr14 * i + tr) / (i + 1) : (atr14 * 13 + tr) / 14;

      const upMove = c.high - prev.high;
      const downMove = prev.low - c.low;
      const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
      const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;

      if (i <= 14) {
        tr14 = (tr14 * (i - 1) + tr) / i;
        plusDm14 = (plusDm14 * (i - 1) + plusDm) / i;
        minusDm14 = (minusDm14 * (i - 1) + minusDm) / i;
      } else {
        tr14 = (tr14 * 13 + tr) / 14;
        plusDm14 = (plusDm14 * 13 + plusDm) / 14;
        minusDm14 = (minusDm14 * 13 + minusDm) / 14;
      }
    }

    const plusDi14 = tr14 > 0 ? Math.min(100, (plusDm14 / tr14) * 100) : 0;
    const minusDi14 = tr14 > 0 ? Math.min(100, (minusDm14 / tr14) * 100) : 0;
    const diSum = plusDi14 + minusDi14;
    const dx = diSum > 0 ? (Math.abs(plusDi14 - minusDi14) / diSum) * 100 : 0;
    if (i > 0) {
      adx14 = i <= 14 ? (adx14 * (i - 1) + dx) / i : (adx14 * 13 + dx) / 14;
    }

    const macdLine = ema12 - ema26;
    macdSignal = i === 0 ? macdLine : macdLine * kSig + macdSignal * (1 - kSig);
    const macdHist = macdLine - macdSignal;

    const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
    const rsi14 = i === 0 ? 50 : avgLoss === 0 ? 100 : 100 - 100 / (1 + rs);

    const sessionPoolRef = c.isRegularHours ? rthCandlesWindow : extCandlesWindow;
    sessionPoolRef.push(c);

    // Strictly isolate RTH and extended-hours rolling windows from bar 1 to prevent cross-session seam jumps
    const windowSlice = sessionPoolRef.slice(-20);
    const meanClose = windowSlice.reduce((s, x) => s + x.close, 0) / windowSlice.length;
    const variance =
      windowSlice.reduce((s, x) => s + (x.close - meanClose) ** 2, 0) / windowSlice.length;
    const stdClose = Math.sqrt(variance) || c.close * 0.005;
    const zScore20 = (c.close - meanClose) / stdClose;

    const meanVol = windowSlice.reduce((s, x) => s + x.volume, 0) / windowSlice.length;
    const volVar =
      windowSlice.reduce((s, x) => s + (x.volume - meanVol) ** 2, 0) / windowSlice.length;
    const volStd = Math.max(Math.sqrt(volVar), meanVol * 0.15, 1);
    const volumeZ = (c.volume - meanVol) / volStd;
    const rvol20 =
      meanVol > 0 ? Number(Math.max(0.1, Math.min(8, c.volume / meanVol)).toFixed(3)) : 1;

    // Causal Failed-Breakdown Liquidity Sweep Reclaim & VWAP Reclaim (same-session levels preferred)
    let priorLow = Infinity;
    const priorSessionBarsCount = sessionPoolRef.length - 1;
    if (priorSessionBarsCount >= 6) {
      const sweepPool = sessionPoolRef.slice(Math.max(0, priorSessionBarsCount - 16), priorSessionBarsCount);
      for (const b of sweepPool) {
        if (b.low < priorLow) priorLow = b.low;
      }
    } else if (i >= 6) {
      const lookStart = Math.max(0, i - 16);
      for (let k = lookStart; k < i; k++) {
        if (rawCandles[k].low < priorLow) priorLow = rawCandles[k].low;
      }
    }
    const liquiditySweepReclaim =
      (priorSessionBarsCount >= 6 || i >= 6) &&
      Number.isFinite(priorLow) &&
      c.low < priorLow &&
      c.close > priorLow &&
      clv >= 0.2 &&
      rvol20 >= 1.1;

    const prevEnriched = i > 0 ? result[i - 1] : null;
    const vwapReclaim =
      Boolean(
        prevEnriched &&
          !crossedIntoRegularOpen &&
          (prevEnriched.close < prevEnriched.vwap || c.low < vwap) &&
          c.close > vwap &&
          clv >= 0.15 &&
          rvol20 >= 1.05
      );

    const emaSpreadPct = ((ema9 - ema21) / Math.max(0.01, ema21)) * 100;
    const atrPct = atr14 / Math.max(0.01, c.close);
    const atrPctBps = atrPct * 100;
    const priorAtrWin = atrPctHistory.slice(-20);
    const priorAtrMean20 =
      priorAtrWin.length > 0
        ? priorAtrWin.reduce((s, x) => s + x, 0) / priorAtrWin.length
        : atrPctBps;
    const independentAtrRatio =
      priorAtrWin.length >= 2
        ? Math.max(0.35, Math.min(3.0, atrPctBps / Math.max(0.1, priorAtrMean20)))
        : 1.0;

    atrPctHistory.push(atrPctBps);
    const atrWin = atrPctHistory.slice(-20);
    const atrMean20 = atrWin.reduce((s, x) => s + x, 0) / Math.max(1, atrWin.length);
    const atrPct20Norm = Math.max(0.4, Math.min(2.8, atrPctBps / Math.max(0.15, atrMean20)));
    const er5 = computeEfficiencyRatio(rawCandles, i, 5);
    const er20 = computeEfficiencyRatio(rawCandles, i, 20);
    const regime = classifyRegime(emaSpreadPct, atrPct, zScore20, adx14);

    const bbMiddle20 = meanClose;
    const bbUpper20 = meanClose + 2 * stdClose;
    const bbLower20 = Math.max(0.01, meanClose - 2 * stdClose);
    const sessionWindow = classifySessionWindow(c.timestamp, c.isRegularHours);

    // Czar Factor 2.0 (CF2): strictly causal prior-20 baselines (excludes bar i from its own reference)
    let czarPriceZ = 0;
    if (i >= 2) {
      const priorStart = Math.max(0, i - 20);
      const priorSlice = rawCandles.slice(priorStart, i);
      const priorMean = priorSlice.reduce((s, x) => s + x.close, 0) / priorSlice.length;
      const priorVar =
        priorSlice.reduce((s, x) => s + (x.close - priorMean) ** 2, 0) / priorSlice.length;
      const priorStd = Math.max(Math.sqrt(priorVar), priorMean * 0.0025, 1e-4);
      czarPriceZ = Number(((c.close - priorMean) / priorStd).toFixed(3));
    }

    // Hierarchical time-of-day log-volume MAD Z-score (excludes bar i; never mixes RTH & Extended)
    const slotMin = extractQuarterHourSlot(c.timestamp);
    const sessionPrefix = c.isRegularHours ? 'R' : 'E';
    const exactSlotKey = slotMin !== null ? `${sessionPrefix}:${slotMin}` : null;
    const exactSlotEntries = exactSlotKey ? slotLogVolBuckets.get(exactSlotKey) ?? [] : [];
    const sameWindowPool = windowLogVolBuckets[sessionWindow];
    const sameSessionPool = c.isRegularHours ? rthLogVolHistory : extLogVolHistory;

    let volRefPool: number[] = [];
    let czarVolNormTier: CzarVolNormTier = 'warmup';

    if (exactSlotEntries.length >= 6) {
      volRefPool = exactSlotEntries.slice(-20).map((e) => e.logVol);
      czarVolNormTier = 'slot';
    } else if (slotMin !== null) {
      const neighborEntries = [
        ...(slotLogVolBuckets.get(`${sessionPrefix}:${slotMin - 15}`) ?? []),
        ...exactSlotEntries,
        ...(slotLogVolBuckets.get(`${sessionPrefix}:${slotMin + 15}`) ?? []),
      ];
      if (neighborEntries.length >= 6) {
        neighborEntries.sort((a, b) => a.idx - b.idx);
        volRefPool = neighborEntries.slice(-20).map((e) => e.logVol);
        czarVolNormTier = 'slot3';
      }
    }

    if (czarVolNormTier === 'warmup') {
      if (sameWindowPool.length >= 6) {
        volRefPool = sameWindowPool.slice(-20);
        czarVolNormTier = 'window';
      } else if (sameSessionPool.length >= 4) {
        volRefPool = sameSessionPool.slice(-20);
        czarVolNormTier = 'session';
      } else if (allLogVolHistory.length >= 2) {
        volRefPool = allLogVolHistory.slice(-20);
        czarVolNormTier = 'rolling';
      }
    }

    const czarVolZ =
      czarVolNormTier === 'warmup' ? 0 : computeRobustLogVolumeZ(c.volume, volRefPool);

    const curLogVol = Math.log1p(Math.max(0, Number.isFinite(c.volume) ? c.volume : 0));
    allLogVolHistory.push(curLogVol);
    sameSessionPool.push(curLogVol);
    sameWindowPool.push(curLogVol);
    if (exactSlotKey) {
      const list = slotLogVolBuckets.get(exactSlotKey) ?? [];
      list.push({ idx: i, logVol: curLogVol });
      slotLogVolBuckets.set(exactSlotKey, list);
    }

    // Smooth, continuous, cross-symbol portable regime scale (independent of zScore20)
    const czarAtrRatio = Number(independentAtrRatio.toFixed(4));
    const atrOnlyScale = computeAtrOnlyRegimeScale(independentAtrRatio);
    const czarRegimeScale = computeIndependentRegimeScale(
      independentAtrRatio,
      er5,
      er20,
      adx14
    );

    const safeAtr = Math.max(atr14, c.close * 0.001, 1e-4);
    const emaSpreadRaw = ema9 - ema21;
    const czarEmaAtr = Number((emaSpreadRaw / safeAtr).toFixed(3));
    const czarTrendChange = i > 0 ? Number((czarEmaAtr - prevEmaAtr).toFixed(3)) : 0;
    // Denominator-safe trend change: freezes ATR at t-1 so a breakout ATR spike never flips sign
    const czarTrendDelta =
      i > 0 && prevSafeAtr > 0
        ? Number(((emaSpreadRaw - prevEmaSpreadRaw) / prevSafeAtr).toFixed(3))
        : 0;
    prevEmaSpreadRaw = emaSpreadRaw;
    prevEmaAtr = czarEmaAtr;
    prevSafeAtr = safeAtr;

    const barBodyAtr = (c.close - c.open) / safeAtr;
    const rawBarImpulse = 0.65 * barBodyAtr + 0.35 * clv;

    const czarFactor = computeCzarFactor(czarPriceZ, czarVolZ, czarRegimeScale);
    const czarFactorRaw = computeCzarFactorRaw(czarPriceZ, czarVolZ, czarRegimeScale);
    const czarUnnorm = computeCzarFactor(czarPriceZ, czarVolZ, 1.0);
    const czarAtrOnly = computeCzarFactor(czarPriceZ, czarVolZ, atrOnlyScale);
    const czarTrend = computeCzarFactor(czarEmaAtr, czarVolZ, czarRegimeScale);
    const czarImpulse = computeCzarFactor(rawBarImpulse, czarVolZ, czarRegimeScale);
    const czarLegacy = computeCzarLegacy(zScore20, volumeZ, regime);
    const czarTailExcess = computeCzarTailExcess(czarPriceZ, 3);
    const czarPhase = computeCzarViscousElasticPhase(czarPriceZ, czarTrendDelta, czarVolZ);
    const czarYield = czarPhase.yieldIndex;
    const czarElasticState = classifyCzarElasticState(czarFactor, czarPriceZ, czarYield);

    result.push({
      ...c,
      regime,
      sessionWindow,
      ema9,
      ema21,
      rsi14,
      macdHist,
      zScore20,
      bbUpper20,
      bbMiddle20,
      bbLower20,
      atr14,
      volumeZ,
      vwap,
      vwapDistancePct,
      adx14,
      plusDi14,
      minusDi14,
      er5,
      er20,
      atrPct20Norm,
      rvol20,
      clv,
      intradayReturnPct,
      gapPct: sessionGapPct,
      vwapReclaim,
      liquiditySweepReclaim,
      czarFactor,
      czarFactorRaw,
      czarUnnorm,
      czarAtrOnly,
      czarTrend,
      czarTrendChange,
      czarTrendDelta,
      czarImpulse,
      czarLegacy,
      czarPriceZ,
      czarEmaAtr,
      czarVolZ,
      czarVolNormTier,
      czarAtrRatio,
      czarRegimeScale,
      czarTailExcess,
      czarYield,
      czarElasticEnergy: czarPhase.elasticEnergy,
      czarFracturePower: czarPhase.fracturePower,
      czarLiquidityFriction: czarPhase.liquidityFriction,
      czarLiquidityRegime: czarPhase.liquidityRegime,
      czarElasticState,
      ...(typeof impactSeries[i]?.obsRangeImpactZ === 'number'
        ? { obsRangeImpactZ: impactSeries[i].obsRangeImpactZ }
        : {}),
    });
  }

  return result;
}

const REGIME_CZAR_NORMALIZER: Record<MarketRegime, number> = {
  Consolidation: 0.85,
  'Mean Reverting': 1.0,
  'Trend Up': 1.15,
  'Trend Down': 1.15,
  'High Volatility': 1.5,
};

export function getRegimeNormalizer(regime: MarketRegime): number {
  return REGIME_CZAR_NORMALIZER[regime] ?? 1.0;
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function softClipCzar(value: number, limit = 3): number {
  const safe = Number.isFinite(value) ? value : 0;
  if (limit <= 0) return 0;
  return limit * Math.tanh(safe / limit);
}

/**
 * Unclipped tail excess discarded by `softClipCzar`:
 * `max(0, |Z_p| - |L * tanh(Z_p / L)|)`. Near zero inside ±1.5σ and rises cleanly in extreme tails.
 */
export function computeCzarTailExcess(priceZ: number, clipLimit = 3): number {
  const safeZ = Number.isFinite(priceZ) ? priceZ : 0;
  const clipped = softClipCzar(safeZ, clipLimit);
  const excess = Math.max(0, Math.abs(safeZ) - Math.abs(clipped));
  return Number(excess.toFixed(4));
}

/** Velocity-to-position scaling constant (sigma per ATR_{t-1}/bar) in viscous-elastic phase space. */
export const CZAR_PHASE_VELOCITY_KAPPA = 4.0;
/** Maps positive phase-space fracture power P_t to the legacy [0, +inf) yield threshold ladder (0.05 / 0.15 / 0.20). */
export const CZAR_PHASE_YIELD_SCALE = 0.25;

/**
 * Classifies the viscous-elastic liquidity regime from strictly causal volume activity `volZ`
 * and dimensionless phase-space radius `r_t = sqrt(q_t^2 + kappa * qDot_t^2)`.
 * Explicitly separates:
 *  - `absorption`: high volume resisting displacement (low impact per unit volume)
 *  - `fragile-vacuum`: low volume permitting large displacement (thin-book move)
 *  - `participation`: high volume accompanying large directional displacement
 */
export function classifyCzarLiquidityRegime(
  volZ: number,
  phaseRadius: number
): CzarLiquidityRegime {
  const vz = Number.isFinite(volZ) ? volZ : 0;
  const r = Number.isFinite(phaseRadius) ? Math.max(0, phaseRadius) : 0;
  if (vz >= 0.35 && r < 1.15) return 'absorption';
  if (vz <= -0.5 && r >= 1.0) return 'fragile-vacuum';
  if (vz >= 0.35 && r >= 1.15) return 'participation';
  return 'neutral';
}

/**
 * Continuous Viscous-Elastic Phase-Space Model (Czar 2.1 upgrade; CF₂ itself remains unchanged).
 *
 * State coordinates (strictly causal, dimensionless):
 *   q_t    = priceZ     (prior-20-bar displacement in sigma units)
 *   qDot_t = trendDelta (EMA9-EMA21 change normalized by frozen ATR_{t-1}, per 15-min bar)
 *   M_v,t  = 1 + 0.5 * tanh(volZ / 1.5)  (time-of-day log-volume MAD multiplier)
 *
 * Outputs:
 *   E_t   = 0.5 * q_t^2 + 0.5 * kappa * qDot_t^2        (elastic energy >= 0)
 *   r_t   = sqrt(2 * E_t)                               (phase-space radius)
 *   R_t   = M_v,t / max(r_t, 0.35)                      (liquidity friction ratio)
 *   phi_t = 1 / sqrt(clamp(R_t, 0.64, 1.56))            (inverse-damping mult in [0.80, 1.25])
 *   P_t   = phi_t * q_t * (sqrt(kappa) * qDot_t)        (signed fracture power: >0 stretching, <0 snap-back)
 *   Y_t   = 0.25 * max(0, P_t)                          (continuous non-negative yield scalar)
 */
export function computeCzarViscousElasticPhase(
  priceZ: number,
  trendDelta: number,
  volZ = 0
): CzarViscousElasticPhase {
  const q = Number.isFinite(priceZ) ? priceZ : 0;
  const qDot = Number.isFinite(trendDelta) ? trendDelta : 0;
  const vz = Number.isFinite(volZ) ? volZ : 0;
  const sqrtKappa = Math.sqrt(CZAR_PHASE_VELOCITY_KAPPA);

  const elasticEnergy = 0.5 * q * q + 0.5 * CZAR_PHASE_VELOCITY_KAPPA * qDot * qDot;
  const phaseRadius = Math.sqrt(2 * elasticEnergy);
  const volMult = computeCzarVolumeMultiplier(vz);
  const liquidityFriction = volMult / Math.max(phaseRadius, 0.35);
  const clampedFriction = Math.max(0.64, Math.min(1.56, liquidityFriction));
  const fragilityMult = 1 / Math.sqrt(clampedFriction);
  const fracturePower = fragilityMult * q * (sqrtKappa * qDot);
  const liquidityRegime = classifyCzarLiquidityRegime(vz, phaseRadius);
  const yieldIndex = Math.max(0, fracturePower) * CZAR_PHASE_YIELD_SCALE;

  return {
    displacement: Number(q.toFixed(4)),
    velocity: Number(qDot.toFixed(4)),
    phaseRadius: Number(phaseRadius.toFixed(4)),
    elasticEnergy: Number(elasticEnergy.toFixed(4)),
    fracturePower: Number(fracturePower.toFixed(4)),
    liquidityFriction: Number(liquidityFriction.toFixed(4)),
    fragilityMult: Number(fragilityMult.toFixed(4)),
    liquidityRegime,
    yieldIndex: Number(yieldIndex.toFixed(4)),
  };
}

/**
 * Continuous Czar 2.1 Yield/Fracture scalar (`Y_t >= 0`), derived from the viscous-elastic
 * phase-space model with zero piecewise clip dead-zone.
 * Pass `volZ` for full liquidity-friction conditioning (defaults to 0 = neutral volume).
 */
export function computeCzarYieldIndex(
  priceZ: number,
  trendDelta: number,
  _clipLimitOrUnused = 3,
  volZ = 0
): number {
  return computeCzarViscousElasticPhase(priceZ, trendDelta, volZ).yieldIndex;
}

/**
 * Classifies the bar's Elastic Liquidity Absorption state from `(CF₂, Z_p, Y_t)`.
 */
export function classifyCzarElasticState(
  czarFactor: number,
  priceZ: number,
  yieldIndex: number
): CzarElasticState {
  const cf = Number.isFinite(czarFactor) ? czarFactor : 0;
  const zp = Number.isFinite(priceZ) ? priceZ : 0;
  const y = Number.isFinite(yieldIndex) ? yieldIndex : 0;

  if (zp < 0 && y >= 0.2) return 'dip-fracture';
  if (zp < 0 && y >= 0.15) return 'dip-tension';
  if (cf <= -1.0) return 'elastic-dip';
  if (cf >= 1.25 && y >= 0.05) return 'upside-breakout';
  if (cf >= 1.25 && y < 0.05) return 'elastic-stall';
  return 'neutral';
}

export function computeCzarVolumeMultiplier(
  volumeZ: number,
  alpha = 0.5,
  k = 1.5
): number {
  const safeV = Number.isFinite(volumeZ) ? volumeZ : 0;
  const safeAlpha = Math.max(0, Math.min(0.95, alpha));
  const safeK = Math.max(0.1, k);
  return 1 + safeAlpha * Math.tanh(safeV / safeK);
}

export function computeRobustLogVolumeZ(
  volume: number,
  priorLogVolumes: number[],
  madFloor = 0.15
): number {
  if (priorLogVolumes.length < 2) return 0;
  const safeVol = Number.isFinite(volume) ? Math.max(0, volume) : 0;
  const logVol = Math.log1p(safeVol);
  const med = computeMedian(priorLogVolumes);
  const absDevs = priorLogVolumes.map((v) => Math.abs(v - med));
  const mad = computeMedian(absDevs);
  const scale = Math.max(1.4826 * mad, madFloor);
  const z = (logVol - med) / scale;
  return Number.isFinite(z) ? Number(z.toFixed(3)) : 0;
}

export function computeAtrOnlyRegimeScale(atrRatio: number): number {
  const safeAtrRatio = Number.isFinite(atrRatio)
    ? Math.max(0.35, Math.min(3.0, atrRatio))
    : 1.0;
  const volTerm = 0.34 * Math.tanh((safeAtrRatio - 1.0) / 0.6);
  return Number(Math.max(0.8, Math.min(1.55, 1.0 + volTerm)).toFixed(4));
}

export function computeIndependentRegimeScale(
  atrRatio: number,
  er5: number,
  er20: number,
  adx14: number
): number {
  const safeAtrRatio = Number.isFinite(atrRatio)
    ? Math.max(0.35, Math.min(3.0, atrRatio))
    : 1.0;
  const safeEr5 = Number.isFinite(er5) ? Math.max(0, Math.min(1, er5)) : 0.5;
  const safeEr20 = Number.isFinite(er20) ? Math.max(0, Math.min(1, er20)) : 0.5;
  const safeAdx = Number.isFinite(adx14) ? Math.max(0, Math.min(100, adx14)) : 20;

  const erBlend = 0.6 * safeEr5 + 0.4 * safeEr20;
  const adxNorm = Math.min(1, safeAdx / 50);
  const dirScore = 0.55 * erBlend + 0.45 * adxNorm;

  const volTerm = 0.34 * Math.tanh((safeAtrRatio - 1.0) / 0.6);
  const dirTerm = 0.16 * Math.tanh((dirScore - 0.35) / 0.28);
  const scale = Math.max(0.8, Math.min(1.55, 1.0 + volTerm + dirTerm));
  return Number(scale.toFixed(4));
}

export function computeCzarFactorRaw(
  priceInput: number,
  robustVolZ: number,
  regimeScale = 1.0,
  options?: { alpha?: number; k?: number }
): number {
  const safeP = Number.isFinite(priceInput) ? priceInput : 0;
  const alpha = options?.alpha ?? 0.5;
  const k = options?.k ?? 1.5;
  const volMult = computeCzarVolumeMultiplier(robustVolZ, alpha, k);
  const safeR =
    Number.isFinite(regimeScale) && regimeScale > 0.1 ? regimeScale : 1.0;
  const value = (safeP * volMult) / safeR;
  return Number.isFinite(value) ? Number(value.toFixed(3)) : 0;
}

export function computeCzarFactor(
  priceInput: number,
  robustVolZ: number,
  regimeScale = 1.0,
  options?: { alpha?: number; k?: number; clipLimit?: number }
): number {
  const alpha = options?.alpha ?? 0.5;
  const k = options?.k ?? 1.5;
  const clipLimit = options?.clipLimit ?? 3;
  const directional = softClipCzar(priceInput, clipLimit);
  const volMult = computeCzarVolumeMultiplier(robustVolZ, alpha, k);
  const safeR =
    Number.isFinite(regimeScale) && regimeScale > 0.1 ? regimeScale : 1.0;
  const value = (directional * volMult) / safeR;
  return Number.isFinite(value) ? Number(value.toFixed(3)) : 0;
}

/**
 * Read-only shadow helper for the un-floored, volume-multiplier-free CF₂ core (`softClip(Z_noFloor) / R`).
 * Removes the hard 25 bps `priorStd` floor (which compresses calm symbols like SPY post-1/sqrt(26))
 * and decouples `M_v` so volume acts through `liquidityFriction` (`R_t`) rather than scaling displacement.
 */
export function computeCzarCoreNoMvNoFloor(
  rawCandles: ReadonlyArray<Pick<RawCandle, 'close'>>,
  index: number,
  regimeScale = 1.0,
  clipLimit = 3
): number {
  if (index < 2 || index >= rawCandles.length) return 0;
  const priorStart = Math.max(0, index - 20);
  const priorSlice = rawCandles.slice(priorStart, index);
  const priorMean = priorSlice.reduce((s, x) => s + x.close, 0) / priorSlice.length;
  const priorVar =
    priorSlice.reduce((s, x) => s + (x.close - priorMean) ** 2, 0) / priorSlice.length;
  const priorStd = Math.max(Math.sqrt(priorVar), 1e-6);
  const zNoFloor = (rawCandles[index].close - priorMean) / priorStd;
  const safeR =
    Number.isFinite(regimeScale) && regimeScale > 0.1 ? regimeScale : 1.0;
  const value = softClipCzar(zNoFloor, clipLimit) / safeR;
  return Number.isFinite(value) ? Number(value.toFixed(3)) : 0;
}

export function computeCzarLegacy(
  zScore20: number,
  volumeZ: number,
  regime: MarketRegime
): number {
  const safeZ = Number.isFinite(zScore20) ? zScore20 : 0;
  const safeVolZ = Number.isFinite(volumeZ) ? volumeZ : 0;
  const normalizer = getRegimeNormalizer(regime);
  const value = ((1 + safeZ) * (1 + safeVolZ)) / normalizer;
  return Number.isFinite(value) ? Number(value.toFixed(3)) : 0;
}

function pearsonCorrelation(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 8) return null;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const mx = sumX / n;
  const my = sumY / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx;
    const b = ys[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  const denom = Math.sqrt(dx * dy);
  if (denom <= 1e-12) return null;
  return Number((num / denom).toFixed(3));
}

export type CzarAblationDirection = 'momentum' | 'fade';

export function evaluateCzarAblation(
  candles: Candle[],
  roundTripCostBps = 4,
  direction: CzarAblationDirection = 'momentum'
): CzarAblationRow[] {
  const dirSign = direction === 'fade' ? -1 : 1;
  const startIdx = candles.length > 35 ? 20 : Math.min(5, candles.length);
  const variants: Array<{
    id: CzarAblationRow['id'];
    label: string;
    baseline: number;
    gate: number;
    read: (c: Candle) => number;
  }> = [
    {
      id: 'stretch',
      label: 'B · CF₂ Stretch (Full R)',
      baseline: 0,
      gate: 1.0,
      read: (c) =>
        typeof c.czarFactor === 'number'
          ? c.czarFactor
          : computeCzarFactor(c.czarPriceZ ?? c.zScore20, c.czarVolZ ?? c.volumeZ, c.czarRegimeScale ?? 1),
    },
    {
      id: 'atr-only',
      label: 'CF₂ (ATR-Only R)',
      baseline: 0,
      gate: 1.0,
      read: (c) =>
        typeof c.czarAtrOnly === 'number'
          ? c.czarAtrOnly
          : computeCzarFactor(
              c.czarPriceZ ?? c.zScore20,
              c.czarVolZ ?? c.volumeZ,
              computeAtrOnlyRegimeScale(c.czarAtrRatio ?? c.atrPct20Norm ?? 1)
            ),
    },
    {
      id: 'unnorm',
      label: 'CF₂ (Unnorm R=1)',
      baseline: 0,
      gate: 1.0,
      read: (c) =>
        typeof c.czarUnnorm === 'number'
          ? c.czarUnnorm
          : computeCzarFactor(c.czarPriceZ ?? c.zScore20, c.czarVolZ ?? c.volumeZ, 1.0),
    },
    {
      id: 'price-only',
      label: 'Price-Only Z (No Vol)',
      baseline: 0,
      gate: 1.0,
      read: (c) => (typeof c.czarPriceZ === 'number' ? c.czarPriceZ : c.zScore20),
    },
    {
      id: 'trend',
      label: 'C · CF₂ Trend (EMA/ATR)',
      baseline: 0,
      gate: 0.75,
      read: (c) =>
        typeof c.czarTrend === 'number'
          ? c.czarTrend
          : computeCzarFactor(
              c.czarEmaAtr ?? (c.ema9 - c.ema21) / Math.max(c.atr14, c.close * 0.001, 1e-4),
              c.czarVolZ ?? c.volumeZ,
              c.czarRegimeScale ?? 1
            ),
    },
    {
      id: 'trend-delta',
      label: 'Trend Δ (Safe)',
      baseline: 0,
      gate: 0.12,
      read: (c) => (typeof c.czarTrendDelta === 'number' ? c.czarTrendDelta : 0),
    },
    {
      id: 'impulse',
      label: 'Bar Impulse',
      baseline: 0,
      gate: 0.75,
      read: (c) =>
        typeof c.czarImpulse === 'number'
          ? c.czarImpulse
          : computeCzarFactor(
              0.65 * ((c.close - c.open) / Math.max(c.atr14, c.close * 0.001, 1e-4)) +
                0.35 * (c.clv ?? 0),
              c.czarVolZ ?? c.volumeZ,
              c.czarRegimeScale ?? 1
            ),
    },
    {
      id: 'legacy',
      label: 'A · Legacy v1',
      baseline: 1,
      gate: 1.0,
      read: (c) =>
        typeof c.czarLegacy === 'number'
          ? c.czarLegacy
          : computeCzarLegacy(c.zScore20, c.volumeZ, c.regime),
    },
  ];

  const computeHorizonIc = (read: (c: Candle) => number, horizon: number): number | null => {
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = startIdx; i + horizon < candles.length; i++) {
      const c = candles[i];
      const f = candles[i + horizon];
      if (c.close <= 0 || !Number.isFinite(f.close)) continue;
      const sig = read(c);
      if (!Number.isFinite(sig)) continue;
      xs.push(sig);
      ys.push((f.close - c.close) / c.close);
    }
    return pearsonCorrelation(xs, ys);
  };

  return variants.map((v) => {
    const sigAll: number[] = [];
    const rawZAll: number[] = [];
    let hits4 = 0;
    let count4 = 0;
    let netRet4SumBps = 0;
    let mfeSum = 0;
    let maeSum = 0;

    for (let i = startIdx; i < candles.length - 1; i++) {
      const c = candles[i];
      const sig = v.read(c);
      if (Number.isFinite(sig) && Number.isFinite(c.zScore20)) {
        sigAll.push(sig);
        rawZAll.push(c.zScore20);
      }

      if (i + 4 < candles.length && c.close > 0) {
        const centered = sig - v.baseline;
        if (Math.abs(centered) >= v.gate) {
          const dir = (centered >= 0 ? 1 : -1) * dirSign;
          const fwdRet = ((candles[i + 4].close - c.close) / c.close) * dir;
          count4++;
          if (fwdRet > 0) hits4++;
          netRet4SumBps += fwdRet * 10000 - roundTripCostBps;

          let best = 0;
          let worst = 0;
          for (let h = 1; h <= 4; h++) {
            const bar = candles[i + h];
            const fav =
              dir > 0
                ? (bar.high - c.close) / c.close
                : (c.close - bar.low) / c.close;
            const adv =
              dir > 0
                ? (c.close - bar.low) / c.close
                : (bar.high - c.close) / c.close;
            if (fav > best) best = fav;
            if (adv > worst) worst = adv;
          }
          mfeSum += best;
          maeSum += worst;
        }
      }
    }

    return {
      id: v.id,
      label: v.label,
      sampleSize: Math.max(0, candles.length - 1 - startIdx),
      signalCount4: count4,
      ic1: computeHorizonIc(v.read, 1),
      ic2: computeHorizonIc(v.read, 2),
      ic4: computeHorizonIc(v.read, 4),
      ic8: computeHorizonIc(v.read, 8),
      hitRate4Pct: count4 > 0 ? Number(((hits4 / count4) * 100).toFixed(1)) : null,
      avgNetRet4Bps: count4 > 0 ? Number((netRet4SumBps / count4).toFixed(1)) : null,
      mfeMaeRatio4: count4 > 0 && maeSum > 1e-8 ? Number((mfeSum / maeSum).toFixed(2)) : null,
      corrWithRawZ: pearsonCorrelation(sigAll, rawZAll),
    };
  });
}

export function buildCzarBarsCsv(symbol: string, candles: Candle[]): string {
  const header = [
    'Symbol',
    'BarIndex',
    'Timestamp',
    'IsRegularHours',
    'SessionWindow',
    'Regime',
    'Open',
    'High',
    'Low',
    'Close',
    'RawVolume',
    'VolNormTier',
    'CzarFactorDisplay',
    'CzarFactorRaw',
    'CzarUnnorm_R1',
    'CzarAtrOnly_R',
    'CzarTrend',
    'CzarTrendChange',
    'CzarTrendDelta',
    'CzarImpulse',
    'CzarLegacy_v1',
    'CzarPriceZ_Prior20',
    'CzarEmaAtr',
    'CzarVolZ_LogMAD',
    'CzarVolMult',
    'CzarAtrRatio',
    'CzarRegimeScale_R',
    'CzarTailExcess',
    'CzarYield_Y',
    'CzarElasticEnergy',
    'CzarFracturePower',
    'CzarLiquidityFriction',
    'CzarLiquidityRegime',
    'CzarElasticState',
    'ER5',
    'ER20',
    'ADX14',
    'ATR14',
    'CLV',
    'Obs_TrAtrRatio',
    'Obs_BodyTrRatio',
    'Obs_UpperWickPct',
    'Obs_LowerWickPct',
    'Obs_ClockAdjDollarVol',
    'Obs_ReturnImpact_bps',
    'Obs_RangeImpact_bps',
    'Obs_ReturnImpactZ',
    'Obs_RangeImpactZ',
    'Obs_ImpactNormTier',
    'ZScore20',
    'VolumeZ',
    'FwdRet1_bps',
    'FwdRet2_bps',
    'FwdRet4_bps',
    'FwdRet8_bps',
  ];
  const fmt = (v: number | undefined, d = 3) =>
    typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : '';
  const fwdBps = (i: number, h: number) => {
    if (i + h >= candles.length || candles[i].close <= 0) return '';
    return (((candles[i + h].close - candles[i].close) / candles[i].close) * 10000).toFixed(2);
  };
  const impactSeries = computeCausalPriceImpactSeries(candles);
  const rows = candles.map((c, i) => {
    const abs = computeAbsorptionPrimitivesAt(candles, i);
    const imp = impactSeries[i] ?? {};
    return [
      symbol,
      c.index,
      c.timestamp,
      c.isRegularHours ? '1' : '0',
      c.sessionWindow,
      c.regime,
      c.open.toFixed(4),
      c.high.toFixed(4),
      c.low.toFixed(4),
      c.close.toFixed(4),
      Math.round(c.volume),
      c.czarVolNormTier ?? '',
      fmt(c.czarFactor, 3),
      fmt(c.czarFactorRaw, 3),
      fmt(c.czarUnnorm, 3),
      fmt(c.czarAtrOnly, 3),
      fmt(c.czarTrend, 3),
      fmt(c.czarTrendChange, 3),
      fmt(c.czarTrendDelta, 3),
      fmt(c.czarImpulse, 3),
      fmt(c.czarLegacy, 3),
      fmt(c.czarPriceZ, 3),
      fmt(c.czarEmaAtr, 3),
      fmt(c.czarVolZ, 3),
      typeof c.czarVolZ === 'number' ? computeCzarVolumeMultiplier(c.czarVolZ).toFixed(4) : '',
      fmt(c.czarAtrRatio, 4),
      fmt(c.czarRegimeScale, 4),
      fmt(c.czarTailExcess, 4),
      fmt(c.czarYield, 4),
      fmt(c.czarElasticEnergy, 4),
      fmt(c.czarFracturePower, 4),
      fmt(c.czarLiquidityFriction, 4),
      c.czarLiquidityRegime ?? '',
      c.czarElasticState ?? '',
      fmt(c.er5, 4),
      fmt(c.er20, 4),
      fmt(c.adx14, 2),
      fmt(c.atr14, 4),
      fmt(c.clv, 4),
      fmt(abs.obsTrAtrRatio, 4),
      fmt(abs.obsBodyTrRatio, 4),
      fmt(abs.obsUpperWickPct, 4),
      fmt(abs.obsLowerWickPct, 4),
      fmt(imp.obsClockAdjDollarVol, 3),
      fmt(imp.obsReturnImpactBps, 3),
      fmt(imp.obsRangeImpactBps, 3),
      fmt(imp.obsReturnImpactZ, 3),
      fmt(imp.obsRangeImpactZ, 3),
      imp.obsImpactNormTier ?? '',
      fmt(c.zScore20, 3),
      fmt(c.volumeZ, 3),
      fwdBps(i, 1),
      fwdBps(i, 2),
      fwdBps(i, 4),
      fwdBps(i, 8),
    ];
  });
  return [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

/**
 * Strips derived indicator fields down to the minimal causal OHLCV fields so
 * disk snapshots stay compact and can be deterministically re-enriched on load.
 */
export function stripCandleToRaw(c: RawCandle): RawCandle {
  const raw: RawCandle = {
    index: c.index,
    timestamp: c.timestamp,
    isRegularHours: Boolean(c.isRegularHours),
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
  };
  if (typeof c.barEpochMs === 'number' && Number.isFinite(c.barEpochMs)) {
    raw.barEpochMs = c.barEpochMs;
  }
  if (c.volumeSource) {
    raw.volumeSource = c.volumeSource;
  }
  return raw;
}

/**
 * Checks whether a persisted candle array lacks core or current observational
 * indicator fields (e.g. compact raw OHLCV or pre-CF₂ workspace snapshots).
 */
export function needsMarketIntelligenceHydration(
  candles: ReadonlyArray<Partial<Candle>>
): boolean {
  if (candles.length === 0) return false;
  const latest = candles[candles.length - 1];
  const first = candles[0];
  return (
    typeof latest.regime !== 'string' ||
    typeof latest.ema9 !== 'number' ||
    typeof latest.czarFactor !== 'number' ||
    typeof latest.czarFactorRaw !== 'number' ||
    typeof latest.czarTrendDelta !== 'number' ||
    typeof latest.czarVolNormTier !== 'string' ||
    typeof latest.czarYield !== 'number' ||
    typeof latest.czarFracturePower !== 'number' ||
    (candles.length >= 20 &&
      typeof latest.volume === 'number' &&
      latest.volume > 0 &&
      typeof latest.obsRangeImpactZ !== 'number') ||
    typeof first.czarFactor !== 'number'
  );
}

export function hydrateCandleSeries(candles: ReadonlyArray<RawCandle & Partial<Candle>>): Candle[] {
  if (candles.length === 0) return [];
  if (!needsMarketIntelligenceHydration(candles)) {
    return candles as Candle[];
  }
  return enrichMarketIntelligence(candles.map(stripCandleToRaw));
}

export const DEFAULT_BAR_DURATION_MS = 15 * 60 * 1000;
export const DEFAULT_BAR_FINALIZE_GRACE_MS = 10 * 1000;

/**
 * Returns true when a raw OHLCV bar is finalized (closed + aggregation grace elapsed).
 * Simulated or CSV bars without `barEpochMs` are treated as already complete.
 */
export function isRawCandleComplete(
  bar: Pick<RawCandle, 'barEpochMs'>,
  nowMs: number,
  barDurationMs: number = DEFAULT_BAR_DURATION_MS,
  graceMs: number = DEFAULT_BAR_FINALIZE_GRACE_MS
): boolean {
  if (typeof bar.barEpochMs !== 'number' || !Number.isFinite(bar.barEpochMs)) {
    return true;
  }
  return nowMs >= bar.barEpochMs + barDurationMs + graceMs;
}

/**
 * Splits a chronological bar array into strictly finalized bars (re-indexed 0..n-1)
 * and the newest still-forming in-progress bar (if any).
 */
export function partitionCompletedRawCandles(
  rawBars: ReadonlyArray<RawCandle>,
  nowMs: number,
  barDurationMs: number = DEFAULT_BAR_DURATION_MS,
  graceMs: number = DEFAULT_BAR_FINALIZE_GRACE_MS
): { completed: RawCandle[]; inProgress: RawCandle | null } {
  const completed: RawCandle[] = [];
  let inProgress: RawCandle | null = null;
  for (const bar of rawBars) {
    if (isRawCandleComplete(bar, nowMs, barDurationMs, graceMs)) {
      completed.push({ ...bar, index: completed.length });
    } else if (
      !inProgress ||
      (typeof bar.barEpochMs === 'number' &&
        typeof inProgress.barEpochMs === 'number' &&
        bar.barEpochMs >= inProgress.barEpochMs)
    ) {
      inProgress = bar;
    }
  }
  return { completed, inProgress };
}
