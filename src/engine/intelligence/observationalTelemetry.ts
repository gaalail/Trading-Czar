import { resolveSymbolProfile } from '../data/marketData';
import type { Candle, RawCandle, SymbolId, TradeFill } from '../types';

/**
 * Strictly Passive / Observational Research Telemetry (Week 2 Data Collection)
 * ----------------------------------------------------------------------------
 * Computes read-only microstructure & cross-sectional diagnostics attached to
 * recorded TradeFills and exported CSVs:
 *  1. Sector-adjusted residual momentum (R_i - beta_{i,s} * R_s) over 1/4/8/16 bars
 *     using strictly causal prior returns with Bayesian shrinkage toward beta = 1.0.
 *  2. Cross-sectional residual dispersion D_t = MAD(R_{1,t}^{res}, ..., R_{N,t}^{res}).
 *  3. Decomposed OHLCV absorption primitives (TR/ATR, |body|/TR, CLV, upper/lower wick %).
 *
 * Contract: NEVER alters strategy scores, thresholds, vetoes, weights, sizing, or fills.
 */

export const READ_ONLY_SECTOR_ETFS: readonly SymbolId[] = [
  'XLK',
  'SMH',
  'XLY',
  'XLC',
  'XLV',
  'XLI',
  'XLP',
  'XLF',
  'XLE',
] as const;

const BETA_LOOKBACK_BARS = 60;
const BETA_SHRINKAGE_PRIOR_K = 20;
const BETA_PRIOR_MEAN = 1.0;

function computeMedian(values: ReadonlyArray<number>): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Returns the ordered candidate benchmark ETFs for a given symbol (finest sector ETF first,
 * falling back to SPY). Returns an empty list for SPY itself.
 */
export function getSectorBenchmarkCandidates(symbol: SymbolId): SymbolId[] {
  const sym = symbol.trim().toUpperCase();
  if (sym === 'SPY') return [];
  const profile = resolveSymbolProfile(sym);
  if (profile.assetClass === 'Index ETF' || profile.assetClass === 'Sector ETF') {
    return ['SPY'];
  }
  switch (profile.sector) {
    case 'Semiconductors':
      return ['SMH', 'XLK', 'SPY'];
    case 'Technology':
      return ['XLK', 'SPY'];
    case 'Financials':
      return ['XLF', 'SPY'];
    case 'Energy':
      return ['XLE', 'SPY'];
    case 'Healthcare':
      return ['XLV', 'SPY'];
    case 'Industrials':
      return ['XLI', 'SPY'];
    case 'Consumer Staples':
      return ['XLP', 'SPY'];
    case 'Consumer Disc.':
    case 'Consumer / EV':
      return ['XLY', 'SPY'];
    case 'Comm. Services':
      return ['XLC', 'SPY'];
    default:
      return ['SPY'];
  }
}

export function resolveSectorBenchmarkSeries(
  symbol: SymbolId,
  marketBySymbol: Record<SymbolId, ReadonlyArray<RawCandle>>,
  benchmarkBarsBySymbol?: Record<SymbolId, ReadonlyArray<RawCandle>>
): { benchSymbol: SymbolId; benchBars: ReadonlyArray<RawCandle> } | null {
  const candidates = getSectorBenchmarkCandidates(symbol);
  for (const cand of candidates) {
    const fromMarket = marketBySymbol[cand];
    if (fromMarket && fromMarket.length >= 6) {
      return { benchSymbol: cand, benchBars: fromMarket };
    }
    const fromReadOnly = benchmarkBarsBySymbol?.[cand];
    if (fromReadOnly && fromReadOnly.length >= 6) {
      return { benchSymbol: cand, benchBars: fromReadOnly };
    }
  }
  return null;
}

export interface AbsorptionPrimitivesSnapshot {
  obsTrAtrRatio?: number;
  obsBodyTrRatio?: number;
  obsClv?: number;
  obsUpperWickPct?: number;
  obsLowerWickPct?: number;
}

/**
 * Computes decomposed OHLCV candle-absorption primitives strictly from bar `idx`
 * and its immediate predecessor `idx - 1`.
 */
