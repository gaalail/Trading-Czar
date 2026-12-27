import { resolveSymbolProfile } from '../data/marketData';
import type {
  Candle,
  CfCrossSectionalDecomposition,
  CfQuadrantHorizonStats,
  RawCandle,
  SymbolId,
} from '../types';
import { enrichMarketIntelligence } from './indicators';

export interface CfDecompositionOptions {
  lookbackBars?: number;
  minObservations?: number;
  equityOnly?: boolean;
  eligibleSymbols?: ReadonlyArray<SymbolId>;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function extractSessionKey(ts: string): string {
  const spaceIdx = ts.indexOf(' ');
  return spaceIdx > 0 ? ts.slice(0, spaceIdx) : ts.slice(0, 10);
}

function computeMean(values: ReadonlyArray<number>): number | null {
  let sum = 0;
  let count = 0;
  for (const v of values) {
    if (Number.isFinite(v)) {
      sum += v;
      count += 1;
    }
  }
  return count > 0 ? sum / count : null;
}

function computeMedian(values: ReadonlyArray<number>): number | null {
  const clean = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 === 1 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

function computeSpearman(x: ReadonlyArray<number>, y: ReadonlyArray<number>): number | null {
  const n = Math.min(x.length, y.length);
  if (n < 12) return null;
  const rank = (arr: ReadonlyArray<number>) => {
    const idx = arr.slice(0, n).map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
    const r = new Array<number>(n);
    for (let i = 0; i < n; i++) r[idx[i].i] = i + 1;
    return r;
  };
  const rx = rank(x);
  const ry = rank(y);
  const meanR = (n + 1) / 2;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const ax = rx[i] - meanR;
    const ay = ry[i] - meanR;
    num += ax * ay;
    dx += ax * ax;
    dy += ay * ay;
  }
  if (dx <= 1e-12 || dy <= 1e-12) return 0;
  return Number((num / Math.sqrt(dx * dy)).toFixed(3));
}

function inferBarIntervalLabel(epochs: ReadonlyArray<number | undefined>, timestamps: ReadonlyArray<string>): string {
  const diffsMin: number[] = [];
  for (let i = 1; i < timestamps.length; i++) {
    if (extractSessionKey(timestamps[i]) !== extractSessionKey(timestamps[i - 1])) continue;
    const prev = epochs[i - 1];
    const curr = epochs[i];
    if (prev !== undefined && curr !== undefined && curr > prev) {
      const dm = (curr - prev) / 60_000;
      if (dm >= 1 && dm <= 240) diffsMin.push(dm);
    }
  }
  const med = computeMedian(diffsMin);
  if (med === null) return 'bar';
  if (med <= 2) return '1m';
  if (med <= 7) return '5m';
  if (med <= 20) return '15m';
  if (med <= 40) return '30m';
  if (med <= 90) return '1h';
  return '1d';
}

interface CfCovFit {
  mu: number[];
  v1Cov: number[];
  topCovModeShare: number;
  topCorrModeShare: number;
  evecsCov: number[][];
  evalsCovRaw: number[];
  evalsCovLwMu: number[];
  evalsCovLwId: number[];
  deltaMu: number;
  deltaId: number;
  meanVar: number;
  condRaw: number;
  condLwMu: number;
}

/**
 * Fits the historical CF2 covariance matrix Sigma_c = Cov(c) and correlation matrix R_c
 * strictly causally, shrinking Sigma_c by default toward the scale-matched identity target
 * mu*I_N (where mu = tr(Sigma_c)/N) using the exact analytical Ledoit-Wolf (2004) intensity:
 *   Sigma_hat = (1 - delta) * Sigma_c + delta * mu * I_N
 * Also tracks the historical canonical identity target I_N separately for comparison.
 */
function fitCfCovariance(
  cf2Matrix: ReadonlyArray<ReadonlyArray<number>>,
  windowIndices: ReadonlyArray<number>,
  eigenSolver: (m: ReadonlyArray<ReadonlyArray<number>>) => {
    eigenvalues: number[];
    eigenvectors: number[][];
  }
): CfCovFit {
  const N = cf2Matrix.length;
  const W = windowIndices.length;

  // Compute finite-only per-symbol mean mu_c and center finite entries; missing entries
  // map to c̃ = 0 (mean-imputed) so they do not inject -mu_c bias and S = XX^T/(W-1) stays PSD.
  const mu = new Array<number>(N).fill(0);
  const X: number[][] = Array.from({ length: N }, () => new Array<number>(W).fill(0));
  const vars = new Array<number>(N).fill(0);
  for (let i = 0; i < N; i++) {
    let sum = 0;
    let count = 0;
    for (let k = 0; k < W; k++) {
      const v = cf2Matrix[i][windowIndices[k]];
      if (Number.isFinite(v)) {
        sum += v;
        count += 1;
      }
    }
    const mean = count > 0 ? sum / count : 0;
    mu[i] = mean;
    let ss = 0;
    for (let k = 0; k < W; k++) {
      const v = cf2Matrix[i][windowIndices[k]];
      const d = Number.isFinite(v) ? v - mean : 0;
      X[i][k] = d;
      ss += d * d;
    }
    vars[i] = ss / Math.max(1, W - 1);
  }
  const stds = vars.map((v) => Math.sqrt(Math.max(1e-8, v)));
  const meanVar = vars.reduce((s, v) => s + v, 0) / Math.max(1, N);

  const S: number[][] = Array.from({ length: N }, () => new Array<number>(N).fill(0));
  const Rc: number[][] = Array.from({ length: N }, () => new Array<number>(N).fill(0));
  for (let i = 0; i < N; i++) {
    S[i][i] = vars[i];
    Rc[i][i] = 1;
    for (let j = i + 1; j < N; j++) {
      let sum = 0;
      for (let k = 0; k < W; k++) sum += X[i][k] * X[j][k];
      const cov = sum / Math.max(1, W - 1);
      const corr = clamp(cov / (stds[i] * stds[j]), -0.999, 0.999);
      S[i][j] = cov;
      S[j][i] = cov;
      Rc[i][j] = corr;
      Rc[j][i] = corr;
    }
  }

  // Exact analytical Ledoit-Wolf (2004) intensity toward mu*I_N (default) and I_N (comparator)
  let bBarSq = 0;
  let dSqMu = 0;
  let dSqId = 0;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const sij = S[i][j];
      const tMu = i === j ? meanVar : 0;
      const tId = i === j ? 1 : 0;
      dSqMu += (sij - tMu) * (sij - tMu);
      dSqId += (sij - tId) * (sij - tId);
      let v = 0;
      for (let k = 0; k < W; k++) {
        const diff = X[i][k] * X[j][k] - sij;
        v += diff * diff;
      }
      bBarSq += v / (W * W);
    }
  }
  const deltaMu = dSqMu > 1e-12 ? clamp(Math.min(bBarSq, dSqMu) / dSqMu, 0, 1) : 1;
  const deltaId = dSqId > 1e-12 ? clamp(Math.min(bBarSq, dSqId) / dSqId, 0, 1) : 1;

  // Reference leading correlation mode share λ₁(R_c) / N (informational comparator only)
  const eigRc = eigenSolver(Rc);
  const topCorrModeShare = Math.max(0, eigRc.eigenvalues[0] ?? 0) / Math.max(1, N);

  // Eigendecomposition of centered Sigma_c — used consistently for A, B, and M²_LW (Cov(c̃) + μI).
  // Exact eigenvalues under scaled-identity shrinkage are (1 - delta)*lambda + delta*mu.
  const eigCov = eigenSolver(S);
  const v1Cov = (eigCov.eigenvectors[0] ?? new Array<number>(N).fill(1 / Math.sqrt(N))).slice();
  const sumV1 = v1Cov.reduce((s, x) => s + x, 0);
  if (sumV1 < 0) {
    for (let i = 0; i < N; i++) v1Cov[i] = -v1Cov[i];
  }
  const traceCovPos = Math.max(
    1e-9,
    eigCov.eigenvalues.reduce((s, ev) => s + Math.max(0, ev), 0)
  );
  const topCovModeShare = Math.max(0, eigCov.eigenvalues[0] ?? 0) / traceCovPos;
  const evalsCovRaw = eigCov.eigenvalues.map((ev) => Math.max(1e-5, ev));
  const evalsCovLwMu = eigCov.eigenvalues.map((ev) =>
    Math.max(1e-5, (1 - deltaMu) * Math.max(0, ev) + deltaMu * meanVar)
  );
  const evalsCovLwId = eigCov.eigenvalues.map((ev) =>
    Math.max(1e-5, (1 - deltaId) * Math.max(0, ev) + deltaId)
  );
  const condRaw = evalsCovRaw[0] / Math.max(1e-5, evalsCovRaw[N - 1]);
  const condLwMu = evalsCovLwMu[0] / Math.max(1e-5, evalsCovLwMu[N - 1]);

  return {
    mu,
    v1Cov,
    topCovModeShare,
    topCorrModeShare,
    evecsCov: eigCov.eigenvectors,
    evalsCovRaw,
    evalsCovLwMu,
    evalsCovLwId,
    deltaMu,
    deltaId,
    meanVar,
    condRaw,
    condLwMu,
  };
}

