import { resolveSymbolProfile } from '../data/marketData';
import type { Candle, CzarVolNormTier, RawCandle, SymbolId, TradeFill } from '../types';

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

const SAFE_CLOCK_DV_EPS = 0.05;
const IMPACT_LOOKBACK_BARS = 40;
const MAD_TO_SIGMA = 1.4826;

function extractQuarterHourSlotMin(timestamp: string): number | null {
  const m = timestamp.match(/(\d{2}):(\d{2})/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function classifyImpactSessionWindow(timestamp: string, isRegularHours: boolean): string {
  if (!isRegularHours) return 'Extended';
  const mins = extractQuarterHourSlotMin(timestamp);
  if (mins === null) return 'Open Drive';
  if (mins >= 9 * 60 + 30 && mins < 10 * 60 + 30) return 'Open Drive';
  if (mins >= 14 * 60 + 30 && mins < 16 * 60) return 'Power Hour';
  if (mins >= 10 * 60 + 30 && mins < 14 * 60 + 30) return 'Midday Chop';
  return 'Extended';
}

function computeRobustLogImpactZ(rawImpactBps: number, priorLogImpacts: ReadonlyArray<number>): number {
  if (priorLogImpacts.length < 4) return 0;
  const x = Math.log1p(Math.max(0, rawImpactBps));
  const med = computeMedian(priorLogImpacts);
  const absDevs = priorLogImpacts.map((v) => Math.abs(v - med));
  const mad = computeMedian(absDevs);
  const scale = Math.max(mad * MAD_TO_SIGMA, 0.08);
  const z = (x - med) / scale;
  return Number(Math.max(-4, Math.min(4, z)).toFixed(3));
}

export interface PriceImpactSnapshot {
  obsClockAdjDollarVol?: number;
  obsReturnImpactBps?: number;
  obsRangeImpactBps?: number;
  obsReturnImpactZ?: number;
  obsRangeImpactZ?: number;
  obsImpactNormTier?: CzarVolNormTier;
}

/**
 * Computes strictly causal realized price-impact metrics per unit of clock-adjusted dollar volume:
 *   I_t^{ret} = (|r_t| in bps) / (ClockAdjDollarVol_t + 0.05)
 *   I_t^{TR}  = (TR_t / close_t in bps) / (ClockAdjDollarVol_t + 0.05)
 * Baselines for expected dollar volume (exact 15m slot -> +/-15m slot3 -> session window -> session -> rolling)
 * and historical impact normalization (median/MAD over log1p(I)) strictly exclude bar `t` and never cross RTH/Ext.
 * Same-session consecutive-bar gating avoids attributing overnight gaps as intraday liquidity fragility.
 */
export function computeCausalPriceImpactSeries(
  candles: ReadonlyArray<RawCandle>
): PriceImpactSnapshot[] {
  const out: PriceImpactSnapshot[] = new Array(candles.length);
  const allDv: number[] = [];
  const rthDv: number[] = [];
  const extDv: number[] = [];
  const windowDv: Record<string, number[]> = {
    'Open Drive': [],
    'Midday Chop': [],
    'Power Hour': [],
    Extended: [],
  };
  const slotDv = new Map<string, Array<{ idx: number; dv: number }>>();

  const rthRetImpactLogs: number[] = [];
  const extRetImpactLogs: number[] = [];
  const rthTrImpactLogs: number[] = [];
  const extTrImpactLogs: number[] = [];

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (!c || !Number.isFinite(c.close) || c.close <= 0) {
      out[i] = {};
      continue;
    }

    const isRth = Boolean(c.isRegularHours);
    const sessionPrefix = isRth ? 'R' : 'E';
    const slotMin = extractQuarterHourSlotMin(c.timestamp ?? '');
    const slotKey = slotMin !== null ? `${sessionPrefix}:${slotMin}` : null;
    const winKey = classifyImpactSessionWindow(c.timestamp ?? '', isRth);

    const exactPool = slotKey ? slotDv.get(slotKey) ?? [] : [];
    const sameWinPool = windowDv[winKey] ?? [];
    const sameSessPool = isRth ? rthDv : extDv;

    let dvRef: number[] = [];
    let obsImpactNormTier: CzarVolNormTier = 'warmup';
    if (exactPool.length >= 6) {
      dvRef = exactPool.slice(-20).map((e) => e.dv);
      obsImpactNormTier = 'slot';
    } else if (slotMin !== null) {
      const nb = [
        ...(slotDv.get(`${sessionPrefix}:${slotMin - 15}`) ?? []),
        ...exactPool,
        ...(slotDv.get(`${sessionPrefix}:${slotMin + 15}`) ?? []),
      ];
      if (nb.length >= 6) {
        nb.sort((a, b) => a.idx - b.idx);
        dvRef = nb.slice(-20).map((e) => e.dv);
        obsImpactNormTier = 'slot3';
      }
    }
    if (obsImpactNormTier === 'warmup') {
      if (sameWinPool.length >= 6) {
        dvRef = sameWinPool.slice(-20);
        obsImpactNormTier = 'window';
      } else if (sameSessPool.length >= 4) {
        dvRef = sameSessPool.slice(-20);
        obsImpactNormTier = 'session';
      } else if (allDv.length >= 2) {
        dvRef = allDv.slice(-20);
        obsImpactNormTier = 'rolling';
      }
    }

    const rawVol = Number.isFinite(c.volume) ? Math.max(0, c.volume) : 0;
    const curDv = c.close * rawVol;
    const refMedianDv = dvRef.length > 0 ? computeMedian(dvRef) : 0;
    const obsClockAdjDollarVol =
      obsImpactNormTier !== 'warmup' && refMedianDv > 0 && curDv > 0
        ? Number((curDv / refMedianDv).toFixed(3))
        : undefined;

    const prev = i > 0 ? candles[i - 1] : null;
    const prevValid = Boolean(prev && Number.isFinite(prev.close) && prev.close > 0);
    const prevDay = prev ? extractSessionDayKey(prev.timestamp ?? '') : null;
    const currDay = extractSessionDayKey(c.timestamp ?? '');
    const sameDay = prevDay !== null && currDay !== null ? prevDay === currDay : true;
    const epochOk =
      prev &&
      typeof prev.barEpochMs === 'number' &&
      typeof c.barEpochMs === 'number' &&
      Number.isFinite(prev.barEpochMs) &&
      Number.isFinite(c.barEpochMs)
        ? c.barEpochMs > prev.barEpochMs && c.barEpochMs - prev.barEpochMs <= MAX_CONSECUTIVE_BAR_GAP_MS
        : true;
    const sameSessionPrev = prevValid && sameDay && epochOk && Boolean(prev?.isRegularHours) === isRth;

    const hl = Math.max(0, c.high - c.low);
    const tr = sameSessionPrev && prev
      ? Math.max(hl, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close))
      : hl;

    const retPool = isRth ? rthRetImpactLogs : extRetImpactLogs;
    const trPool = isRth ? rthTrImpactLogs : extTrImpactLogs;

    let obsReturnImpactBps: number | undefined;
    let obsReturnImpactZ: number | undefined;
    let obsRangeImpactBps: number | undefined;
    let obsRangeImpactZ: number | undefined;

    if (obsClockAdjDollarVol !== undefined) {
      const denom = obsClockAdjDollarVol + SAFE_CLOCK_DV_EPS;
      if (sameSessionPrev && prev) {
        const absRetBps = (Math.abs(c.close - prev.close) / prev.close) * 10000;
        obsReturnImpactBps = Number((absRetBps / denom).toFixed(3));
        if (retPool.length >= 4) {
          obsReturnImpactZ = computeRobustLogImpactZ(obsReturnImpactBps, retPool);
        }
      }

      const trBps = (tr / c.close) * 10000;
      obsRangeImpactBps = Number((trBps / denom).toFixed(3));
      if (trPool.length >= 4) {
        obsRangeImpactZ = computeRobustLogImpactZ(obsRangeImpactBps, trPool);
      }
    }

    out[i] = {
      obsClockAdjDollarVol,
      obsReturnImpactBps,
      obsRangeImpactBps,
      obsReturnImpactZ,
      obsRangeImpactZ,
      obsImpactNormTier,
    };

    // Push into causal pools AFTER computing bar `i`
    if (curDv > 0) {
      allDv.push(curDv);
      sameSessPool.push(curDv);
      sameWinPool.push(curDv);
      if (slotKey) {
        const list = slotDv.get(slotKey) ?? [];
        list.push({ idx: i, dv: curDv });
        slotDv.set(slotKey, list);
      }
    }
    if (obsReturnImpactBps !== undefined) {
      retPool.push(Math.log1p(obsReturnImpactBps));
      if (retPool.length > IMPACT_LOOKBACK_BARS) retPool.shift();
    }
    if (obsRangeImpactBps !== undefined) {
      trPool.push(Math.log1p(obsRangeImpactBps));
      if (trPool.length > IMPACT_LOOKBACK_BARS) trPool.shift();
    }
  }

  return out;
}

export function computeCausalPriceImpactAt(
  candles: ReadonlyArray<RawCandle>,
  idx: number
): PriceImpactSnapshot {
  if (idx < 0 || idx >= candles.length) return {};
  const series = computeCausalPriceImpactSeries(candles.slice(0, idx + 1));
  return series[idx] ?? {};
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
  | 'obsClockAdjDollarVol'
  | 'obsReturnImpactBps'
  | 'obsRangeImpactBps'
  | 'obsReturnImpactZ'
  | 'obsRangeImpactZ'
  | 'obsImpactNormTier'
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
  const priceImpact = computeCausalPriceImpactAt(candles, lastIdx);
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
    ...priceImpact,
  };
}
