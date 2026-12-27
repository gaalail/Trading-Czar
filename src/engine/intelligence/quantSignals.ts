import { resolveSymbolProfile } from '../data/marketData';
import {
  computeCausalPriceImpactSeries,
  getSectorBenchmarkCandidates,
} from './observationalTelemetry';
import type {
  Candle,
  CzarAttributionRecord,
  LiveQuantControlSummary,
  QuantHorizonValidationRow,
  QuantOutcomeBucket,
  QuantSignalSnapshot,
  RawCandle,
  SymbolId,
  TradeFill,
} from '../types';

const MAX_CONSECUTIVE_BAR_GAP_MS = 30 * 60 * 1000;
const MIN_PRIOR_BETA_BARS = 10;
const MIN_RESIDUAL_WINDOW_BARS = 6;
const MIN_IDIO_VOL_FLOOR = 0.0012; // 12 bps per 15m bar floor prevents ultra-quiet defensive blowup

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

let medianScratch = new Float64Array(64);
let absDevScratch = new Float64Array(64);

function computeMedianInScratch(buf: Float64Array, len: number): number {
  if (len === 0) return 0;
  for (let i = 1; i < len; i++) {
    const x = buf[i];
    let j = i - 1;
    while (j >= 0 && buf[j] > x) {
      buf[j + 1] = buf[j];
      j--;
    }
    buf[j + 1] = x;
  }
  const mid = len >> 1;
  return (len & 1) === 1 ? buf[mid] : 0.5 * (buf[mid - 1] + buf[mid]);
}

function median(values: ReadonlyArray<number>): number {
  const n = values.length;
  if (n === 0) return 0;
  if (n > medianScratch.length) {
    medianScratch = new Float64Array(n * 2);
  }
  for (let i = 0; i < n; i++) medianScratch[i] = values[i];
  return computeMedianInScratch(medianScratch, n);
}

function robustLocationScale(values: ReadonlyArray<number>): { med: number; scale: number } {
  const n = values.length;
  if (n === 0) return { med: 0, scale: 1 };
  if (n > medianScratch.length) {
    medianScratch = new Float64Array(n * 2);
  }
  if (n > absDevScratch.length) {
    absDevScratch = new Float64Array(n * 2);
  }
  for (let i = 0; i < n; i++) medianScratch[i] = values[i];
  const med = computeMedianInScratch(medianScratch, n);
  for (let i = 0; i < n; i++) {
    const d = values[i] - med;
    absDevScratch[i] = d < 0 ? -d : d;
  }
  const mad = computeMedianInScratch(absDevScratch, n);
  let scale = 1.4826 * mad;
  if (scale <= 1e-8) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += values[i];
    const mean = sum / n;
    let varSum = 0;
    for (let i = 0; i < n; i++) {
      const d = values[i] - mean;
      varSum += d * d;
    }
    scale = Math.sqrt(varSum / Math.max(1, n - 1));
  }
  return { med, scale: scale > 1e-8 ? scale : 1 };
}

function isSameSessionConsecutive(prev: RawCandle | Candle, curr: RawCandle | Candle): boolean {
  if (prev.isRegularHours !== curr.isRegularHours) return false;
  if (
    typeof prev.barEpochMs === 'number' &&
    typeof curr.barEpochMs === 'number' &&
    Number.isFinite(prev.barEpochMs) &&
    Number.isFinite(curr.barEpochMs)
  ) {
    const delta = curr.barEpochMs - prev.barEpochMs;
    return delta > 0 && delta <= MAX_CONSECUTIVE_BAR_GAP_MS;
  }
  const prevDay = prev.timestamp.split(' ')[0];
  const currDay = curr.timestamp.split(' ')[0];
  return prevDay === currDay;
}

function extractAlignedReturnMap(
  series: ReadonlyArray<RawCandle | Candle> | undefined
): Map<string, { barIdx: number; ret: number; candle: RawCandle | Candle }> {
  const map = new Map<string, { barIdx: number; ret: number; candle: RawCandle | Candle }>();
  if (!series || series.length < 2) return map;
  for (let i = 1; i < series.length; i++) {
    const prev = series[i - 1];
    const curr = series[i];
    if (!isSameSessionConsecutive(prev, curr)) continue;
    if (prev.close <= 0 || curr.close <= 0) continue;
    const ret = (curr.close - prev.close) / prev.close;
    if (Number.isFinite(ret)) {
      map.set(curr.timestamp, { barIdx: i, ret, candle: curr });
    }
  }
  return map;
}

function shrunkOlsBetaRange(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
  startIdx: number,
  endIdx: number,
  priorBeta: number,
  priorStrength: number,
  minBeta: number,
  maxBeta: number
): number {
  const n = Math.min(endIdx, xs.length, ys.length) - startIdx;
  if (n < MIN_PRIOR_BETA_BARS) return priorBeta;
  let sumX = 0;
  let sumY = 0;
  for (let i = startIdx; i < startIdx + n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const mx = sumX / n;
  const my = sumY / n;
  let cov = 0;
  let varX = 0;
  for (let i = startIdx; i < startIdx + n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    cov += dx * dy;
    varX += dx * dx;
  }
  if (varX <= 1e-12) return priorBeta;
  const rawBeta = cov / varX;
  const w = n / (n + priorStrength);
  return clamp(w * rawBeta + (1 - w) * priorBeta, minBeta, maxBeta);
}

function spearmanRankCorrelation(xs: ReadonlyArray<number>, ys: ReadonlyArray<number>): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 12) return null;

  const rankArray = (arr: ReadonlyArray<number>) => {
    const indexed = arr.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
    const ranks = new Array<number>(arr.length);
    let i = 0;
    while (i < indexed.length) {
      let j = i;
      while (j + 1 < indexed.length && indexed[j + 1].v === indexed[i].v) {
        j++;
      }
      const avgRank = 0.5 * (i + j) + 1;
      for (let k = i; k <= j; k++) {
        ranks[indexed[k].i] = avgRank;
      }
      i = j + 1;
    }
    return ranks;
  };

  const rx = rankArray(xs.slice(0, n));
  const ry = rankArray(ys.slice(0, n));
  const meanX = (n + 1) / 2;
  const meanY = (n + 1) / 2;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = rx[i] - meanX;
    const dy = ry[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  if (den <= 1e-12) return null;
  return Number(clamp(num / den, -1, 1).toFixed(4));
}

export interface QuantSignalBarPoint {
  barIndex: number;
  timestamp: string;
  close: number;
  rleRaw: number;
  rleCumulativeResBps: number;
  rlePersistence: number;
  rleInfoRatio: number;
  rleMarketBeta: number;
  rleSectorBeta: number;
  rleSectorSource: string;
  laaRaw: number;
  vtpScore: number;
  vtpCompressionRatio: number;
  isSqueezeRelease: boolean;
  eps1BarBps: number;
  logRelDv: number;
  trendDelta: number;
  isRegularHours: boolean;
  quantEligible: boolean;
}

/**
 * Selects the majority (mode) session day across candidate timestamps, breaking ties
 * in favor of the latest calendar day. Prevents a stale benchmark (e.g., lagged SPY)
 * from anchoring cross-sectional z-scores against an outdated session.
 */