export function computeAbsorptionPrimitivesAt(
  candles: ReadonlyArray<RawCandle & Partial<Candle>>,
  idx: number
): AbsorptionPrimitivesSnapshot {
  if (idx < 0 || idx >= candles.length) return {};
  const c = candles[idx];
  const prev = idx > 0 ? candles[idx - 1] : null;
  if (!c || !Number.isFinite(c.high) || !Number.isFinite(c.low) || !Number.isFinite(c.close)) {
    return {};
  }
  const hl = Math.max(0, c.high - c.low);
  const tr = prev && Number.isFinite(prev.close)
    ? Math.max(hl, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close))
    : hl;

  const atr = typeof c.atr14 === 'number' && Number.isFinite(c.atr14) ? c.atr14 : 0;
  const safeAtr = Math.max(atr, c.close * 0.001, 1e-4);
  const obsTrAtrRatio = atr > 0 ? Number((tr / safeAtr).toFixed(4)) : undefined;

  const body = Math.abs(c.close - c.open);
  const upperWick = Math.max(0, c.high - Math.max(c.open, c.close));
  const lowerWick = Math.max(0, Math.min(c.open, c.close) - c.low);

  const obsBodyTrRatio = tr > 1e-8 ? Number(Math.min(1, body / tr).toFixed(4)) : 0;
  const obsUpperWickPct = tr > 1e-8 ? Number(Math.min(1, upperWick / tr).toFixed(4)) : 0;
  const obsLowerWickPct = tr > 1e-8 ? Number(Math.min(1, lowerWick / tr).toFixed(4)) : 0;
  const obsClv =
    typeof c.clv === 'number' && Number.isFinite(c.clv)
      ? Number(Math.max(-1, Math.min(1, c.clv)).toFixed(4))
      : hl > 1e-8
        ? Number(Math.max(-1, Math.min(1, (c.close - c.low - (c.high - c.close)) / hl)).toFixed(4))
        : 0;

  return {
    obsTrAtrRatio,
    obsBodyTrRatio,
    obsClv,
    obsUpperWickPct,
    obsLowerWickPct,
  };
}

export interface SectorResidualSnapshot {
  obsSectorBench?: string;
  obsSectorBeta?: number;
  obsSectorRes1Bps?: number;
  obsSectorRes4Bps?: number;
  obsSectorRes8Bps?: number;
  obsSectorRes16Bps?: number;
}

const MAX_CONSECUTIVE_BAR_GAP_MS = 30 * 60 * 1000;

function extractSessionDayKey(timestamp: string): string | null {
  const iso = timestamp.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const md = timestamp.match(/^(\d{2}-\d{2})/);
  if (md) return md[1];
  return null;
}

/**
 * Computes timestamp-aligned, strictly causal sector-adjusted residual returns:
 *   R_{i,sector} = R_i - beta_{i,s} * R_s
 * Restricts alignment to regular trading hours (RTH) and computes returns strictly
 * across same-session consecutive bars (excluding overnight gaps and sparse multi-bar
 * after-hours IEX skips that otherwise dominate OLS variance). Beta is estimated ONLY
 * from prior aligned returns (excluding bar `t`) and shrunk conservatively toward 1.0 (k = 20).
 */