function decomposeVector(
  c: ReadonlyArray<number>,
  fit: CfCovFit
): {
  normSq: number;
  commonSigned: number;
  commonStrain: number;
  orthogonalStrain: number;
  mahalanobisLwId: number;
  mahalanobisLwIdentity: number;
  mahalanobisRaw: number;
  mode1M2Share: number;
  tailHalfM2Share: number;
} {
  const N = c.length;
  // Project centered observation c̃_t = c_t − μ_c consistently onto Σ_c eigenbasis.
  // Missing (non-finite) entries impute to μ_c,i so c̃_i = 0.
  const cTilde = new Array<number>(N);
  let proj1 = 0;
  let normSq = 0;
  for (let i = 0; i < N; i++) {
    const val = c[i];
    const centered = Number.isFinite(val) ? val - fit.mu[i] : 0;
    cTilde[i] = centered;
    proj1 += fit.v1Cov[i] * centered;
    normSq += centered * centered;
  }
  const commonStrain = proj1 * proj1;
  let orthogonalStrain = 0;
  for (let i = 0; i < N; i++) {
    const perp = cTilde[i] - proj1 * fit.v1Cov[i];
    orthogonalStrain += perp * perp;
  }

  let mahalanobisRaw = 0;
  let mahalanobisLwMu = 0;
  let mahalanobisLwIdentity = 0;
  let m2Mode1 = 0;
  let m2TailHalf = 0;
  const tailStart = Math.floor(N / 2);
  for (let k = 0; k < N; k++) {
    const vk = fit.evecsCov[k];
    let pk = 0;
    for (let i = 0; i < N; i++) pk += vk[i] * cTilde[i];
    const p2 = pk * pk;
    mahalanobisRaw += p2 / fit.evalsCovRaw[k];
    const contribMu = p2 / fit.evalsCovLwMu[k];
    mahalanobisLwMu += contribMu;
    if (k === 0) m2Mode1 = contribMu;
    if (k >= tailStart) m2TailHalf += contribMu;
    mahalanobisLwIdentity += p2 / fit.evalsCovLwId[k];
  }

  const safeM2 = Math.max(1e-9, mahalanobisLwMu);
  return {
    normSq,
    commonSigned: proj1,
    commonStrain,
    orthogonalStrain,
    mahalanobisLwId: mahalanobisLwMu,
    mahalanobisLwIdentity,
    mahalanobisRaw,
    mode1M2Share: m2Mode1 / safeM2,
    tailHalfM2Share: m2TailHalf / safeM2,
  };
}