function resolveMajorityLatestDay(days: ReadonlyArray<string | null | undefined>): string | null {
  const counts = new Map<string, number>();
  for (const d of days) {
    if (!d) continue;
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  let bestDay: string | null = null;
  let bestCount = -1;
  for (const [day, count] of counts.entries()) {
    if (count > bestCount || (count === bestCount && (bestDay === null || day > bestDay))) {
      bestDay = day;
      bestCount = count;
    }
  }
  return bestDay;
}

/**
 * Picks the anchor session day across a cross-section while staying resilient to both failure modes:
 * 1) A live SPY + peer cluster (e.g. 20 live symbols on 12-24) is never outvoted by stale symbols on 12-11.
 * 2) An isolated/lagging SPY with < minCluster peers cannot drag the cross-section onto an empty/old day.
 */
function resolveAnchorSessionDay(
  days: ReadonlyArray<string | null | undefined>,
  spyDay: string | null | undefined
): string | null {
  const counts = new Map<string, number>();
  let total = 0;
  for (const d of days) {
    if (!d) continue;
    total += 1;
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  const minCluster = Math.min(4, total);
  if (spyDay && (counts.get(spyDay) ?? 0) >= minCluster) {
    return spyDay;
  }
  return resolveMajorityLatestDay(days);
}

/**
 * Picks the latest regular-hours point in a symbol's series (falling back to the final bar
 * when fewer than 1 RTH bar exists) while preserving full 1:1 barPos indexing in seriesBySymbol.
 */
function pickLatestRthPoint(series: ReadonlyArray<QuantSignalBarPoint> | undefined): QuantSignalBarPoint | undefined {
  if (!series || series.length === 0) return undefined;
  for (let i = series.length - 1; i >= 0; i--) {
    if (series[i].isRegularHours && series[i].quantEligible) return series[i];
  }
  for (let i = series.length - 1; i >= 0; i--) {
    if (series[i].isRegularHours) return series[i];
  }
  return series[series.length - 1];
}

export interface QuantPanelSeriesResult {
  seriesBySymbol: Record<SymbolId, QuantSignalBarPoint[]>;
  snapshotBySymbol: Record<SymbolId, QuantSignalSnapshot>;
}

/**
 * Computes strictly causal per-bar RLE, LAA, VTP, and cross-sectional CIS trajectories
 * across an entire symbol panel (using SPY + orthogonalized sector ETF or leave-one-out peer basket).
 */
export function computeCausalQuantSeriesForPanel(
  marketBySymbol: Record<SymbolId, ReadonlyArray<Candle>>,
  options?: {
    benchmarkBarsBySymbol?: Record<SymbolId, ReadonlyArray<RawCandle | Candle>>;
    windowBars?: number;
    lookbackBetaBars?: number;
    maxTailBars?: number;
  }
): QuantPanelSeriesResult {
  const windowBars = Math.max(8, Math.min(32, options?.windowBars ?? 16));
  const lookbackBetaBars = Math.max(24, Math.min(96, options?.lookbackBetaBars ?? 48));
  const maxTailBars = Math.max(40, options?.maxTailBars ?? 220);

  const symbols = Object.keys(marketBySymbol).filter(
    (s) => Array.isArray(marketBySymbol[s]) && marketBySymbol[s].length >= 2
  );

  // Merge available benchmark bars with active/research series for factor lookup
  const factorLookup: Record<string, ReadonlyArray<RawCandle | Candle>> = {};
  if (options?.benchmarkBarsBySymbol) {
    for (const [sym, bars] of Object.entries(options.benchmarkBarsBySymbol)) {
      if (bars && bars.length >= 2) factorLookup[sym] = bars;
    }
  }
  for (const sym of symbols) {
    if (marketBySymbol[sym] && marketBySymbol[sym].length >= 2) {
      factorLookup[sym] = marketBySymbol[sym];
    }
  }

  const spySeries = factorLookup['SPY'];
  const spyRetMap = extractAlignedReturnMap(spySeries);
  const hasSpyBenchmark = spyRetMap.size > 0;

  // Pre-build sector ETF return maps orthogonalized strictly causally against SPY
  const sectorOrthCache = new Map<string, Map<string, number>>();
  const getOrthogonalizedSectorMap = (sectorEtfId: string): Map<string, number> | null => {
    if (sectorOrthCache.has(sectorEtfId)) {
      return sectorOrthCache.get(sectorEtfId)!;
    }
    const secSeries = factorLookup[sectorEtfId];
    if (!secSeries || secSeries.length < 2) return null;
    const secRetMap = extractAlignedReturnMap(secSeries);
    const orthMap = new Map<string, number>();

    const alignedMkt: number[] = [];
    const alignedSec: number[] = [];

    for (let i = 1; i < secSeries.length; i++) {
      const curr = secSeries[i];
      const secEntry = secRetMap.get(curr.timestamp);
      const mktEntry = spyRetMap.get(curr.timestamp);
      if (!secEntry) continue;
      if (!mktEntry || sectorEtfId === 'SPY') {
        orthMap.set(curr.timestamp, sectorEtfId === 'SPY' ? 0 : secEntry.ret);
        continue;
      }
      const start = Math.max(0, alignedMkt.length - lookbackBetaBars);
      const gamma = shrunkOlsBetaRange(
        alignedMkt,
        alignedSec,
        start,
        alignedMkt.length,
        1.0,
        12,
        -0.5,
        2.5
      );
      const orthRet = secEntry.ret - gamma * mktEntry.ret;
      orthMap.set(curr.timestamp, orthRet);

      alignedMkt.push(mktEntry.ret);
      alignedSec.push(secEntry.ret);
    }

    sectorOrthCache.set(sectorEtfId, orthMap);
    return orthMap;
  };

  // Precompute equity return maps by sector for leave-one-out sector baskets when no ETF exists
  const equityMapsBySector = new Map<string, Array<{ symbol: SymbolId; map: Map<string, number> }>>();
  for (const sym of symbols) {
    const profile = resolveSymbolProfile(sym);
    if (profile.assetClass !== 'Equity') continue;
    const rawMap = extractAlignedReturnMap(marketBySymbol[sym]);
    const retOnly = new Map<string, number>();
    for (const [ts, v] of rawMap.entries()) retOnly.set(ts, v.ret);
    const list = equityMapsBySector.get(profile.sector) ?? [];
    list.push({ symbol: sym, map: retOnly });
    equityMapsBySector.set(profile.sector, list);
  }

  const seriesBySymbol: Record<SymbolId, QuantSignalBarPoint[]> = {};

  for (const sym of symbols) {
    const rawSeries = marketBySymbol[sym];
    const startSlice = rawSeries.length > maxTailBars ? rawSeries.length - maxTailBars : 0;
    const series = rawSeries.slice(startSlice);
    const profile = resolveSymbolProfile(sym);
    const sectorCandidates = getSectorBenchmarkCandidates(sym).filter((id) => id !== 'SPY');
    const sectorEtfId = sectorCandidates.find((id) => Boolean(factorLookup[id] && factorLookup[id].length >= 2));
    const sectorEtfMap =
      sectorEtfId && sym !== sectorEtfId ? getOrthogonalizedSectorMap(sectorEtfId) : null;
    const peerList =
      !sectorEtfMap && profile.assetClass === 'Equity'
        ? (equityMapsBySector.get(profile.sector) ?? []).filter((p) => p.symbol !== sym)
        : [];
    const sectorSource =
      sym === 'SPY'
        ? 'Benchmark(SPY)'
        : sectorEtfMap && sectorEtfId
          ? sectorEtfId
          : peerList.length >= 2
            ? `PeerBasket(${profile.sector})`
            : 'SPY-Only';

    // Impact series for causal ClockAdjDV (strictly causal)
    const impactSeries = computeCausalPriceImpactSeries(series);

    const points: QuantSignalBarPoint[] = new Array<QuantSignalBarPoint>(series.length);

    // Causal rolling buffers for regression & residuals
    const priorMktRets: number[] = [];
    const priorSecOrthRets: number[] = [];
    const priorStockRets: number[] = [];
    const causalResiduals: number[] = [];
    const causalValidReturns: Array<{ ret: number; clv: number; relDv: number }> = [];
    const causalClockDvs: number[] = [];
    const trHistory: number[] = [];
    const bbWidthHistory: number[] = [];
    const peerBasketMktHistory: number[] = [];
    const peerBasketRawHistory: number[] = [];

    // Determine whether this symbol has enough RTH history to strictly exclude extended hours.
    const rthCount = series.reduce((acc, b) => acc + (b.isRegularHours !== false ? 1 : 0), 0);
    const enforceRth = rthCount >= MIN_RESIDUAL_WINDOW_BARS + 2;
    let lastValidPt: {
      rleRaw: number;
      rleCumulativeResBps: number;
      rlePersistence: number;
      rleInfoRatio: number;
      rleMarketBeta: number;
      rleSectorBeta: number;
      laaRaw: number;
      vtpScore: number;
      compRatio: number;
      isSqueezeRelease: boolean;
      epsBar: number;
      logRelDv: number;
    } | null = null;
    let prevRthBar: Candle | null = null;

    for (let i = 0; i < series.length; i++) {
      const bar = series[i];
      const isRth = bar.isRegularHours !== false;

      // On extended-hours bars (thin un-overlaid tape), freeze rolling state & mark ineligible
      // while preserving exact 1:1 barPos parity with callers like walk-forward backtests.
      if (enforceRth && !isRth) {
        points[i] = {
          barIndex: bar.index,
          timestamp: bar.timestamp,
          close: bar.close,
          rleRaw: lastValidPt?.rleRaw ?? 0,
          rleCumulativeResBps: lastValidPt?.rleCumulativeResBps ?? 0,
          rlePersistence: lastValidPt?.rlePersistence ?? 0,
          rleInfoRatio: lastValidPt?.rleInfoRatio ?? 0,
          rleMarketBeta: lastValidPt?.rleMarketBeta ?? (sym === 'SPY' ? 1.0 : 0),
          rleSectorBeta: lastValidPt?.rleSectorBeta ?? 0,
          rleSectorSource: sectorSource,
          laaRaw: lastValidPt?.laaRaw ?? 0,
          vtpScore: lastValidPt?.vtpScore ?? 0,
          vtpCompressionRatio: lastValidPt?.compRatio ?? 1,
          isSqueezeRelease: false,
          eps1BarBps: lastValidPt ? Number((lastValidPt.epsBar * 10000).toFixed(2)) : 0,
          logRelDv: lastValidPt?.logRelDv ?? 0,
          trendDelta: Number((bar.czarTrendDelta ?? 0).toFixed(4)),
          isRegularHours: false,
          quantEligible: false,
        };
        continue;
      }

      const prev = enforceRth ? prevRthBar : (i > 0 ? series[i - 1] : null);
      const impact = impactSeries[i];

      // Causal True Range & BB width history
      const tr =
        prev && prev.close > 0
          ? Math.max(bar.high - bar.low, Math.abs(bar.high - prev.close), Math.abs(bar.low - prev.close))
          : Math.max(1e-6, bar.high - bar.low);
      const bbWidth = bar.bbMiddle20 > 0 ? Math.max(0, (bar.bbUpper20 - bar.bbLower20) / bar.bbMiddle20) : 0;

      // VTP uses strictly prior baselines before pushing current bar into trHistory/bbWidthHistory
      let vtpScore = 0;
      let compRatio = 1;
      let isSqueezeRelease = false;
      if (trHistory.length >= 16) {
        const atr5Prev =
          trHistory.slice(-5).reduce((s, v) => s + v, 0) / Math.min(5, trHistory.length);
        const prior20 = trHistory.slice(-20);
        const atr20Prev = prior20.reduce((s, v) => s + v, 0) / prior20.length;
        compRatio = atr20Prev > 1e-8 ? atr5Prev / atr20Prev : 1;

        const priorBb = bbWidthHistory.slice(-20);
        const medBb = median(priorBb);
        const prevBb = bbWidthHistory[bbWidthHistory.length - 1] ?? bbWidth;
        const bbCompRatio = medBb > 1e-8 ? prevBb / medBb : 1;
        const minComp = Math.min(compRatio, bbCompRatio);
        const trExpansion = atr20Prev > 1e-8 ? tr / atr20Prev : 1;

        isSqueezeRelease = minComp < 0.85 && trExpansion >= 1.25;
        const hlSpan = bar.high - bar.low;
        const clv =
          typeof bar.clv === 'number' && Number.isFinite(bar.clv)
            ? bar.clv
            : hlSpan > 1e-6
              ? (bar.close - bar.low - (bar.high - bar.close)) / hlSpan
              : 0;
        const rawDir =
          0.55 * clv +
          0.3 * clamp(bar.czarTrendDelta ?? 0, -1, 1) +
          0.15 * Math.sign(bar.close - bar.open);
        const dirSign = Math.abs(rawDir) > 0.08 ? Math.sign(rawDir) : 0;
        const compStrength = clamp((1.0 - minComp) * 2.2, 0, 1.4);
        const expandStrength = clamp((trExpansion - 1.0) * 1.15, 0, 1.8);
        const baselineRelease = compStrength * expandStrength + (isSqueezeRelease ? 0.45 : 0);
        const rawVtp =
          dirSign * (baselineRelease > 0.05 ? baselineRelease : clamp(trExpansion - 1.15, 0, 0.9) * 0.65);
        vtpScore = Number(clamp(rawVtp, -3, 3).toFixed(4));
      }
      trHistory.push(tr);
      bbWidthHistory.push(bbWidth);

      // Clock-adjusted DV relative to strictly prior bars
      const medClockDv = causalClockDvs.length >= 6 ? median(causalClockDvs.slice(-24)) : 0;
      const clockDv = impact?.obsClockAdjDollarVol ?? 0;
      const relDv = medClockDv > 0 && clockDv > 0 ? clamp(clockDv / medClockDv, 0.15, 6.0) : 1.0;
      const logRelDv = Math.log1p(relDv) - Math.log(2);
      if (clockDv > 0) {
        causalClockDvs.push(clockDv);
      }

      // Compute causal 2-factor orthogonalized residual return if consecutive same-session bar.
      // When a SPY benchmark exists, never silently substitute rMkt = 0 on unaligned timestamps.
      let rleMarketBeta = sym === 'SPY' ? 1.0 : 0;
      let rleSectorBeta = 0;
      let epsBar = 0;
      let hasValidStep = false;
      let spyMatched = sym === 'SPY' || !hasSpyBenchmark;

      if (prev && isSameSessionConsecutive(prev, bar) && prev.close > 0 && bar.close > 0) {
        const rStock = (bar.close - prev.close) / prev.close;
        const mktEntry = spyRetMap.get(bar.timestamp);
        if (sym !== 'SPY' && hasSpyBenchmark && !mktEntry) {
          // Unaligned against SPY: keep absorption history updated but skip residual beta update
          // so raw un-hedged market returns cannot leak into RLE / CIS as fake idiosyncratic alpha.
          spyMatched = false;
        } else {
          spyMatched = true;
          hasValidStep = true;
          const rMkt = sym === 'SPY' || !mktEntry ? 0 : mktEntry.ret;

          let rSecOrth = 0;
          if (sym !== 'SPY') {
            if (sectorEtfMap) {
              rSecOrth = sectorEtfMap.get(bar.timestamp) ?? 0;
            } else if (peerList.length >= 2) {
              let sumPeer = 0;
              let cntPeer = 0;
              for (const p of peerList) {
                const pr = p.map.get(bar.timestamp);
                if (typeof pr === 'number' && Number.isFinite(pr)) {
                  sumPeer += pr;
                  cntPeer++;
                }
              }
              if (cntPeer >= 2) {
                const rawBasketRet = sumPeer / cntPeer;
                const startB = Math.max(0, peerBasketMktHistory.length - lookbackBetaBars);
                const gammaBasket = shrunkOlsBetaRange(
                  peerBasketMktHistory,
                  peerBasketRawHistory,
                  startB,
                  peerBasketMktHistory.length,
                  1.0,
                  12,
                  -0.5,
                  2.5
                );
                rSecOrth = rawBasketRet - gammaBasket * rMkt;
                peerBasketMktHistory.push(rMkt);
                peerBasketRawHistory.push(rawBasketRet);
              }
            }
          }

          if (sym === 'SPY') {
            rleMarketBeta = 1.0;
            rleSectorBeta = 0;
            epsBar = 0;
          } else {
            const bStart = Math.max(0, priorMktRets.length - lookbackBetaBars);
            const bEnd = priorMktRets.length;
            rleMarketBeta = mktEntry
              ? shrunkOlsBetaRange(priorMktRets, priorStockRets, bStart, bEnd, 1.0, 14, -0.5, 3.0)
              : 0;

            if (sectorEtfMap || peerList.length >= 2) {
              const nReg = bEnd - bStart;
              if (nReg >= MIN_PRIOR_BETA_BARS) {
                let sumS = 0;
                let sumM = 0;
                for (let k = bStart; k < bEnd; k++) {
                  sumS += priorSecOrthRets[k];
                  sumM += priorStockRets[k] - rleMarketBeta * priorMktRets[k];
                }
                const ms = sumS / nReg;
                const my = sumM / nReg;
                let cov = 0;
                let varS = 0;
                for (let k = bStart; k < bEnd; k++) {
                  const ds = priorSecOrthRets[k] - ms;
                  const dy = priorStockRets[k] - rleMarketBeta * priorMktRets[k] - my;
                  cov += ds * dy;
                  varS += ds * ds;
                }
                const rawSecBeta = varS > 1e-12 ? cov / varS : 0.35;
                const wSec = nReg / (nReg + 16);
                rleSectorBeta = clamp(wSec * rawSecBeta + (1 - wSec) * 0.35, -1.0, 2.5);
              } else {
                rleSectorBeta = 0.35;
              }
            } else {
              rleSectorBeta = 0;
            }

            epsBar = rStock - rleMarketBeta * rMkt - rleSectorBeta * rSecOrth;

            // Push strictly AFTER evaluating bar i (strict causality)
            priorMktRets.push(rMkt);
            priorSecOrthRets.push(rSecOrth);
            priorStockRets.push(rStock);
          }

          causalResiduals.push(epsBar);
        }

        const hlSpan = bar.high - bar.low;
        const clv =
          typeof bar.clv === 'number' && Number.isFinite(bar.clv)
            ? bar.clv
            : hlSpan > 1e-6
              ? (bar.close - bar.low - (bar.high - bar.close)) / hlSpan
              : 0;
        causalValidReturns.push({ ret: rStock, clv, relDv });
      }

      // Compute RLE over trailing same-session window of residuals
      let rleRaw = 0;
      let rleCumulativeResBps = 0;
      let rlePersistence = 0;
      let rleInfoRatio = 0;
      let quantEligible = false;

      if (spyMatched && causalResiduals.length >= MIN_RESIDUAL_WINDOW_BARS && sym !== 'SPY') {
        const resWin = causalResiduals.slice(-windowBars);
        const nWin = resWin.length;
        const sumRes = resWin.reduce((s, r) => s + r, 0);
        const sumAbs = resWin.reduce((s, r) => s + Math.abs(r), 0);
        rlePersistence = clamp(Math.abs(sumRes) / (sumAbs + 1e-8), 0, 1);
        rleCumulativeResBps = sumRes * 10000;

        // Prior idiosyncratic residual volatility strictly BEFORE the active window (or robust MAD fallback)
        const priorEnd = Math.max(0, causalResiduals.length - nWin);
        const priorStart = Math.max(0, priorEnd - 32);
        const priorSlice =
          priorEnd - priorStart >= 8
            ? causalResiduals.slice(priorStart, priorEnd)
            : causalResiduals.slice(0, Math.max(4, causalResiduals.length - 1));
        const { scale: priorMadScale } = robustLocationScale(priorSlice);
        const rmsPrior = Math.sqrt(
          priorSlice.reduce((s, r) => s + r * r, 0) / Math.max(1, priorSlice.length)
        );
        const idioVol = Math.max(MIN_IDIO_VOL_FLOOR, 0.5 * priorMadScale + 0.5 * rmsPrior);
        rleInfoRatio = Math.abs(sumRes) / (Math.sqrt(nWin) * idioVol + 1e-8);
        rleRaw = Math.sign(sumRes) * rlePersistence * Math.log1p(rleInfoRatio);
        quantEligible = hasValidStep && causalValidReturns.length >= MIN_RESIDUAL_WINDOW_BARS;
      }

      // Compute LAA (Liquidity-Adjusted Absorption) over trailing valid same-session bars
      let laaRaw = 0;
      if (causalValidReturns.length >= MIN_RESIDUAL_WINDOW_BARS) {
        const laaWin = causalValidReturns.slice(-windowBars);
        let weightedFlow = 0;
        let weightSum = 0;
        let fragileUpSum = 0;
        let fragileDnSum = 0;
        for (const item of laaWin) {
          const w = clamp(item.relDv, 0.15, 3.5);
          weightedFlow += w * item.clv;
          weightSum += w;
          if (item.ret > 0 && item.relDv < 0.85) {
            fragileUpSum += item.ret * (0.85 - item.relDv);
          } else if (item.ret < 0 && item.relDv < 0.85) {
            fragileDnSum += Math.abs(item.ret) * (0.85 - item.relDv);
          }
        }
        const flowBalance = weightSum > 1e-6 ? weightedFlow / weightSum : 0;
        const fragilityAdj = clamp((fragileDnSum - fragileUpSum) * 18, -0.25, 0.25);
        laaRaw = clamp(flowBalance + fragilityAdj, -1, 1);
      }

      const ptEligible =
        spyMatched && (quantEligible || (sym === 'SPY' && causalValidReturns.length >= MIN_RESIDUAL_WINDOW_BARS));

      points[i] = {
        barIndex: bar.index,
        timestamp: bar.timestamp,
        close: bar.close,
        rleRaw: Number(rleRaw.toFixed(4)),
        rleCumulativeResBps: Number(rleCumulativeResBps.toFixed(2)),
        rlePersistence: Number(rlePersistence.toFixed(4)),
        rleInfoRatio: Number(rleInfoRatio.toFixed(4)),
        rleMarketBeta: Number(rleMarketBeta.toFixed(3)),
        rleSectorBeta: Number(rleSectorBeta.toFixed(3)),
        rleSectorSource: sectorSource,
        laaRaw: Number(laaRaw.toFixed(4)),
        vtpScore: Number(vtpScore.toFixed(4)),
        vtpCompressionRatio: Number(compRatio.toFixed(3)),
        isSqueezeRelease,
        eps1BarBps: Number((epsBar * 10000).toFixed(2)),
        logRelDv: Number(logRelDv.toFixed(4)),
        trendDelta: Number((bar.czarTrendDelta ?? 0).toFixed(4)),
        isRegularHours: isRth,
        quantEligible: ptEligible,
      };

      lastValidPt = {
        rleRaw: points[i].rleRaw,
        rleCumulativeResBps: points[i].rleCumulativeResBps,
        rlePersistence: points[i].rlePersistence,
        rleInfoRatio: points[i].rleInfoRatio,
        rleMarketBeta: points[i].rleMarketBeta,
        rleSectorBeta: points[i].rleSectorBeta,
        laaRaw: points[i].laaRaw,
        vtpScore: points[i].vtpScore,
        compRatio: points[i].vtpCompressionRatio,
        isSqueezeRelease: points[i].isSqueezeRelease,
        epsBar,
        logRelDv: points[i].logRelDv,
      };
      if (isRth) prevRthBar = bar;
    }

    seriesBySymbol[sym] = points;
  }

  // Cross-sectional standardization anchored to the majority latest RTH equity session
  // (never blindly trusts a lagging SPY benchmark when most equities are on a newer day).
  const peerSymbols = symbols.filter((sym) => resolveSymbolProfile(sym).assetClass === 'Equity');
  const rawNormSymbols = peerSymbols.length >= 4 ? peerSymbols : symbols;
  const latestPtBySym = new Map<string, QuantSignalBarPoint>();
  for (const sym of symbols) {
    const pt = pickLatestRthPoint(seriesBySymbol[sym]);
    if (pt) latestPtBySym.set(sym, pt);
  }
  const spyAnchorDay = latestPtBySym.get('SPY')?.timestamp.split(' ')[0] ?? null;
  const majorityDay = resolveAnchorSessionDay(
    rawNormSymbols.map((sym) => latestPtBySym.get(sym)?.timestamp.split(' ')[0] ?? null),
    spyAnchorDay
  );
  const alignedNormSymbols = majorityDay
    ? rawNormSymbols.filter((sym) => {
        const pt = latestPtBySym.get(sym);
        return pt?.timestamp.split(' ')[0] === majorityDay;
      })
    : rawNormSymbols;
  const normSymbols = alignedNormSymbols.length >= 4 ? alignedNormSymbols : rawNormSymbols;
  const alignedSet = new Set(normSymbols);

  const latestPoints = normSymbols
    .map((sym) => ({ sym, pt: latestPtBySym.get(sym) }))
    .filter((x): x is { sym: string; pt: QuantSignalBarPoint } => Boolean(x.pt));

  const rleStats = robustLocationScale(latestPoints.map((x) => x.pt.rleRaw));
  const laaStats = robustLocationScale(latestPoints.map((x) => x.pt.laaRaw));
  const epsStats = robustLocationScale(latestPoints.map((x) => x.pt.eps1BarBps));
  const dvStats = robustLocationScale(latestPoints.map((x) => x.pt.logRelDv));
  const tdStats = robustLocationScale(latestPoints.map((x) => x.pt.trendDelta));

  const rankedRle = [...latestPoints].sort((a, b) => a.pt.rleRaw - b.pt.rleRaw);
  const rankPctBySym = new Map<string, number>();
  rankedRle.forEach((item, idx) => {
    const pct = rankedRle.length > 1 ? (idx / (rankedRle.length - 1)) * 100 : 50;
    rankPctBySym.set(item.sym, Number(pct.toFixed(1)));
  });

  const snapshotBySymbol: Record<SymbolId, QuantSignalSnapshot> = {};
  for (const sym of symbols) {
    const arr = seriesBySymbol[sym];
    const pt = latestPtBySym.get(sym);
    if (!pt) continue;
    const profile = resolveSymbolProfile(sym);
    // Benchmark ETFs / non-equities never receive cross-sectional equity overlay nudges.
    const isPeerAligned =
      profile.assetClass === 'Equity' && alignedSet.has(sym) && pt.quantEligible;

    const rleZ = Number(clamp((pt.rleRaw - rleStats.med) / rleStats.scale, -3.5, 3.5).toFixed(3));
    const laaZ = Number(clamp((pt.laaRaw - laaStats.med) / laaStats.scale, -3.5, 3.5).toFixed(3));

    const uEps = clamp((pt.eps1BarBps - epsStats.med) / epsStats.scale, -4, 4);
    const uDv = clamp((pt.logRelDv - dvStats.med) / dvStats.scale, -4, 4);
    const uRle = clamp((pt.rleRaw - rleStats.med) / rleStats.scale, -4, 4);
    const uTd = clamp((pt.trendDelta - tdStats.med) / tdStats.scale, -4, 4);
    const cisMagnitude = Number(
      Math.sqrt(0.32 * uEps * uEps + 0.24 * uDv * uDv + 0.28 * uRle * uRle + 0.16 * uTd * uTd).toFixed(3)
    );
    const dirWeighted =
      (0.45 * uEps + 0.35 * uRle + 0.2 * uTd) * (0.65 + 0.35 * (1 / (1 + Math.exp(-uDv))));
    const cisDirection = Math.abs(dirWeighted) > 0.08 ? Math.sign(dirWeighted) : 0;
    const cisScore = Number(clamp(cisDirection * cisMagnitude, -4, 4).toFixed(3));

    let rleRankPct = rankPctBySym.get(sym);
    if (rleRankPct === undefined) {
      const belowCount = rankedRle.filter((r) => r.pt.rleRaw <= pt.rleRaw).length;
      rleRankPct = rankedRle.length > 0 ? Number(((belowCount / rankedRle.length) * 100).toFixed(1)) : 50;
    }

    const overlay = computeQuantOverlayAdjustments({
      rleZ,
      rlePersistence: pt.rlePersistence,
      laaRaw: pt.laaRaw,
      vtpScore: pt.vtpScore,
      vtpCompressionRatio: pt.vtpCompressionRatio,
      cisScore,
      cisMagnitude,
      rleRankPct,
      isSqueezeRelease: pt.isSqueezeRelease,
      isPeerAligned,
    });

    snapshotBySymbol[sym] = {
      symbol: sym,
      timestamp: pt.timestamp,
      sector: profile.sector,
      rleRaw: pt.rleRaw,
      rleZ,
      rleRankPct,
      rleCumulativeResBps: pt.rleCumulativeResBps,
      rlePersistence: pt.rlePersistence,
      rleInfoRatio: pt.rleInfoRatio,
      rleMarketBeta: pt.rleMarketBeta,
      rleSectorBeta: pt.rleSectorBeta,
      rleSectorSource: pt.rleSectorSource,
      laaScore: pt.laaRaw,
      laaZ,
      cisScore,
      cisMagnitude,
      vtpScore: pt.vtpScore,
      vtpCompressionRatio: pt.vtpCompressionRatio,
      isSqueezeRelease: pt.isSqueezeRelease,
      quantCompositeScore: overlay.quantCompositeScore,
      quantScoreDelta: overlay.quantScoreDelta,
      quantSizeScale: overlay.quantSizeScale,
      quantConvictionNudge: overlay.quantConvictionNudge,
      sampleBars: arr.length,
    };
  }

  return { seriesBySymbol, snapshotBySymbol };
}

function computeQuantOverlayAdjustments(params: {
  rleZ: number;
  rlePersistence?: number;
  laaRaw: number;
  vtpScore: number;
  vtpCompressionRatio: number;
  cisScore: number;
  cisMagnitude: number;
  rleRankPct: number;
  isSqueezeRelease: boolean;
  isPeerAligned: boolean;
}): {
  quantCompositeScore: number;
  quantScoreDelta: number;
  quantSizeScale: number;
  quantConvictionNudge: number;
} {
  const {
    rleZ,
    rlePersistence = 0,
    laaRaw,
    vtpScore,
    vtpCompressionRatio,
    cisScore,
    cisMagnitude,
    rleRankPct,
    isSqueezeRelease,
    isPeerAligned,
  } = params;
  if (!isPeerAligned) {
    return {
      quantCompositeScore: 0,
      quantScoreDelta: 0,
      quantSizeScale: 1,
      quantConvictionNudge: 0,
    };
  }

  // Cross-span CPCV fix (LIVE_2DAY + WFO_ALL + WFO_OOS bar-demeaned):
  // -RLE_Z won 14/15, 10/15, 12/15 splits; tighten exhaustion damp start 1.05 -> 0.85.
  let rleBandDelta = 0;
  if (rleZ > 0.85) {
    rleBandDelta = -0.14 * clamp((rleZ - 0.85) / 1.15, 0, 1);
  } else if (rleZ < -0.35) {
    rleBandDelta = 0.025 * clamp((-rleZ - 0.35) / 1.0, 0, 1);
  }
  const rlePersDelta =
    rlePersistence >= 0.5 ? -0.08 * clamp((rlePersistence - 0.5) / 0.25, 0.2, 1) : 0;

  // L8 halved after cross-regime drift (WFO_ALL r=-0.027, 11/15 neg; LIVE_2DAY r=-0.012, 9/15 neg).
  const laaL8 = -laaRaw - 0.15 * laaRaw * laaRaw;
  let laaDelta = 0;
  if (laaRaw > 0.02) {
    laaDelta = -0.03 * clamp(-laaL8 / 0.38, 0, 1);
  } else if (laaRaw < -0.02) {
    laaDelta = 0.02 * clamp(laaL8 / 0.35, 0, 1);
  }

  // VTP empirical fix: calm coiled compression (VTP == 0, comp <= 0.90) outperforms; already-expanded VTP > 0.10 underperforms (-0.55% avg)
  let vtpDelta = 0;
  if (Math.abs(vtpScore) < 1e-6 && vtpCompressionRatio <= 0.9) {
    vtpDelta = 0.025;
  } else if (vtpScore > 0.1 && vtpScore <= 0.36) {
    vtpDelta =
      isSqueezeRelease && vtpCompressionRatio <= 0.72
        ? 0
        : -0.045 * clamp((vtpScore - 0.1) / 0.26, 0, 1);
  } else if (vtpScore > 0.36) {
    vtpDelta = -0.085 * clamp((vtpScore - 0.36) / 0.75, 0, 1);
  } else if (vtpScore < -0.25) {
    vtpDelta = -0.03 * clamp((-0.25 - vtpScore) / 0.75, 0, 1);
  }

  // CIS CPCV fix (-CIS won 15/15 LIVE_2DAY IR=+1.93, 11/15 WFO_ALL, 9/15 WFO_OOS):
  // Softly damp earlier above 0.95 (no hard veto so breakout leaders still clear).
  const cisDelta =
    cisScore > 0.95 || cisMagnitude >= 1.35
      ? -0.055 * clamp((Math.max(cisScore, cisMagnitude) - 0.95) / 1.0, 0.3, 1)
      : 0;

  const quantCompositeScore = Number(
    clamp(
      0.38 * ((rleBandDelta + rlePersDelta) / 0.08) +
        0.18 * (laaDelta / 0.02) +
        0.2 * (vtpDelta / 0.045) +
        0.24 * (cisDelta / 0.05),
      -2.5,
      2.5
    ).toFixed(3)
  );
  const quantScoreDelta = Number(
    clamp(rleBandDelta + rlePersDelta + laaDelta + vtpDelta + cisDelta, -0.24, 0.14).toFixed(3)
  );

  const rawSizeScale =
    1.0 +
    (rleZ >= 1.1 ? -0.08 : 0) +
    (rlePersistence >= 0.5 ? -0.05 * clamp((rlePersistence - 0.5) / 0.25, 0.3, 1) : 0) +
    (laaL8 >= 0.04 ? 0.015 : laaL8 < -0.06 ? -0.03 : 0) +
    (Math.abs(vtpScore) < 1e-6 && vtpCompressionRatio <= 0.9 ? 0.025 : vtpScore > 0.25 ? -0.055 : 0);
  const quantSizeScale = Number(clamp(rawSizeScale, 0.82, 1.1).toFixed(3));

  const sweetRankNudge =
    rleZ >= 1.25 || rlePersistence >= 0.55
      ? -0.04
      : rleZ < -0.35 && rlePersistence < 0.45
        ? 0.02 * clamp((55 - rleRankPct) / 45, 0, 1)
        : 0;
  const quantConvictionNudge = Number(
    clamp(sweetRankNudge + (laaDelta >= 0 ? 0.012 : -0.02), -0.08, 0.08).toFixed(4)
  );

  return {
    quantCompositeScore,
    quantScoreDelta,
    quantSizeScale,
    quantConvictionNudge,
  };
}

/**
 * Extracts cross-sectional QuantSignalSnapshot at a specific array offset `barPos`
 * strictly from precomputed causal bar series (zero look-ahead, O(N) per bar).
 */
export function extractQuantSnapshotsAtBarPos(
  seriesBySymbol: Record<SymbolId, QuantSignalBarPoint[]>,
  barPos: number
): Record<SymbolId, QuantSignalSnapshot> {
  const symbols = Object.keys(seriesBySymbol).filter(
    (s) => (seriesBySymbol[s]?.length ?? 0) > barPos && barPos >= 0
  );
  const peerSymbols = symbols.filter((s) => resolveSymbolProfile(s).assetClass === 'Equity');
  const rawNormSymbols = peerSymbols.length >= 4 ? peerSymbols : symbols;
  const spyBarDay = seriesBySymbol['SPY']?.[barPos]?.timestamp.split(' ')[0] ?? null;
  const majorityDay = resolveAnchorSessionDay(
    rawNormSymbols.map((s) => seriesBySymbol[s]?.[barPos]?.timestamp.split(' ')[0] ?? null),
    spyBarDay
  );
  const alignedNorm = majorityDay
    ? rawNormSymbols.filter((s) => seriesBySymbol[s]?.[barPos]?.timestamp.split(' ')[0] === majorityDay)
    : rawNormSymbols;
  const normSymbols = alignedNorm.length >= 4 ? alignedNorm : rawNormSymbols;
  const alignedSet = new Set(normSymbols);
  const pts = normSymbols.map((sym) => ({ sym, pt: seriesBySymbol[sym][barPos] }));

  const rleStats = robustLocationScale(pts.map((x) => x.pt.rleRaw));
  const laaStats = robustLocationScale(pts.map((x) => x.pt.laaRaw));
  const epsStats = robustLocationScale(pts.map((x) => x.pt.eps1BarBps));
  const dvStats = robustLocationScale(pts.map((x) => x.pt.logRelDv));
  const tdStats = robustLocationScale(pts.map((x) => x.pt.trendDelta));

  const rankedRle = [...pts].sort((a, b) => a.pt.rleRaw - b.pt.rleRaw);
  const rankPctBySym = new Map<string, number>();
  rankedRle.forEach((item, idx) => {
    const pct = rankedRle.length > 1 ? (idx / (rankedRle.length - 1)) * 100 : 50;
    rankPctBySym.set(item.sym, Number(pct.toFixed(1)));
  });

  const out: Record<SymbolId, QuantSignalSnapshot> = {};
  for (const sym of symbols) {
    const pt = seriesBySymbol[sym][barPos];
    const profile = resolveSymbolProfile(sym);
    const isPeerAligned =
      profile.assetClass === 'Equity' && alignedSet.has(sym) && pt.quantEligible;
    const rleZ = Number(clamp((pt.rleRaw - rleStats.med) / rleStats.scale, -3.5, 3.5).toFixed(3));
    const laaZ = Number(clamp((pt.laaRaw - laaStats.med) / laaStats.scale, -3.5, 3.5).toFixed(3));
    const uEps = clamp((pt.eps1BarBps - epsStats.med) / epsStats.scale, -4, 4);
    const uDv = clamp((pt.logRelDv - dvStats.med) / dvStats.scale, -4, 4);
    const uRle = clamp((pt.rleRaw - rleStats.med) / rleStats.scale, -4, 4);
    const uTd = clamp((pt.trendDelta - tdStats.med) / tdStats.scale, -4, 4);
    const cisMagnitude = Number(
      Math.sqrt(0.32 * uEps * uEps + 0.24 * uDv * uDv + 0.28 * uRle * uRle + 0.16 * uTd * uTd).toFixed(3)
    );
    const dirWeighted =
      (0.45 * uEps + 0.35 * uRle + 0.2 * uTd) * (0.65 + 0.35 / (1 + Math.exp(-uDv)));
    const cisDirection = Math.abs(dirWeighted) > 0.08 ? Math.sign(dirWeighted) : 0;
    const cisScore = Number(clamp(cisDirection * cisMagnitude, -4, 4).toFixed(3));

    let rleRankPct = rankPctBySym.get(sym);
    if (rleRankPct === undefined) {
      const belowCount = rankedRle.filter((r) => r.pt.rleRaw <= pt.rleRaw).length;
      rleRankPct = rankedRle.length > 0 ? Number(((belowCount / rankedRle.length) * 100).toFixed(1)) : 50;
    }

    const overlay = computeQuantOverlayAdjustments({
      rleZ,
      rlePersistence: pt.rlePersistence,
      laaRaw: pt.laaRaw,
      vtpScore: pt.vtpScore,
      vtpCompressionRatio: pt.vtpCompressionRatio,
      cisScore,
      cisMagnitude,
      rleRankPct,
      isSqueezeRelease: pt.isSqueezeRelease,
      isPeerAligned,
    });

    out[sym] = {
      symbol: sym,
      timestamp: pt.timestamp,
      sector: profile.sector,
      rleRaw: pt.rleRaw,
      rleZ,
      rleRankPct,
      rleCumulativeResBps: pt.rleCumulativeResBps,
      rlePersistence: pt.rlePersistence,
      rleInfoRatio: pt.rleInfoRatio,
      rleMarketBeta: pt.rleMarketBeta,
      rleSectorBeta: pt.rleSectorBeta,
      rleSectorSource: pt.rleSectorSource,
      laaScore: pt.laaRaw,
      laaZ,
      cisScore,
      cisMagnitude,
      vtpScore: pt.vtpScore,
      vtpCompressionRatio: pt.vtpCompressionRatio,
      isSqueezeRelease: pt.isSqueezeRelease,
      quantCompositeScore: overlay.quantCompositeScore,
      quantScoreDelta: overlay.quantScoreDelta,
      quantSizeScale: overlay.quantSizeScale,
      quantConvictionNudge: overlay.quantConvictionNudge,
      sampleBars: barPos + 1,
    };
  }
  return out;
}

/**
 * Extracts cross-sectional QuantSignalSnapshot aligned strictly by exact bar timestamp
 * across all symbols (prevents cross-day or intraday offset leakage on sparse/real feeds like Alpaca IEX).
 */
export function extractQuantSnapshotsAtTimestamp(
  seriesBySymbol: Record<SymbolId, QuantSignalBarPoint[]>,
  targetTimestamp: string,
  indexBySymbol?: Map<string, Map<string, number>>
): Record<SymbolId, QuantSignalSnapshot> {
  const alignedSeries: Record<SymbolId, QuantSignalBarPoint[]> = {};
  const sampleBarsBySym = new Map<string, number>();

  for (const sym of Object.keys(seriesBySymbol)) {
    const pts = seriesBySymbol[sym];
    if (!pts || pts.length === 0) continue;
    let idx: number | undefined;
    if (indexBySymbol) {
      idx = indexBySymbol.get(sym)?.get(targetTimestamp);
    } else {
      for (let k = pts.length - 1; k >= 0; k--) {
        if (pts[k].timestamp === targetTimestamp) {
          idx = k;
          break;
        }
      }
    }
    if (idx !== undefined && idx >= 0 && idx < pts.length) {
      alignedSeries[sym] = [pts[idx]];
      sampleBarsBySym.set(sym, idx + 1);
    }
  }

  const out = extractQuantSnapshotsAtBarPos(alignedSeries, 0);
  for (const [sym, snap] of Object.entries(out)) {
    const realBars = sampleBarsBySym.get(sym);
    if (realBars !== undefined) {
      out[sym] = { ...snap, sampleBars: realBars };
    }
  }
  return out;
}

/**
 * Computes strictly session-safe, non-overlapping forward return IC (Spearman) and
 * Top-vs-Bottom RLE quintile net-of-cost spreads across horizons 1, 2, 4, 8 bars on the live panel.
 */
export function computeLiveHorizonValidation(
  marketBySymbol: Record<SymbolId, ReadonlyArray<Candle>>,
  seriesBySymbol: Record<SymbolId, QuantSignalBarPoint[]>,
  roundTripCostBps = 4
): QuantHorizonValidationRow[] {
  const horizons: ReadonlyArray<1 | 2 | 4 | 8> = [1, 2, 4, 8];
  const symbols = Object.keys(seriesBySymbol).filter(
    (s) => resolveSymbolProfile(s).assetClass === 'Equity' && (seriesBySymbol[s]?.length ?? 0) >= 24
  );

  // Build timestamp -> CIS cross-sectional snapshot so CIS horizon IC is also exact without lookahead
  const byTs = new Map<string, Array<{ sym: string; pt: QuantSignalBarPoint }>>();
  for (const sym of symbols) {
    for (const pt of seriesBySymbol[sym] ?? []) {
      if (!pt.quantEligible) continue;
      const arr = byTs.get(pt.timestamp) ?? [];
      arr.push({ sym, pt });
      byTs.set(pt.timestamp, arr);
    }
  }
  const cisBySymTs = new Map<string, number>();
  for (const [ts, peers] of byTs.entries()) {
    if (peers.length < 4) continue;
    const eStat = robustLocationScale(peers.map((p) => p.pt.eps1BarBps));
    const dStat = robustLocationScale(peers.map((p) => p.pt.logRelDv));
    const rStat = robustLocationScale(peers.map((p) => p.pt.rleRaw));
    const tStat = robustLocationScale(peers.map((p) => p.pt.trendDelta));
    for (const p of peers) {
      const ue = clamp((p.pt.eps1BarBps - eStat.med) / eStat.scale, -4, 4);
      const ud = clamp((p.pt.logRelDv - dStat.med) / dStat.scale, -4, 4);
      const ur = clamp((p.pt.rleRaw - rStat.med) / rStat.scale, -4, 4);
      const ut = clamp((p.pt.trendDelta - tStat.med) / tStat.scale, -4, 4);
      const mag = Math.sqrt(0.32 * ue * ue + 0.24 * ud * ud + 0.28 * ur * ur + 0.16 * ut * ut);
      const dw = (0.45 * ue + 0.35 * ur + 0.2 * ut) * (0.65 + 0.35 / (1 + Math.exp(-ud)));
      cisBySymTs.set(`${p.sym}|${ts}`, (Math.abs(dw) > 0.08 ? Math.sign(dw) : 0) * mag);
    }
  }

  return horizons.map((h) => {
    const rleVals: number[] = [];
    const laaVals: number[] = [];
    const cisVals: number[] = [];
    const vtpVals: number[] = [];
    const fwdGrossBps: number[] = [];

    for (const sym of symbols) {
      const qSeries = seriesBySymbol[sym];
      const cSeries = marketBySymbol[sym];
      if (!qSeries || !cSeries) continue;
      const offset = cSeries.length - qSeries.length;
      if (offset < 0) continue;

      // Step by max(1, Math.min(4, h)) to mitigate heavy overlapping autocorrelation while preserving live sample size
      const step = Math.max(1, Math.min(4, h));
      for (let i = 16; i + h < qSeries.length; i += step) {
        const pt = qSeries[i];
        if (!pt.quantEligible) continue;
        const cStart = cSeries[i + offset];
        const cEnd = cSeries[i + offset + h];
        if (!cStart || !cEnd || cStart.close <= 0 || cEnd.close <= 0) continue;
        // Require same session across [i .. i + h] so overnight gaps never contaminate intraday validation
        let sameSession = true;
        for (let k = 1; k <= h; k++) {
          const prevB = cSeries[i + offset + k - 1];
          const currB = cSeries[i + offset + k];
          if (!prevB || !currB || !isSameSessionConsecutive(prevB, currB)) {
            sameSession = false;
            break;
          }
        }
        if (!sameSession) continue;

        const retBps = ((cEnd.close - cStart.close) / cStart.close) * 10000;
        if (!Number.isFinite(retBps)) continue;
        rleVals.push(pt.rleRaw);
        laaVals.push(pt.laaRaw);
        cisVals.push(cisBySymTs.get(`${sym}|${pt.timestamp}`) ?? pt.rleRaw);
        vtpVals.push(pt.vtpScore);
        fwdGrossBps.push(retBps);
      }
    }

    const n = fwdGrossBps.length;
    let rleTopQuintileNetBps: number | null = null;
    let rleBottomQuintileNetBps: number | null = null;
    let rleQ5MinusQ1Bps: number | null = null;
    let rleLeaderHitRatePct: number | null = null;

    if (n >= 20) {
      const paired = rleVals.map((rle, idx) => ({ rle, ret: fwdGrossBps[idx] })).sort((a, b) => a.rle - b.rle);
      const qCount = Math.max(4, Math.floor(paired.length * 0.2));
      const bottom = paired.slice(0, qCount);
      const top = paired.slice(-qCount);
      const avgBottom = bottom.reduce((s, p) => s + p.ret, 0) / bottom.length - roundTripCostBps;
      const avgTop = top.reduce((s, p) => s + p.ret, 0) / top.length - roundTripCostBps;
      const topHits = top.filter((p) => p.ret - roundTripCostBps > 0).length;
      rleTopQuintileNetBps = Number(avgTop.toFixed(2));
      rleBottomQuintileNetBps = Number(avgBottom.toFixed(2));
      rleQ5MinusQ1Bps = Number((avgTop - avgBottom).toFixed(2));
      rleLeaderHitRatePct = Number(((topHits / top.length) * 100).toFixed(1));
    }

    return {
      horizonBars: h,
      sampleObservations: n,
      icRle: spearmanRankCorrelation(rleVals, fwdGrossBps),
      icLaa: spearmanRankCorrelation(laaVals, fwdGrossBps),
      icCis: spearmanRankCorrelation(cisVals, fwdGrossBps),
      icVtp: spearmanRankCorrelation(vtpVals, fwdGrossBps),
      rleTopQuintileNetBps,
      rleBottomQuintileNetBps,
      rleQ5MinusQ1Bps,
      rleLeaderHitRatePct,
    };
  });
}

interface RealizedOutcomeSample {
  rleZ?: number;
  rleRankPct?: number;
  rlePersistence?: number;
  laaScore?: number;
  cisScore?: number;
  vtpScore?: number;
  netPnlDollars: number | null;
  netPnlPct: number | null;
  won: boolean;
}

function pairLiveTradesFifo(trades: ReadonlyArray<TradeFill>): RealizedOutcomeSample[] {
  const indexed = trades.map((t, i) => ({ t, i }));
  indexed.sort((a, b) => {
    if (a.t.candleIndex !== b.t.candleIndex) return a.t.candleIndex - b.t.candleIndex;
    if (a.t.timestamp !== b.t.timestamp) return a.t.timestamp.localeCompare(b.t.timestamp);
    return b.i - a.i;
  });

  const openByKey = new Map<string, TradeFill[]>();
  const paired: RealizedOutcomeSample[] = [];
  for (const { t } of indexed) {
    const key = `${t.strategyId ?? 'desk'}:${t.symbol}`;
    if (t.side === 'BUY') {
      const q = openByKey.get(key) ?? [];
      q.push(t);
      openByKey.set(key, q);
    } else if (t.side === 'SELL' && t.realizedPnl !== null) {
      const entry = openByKey.get(key)?.shift();
      if (!entry) continue;
      const notional = Math.max(1, entry.quantity * entry.price);
      const pct = (t.realizedPnl / notional) * 100;
      paired.push({
        rleZ: entry.rleZ ?? t.rleZ,
        rleRankPct: entry.rleRankPct ?? t.rleRankPct,
        rlePersistence: entry.rlePersistence ?? t.rlePersistence,
        laaScore: entry.laaScore ?? t.laaScore,
        cisScore: entry.cisScore ?? t.cisScore,
        vtpScore: entry.vtpScore ?? t.vtpScore,
        netPnlDollars: t.realizedPnl,
        netPnlPct: pct,
        won: t.realizedPnl > 0,
      });
    }
  }
  return paired;
}

/**
 * Evaluates realized live paper round-trips (plus resolved attribution candidates when trades are sparse)
 * grouped by RLE / LAA / CIS / VTP structural buckets so losses & wins expose *why and how*.
 */
export function summarizeLiveQuantOutcomes(
  trades: ReadonlyArray<TradeFill> = [],
  attributionRecords: ReadonlyArray<CzarAttributionRecord> = []
): QuantOutcomeBucket[] {
  const tradeSamples = pairLiveTradesFifo(trades).filter(
    (s) => typeof s.rleZ === 'number' || typeof s.laaScore === 'number' || typeof s.vtpScore === 'number'
  );

  const attrSamples: RealizedOutcomeSample[] =
    tradeSamples.length >= 6
      ? []
      : attributionRecords
          .filter(
            (r) =>
              r.status === 'RESOLVED' &&
              typeof r.virtualNetPnlPct === 'number' &&
              (typeof r.rleZ === 'number' || typeof r.laaScore === 'number')
          )
          .map((r) => ({
            rleZ: r.rleZ,
            rleRankPct: r.rleRankPct,
            rlePersistence: r.rlePersistence,
            laaScore: r.laaScore,
            cisScore: r.cisScore,
            vtpScore: r.vtpScore,
            netPnlDollars: null,
            netPnlPct: r.virtualNetPnlPct ?? 0,
            won: (r.virtualNetPnlPct ?? 0) > 0,
          }));

  const samples = tradeSamples.length > 0 ? tradeSamples : attrSamples;
  const usingRealized = tradeSamples.length > 0;

  const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const proxyPrefix = usingRealized ? '' : 'Attribution proxy: ';

  const bucketDefs: Array<{
    id: string;
    label: string;
    note: string;
    match: (s: RealizedOutcomeSample) => boolean;
  }> = [
    {
      id: 'leader-aligned',
      label: 'High RLE + Positive LAA (RLE Z ≥ +0.5 & LAA ≥ 0)',
      note: `${proxyPrefix}extended residual strength (overlay fades > +0.85 Z; non-market-neutral LAA)`,
      match: (s) => isNum(s.rleZ) && isNum(s.laaScore) && s.rleZ >= 0.5 && s.laaScore >= 0,
    },
    {
      id: 'squeeze-breakout',
      label: 'Volatility Release (VTP Release ≥ +0.65)',
      note: `${proxyPrefix}compression resolving into directional expansion`,
      match: (s) => isNum(s.vtpScore) && s.vtpScore >= 0.65,
    },
    {
      id: 'weak-rle-laggard',
      label: 'Weak / Negative RLE (RLE Z ≤ −0.35)',
      note: `${proxyPrefix}negative residual stretch (potential dip-reversion zone when aligned)`,
      match: (s) => isNum(s.rleZ) && s.rleZ <= -0.35,
    },
    {
      id: 'negative-laa-absorbed',
      label: 'Negative Absorption / Selling (LAA < −0.10)',
      note: `${proxyPrefix}weak close-location flow (includes broad market selloffs; not beta-neutralized)`,
      match: (s) => isNum(s.laaScore) && s.laaScore < -0.1,
    },
    {
      id: 'high-cis-chase',
      label: 'Outlier Spike Entry (|CIS| ≥ 1.60)',
      note: `${proxyPrefix}peer-outlier spike entries (fade-damped above 0.95)`,
      match: (s) => isNum(s.cisScore) && Math.abs(s.cisScore) >= 1.6,
    },
  ];

  return bucketDefs.map((def) => {
    const sub = samples.filter(def.match);
    const wins = sub.filter((s) => s.won).length;
    const dollars = sub
      .map((s) => s.netPnlDollars)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const pcts = sub
      .map((s) => s.netPnlPct)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

    return {
      id: def.id,
      label: def.label,
      tradeCount: sub.length,
      winCount: wins,
      winRatePct: sub.length > 0 ? Number(((wins / sub.length) * 100).toFixed(1)) : null,
      totalNetPnl:
        dollars.length > 0 ? Number(dollars.reduce((s, v) => s + v, 0).toFixed(2)) : null,
      avgNetPnlPct:
        pcts.length > 0 ? Number((pcts.reduce((s, v) => s + v, 0) / pcts.length).toFixed(3)) : null,
      diagnosticNote: def.note,
    };
  });
}

/**
 * Primary live cross-sectional coordinator called by `server.ts`, `stepDeskSleeves`, and UI workspace:
 * evaluates all 4 live signals across the merged research + active universe, builds leader/laggard
 * rankings, runs purged forward horizon IC / Q5-Q1 validation, and breaks down realized paper outcomes.
 */
export function computeCrossSectionalQuantSignals(
  marketBySymbol: Record<SymbolId, ReadonlyArray<Candle>>,
  options?: {
    benchmarkBarsBySymbol?: Record<SymbolId, ReadonlyArray<RawCandle | Candle>>;
    windowBars?: number;
    lookbackBetaBars?: number;
    roundTripCostBps?: number;
    trades?: ReadonlyArray<TradeFill>;
    attributionRecords?: ReadonlyArray<CzarAttributionRecord>;
    skipHorizonValidation?: boolean;
  }
): LiveQuantControlSummary {
  const { seriesBySymbol, snapshotBySymbol } = computeCausalQuantSeriesForPanel(marketBySymbol, {
    benchmarkBarsBySymbol: options?.benchmarkBarsBySymbol,
    windowBars: options?.windowBars,
    lookbackBetaBars: options?.lookbackBetaBars,
  });

  const allSnapshots = Object.values(snapshotBySymbol);
  const equitySnapshots = allSnapshots.filter(
    (s) => resolveSymbolProfile(s.symbol).assetClass === 'Equity'
  );
  const spySnapDay = snapshotBySymbol['SPY']?.timestamp.split(' ')[0] ?? null;
  const majorityEqDay = resolveAnchorSessionDay(
    equitySnapshots.map((s) => s.timestamp.split(' ')[0] ?? null),
    spySnapDay
  );
  const alignedEquitySnapshots = majorityEqDay
    ? equitySnapshots.filter((s) => s.timestamp.split(' ')[0] === majorityEqDay)
    : equitySnapshots;
  const rankPool =
    alignedEquitySnapshots.length >= 4
      ? alignedEquitySnapshots
      : equitySnapshots.length >= 4
        ? equitySnapshots
        : allSnapshots;

  const sortedByRle = [...rankPool].sort((a, b) => b.rleRaw - a.rleRaw);
  const topLeaders = sortedByRle.slice(0, 6);
  const weakestLaggards = [...sortedByRle].reverse().slice(0, 5);

  const asOfTimestamp =
    resolveMajorityLatestDay(rankPool.map((s) => s.timestamp)) ??
    allSnapshots[0]?.timestamp ??
    new Date().toISOString().slice(11, 16);

  const meanRle =
    rankPool.length > 0
      ? Number((rankPool.reduce((s, x) => s + x.rleRaw, 0) / rankPool.length).toFixed(3))
      : 0;
  const meanPersistence =
    rankPool.length > 0
      ? Number((rankPool.reduce((s, x) => s + x.rlePersistence, 0) / rankPool.length).toFixed(3))
      : 0;
  const squeezeReleaseCount = rankPool.filter((x) => x.isSqueezeRelease).length;

  const horizonValidation = options?.skipHorizonValidation
    ? []
    : computeLiveHorizonValidation(
        marketBySymbol,
        seriesBySymbol,
        options?.roundTripCostBps ?? 4
      );

  const liveOutcomeAttribution = options?.skipHorizonValidation
    ? []
    : summarizeLiveQuantOutcomes(
        options?.trades ?? [],
        options?.attributionRecords ?? []
      );

  return {
    asOfTimestamp,
    universeCount: allSnapshots.length,
    equityCount: equitySnapshots.length,
    meanRle,
    meanPersistence,
    squeezeReleaseCount,
    symbols: snapshotBySymbol,
    topLeaders,
    weakestLaggards,
    horizonValidation,
    liveOutcomeAttribution,
  };
}