export function computeCausalSectorResiduals(
  symbol: SymbolId,
  symbolBars: ReadonlyArray<RawCandle>,
  marketBySymbol: Record<SymbolId, ReadonlyArray<RawCandle>>,
  benchmarkBarsBySymbol?: Record<SymbolId, ReadonlyArray<RawCandle>>
): SectorResidualSnapshot {
  if (symbolBars.length < 3) return {};
  const resolved = resolveSectorBenchmarkSeries(symbol, marketBySymbol, benchmarkBarsBySymbol);
  if (!resolved) return {};

  const { benchSymbol, benchBars } = resolved;
  const bothHaveRth =
    symbolBars.some((b) => b && b.isRegularHours) &&
    benchBars.some((b) => b && b.isRegularHours);

  const benchByTs = new Map<string, RawCandle>();
  for (const b of benchBars) {
    if (!b || typeof b.timestamp !== 'string' || !Number.isFinite(b.close) || b.close <= 0) {
      continue;
    }
    if (bothHaveRth && !b.isRegularHours) continue;
    benchByTs.set(b.timestamp, b);
  }

  // Keep aligned (symbolClose, benchClose) pairs in chronological order
  const aligned: Array<{ ts: string; day: string | null; epoch?: number; s: number; b: number }> = [];
  for (const bar of symbolBars) {
    if (!bar || !Number.isFinite(bar.close) || bar.close <= 0) continue;
    if (bothHaveRth && !bar.isRegularHours) continue;
    const bench = benchByTs.get(bar.timestamp);
    if (bench && bench.close > 0) {
      aligned.push({
        ts: bar.timestamp,
        day: extractSessionDayKey(bar.timestamp),
        epoch:
          typeof bar.barEpochMs === 'number' && Number.isFinite(bar.barEpochMs)
            ? bar.barEpochMs
            : undefined,
        s: bar.close,
        b: bench.close,
      });
    }
  }
  if (aligned.length < 2) {
    return { obsSectorBench: benchSymbol };
  }

  const allRets: Array<{ ts: string; ri: number; rs: number; sameSession: boolean }> = [];
  for (let i = 1; i < aligned.length; i++) {
    const prev = aligned[i - 1];
    const curr = aligned[i];
    const sameDay = prev.day !== null && curr.day !== null ? prev.day === curr.day : true;
    const gapOk =
      prev.epoch !== undefined && curr.epoch !== undefined
        ? curr.epoch > prev.epoch && curr.epoch - prev.epoch <= MAX_CONSECUTIVE_BAR_GAP_MS
        : true;
    allRets.push({
      ts: curr.ts,
      ri: (curr.s - prev.s) / prev.s,
      rs: (curr.b - prev.b) / prev.b,
      sameSession: sameDay && gapOk,
    });
  }

  const intradayRets = allRets.filter((r) => r.sameSession);
  const useIntradayOnly = intradayRets.length >= 2;
  const rets = useIntradayOnly ? intradayRets : allRets;
  if (rets.length === 0) {
    return { obsSectorBench: benchSymbol };
  }

  const latestSymbolTs = symbolBars[symbolBars.length - 1]?.timestamp;
  const latestRetMatchesBar = rets[rets.length - 1]?.ts === latestSymbolTs;

  // Strictly causal prior beta window: excludes bar `t` return whenever `t` is present in `rets`
  const priorEnd = latestRetMatchesBar ? Math.max(0, rets.length - 1) : rets.length;
  const priorStart = Math.max(0, priorEnd - BETA_LOOKBACK_BARS);
  const prior = rets.slice(priorStart, priorEnd);

  let shrunkBeta = BETA_PRIOR_MEAN;
  if (prior.length >= 4) {
    const n = prior.length;
    const meanI = prior.reduce((acc, r) => acc + r.ri, 0) / n;
    const meanS = prior.reduce((acc, r) => acc + r.rs, 0) / n;
    let cov = 0;
    let varS = 0;
    for (const r of prior) {
      const ds = r.rs - meanS;
      cov += ds * (r.ri - meanI);
      varS += ds * ds;
    }
    if (varS > 1e-10) {
      const rawBeta = Math.max(-0.5, Math.min(3.0, cov / varS));
      shrunkBeta = (n * rawBeta + BETA_SHRINKAGE_PRIOR_K * BETA_PRIOR_MEAN) / (n + BETA_SHRINKAGE_PRIOR_K);
    }
  }
  const obsSectorBeta = Number(Math.max(-0.5, Math.min(3.0, shrunkBeta)).toFixed(3));

  const epsBps = rets.map((r) => (r.ri - obsSectorBeta * r.rs) * 10000);
  const sumTail = (horizon: number): number | undefined => {
    if (epsBps.length < horizon) return undefined;
    let total = 0;
    for (let i = epsBps.length - horizon; i < epsBps.length; i++) {
      total += epsBps[i];
    }
    return Number(total.toFixed(2));
  };

  return {
    obsSectorBench: benchSymbol,
    obsSectorBeta,
    // On the opening bar of a session (no same-session 1-bar return yet), avoid carrying over yesterday's close return
    obsSectorRes1Bps: latestRetMatchesBar ? sumTail(1) : undefined,
    obsSectorRes4Bps: sumTail(4),
    obsSectorRes8Bps: sumTail(8),
    obsSectorRes16Bps: sumTail(16),
  };
}

