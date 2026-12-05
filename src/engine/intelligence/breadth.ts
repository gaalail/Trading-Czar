import type { Candle, SymbolId } from '../types';

export interface MarketBreadthSnapshot {
  advancingCount: number;
  decliningCount: number;
  aboveEma21Pct: number;
  aboveVwapPct?: number;
  meanRsi14: number;
  corrToSpy: number;
  betaToSpy: number;
  residualZScore20: number;
  intradayRelStrengthVsSpy?: number;
  dominantRegime: string;
}

function pearsonCorrelation(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 4) return 0;
  const xSlice = xs.slice(-n);
  const ySlice = ys.slice(-n);
  const meanX = xSlice.reduce((s, v) => s + v, 0) / n;
  const meanY = ySlice.reduce((s, v) => s + v, 0) / n;

  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xSlice[i] - meanX;
    const dy = ySlice[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  return den > 0 ? num / den : 0;
}

function computeBetaAndResidualZ(
  activeRets: number[],
  spyRets: number[],
  isSpy: boolean
): { betaToSpy: number; residualZScore20: number } {
  if (isSpy) {
    return { betaToSpy: 1, residualZScore20: 0 };
  }
  const n = Math.min(activeRets.length, spyRets.length);
  if (n < 6) {
    return { betaToSpy: 1, residualZScore20: 0 };
  }
  const y = activeRets.slice(-n);
  const x = spyRets.slice(-n);

  const meanY = y.reduce((s, v) => s + v, 0) / n;
  const meanX = x.reduce((s, v) => s + v, 0) / n;

  let cov = 0;
  let varX = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - meanX;
    const dy = y[i] - meanY;
    cov += dx * dy;
    varX += dx * dx;
  }
  const rawBeta = varX > 1e-10 ? cov / varX : 1;
  const betaToSpy = Number(Math.max(-0.5, Math.min(3.0, rawBeta)).toFixed(3));

  // Unpinned hedged excess-return curve (long asset / short beta * SPY) without noisy alpha-drift extrapolation
  const cumResiduals: number[] = [];
  let running = 0;
  for (let i = 0; i < n; i++) {
    const eps = y[i] - betaToSpy * x[i];
    running += eps;
    cumResiduals.push(running);
  }
  const resMean = cumResiduals.reduce((s, v) => s + v, 0) / n;
  const resVar = cumResiduals.reduce((s, v) => s + (v - resMean) ** 2, 0) / Math.max(1, n - 1);
  const resStd = Math.sqrt(resVar);
  const latestRes = cumResiduals[n - 1];
  const rawZ = resStd > 1e-6 ? (latestRes - resMean) / resStd : 0;
  const residualZScore20 = Number(Math.max(-4, Math.min(4, rawZ)).toFixed(3));

  return { betaToSpy, residualZScore20 };
}

function returnsFromCandles(candles: Candle[], lookback = 21): number[] {
  const slice = candles.slice(-lookback);
  const rets: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    rets.push((slice[i].close - slice[i - 1].close) / Math.max(0.01, slice[i - 1].close));
  }
  return rets;
}

/**
 * Pure Cross-Asset Market Intelligence:
 * Measures universe breadth, trend participation, rolling correlation/beta to SPY,
 * and market-neutral idiosyncratic residual spread Z-score.
 */