function roundOpt(v: number | null, digits = 2): number | null {
  if (v === null || !Number.isFinite(v)) return null;
  return Number(v.toFixed(digits));
}

function toEnrichedMap(rawBars: ReadonlyArray<RawCandle>): Map<string, Candle> {
  const hasCzar =
    rawBars.length > 0 &&
    typeof (rawBars[rawBars.length - 1] as Partial<Candle>).czarFactor === 'number' &&
    Number.isFinite((rawBars[rawBars.length - 1] as Partial<Candle>).czarFactor);

  const enriched: ReadonlyArray<Candle> = hasCzar
    ? (rawBars as ReadonlyArray<Candle>)
    : enrichMarketIntelligence(rawBars.slice());

  const map = new Map<string, Candle>();
  for (const b of enriched) {
    if (b && b.isRegularHours && Number.isFinite(b.close) && b.close > 0) {
      map.set(b.timestamp, b);
    }
  }
  if (map.size < 16) {
    for (const b of enriched) {
      if (b && Number.isFinite(b.close) && b.close > 0 && !map.has(b.timestamp)) {
        map.set(b.timestamp, b);
      }
    }
  }
  return map;
}

/**
 * Computes strictly observational CF2 Cross-Sectional Decomposition telemetry
 * (Priority Shadow). Never alters live sizing, clusters, or admission gates.
 *
 * Uses a single self-consistent centered covariance coordinate system:
 *   c̃_t = c_t − μ_c,  Σ_c = Cov(c̃),  Σ̂_c = (1 − δ)Σ_c + δ·μI  (μ = tr(Σ_c)/N)
 *  - A: Common-mode strain (v₁ᵀ c̃_t)² using leading eigenvector v₁ of Σ_c
 *  - B: Orthogonal strain ‖c̃_t − (v₁ᵀ c̃_t) v₁‖²
 *  - C: Covariance-adjusted unusualness M_t² = c̃_tᵀ Σ̂_c⁻¹ c̃_t
 *
 * Research quadrant (Low B / High M²) uses frozen medians from the initial
 * calibration window and never re-optimizes thresholds against forward outcomes.
 */