/**
 * Computes robust cross-sectional dispersion of 1-bar sector-adjusted residual returns:
 *   D_t = MAD(R_{1,t}^{res}, ..., R_{N,t}^{res}) in basis points.
 * Excludes SPY itself so a literal 0 residual never pulls MAD downward.
 */
export function computeCrossSectionalResidualDispersion(
  marketBySymbol: Record<SymbolId, ReadonlyArray<RawCandle>>,
  benchmarkBarsBySymbol?: Record<SymbolId, ReadonlyArray<RawCandle>>,
  targetTimestamp?: string
): { obsDispersionMadBps?: number; obsDispersionN?: number } {
  const residualsBps: number[] = [];

  for (const [sym, bars] of Object.entries(marketBySymbol)) {
    if (!bars || bars.length < 3 || sym.toUpperCase() === 'SPY') continue;
    let slice: ReadonlyArray<RawCandle> = bars;
    if (targetTimestamp) {
      const last = bars[bars.length - 1];
      if (last.timestamp !== targetTimestamp) {
        let matchIdx = -1;
        for (let i = bars.length - 1; i >= 0; i--) {
          if (bars[i].timestamp === targetTimestamp) {
            matchIdx = i;
            break;
          }
        }
        if (matchIdx < 2) continue;
        slice = bars.slice(0, matchIdx + 1);
      }
    }
    const snap = computeCausalSectorResiduals(sym, slice, marketBySymbol, benchmarkBarsBySymbol);
    if (typeof snap.obsSectorRes1Bps === 'number' && Number.isFinite(snap.obsSectorRes1Bps)) {
      residualsBps.push(snap.obsSectorRes1Bps);
    }
  }

  if (residualsBps.length < 4) {
    return {};
  }

  const med = computeMedian(residualsBps);
  const absDevs = residualsBps.map((r) => Math.abs(r - med));
  const mad = computeMedian(absDevs);
  return {
    obsDispersionMadBps: Number(mad.toFixed(2)),
    obsDispersionN: residualsBps.length,
  };
}

export type ObservationalFillTelemetry = Pick<
  TradeFill,
  | 'obsSectorBench'
  | 'obsSectorBeta'
  | 'obsSectorRes1Bps'
  | 'obsSectorRes4Bps'
  | 'obsSectorRes8Bps'
  | 'obsSectorRes16Bps'
  | 'obsDispersionMadBps'
  | 'obsDispersionN'
  | 'obsTrAtrRatio'
  | 'obsBodyTrRatio'
  | 'obsClv'
  | 'obsUpperWickPct'
  | 'obsLowerWickPct'
>;

export function snapshotObservationalTelemetry(
  symbol: SymbolId,
  candles: ReadonlyArray<RawCandle & Partial<Candle>>,
  marketBySymbol: Record<SymbolId, ReadonlyArray<RawCandle>>,
  benchmarkBarsBySymbol?: Record<SymbolId, ReadonlyArray<RawCandle>>
): ObservationalFillTelemetry {
  if (candles.length === 0) return {};
  const lastIdx = candles.length - 1;
  const targetTs = candles[lastIdx]?.timestamp;
  const absorption = computeAbsorptionPrimitivesAt(candles, lastIdx);
  const sector = computeCausalSectorResiduals(symbol, candles, marketBySymbol, benchmarkBarsBySymbol);
  const dispersion = computeCrossSectionalResidualDispersion(
    marketBySymbol,
    benchmarkBarsBySymbol,
    targetTs
  );
  return {
    ...sector,
    ...dispersion,
    ...absorption,
  };
}