export function computeMarketBreadth(
  candlesBySymbol: Record<SymbolId, Candle[]>,
  activeSymbol: SymbolId
): MarketBreadthSnapshot {
  const entries = Object.values(candlesBySymbol);
  let advancingCount = 0;
  let decliningCount = 0;
  let aboveEma21 = 0;
  let aboveVwap = 0;
  let rsiSum = 0;
  const regimeCounts = new Map<string, number>();

  let validSeriesCount = 0;

  for (const series of entries) {
    if (!series || series.length === 0) continue;
    validSeriesCount++;
    const last = series[series.length - 1];
    const prev = series[Math.max(0, series.length - 2)];
    if (last.close >= prev.close) {
      advancingCount++;
    } else {
      decliningCount++;
    }
    if (last.close > last.ema21) {
      aboveEma21++;
    }
    if (last.close > last.vwap) {
      aboveVwap++;
    }
    rsiSum += last.rsi14;
    regimeCounts.set(last.regime, (regimeCounts.get(last.regime) ?? 0) + 1);
  }

  let dominantRegime = 'Consolidation';
  let topCount = -1;
  for (const [regime, count] of regimeCounts.entries()) {
    if (count > topCount) {
      topCount = count;
      dominantRegime = regime;
    }
  }

  const activeSeries = candlesBySymbol[activeSymbol] ?? [];
  const spySeries = candlesBySymbol.SPY ?? [];
  const activeRets = returnsFromCandles(activeSeries);
  const spyRets = returnsFromCandles(spySeries);
  const corrToSpy =
    activeSymbol === 'SPY' ? 1 : pearsonCorrelation(activeRets, spyRets);
  const { betaToSpy, residualZScore20 } = computeBetaAndResidualZ(
    activeRets,
    spyRets,
    activeSymbol === 'SPY'
  );

  const activeIntraday = activeSeries[activeSeries.length - 1]?.intradayReturnPct ?? 0;
  const spyIntraday = spySeries[spySeries.length - 1]?.intradayReturnPct ?? 0;
  const intradayRelStrengthVsSpy =
    activeSymbol === 'SPY' ? 0 : Number((activeIntraday - spyIntraday).toFixed(3));

  const count = Math.max(1, validSeriesCount);
  return {
    advancingCount,
    decliningCount,
    aboveEma21Pct: (aboveEma21 / count) * 100,
    aboveVwapPct: (aboveVwap / count) * 100,
    meanRsi14: rsiSum / count,
    corrToSpy,
    betaToSpy,
    residualZScore20,
    intradayRelStrengthVsSpy,
    dominantRegime,
  };
}

export function computeMarketBreadthAtBar(
  candlesBySymbol: Record<SymbolId, Candle[]>,
  activeSymbol: SymbolId,
  barIndex: number
): MarketBreadthSnapshot {
  const sliced = {} as Record<SymbolId, Candle[]>;
  for (const key of Object.keys(candlesBySymbol) as SymbolId[]) {
    const series = candlesBySymbol[key];
    if (!series || series.length === 0) continue;
    const end = Math.min(series.length, barIndex + 1);
    const start = Math.max(0, end - 21);
    sliced[key] = series.slice(start, Math.max(1, end));
  }
  return computeMarketBreadth(sliced, activeSymbol);
}

/**
 * Pure Cross-Asset Correlation Matrix to SPY (causal prefix up to barIndex if specified).
 * Never inspects portfolio positions; used downstream by Risk Gateway / Portfolio layer.
 */
export function computeUniverseSpyCorrelations(
  candlesBySymbol: Record<SymbolId, Candle[]>,
  barIndex?: number
): Record<SymbolId, number> {
  const spySeriesRaw = candlesBySymbol.SPY ?? [];
  const spyEnd =
    typeof barIndex === 'number'
      ? Math.max(1, Math.min(spySeriesRaw.length, barIndex + 1))
      : spySeriesRaw.length;
  const spySeries = spySeriesRaw.slice(Math.max(0, spyEnd - 21), spyEnd);
  const spyRets = returnsFromCandles(spySeries);

  const result = {} as Record<SymbolId, number>;
  for (const key of Object.keys(candlesBySymbol) as SymbolId[]) {
    if (key === 'SPY') {
      result[key] = 1;
      continue;
    }
    const raw = candlesBySymbol[key] ?? [];
    const end =
      typeof barIndex === 'number'
        ? Math.max(1, Math.min(raw.length, barIndex + 1))
        : raw.length;
    const series = raw.slice(Math.max(0, end - 21), end);
    result[key] = pearsonCorrelation(returnsFromCandles(series), spyRets);
  }
  return result;
}