export function computeCfCrossSectionalDecomposition(
  marketBySymbol: Record<SymbolId, ReadonlyArray<RawCandle>>,
  options: CfDecompositionOptions,
  eigenSolver: (m: ReadonlyArray<ReadonlyArray<number>>) => {
    eigenvalues: number[];
    eigenvectors: number[][];
  }
): CfCrossSectionalDecomposition | null {
  const equityOnly = options.equityOnly !== false;
  const covWindowTarget = Math.max(24, options.lookbackBars ?? 120);
  const minObs = Math.max(12, options.minObservations ?? 18);
  const eligibleSet = options.eligibleSymbols ? new Set(options.eligibleSymbols) : null;

  let eligibleSymbols = Object.keys(marketBySymbol)
    .filter((sym) => {
      if (eligibleSet && !eligibleSet.has(sym)) return false;
      const bars = marketBySymbol[sym];
      if (!bars || bars.length < 18) return false;
      return equityOnly ? resolveSymbolProfile(sym).assetClass === 'Equity' : true;
    })
    .sort();

  if (eligibleSymbols.length < 3 && equityOnly) {
    eligibleSymbols = Object.keys(marketBySymbol)
      .filter((sym) => {
        if (eligibleSet && !eligibleSet.has(sym)) return false;
        return (marketBySymbol[sym]?.length ?? 0) >= 18;
      })
      .sort();
  }
  if (eligibleSymbols.length < 3) return null;

  const mapsBySym = eligibleSymbols.map((sym) => toEnrichedMap(marketBySymbol[sym] ?? []));
  const refIdx = mapsBySym.reduce((best, m, i) => (m.size > mapsBySym[best].size ? i : best), 0);

  const tsOrder = new Map<string, { order: number; count: number; epochMs?: number }>();
  let seq = 0;
  for (const [ts, bar] of mapsBySym[refIdx].entries()) {
    tsOrder.set(ts, { order: seq++, count: 0, epochMs: bar.barEpochMs });
  }
  for (const m of mapsBySym) {
    for (const [ts, bar] of m.entries()) {
      const entry = tsOrder.get(ts);
      if (entry) {
        entry.count += 1;
        if (entry.epochMs === undefined && bar.barEpochMs !== undefined) {
          entry.epochMs = bar.barEpochMs;
        }
      } else {
        tsOrder.set(ts, { order: seq++, count: 1, epochMs: bar.barEpochMs });
      }
    }
  }

  const minCoverage = Math.max(2, Math.floor(eligibleSymbols.length * 0.85));
  const commonTs = Array.from(tsOrder.entries())
    .filter(([, meta]) => meta.count >= minCoverage)
    .sort((a, b) => {
      if (a[1].epochMs !== undefined && b[1].epochMs !== undefined) {
        return a[1].epochMs - b[1].epochMs;
      }
      return a[1].order - b[1].order;
    })
    .map(([ts]) => ts);

  if (commonTs.length < minObs + 1) return null;

  const keptIndices: number[] = [];
  for (let s = 0; s < eligibleSymbols.length; s++) {
    let hits = 0;
    for (const ts of commonTs) {
      if (mapsBySym[s].has(ts)) hits += 1;
    }
    if (hits >= Math.floor(commonTs.length * 0.85)) keptIndices.push(s);
  }
  if (keptIndices.length < 3) return null;

  const alignedMaps = keptIndices.map((idx) => mapsBySym[idx]);
  const N = keptIndices.length;
  const T = commonTs.length;
  const epochs = commonTs.map((ts) => tsOrder.get(ts)?.epochMs);
  const sessions = commonTs.map(extractSessionKey);
  const barIntervalLabel = inferBarIntervalLabel(epochs, commonTs);

  const spyMap = new Map<string, RawCandle>();
  for (const b of marketBySymbol['SPY'] ?? []) {
    if (b && Number.isFinite(b.close) && b.close > 0) spyMap.set(b.timestamp, b);
  }

  const cf2Matrix: number[][] = Array.from({ length: N }, () => new Array<number>(T).fill(NaN));
  const closeMatrix: number[][] = Array.from({ length: N }, () => new Array<number>(T).fill(NaN));
  const highMatrix: number[][] = Array.from({ length: N }, () => new Array<number>(T).fill(NaN));
  const lowMatrix: number[][] = Array.from({ length: N }, () => new Array<number>(T).fill(NaN));
  const spyClose = new Array<number>(T).fill(NaN);

  for (let t = 0; t < T; t++) {
    const ts = commonTs[t];
    const sb = spyMap.get(ts);
    if (sb) spyClose[t] = sb.close;
    for (let s = 0; s < N; s++) {
      const b = alignedMaps[s].get(ts);
      if (b) {
        const cfVal = b.czarFactor;
        cf2Matrix[s][t] = cfVal !== undefined && Number.isFinite(cfVal) ? cfVal : NaN;
        closeMatrix[s][t] = b.close;
        highMatrix[s][t] = b.high;
        lowMatrix[s][t] = b.low;
      }
    }
  }

  // Fit current causal Sigma_c on the most recent window BEFORE the latest bar (T - 1)
  const latestIdx = T - 1;
  const windowEnd = latestIdx;
  const windowStart = Math.max(0, windowEnd - covWindowTarget);
  const latestWinIndices: number[] = [];
  for (let t = windowStart; t < windowEnd; t++) latestWinIndices.push(t);
  if (latestWinIndices.length < Math.min(minObs, 12)) return null;

  const currentFit = fitCfCovariance(cf2Matrix, latestWinIndices, eigenSolver);
  const latestC = new Array<number>(N).fill(NaN);
  let latestActive = 0;
  for (let s = 0; s < N; s++) {
    const v = cf2Matrix[s][latestIdx];
    if (Number.isFinite(v)) {
      latestC[s] = v;
      latestActive += 1;
    }
  }

  const latestDecomp = decomposeVector(latestC, currentFit);
  const safeNormSq = Math.max(1e-9, latestDecomp.normSq);

  // Pairwise Spearman independence across the latest causal window
  const histA: number[] = [];
  const histB: number[] = [];
  const histC: number[] = [];
  for (const t of latestWinIndices) {
    const ct = new Array<number>(N).fill(NaN);
    for (let s = 0; s < N; s++) {
      const v = cf2Matrix[s][t];
      if (Number.isFinite(v)) ct[s] = v;
    }
    const d = decomposeVector(ct, currentFit);
    if (d.normSq > 1e-6) {
      histA.push(d.commonStrain);
      histB.push(d.orthogonalStrain);
      histC.push(d.mahalanobisLwId);
    }
  }

  // Frozen initial-calibration research quadrant (Low B / High M^2) — never re-optimized
  const warmupStart = Math.min(20, Math.floor(T / 6));
  const calEnd = warmupStart + covWindowTarget;
  let bThreshold: number | null = null;
  let m2Threshold: number | null = null;
  let calibrationBars = 0;
  let activeOnLatestBar: boolean | null = null;
  const horizons: CfQuadrantHorizonStats[] = [];

  if (T > calEnd + 2) {
    const calIndices: number[] = [];
    for (let t = warmupStart; t < calEnd; t++) calIndices.push(t);
    const calFit = fitCfCovariance(cf2Matrix, calIndices, eigenSolver);
    const calB: number[] = [];
    const calM2: number[] = [];
    for (const t of calIndices) {
      const ct = new Array<number>(N).fill(NaN);
      for (let s = 0; s < N; s++) {
        const v = cf2Matrix[s][t];
        if (Number.isFinite(v)) ct[s] = v;
      }
      const d = decomposeVector(ct, calFit);
      if (d.normSq > 1e-6) {
        calB.push(d.orthogonalStrain);
        calM2.push(d.mahalanobisLwId);
      }
    }
    bThreshold = roundOpt(computeMedian(calB), 2);
    m2Threshold = roundOpt(computeMedian(calM2), 2);
    calibrationBars = calB.length;

    if (bThreshold !== null && m2Threshold !== null) {
      const latestFrozen = decomposeVector(latestC, calFit);
      activeOnLatestBar =
        latestFrozen.orthogonalStrain < bThreshold &&
        latestFrozen.mahalanobisLwId >= m2Threshold;

      // Track forward outcomes strictly after the frozen calibration window (no lookahead)
      const evalHorizons = [4, 8];
      for (const h of evalHorizons) {
        let totalBars = 0;
        let sampleBars = 0;
        const qDipHed: number[] = [];
        const qDipRaw: number[] = [];
        const bDipHed: number[] = [];
        const qSpyAbs: number[] = [];
        const bSpyAbs: number[] = [];
        const qMfe: number[] = [];
        const qMae: number[] = [];

        for (let t = calEnd; t < T - h; t++) {
          if (sessions[t + h] !== sessions[t]) continue;
          const ct = new Array<number>(N).fill(NaN);
          let okCount = 0;
          for (let s = 0; s < N; s++) {
            const v = cf2Matrix[s][t];
            if (Number.isFinite(v)) {
              ct[s] = v;
              okCount += 1;
            }
          }
          if (okCount < Math.floor(N * 0.85)) continue;
          const d = decomposeVector(ct, calFit);
          if (d.normSq <= 1e-6) continue;

          totalBars += 1;
          const inQuad = d.orthogonalStrain < bThreshold && d.mahalanobisLwId >= m2Threshold;
          if (inQuad) sampleBars += 1;

          const s0 = spyClose[t];
          const sh = spyClose[t + h];
          const hasSpy = Number.isFinite(s0) && Number.isFinite(sh) && s0 > 0;
          const spyRet = hasSpy ? (sh - s0) / s0 : 0;
          if (hasSpy) {
            bSpyAbs.push(Math.abs(spyRet) * 10000);
            if (inQuad) qSpyAbs.push(Math.abs(spyRet) * 10000);
          }

          for (let s = 0; s < N; s++) {
            if (!Number.isFinite(cf2Matrix[s][t]) || cf2Matrix[s][t] > -1.0) continue;
            const p0 = closeMatrix[s][t];
            const ph = closeMatrix[s][t + h];
            if (!Number.isFinite(p0) || !Number.isFinite(ph) || p0 <= 0) continue;
            const rawRet = (ph - p0) / p0;
            const hedRetBps = (rawRet - spyRet) * 10000;
            bDipHed.push(hedRetBps);
            if (inQuad) {
              qDipHed.push(hedRetBps);
              qDipRaw.push(rawRet * 10000);
              let maxHi = p0;
              let minLo = p0;
              for (let k = 1; k <= h; k++) {
                const hi = highMatrix[s][t + k];
                const lo = lowMatrix[s][t + k];
                if (Number.isFinite(hi) && hi > maxHi) maxHi = hi;
                if (Number.isFinite(lo) && lo < minLo) minLo = lo;
              }
              qMfe.push(((maxHi - p0) / p0) * 10000);
              qMae.push(((minLo - p0) / p0) * 10000);
            }
          }
        }

        horizons.push({
          horizonBars: h,
          horizonLabel: `${barIntervalLabel} · ${h}b`,
          sampleBars,
          totalBars,
          dipEventCount: qDipHed.length,
          dipHedAvgBps: roundOpt(computeMean(qDipHed), 2),
          dipRawAvgBps: roundOpt(computeMean(qDipRaw), 2),
          baseDipHedAvgBps: roundOpt(computeMean(bDipHed), 2),
          spyAbsAvgBps: roundOpt(computeMean(qSpyAbs), 1),
          baseSpyAbsAvgBps: roundOpt(computeMean(bSpyAbs), 1),
          avgMfeBps: roundOpt(computeMean(qMfe), 1),
          avgMaeBps: roundOpt(computeMean(qMae), 1),
        });
      }
    }
  } else {
    // Not enough history for a held-out frozen evaluation; report window-relative status only
    const medB = computeMedian(histB);
    const medC = computeMedian(histC);
    bThreshold = roundOpt(medB, 2);
    m2Threshold = roundOpt(medC, 2);
    calibrationBars = histB.length;
    if (bThreshold !== null && m2Threshold !== null) {
      activeOnLatestBar =
        latestDecomp.orthogonalStrain < bThreshold &&
        latestDecomp.mahalanobisLwId >= m2Threshold;
    }
  }

  const coveragePct = Number(((latestActive / eligibleSymbols.length) * 100).toFixed(1));
  const covUsed = latestWinIndices.length;
  const warnings: string[] = [];
  if (coveragePct < 85) {
    warnings.push(`Cross-section coverage ${coveragePct.toFixed(0)}% (< 85%)`);
  }
  if (covUsed < Math.min(covWindowTarget, 60)) {
    warnings.push(`Short covariance window (${covUsed}/${covWindowTarget} bars)`);
  }
  const isComplete = warnings.length === 0;

  // Causal rolling percentile ranks P_t(X) = PercentileRank(X_t | X_{t-W}..X_{t-1}) — zero lookahead
  const rankWindowTarget = 60;
  const rankSliceA = histA.slice(-rankWindowTarget);
  const rankSliceB = histB.slice(-rankWindowTarget);
  const rankSliceC = histC.slice(-rankWindowTarget);
  const causalRankUsed = rankSliceC.length;
  const pctRank = (x: number, win: ReadonlyArray<number>): number | null => {
    if (win.length < 12 || !Number.isFinite(x)) return null;
    let le = 0;
    for (let i = 0; i < win.length; i++) if (win[i] <= x) le += 1;
    return Number((le / win.length).toFixed(3));
  };
  const pA = pctRank(latestDecomp.commonStrain, rankSliceA);
  const pB = pctRank(latestDecomp.orthogonalStrain, rankSliceB);
  const pM2 = pctRank(latestDecomp.mahalanobisLwId, rankSliceC);
  const rankQuadrant: 'LB_LM' | 'LB_HM' | 'HB_LM' | 'HB_HM' | null =
    pB !== null && pM2 !== null
      ? pB < 0.5
        ? pM2 >= 0.5
          ? 'LB_HM'
          : 'LB_LM'
        : pM2 >= 0.5
          ? 'HB_HM'
          : 'HB_LM'
      : null;

  return {
    priority: 'Priority Shadow',
    observationalOnly: true,
    shrinkageTarget: 'scaled-identity',
    coordinateBasis: 'covariance-centered',
    asOfTimestamp: commonTs[latestIdx] ?? '--',
    asOfEpochMs: epochs[latestIdx] ?? null,
    barIntervalLabel,
    covarianceWindowTarget: covWindowTarget,
    covarianceWindowUsed: covUsed,
    alignedSymbols: N,
    eligibleSymbols: eligibleSymbols.length,
    coveragePct,
    shrinkageDelta: Number(currentFit.deltaMu.toFixed(4)),
    meanCfVariance: Number(currentFit.meanVar.toFixed(3)),
    rawConditionNumber: Number(Math.min(1e6, currentFit.condRaw).toFixed(1)),
    shrunkConditionNumber: Number(Math.min(1e6, currentFit.condLwMu).toFixed(1)),
    isComplete,
    qualityWarning: warnings.length > 0 ? warnings.join(' · ') : null,
    normSq: Number(latestDecomp.normSq.toFixed(2)),
    commonModeStrain: Number(latestDecomp.commonStrain.toFixed(2)),
    commonModeSigned: Number(latestDecomp.commonSigned.toFixed(2)),
    commonModeShare: Number((latestDecomp.commonStrain / safeNormSq).toFixed(4)),
    topCovModeShare: Number(currentFit.topCovModeShare.toFixed(4)),
    topCorrModeShare: Number(currentFit.topCorrModeShare.toFixed(4)),
    orthogonalStrain: Number(latestDecomp.orthogonalStrain.toFixed(2)),
    orthogonalShare: Number((latestDecomp.orthogonalStrain / safeNormSq).toFixed(4)),
    mahalanobisLwId: Number(latestDecomp.mahalanobisLwId.toFixed(2)),
    mahalanobisLwIdentity: Number(latestDecomp.mahalanobisLwIdentity.toFixed(2)),
    mahalanobisRaw: Number(latestDecomp.mahalanobisRaw.toFixed(2)),
    corrAB: computeSpearman(histA, histB),
    corrAC: computeSpearman(histA, histC),
    corrBC: computeSpearman(histB, histC),
    mode1M2Share: Number(latestDecomp.mode1M2Share.toFixed(4)),
    tailHalfM2Share: Number(latestDecomp.tailHalfM2Share.toFixed(4)),
    causalRankTelemetry: {
      windowTarget: rankWindowTarget,
      windowUsed: causalRankUsed,
      pA,
      pB,
      pM2,
      rankQuadrant,
      lowBHighM2Active: rankQuadrant !== null ? rankQuadrant === 'LB_HM' : null,
      mode1M2Share: Number(latestDecomp.mode1M2Share.toFixed(4)),
      tailHalfM2Share: Number(latestDecomp.tailHalfM2Share.toFixed(4)),
    },
    researchQuadrant: {
      id: 'LOW_B_HIGH_M2',
      label: 'Low B / High M²',
      status: 'Shadow hypothesis',
      boundaryMode: 'Frozen initial calibration median',
      calibrationBars,
      bThreshold,
      m2Threshold,
      activeOnLatestBar,
      horizons,
    },
  };
}
