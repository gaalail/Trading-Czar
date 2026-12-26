import { resolveSymbolProfile } from '../data/marketData';
import type {
  Position,
  RawCandle,
  SpectralClusterInfo,
  SpectralControlSummary,
  SpectralLedoitWolfShadow,
  SpectralPortfolioContribution,
  SpectralSymbolMetrics,
  SymbolId,
} from '../types';
import { computeCfCrossSectionalDecomposition } from './cfDecomposition';

export interface SpectralControlOptions {
  lookbackBars?: number;
  minObservations?: number;
  equityOnly?: boolean;
  eligibleSymbols?: ReadonlyArray<SymbolId>;
  positions?: Record<SymbolId, Position>;
  totalEquity?: number;
}

export interface SpectralOrderAdjustment {
  clusterId: number | null;
  clusterLabel: string;
  clusterOpenValue: number;
  clusterExposurePct: number;
  avgCorrToHoldings: number;
  spectralSizeScale: number;
}

interface AlignedReturnPanel {
  symbols: SymbolId[];
  timestamps: string[];
  returnsBySymbol: number[][]; // [symIdx][t]
  rawReturnsBySymbol: number[][];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function extractSessionKey(ts: string): string {
  const spaceIdx = ts.indexOf(' ');
  if (spaceIdx > 0) return ts.slice(0, spaceIdx);
  return ts.slice(0, 10);
}

/**
 * Symmetric Jacobi eigensolver for dense real symmetric matrices (N <= 80).
 * Returns eigenvalues sorted descending along with orthonormal eigenvectors
 * whose signs are normalized deterministically.
 */
export function jacobiEigenSymmetric(matrix: ReadonlyArray<ReadonlyArray<number>>): {
  eigenvalues: number[];
  eigenvectors: number[][];
} {
  const n = matrix.length;
  if (n === 0) return { eigenvalues: [], eigenvectors: [] };
  if (n === 1) return { eigenvalues: [matrix[0][0]], eigenvectors: [[1]] };

  const a = new Float64Array(n * n);
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    const row = matrix[i];
    const rowOff = i * n;
    for (let j = 0; j < n; j++) {
      a[rowOff + j] = row[j];
    }
    v[rowOff + i] = 1;
  }

  const maxSweeps = 24;
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let sumOff = 0;
    for (let p = 0; p < n - 1; p++) {
      const pOff = p * n;
      for (let q = p + 1; q < n; q++) {
        sumOff += Math.abs(a[pOff + q]);
      }
    }
    if (sumOff < 1e-10) break;

    const thresh = sweep < 4 ? (0.2 * sumOff) / (n * n) : 0;
    for (let p = 0; p < n - 1; p++) {
      const pOff = p * n;
      for (let q = p + 1; q < n; q++) {
        const pqIdx = pOff + q;
        const apq = a[pqIdx];
        const absApq = apq < 0 ? -apq : apq;
        if (sweep > 4 && absApq < 1e-12) continue;
        if (absApq <= thresh) continue;

        const qOff = q * n;
        const app = a[pOff + p];
        const aqq = a[qOff + q];
        const tau = (aqq - app) / (2 * apq);
        const t =
          tau >= 0
            ? 1 / (tau + Math.sqrt(1 + tau * tau))
            : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        a[pOff + p] = app - t * apq;
        a[qOff + q] = aqq + t * apq;
        a[pqIdx] = 0;
        a[qOff + p] = 0;

        for (let k = 0; k < n; k++) {
          const kOff = k * n;
          if (k !== p && k !== q) {
            const akp = a[kOff + p];
            const akq = a[kOff + q];
            const nkp = c * akp - s * akq;
            const nkq = s * akp + c * akq;
            a[kOff + p] = nkp;
            a[pOff + k] = nkp;
            a[kOff + q] = nkq;
            a[qOff + k] = nkq;
          }
          const vkp = v[kOff + p];
          const vkq = v[kOff + q];
          v[kOff + p] = c * vkp - s * vkq;
          v[kOff + q] = s * vkp + c * vkq;
        }
      }
    }
  }

  const pairs = Array.from({ length: n }, (_, col) => {
    const vec = new Array<number>(n);
    let maxIdx = 0;
    let maxAbs = -1;
    for (let row = 0; row < n; row++) {
      const val = v[row * n + col];
      vec[row] = val;
      const av = val < 0 ? -val : val;
      if (av > maxAbs) {
        maxAbs = av;
        maxIdx = row;
      }
    }
    if (vec[maxIdx] < 0) {
      for (let i = 0; i < n; i++) vec[i] = -vec[i];
    }
    return {
      eigenvalue: a[col * n + col],
      eigenvector: vec,
    };
  });

  pairs.sort((x, y) => y.eigenvalue - x.eigenvalue);

  return {
    eigenvalues: pairs.map((p) => p.eigenvalue),
    eigenvectors: pairs.map((p) => p.eigenvector),
  };
}

function dot(a: ReadonlyArray<number>, b: ReadonlyArray<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function buildAlignedResidualPanel(
  marketBySymbol: Record<SymbolId, ReadonlyArray<RawCandle>>,
  options: SpectralControlOptions
): AlignedReturnPanel | null {
  const equityOnly = options.equityOnly !== false;
  const lookbackBars = Math.max(24, options.lookbackBars ?? 120);
  const eligibleSet = options.eligibleSymbols ? new Set(options.eligibleSymbols) : null;

  let candidateSymbols = Object.keys(marketBySymbol)
    .filter((sym) => {
      if (eligibleSet && !eligibleSet.has(sym)) return false;
      const bars = marketBySymbol[sym];
      if (!bars || bars.length < 18) return false;
      return equityOnly ? resolveSymbolProfile(sym).assetClass === 'Equity' : true;
    })
    .sort();

  if (candidateSymbols.length < 3 && equityOnly) {
    candidateSymbols = Object.keys(marketBySymbol)
      .filter((sym) => {
        if (eligibleSet && !eligibleSet.has(sym)) return false;
        return (marketBySymbol[sym]?.length ?? 0) >= 18;
      })
      .sort();
  }

  if (candidateSymbols.length < 3) return null;

  // Map timestamp -> bar for each candidate symbol (prefer RTH bars)
  const mapsBySymbol = candidateSymbols.map((sym) => {
    const map = new Map<string, RawCandle>();
    for (const b of marketBySymbol[sym] ?? []) {
      if (b && b.isRegularHours && Number.isFinite(b.close) && b.close > 0) {
        map.set(b.timestamp, b);
      }
    }
    if (map.size < 16) {
      for (const b of marketBySymbol[sym] ?? []) {
        if (b && Number.isFinite(b.close) && b.close > 0 && !map.has(b.timestamp)) {
          map.set(b.timestamp, b);
        }
      }
    }
    return map;
  });

  // Collect ordered timestamps weighted by appearance frequency across symbols
  const tsOrder = new Map<string, { order: number; count: number; epochMs?: number }>();
  const refSymIdx = mapsBySymbol.reduce(
    (best, m, i) => (m.size > mapsBySymbol[best].size ? i : best),
    0
  );
  let seq = 0;
  for (const [ts, bar] of mapsBySymbol[refSymIdx].entries()) {
    tsOrder.set(ts, { order: seq++, count: 0, epochMs: bar.barEpochMs });
  }
  for (const m of mapsBySymbol) {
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

  const minCoverage = Math.max(2, Math.floor(candidateSymbols.length * 0.85));
  let commonTs = Array.from(tsOrder.entries())
    .filter(([, meta]) => meta.count >= minCoverage)
    .sort((a, b) => {
      if (a[1].epochMs !== undefined && b[1].epochMs !== undefined) {
        return a[1].epochMs - b[1].epochMs;
      }
      return a[1].order - b[1].order;
    })
    .map(([ts]) => ts);

  if (commonTs.length < 18) return null;
  if (commonTs.length > lookbackBars + 1) {
    commonTs = commonTs.slice(-(lookbackBars + 1));
  }

  // Keep symbols present on >= 85% of selected timestamps
  const keptIndices: number[] = [];
  for (let s = 0; s < candidateSymbols.length; s++) {
    let hits = 0;
    for (const ts of commonTs) {
      if (mapsBySymbol[s].has(ts)) hits += 1;
    }
    if (hits >= Math.floor(commonTs.length * 0.85)) {
      keptIndices.push(s);
    }
  }
  if (keptIndices.length < 3) return null;

  const symbols = keptIndices.map((idx) => candidateSymbols[idx]);
  const keptMaps = keptIndices.map((idx) => mapsBySymbol[idx]);

  const spyMap = new Map<string, RawCandle>();
  for (const b of marketBySymbol['SPY'] ?? []) {
    if (b && Number.isFinite(b.close) && b.close > 0) spyMap.set(b.timestamp, b);
  }

  // Build consecutive same-session returns
  const validReturnTimestamps: string[] = [];
  const rawReturnsBySymbol: number[][] = symbols.map(() => []);
  const spyReturns: number[] = [];

  for (let t = 1; t < commonTs.length; t++) {
    const prevTs = commonTs[t - 1];
    const currTs = commonTs[t];
    if (extractSessionKey(prevTs) !== extractSessionKey(currTs)) continue;

    const prevMeta = tsOrder.get(prevTs);
    const currMeta = tsOrder.get(currTs);
    if (
      prevMeta?.epochMs !== undefined &&
      currMeta?.epochMs !== undefined &&
      (currMeta.epochMs <= prevMeta.epochMs || currMeta.epochMs - prevMeta.epochMs > 45 * 60_000)
    ) {
      continue;
    }

    const barRets: number[] = new Array(symbols.length).fill(0);
    let activeCount = 0;
    for (let s = 0; s < symbols.length; s++) {
      const prevBar = keptMaps[s].get(prevTs);
      const currBar = keptMaps[s].get(currTs);
      if (prevBar && currBar && prevBar.close > 0) {
        barRets[s] = clamp((currBar.close - prevBar.close) / prevBar.close, -0.12, 0.12);
        activeCount += 1;
      }
    }
    if (activeCount < Math.max(2, Math.floor(symbols.length * 0.75))) continue;

    let mktRet = 0;
    const prevSpy = spyMap.get(prevTs);
    const currSpy = spyMap.get(currTs);
    if (prevSpy && currSpy && prevSpy.close > 0) {
      mktRet = clamp((currSpy.close - prevSpy.close) / prevSpy.close, -0.1, 0.1);
    } else {
      const sorted = barRets.slice().sort((a, b) => a - b);
      mktRet = sorted[Math.floor(sorted.length / 2)] ?? 0;
    }

    validReturnTimestamps.push(currTs);
    spyReturns.push(mktRet);
    for (let s = 0; s < symbols.length; s++) {
      rawReturnsBySymbol[s].push(barRets[s]);
    }
  }

  const T = validReturnTimestamps.length;
  const minObs = Math.max(12, options.minObservations ?? 18);
  if (T < minObs) return null;

  // Residualize against SPY / market factor with Bayesian shrinkage toward beta=1
  const mktMean = spyReturns.reduce((s, v) => s + v, 0) / T;
  let mktVar = 0;
  for (let t = 0; t < T; t++) mktVar += (spyReturns[t] - mktMean) ** 2;

  const returnsBySymbol: number[][] = symbols.map((_, s) => {
    const raw = rawReturnsBySymbol[s];
    if (mktVar <= 1e-11) return raw.slice();
    const symMean = raw.reduce((acc, v) => acc + v, 0) / T;
    let cov = 0;
    for (let t = 0; t < T; t++) {
      cov += (raw[t] - symMean) * (spyReturns[t] - mktMean);
    }
    const olsBeta = clamp(cov / mktVar, -0.5, 3.0);
    const shrunkBeta = (T * olsBeta + 15 * 1.0) / (T + 15);
    return raw.map((r, t) => r - shrunkBeta * spyReturns[t]);
  });

  return {
    symbols,
    timestamps: validReturnTimestamps,
    returnsBySymbol,
    rawReturnsBySymbol,
  };
}

function buildCorrelationAndCovariance(
  returnsBySymbol: ReadonlyArray<ReadonlyArray<number>>,
  startIdx: number,
  endIdx: number
): {
  signedCorr: number[][];
  posCorr: number[][];
  signedCov: number[][];
  posCov: number[][];
  stds: number[];
  lag1Autocorrs: number[];
} {
  const n = returnsBySymbol.length;
  const T = Math.max(1, endIdx - startIdx);
  const means = new Array<number>(n).fill(0);
  const stds = new Array<number>(n).fill(0);
  const lag1Autocorrs = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let t = startIdx; t < endIdx; t++) sum += returnsBySymbol[i][t];
    means[i] = sum / T;

    let ss = 0;
    for (let t = startIdx; t < endIdx; t++) {
      const d = returnsBySymbol[i][t] - means[i];
      ss += d * d;
    }
    stds[i] = T > 1 ? Math.sqrt(ss / (T - 1)) : 0;

    if (T >= 6 && ss > 1e-12) {
      let lagNum = 0;
      let lagDen = 0;
      for (let t = startIdx + 1; t < endIdx; t++) {
        const dt = returnsBySymbol[i][t] - means[i];
        const dt1 = returnsBySymbol[i][t - 1] - means[i];
        lagNum += dt * dt1;
        lagDen += dt1 * dt1;
      }
      lag1Autocorrs[i] = lagDen > 1e-12 ? clamp(lagNum / lagDen, -0.95, 0.95) : 0;
    }
  }

  const signedCorr: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const posCorr: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const signedCov: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const posCov: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));

  for (let i = 0; i < n; i++) {
    signedCorr[i][i] = 1;
    posCorr[i][i] = 1;
    const varI = stds[i] * stds[i];
    signedCov[i][i] = varI;
    posCov[i][i] = varI;

    for (let j = i + 1; j < n; j++) {
      let rho = 0;
      if (T > 2 && stds[i] > 1e-7 && stds[j] > 1e-7) {
        let covSum = 0;
        for (let t = startIdx; t < endIdx; t++) {
          covSum +=
            (returnsBySymbol[i][t] - means[i]) * (returnsBySymbol[j][t] - means[j]);
        }
        const rawRho = covSum / ((T - 1) * stds[i] * stds[j]);
        rho = clamp(rawRho, -0.999, 0.999);
      }
      const posRho = Math.max(0, rho);
      const covSigned = rho * stds[i] * stds[j];
      const covPos = posRho * stds[i] * stds[j];

      signedCorr[i][j] = rho;
      signedCorr[j][i] = rho;
      posCorr[i][j] = posRho;
      posCorr[j][i] = posRho;
      signedCov[i][j] = covSigned;
      signedCov[j][i] = covSigned;
      posCov[i][j] = covPos;
      posCov[j][i] = covPos;
    }
  }

  return { signedCorr, posCorr, signedCov, posCov, stds, lag1Autocorrs };
}

/**
 * Computes the analytical Ledoit-Wolf (2004) optimal linear shrinkage intensity
 * toward the identity correlation matrix I_N on standardized residual returns.
 * Observational only: used for the Priority Shadow comparison in spectral.ts.
 */
function computeLedoitWolfIdentityDelta(
  returnsBySymbol: ReadonlyArray<ReadonlyArray<number>>,
  rawCorr: ReadonlyArray<ReadonlyArray<number>>,
  stds: ReadonlyArray<number>,
  T: number
): { delta: number; avgOffDiagCorr: number } {
  const n = returnsBySymbol.length;
  if (n < 2 || T < 3) return { delta: 0, avgOffDiagCorr: 0 };

  const means = new Array<number>(n).fill(0);
  const z: number[][] = Array.from({ length: n }, () => new Array<number>(T).fill(0));
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let t = 0; t < T; t++) sum += returnsBySymbol[i][t];
    means[i] = sum / T;
    const invStd = stds[i] > 1e-8 ? 1 / stds[i] : 0;
    for (let t = 0; t < T; t++) {
      z[i][t] = (returnsBySymbol[i][t] - means[i]) * invStd;
    }
  }

  let piSum = 0;
  let gammaSum = 0;
  let corrSum = 0;
  let pairCount = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const rij = rawCorr[i][j];
      corrSum += rij;
      pairCount += 1;
      let v = 0;
      for (let t = 0; t < T; t++) {
        const diff = z[i][t] * z[j][t] - rij;
        v += diff * diff;
      }
      piSum += 2 * (v / T);
      gammaSum += 2 * rij * rij;
    }
  }

  const delta = gammaSum > 1e-12 ? clamp(piSum / T / gammaSum, 0, 1) : 1;
  const avgOffDiagCorr = pairCount > 0 ? corrSum / pairCount : 0;
  return { delta, avgOffDiagCorr };
}

function runDeterministicSpectralClustering(
  W: ReadonlyArray<ReadonlyArray<number>>,
  degrees: ReadonlyArray<number>,
  centrality: ReadonlyArray<number>,
  k: number
): number[] {
  const n = W.length;
  if (n === 0) return [];
  if (k <= 1 || n <= k) {
    return Array.from({ length: n }, (_, i) => (n <= k ? i : 0));
  }

  // Symmetric normalized adjacency A_norm = D^{-1/2} W D^{-1/2}
  const invSqrtD = degrees.map((d) => (d > 1e-9 ? 1 / Math.sqrt(d) : 0));
  const aNorm: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => W[i][j] * invSqrtD[i] * invSqrtD[j])
  );

  const eig = jacobiEigenSymmetric(aNorm);
  const dim = Math.min(k, eig.eigenvectors.length);
  const emb: number[][] = Array.from({ length: n }, (_, i) => {
    const row = Array.from({ length: dim }, (__, c) => eig.eigenvectors[c][i] ?? 0);
    const norm = Math.sqrt(row.reduce((s, x) => s + x * x, 0));
    return norm > 1e-10 ? row.map((x) => x / norm) : row.map((_, c) => (c === 0 ? 1 : 0));
  });

  // Deterministic farthest-point seed initialization starting from highest centrality node
  let firstSeed = 0;
  for (let i = 1; i < n; i++) {
    if (centrality[i] > centrality[firstSeed]) firstSeed = i;
  }
  const centroids: number[][] = [emb[firstSeed].slice()];
  const chosen = new Set<number>([firstSeed]);

  while (centroids.length < k) {
    let bestIdx = -1;
    let bestDist = -1;
    for (let i = 0; i < n; i++) {
      if (chosen.has(i)) continue;
      let minD = Infinity;
      for (const c of centroids) {
        let d2 = 0;
        for (let m = 0; m < dim; m++) d2 += (emb[i][m] - c[m]) ** 2;
        if (d2 < minD) minD = d2;
      }
      if (minD > bestDist) {
        bestDist = minD;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    chosen.add(bestIdx);
    centroids.push(emb[bestIdx].slice());
  }

  const assignments = new Array<number>(n).fill(0);
  for (let iter = 0; iter < 15; iter++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < centroids.length; c++) {
        let d2 = 0;
        for (let m = 0; m < dim; m++) d2 += (emb[i][m] - centroids[c][m]) ** 2;
        if (d2 < bestD) {
          bestD = d2;
          bestC = c;
        }
      }
      if (assignments[i] !== bestC) {
        assignments[i] = bestC;
        changed = true;
      }
    }
    if (!changed && iter > 0) break;

    const counts = new Array<number>(centroids.length).fill(0);
    const sums = Array.from({ length: centroids.length }, () => new Array<number>(dim).fill(0));
    for (let i = 0; i < n; i++) {
      const c = assignments[i];
      counts[c] += 1;
      for (let m = 0; m < dim; m++) sums[c][m] += emb[i][m];
    }
    for (let c = 0; c < centroids.length; c++) {
      if (counts[c] > 0) {
        for (let m = 0; m < dim; m++) centroids[c][m] = sums[c][m] / counts[c];
      }
    }
  }

  return assignments;
}

function buildClusterLabel(clusterId: number, members: SymbolId[]): string {
  const sectorCounts = new Map<string, number>();
  for (const m of members) {
    const sec = resolveSymbolProfile(m).sector;
    sectorCounts.set(sec, (sectorCounts.get(sec) ?? 0) + 1);
  }
  const topSectors = Array.from(sectorCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([sec]) => sec);
  return `C${clusterId + 1}: ${topSectors.join(' / ') || 'Mixed'}`;
}

/**
 * Computes full Spectral Correlation Control diagnostics combining:
 *  - Signed residual correlation matrix R_signed (retaining negative hedge correlations)
 *  - Positive-edge graph W_ij = max(0, rho_ij) and Graph Laplacian L = D - W
 *  - RMT finite-sample & AR(1)-adjusted T_eff / q = N / T_eff / Marchenko-Pastur bounds
 *  - Effective independent bets N_eff, spectral entropy H_spec, participation ratio
 *  - Spectral clustering, eigenvector centrality, rolling eigenvector stability, & MCR variance attribution
 */
export function computeSpectralControlSummary(
  marketBySymbol: Record<SymbolId, ReadonlyArray<RawCandle>>,
  options: SpectralControlOptions = {}
): SpectralControlSummary | null {
  const panel = buildAlignedResidualPanel(marketBySymbol, options);
  if (!panel) return null;

  const { symbols, timestamps, returnsBySymbol } = panel;
  const N = symbols.length;
  const T = timestamps.length;
  const asOfTimestamp = timestamps[T - 1] ?? '--';

  const { signedCorr, posCorr, signedCov, posCov, stds, lag1Autocorrs } =
    buildCorrelationAndCovariance(returnsBySymbol, 0, T);

  // RMT autocorrelation-adjusted effective observations & stationarity variance ratio
  const meanLag1Autocorr =
    lag1Autocorrs.reduce((s, v) => s + v, 0) / Math.max(1, lag1Autocorrs.length);
  const ar1Factor = 1 + 2 * Math.max(0, meanLag1Autocorr);
  const effectiveObservations = Math.max(1, T / ar1Factor);
  const qRatio = N / effectiveObservations;
  const sqrtQ = Math.sqrt(qRatio);
  const mpUpperEdge = (1 + sqrtQ) ** 2;
  const mpLowerEdge = Math.max(0, (1 - sqrtQ) ** 2);

  let stationarityRatio = 1;
  if (T >= 24) {
    const mid = Math.floor(T / 2);
    let sdSum1 = 0;
    let sdSum2 = 0;
    for (let i = 0; i < N; i++) {
      let m1 = 0;
      for (let t = 0; t < mid; t++) m1 += returnsBySymbol[i][t];
      m1 /= mid;
      let v1 = 0;
      for (let t = 0; t < mid; t++) v1 += (returnsBySymbol[i][t] - m1) ** 2;
      sdSum1 += Math.sqrt(v1 / Math.max(1, mid - 1));

      const len2 = T - mid;
      let m2 = 0;
      for (let t = mid; t < T; t++) m2 += returnsBySymbol[i][t];
      m2 /= len2;
      let v2 = 0;
      for (let t = mid; t < T; t++) v2 += (returnsBySymbol[i][t] - m2) ** 2;
      sdSum2 += Math.sqrt(v2 / Math.max(1, len2 - 1));
    }
    const meanSd1 = sdSum1 / N;
    const meanSd2 = sdSum2 / N;
    const lo = Math.max(1e-7, Math.min(meanSd1, meanSd2));
    const hi = Math.max(meanSd1, meanSd2);
    stationarityRatio = hi / lo;
  }
  const stationarityWarning = stationarityRatio >= 1.65;

  let rmtReliability: SpectralControlSummary['rmtReliability'] = 'Low-Sample / Noisy';
  if (effectiveObservations >= 18) {
    if (qRatio <= 0.8 && !stationarityWarning) {
      rmtReliability = 'Reliable';
    } else if (qRatio <= 1.35) {
      rmtReliability = 'Cautionary';
    }
  }

  // Eigenspectrum of signed correlation matrix R_signed
  const signedEig = jacobiEigenSymmetric(signedCorr);
  const eigenvalues = signedEig.eigenvalues.map((ev) => (ev > 0 ? ev : 0));
  const eigSum = Math.max(1e-9, eigenvalues.reduce((s, v) => s + v, 0));
  const probs = eigenvalues.map((ev) => ev / eigSum);

  const topEigenvalue = eigenvalues[0] ?? 1;
  const topEigenvalueShare = probs[0] ?? 1;
  const top3EigenvalueShare = (probs[0] ?? 0) + (probs[1] ?? 0) + (probs[2] ?? 0);
  const signalEigenvalueCount = eigenvalues.filter((ev) => ev > mpUpperEdge).length;

  let rawEntropy = 0;
  let probSqSum = 0;
  for (const p of probs) {
    if (p > 1e-12) {
      rawEntropy -= p * Math.log(p);
      probSqSum += p * p;
    }
  }
  const spectralEntropy = N > 1 ? clamp(rawEntropy / Math.log(N), 0, 1) : 1;
  const effectiveIndependentBets = clamp(Math.exp(rawEntropy), 1, N);
  const participationRatioBets = clamp(1 / Math.max(1e-9, probSqSum), 1, N);
  const diversificationRatio = clamp(effectiveIndependentBets / N, 0, 1);

  // Positive-edge adjacency W_ij = max(0, rho_ij) (zero diagonal) and Laplacian L = D - W
  const W: number[][] = Array.from({ length: N }, (_, i) =>
    Array.from({ length: N }, (__, j) => (i === j ? 0 : posCorr[i][j]))
  );
  const degrees = W.map((row) => row.reduce((s, v) => s + v, 0));
  const laplacian: number[][] = Array.from({ length: N }, (_, i) =>
    Array.from({ length: N }, (__, j) => (i === j ? degrees[i] : -W[i][j]))
  );
  const lapEig = jacobiEigenSymmetric(laplacian);
  const ascLapVals = lapEig.eigenvalues.slice().sort((a, b) => a - b);
  const fiedlerValue = Math.max(0, ascLapVals[1] ?? 0);

  // Eigenvector centrality on positive graph W (top eigenvector entries, normalized to max = 1)
  const wEig = jacobiEigenSymmetric(W);
  const rawCentrality = wEig.eigenvectors[0] ?? new Array<number>(N).fill(1);
  const absCentrality = rawCentrality.map((x) => Math.abs(x));
  const maxCent = Math.max(1e-9, ...absCentrality);
  const centrality = absCentrality.map((x) => clamp(x / maxCent, 0, 1));

  // Rolling stability of dominant eigenvector(s) against lagged window
  let eigenvectorStability: number | null = null;
  let subspaceOverlapTop2: number | null = null;
  if (T >= 32) {
    const lagOffset = Math.min(12, Math.floor(T / 4));
    const lagEnd = T - lagOffset;
    if (lagEnd >= 18) {
      const lagMat = buildCorrelationAndCovariance(returnsBySymbol, 0, lagEnd);
      const lagEig = jacobiEigenSymmetric(lagMat.signedCorr);
      const v1Now = signedEig.eigenvectors[0];
      const v1Lag = lagEig.eigenvectors[0];
      if (v1Now && v1Lag) {
        eigenvectorStability = Number(clamp(Math.abs(dot(v1Now, v1Lag)), 0, 1).toFixed(4));
        const v2Now = signedEig.eigenvectors[1];
        const v2Lag = lagEig.eigenvectors[1];
        if (v2Now && v2Lag) {
          const ov =
            0.5 *
            (dot(v1Now, v1Lag) ** 2 +
              dot(v1Now, v2Lag) ** 2 +
              dot(v2Now, v1Lag) ** 2 +
              dot(v2Now, v2Lag) ** 2);
          subspaceOverlapTop2 = Number(clamp(ov, 0, 1).toFixed(4));
        }
      }
    }
  }

  // Deterministic spectral clustering on normalized positive graph Laplacian
  const targetClusters = Math.min(
    6,
    Math.max(2, Math.min(signalEigenvalueCount + 2, Math.floor(N / 3)))
  );
  const rawAssignments = runDeterministicSpectralClustering(W, degrees, centrality, targetClusters);
  // Remap non-empty cluster IDs contiguously 0..K-1
  const clusterRemap = new Map<number, number>();
  const clusterMembersMap = new Map<number, number[]>();
  for (let i = 0; i < N; i++) {
    const rawC = rawAssignments[i] ?? 0;
    if (!clusterRemap.has(rawC)) {
      clusterRemap.set(rawC, clusterRemap.size);
    }
    const cid = clusterRemap.get(rawC)!;
    const list = clusterMembersMap.get(cid) ?? [];
    list.push(i);
    clusterMembersMap.set(cid, list);
  }
  const clusterIds = Array.from(clusterMembersMap.keys()).sort((a, b) => a - b);

  // Determine weights for portfolio variance decomposition (open holdings if present, else 1/N ref)
  const positions = options.positions;
  const totalEquity = options.totalEquity ?? 0;
  const actualWeights = new Array<number>(N).fill(0);
  let totalInvestedWeight = 0;
  if (positions && totalEquity > 0) {
    for (let i = 0; i < N; i++) {
      const pos = positions[symbols[i]];
      if (pos && pos.quantity > 0) {
        const w = (pos.quantity * pos.marketPrice) / totalEquity;
        actualWeights[i] = w;
        totalInvestedWeight += w;
      }
    }
  }
  const hasActiveHoldings = totalInvestedWeight > 1e-6;
  const evalWeights = hasActiveHoldings
    ? actualWeights.map((w) => w / totalInvestedWeight)
    : new Array<number>(N).fill(1 / N);

  let signedVar = 0;
  let posVar = 0;
  const sigmaW = new Array<number>(N).fill(0);
  for (let i = 0; i < N; i++) {
    let rowSum = 0;
    for (let j = 0; j < N; j++) {
      rowSum += signedCov[i][j] * evalWeights[j];
      posVar += evalWeights[i] * posCov[i][j] * evalWeights[j];
    }
    sigmaW[i] = rowSum;
    signedVar += evalWeights[i] * rowSum;
  }
  const signedVol = Math.sqrt(Math.max(0, signedVar));
  const posVol = Math.sqrt(Math.max(0, posVar));
  const portfolioVolBps = Number((signedVol * 10000).toFixed(2));
  const positiveOnlyVolBps = Number((posVol * 10000).toFixed(2));
  const signedHedgeReductionPct =
    posVol > 1e-9 ? Number((((posVol - signedVol) / posVol) * 100).toFixed(2)) : 0;

  const clusterLabelsById = new Map<number, string>();
  const clusters: SpectralClusterInfo[] = clusterIds.map((cid) => {
    const memberIndices = clusterMembersMap.get(cid) ?? [];
    const memberSymbols = memberIndices.map((idx) => symbols[idx]);
    const label = buildClusterLabel(cid, memberSymbols);
    clusterLabelsById.set(cid, label);

    let corrSum = 0;
    let pairCount = 0;
    for (let a = 0; a < memberIndices.length; a++) {
      for (let b = a + 1; b < memberIndices.length; b++) {
        corrSum += signedCorr[memberIndices[a]][memberIndices[b]];
        pairCount += 1;
      }
    }
    const meanInternalCorr = pairCount > 0 ? Number((corrSum / pairCount).toFixed(3)) : 1;
    const portfolioExposurePct = Number(
      (memberIndices.reduce((acc, idx) => acc + actualWeights[idx], 0) * 100).toFixed(2)
    );

    return {
      clusterId: cid,
      label,
      members: memberSymbols,
      meanInternalCorr,
      portfolioExposurePct,
    };
  });

  const symbolMetrics: Record<SymbolId, SpectralSymbolMetrics> = {};
  const pc1 = signedEig.eigenvectors[0] ?? new Array<number>(N).fill(0);
  const symbolToClusterId = new Array<number>(N).fill(0);
  for (const cid of clusterIds) {
    for (const idx of clusterMembersMap.get(cid) ?? []) {
      symbolToClusterId[idx] = cid;
    }
  }

  for (let i = 0; i < N; i++) {
    let sumSigned = 0;
    let sumPos = 0;
    let minSigned = 1;
    let minPeer: SymbolId | null = null;
    for (let j = 0; j < N; j++) {
      if (i === j) continue;
      const rho = signedCorr[i][j];
      sumSigned += rho;
      sumPos += Math.max(0, rho);
      if (rho < minSigned) {
        minSigned = rho;
        minPeer = symbols[j];
      }
    }
    const denom = Math.max(1, N - 1);
    const cid = symbolToClusterId[i];
    symbolMetrics[symbols[i]] = {
      symbol: symbols[i],
      clusterId: cid,
      clusterLabel: clusterLabelsById.get(cid) ?? `C${cid + 1}`,
      eigenvectorCentrality: Number(centrality[i].toFixed(3)),
      pc1Loading: Number((pc1[i] ?? 0).toFixed(3)),
      avgSignedCorr: Number((sumSigned / denom).toFixed(3)),
      avgPositiveCorr: Number((sumPos / denom).toFixed(3)),
      minSignedCorr: Number(minSigned.toFixed(3)),
      mostDiversifyingPeer: minPeer,
    };
  }

  const contributions: SpectralPortfolioContribution[] = [];
  for (let i = 0; i < N; i++) {
    if (hasActiveHoldings && actualWeights[i] <= 1e-6) continue;
    const w = evalWeights[i];
    const mcr = signedVol > 1e-10 ? sigmaW[i] / signedVol : stds[i];
    const cr = w * mcr;
    const crPct = signedVol > 1e-10 ? (cr / signedVol) * 100 : (1 / N) * 100;
    contributions.push({
      symbol: symbols[i],
      weightPct: Number(((hasActiveHoldings ? actualWeights[i] : w) * 100).toFixed(2)),
      standaloneVolBps: Number((stds[i] * 10000).toFixed(2)),
      marginalRiskBps: Number((mcr * 10000).toFixed(2)),
      componentRiskBps: Number((cr * 10000).toFixed(2)),
      riskContributionPct: Number(crPct.toFixed(2)),
      clusterId: symbolToClusterId[i],
    });
  }
  contributions.sort((a, b) => Math.abs(b.riskContributionPct) - Math.abs(a.riskContributionPct));

  // Combined causal diversification multiplier [0.65, 1.05]
  const concentrationPenalty = clamp((0.48 - diversificationRatio) * 0.78, 0, 0.3);
  const topSharePenalty = clamp((topEigenvalueShare - 0.28) * 0.65, 0, 0.14);
  const stabilityMultiplier =
    eigenvectorStability !== null ? 0.65 + 0.35 * eigenvectorStability : 0.75;
  const reliabilityMultiplier =
    rmtReliability === 'Reliable' ? 1.0 : rmtReliability === 'Cautionary' ? 0.75 : 0.45;
  const divCredit =
    diversificationRatio >= 0.65 && topEigenvalueShare <= 0.22
      ? clamp((diversificationRatio - 0.65) * 0.14, 0, 0.05)
      : 0;

  const diversificationScale = Number(
    clamp(
      1.0 - (concentrationPenalty + topSharePenalty) * stabilityMultiplier * reliabilityMultiplier + divCredit,
      0.65,
      1.05
    ).toFixed(3)
  );

  // Priority Shadow (observational only): exact analytical Ledoit-Wolf identity-target shrinkage.
  // Because R_LW = (1 - δ) R + δ I shares the exact eigenvectors of R, eigenvalues transform
  // exactly as λ_i' = (1 - δ) λ_i + δ without a second eigendecomposition.
  const { delta: lwDelta, avgOffDiagCorr: lwAvgOffDiagCorr } = computeLedoitWolfIdentityDelta(
    returnsBySymbol,
    signedCorr,
    stds,
    T
  );
  const rawMaxEv = eigenvalues[0] ?? 1;
  const rawMinEv = eigenvalues[eigenvalues.length - 1] ?? 0;
  const rawConditionNumber = rawMaxEv / Math.max(1e-6, rawMinEv);

  const lwEigenvalues = eigenvalues.map((ev) => Math.max(0, (1 - lwDelta) * ev + lwDelta));
  const lwEigSum = Math.max(1e-9, lwEigenvalues.reduce((s, v) => s + v, 0));
  const lwProbs = lwEigenvalues.map((ev) => ev / lwEigSum);
  const lwMaxEv = lwEigenvalues[0] ?? 1;
  const lwMinEv = lwEigenvalues[lwEigenvalues.length - 1] ?? 0;
  const lwConditionNumber = lwMaxEv / Math.max(1e-6, lwMinEv);

  let lwEntropy = 0;
  for (const p of lwProbs) {
    if (p > 1e-12) lwEntropy -= p * Math.log(p);
  }
  const lwEffectiveIndependentBets = clamp(Math.exp(lwEntropy), 1, N);
  const lwDiversificationRatio = clamp(lwEffectiveIndependentBets / N, 0, 1);
  const lwTopEigenvalueShare = lwProbs[0] ?? 1;
  const lwSignalEigenvalueCount = lwEigenvalues.filter((ev) => ev > mpUpperEdge).length;

  const lwConcentrationPenalty = clamp((0.48 - lwDiversificationRatio) * 0.78, 0, 0.3);
  const lwTopSharePenalty = clamp((lwTopEigenvalueShare - 0.28) * 0.65, 0, 0.14);
  const lwDivCredit =
    lwDiversificationRatio >= 0.65 && lwTopEigenvalueShare <= 0.22
      ? clamp((lwDiversificationRatio - 0.65) * 0.14, 0, 0.05)
      : 0;
  const lwDiversificationScaleShadow = Number(
    clamp(
      1.0 -
        (lwConcentrationPenalty + lwTopSharePenalty) *
          stabilityMultiplier *
          reliabilityMultiplier +
        lwDivCredit,
      0.65,
      1.05
    ).toFixed(3)
  );

  // Diagonal variance term stays identical under identity shrinkage; off-diagonal cov scales by (1 - δ)
  let diagVarTerm = 0;
  for (let i = 0; i < N; i++) {
    diagVarTerm += evalWeights[i] * evalWeights[i] * stds[i] * stds[i];
  }
  const lwSignedVar = Math.max(0, (1 - lwDelta) * signedVar + lwDelta * diagVarTerm);
  const lwPosVar = Math.max(0, (1 - lwDelta) * posVar + lwDelta * diagVarTerm);
  const lwSignedVol = Math.sqrt(lwSignedVar);
  const lwPosVol = Math.sqrt(lwPosVar);
  const lwPortfolioVolBps = Number((lwSignedVol * 10000).toFixed(2));
  const lwSignedHedgeReductionPct =
    lwPosVol > 1e-9 ? Number((((lwPosVol - lwSignedVol) / lwPosVol) * 100).toFixed(2)) : 0;

  const ledoitWolfShadow: SpectralLedoitWolfShadow = {
    priority: 'Priority Shadow',
    observationalOnly: true,
    shrinkageTarget: 'identity',
    shrinkageDelta: Number(lwDelta.toFixed(4)),
    avgOffDiagCorr: Number(lwAvgOffDiagCorr.toFixed(4)),
    rawConditionNumber: Number(Math.min(1e6, rawConditionNumber).toFixed(1)),
    shrunkConditionNumber: Number(Math.min(1e6, lwConditionNumber).toFixed(1)),
    effectiveIndependentBets: Number(lwEffectiveIndependentBets.toFixed(2)),
    diversificationRatio: Number(lwDiversificationRatio.toFixed(4)),
    topEigenvalueShare: Number(lwTopEigenvalueShare.toFixed(4)),
    signalEigenvalueCount: lwSignalEigenvalueCount,
    diversificationScaleRaw: diversificationScale,
    diversificationScaleShadow: lwDiversificationScaleShadow,
    scaleDelta: Number((lwDiversificationScaleShadow - diversificationScale).toFixed(3)),
    portfolioVolBps: lwPortfolioVolBps,
    signedHedgeReductionPct: lwSignedHedgeReductionPct,
  };

  const cfDecomposition = computeCfCrossSectionalDecomposition(
    marketBySymbol,
    {
      lookbackBars: options.lookbackBars,
      minObservations: options.minObservations,
      equityOnly: options.equityOnly,
      eligibleSymbols: options.eligibleSymbols,
    },
    jacobiEigenSymmetric
  );

  return {
    asOfTimestamp,
    symbolCount: N,
    sampleObservations: T,
    effectiveObservations: Number(effectiveObservations.toFixed(1)),
    meanLag1Autocorr: Number(meanLag1Autocorr.toFixed(3)),
    qRatio: Number(qRatio.toFixed(3)),
    rmtReliability,
    stationarityRatio: Number(stationarityRatio.toFixed(2)),
    stationarityWarning,
    mpUpperEdge: Number(mpUpperEdge.toFixed(3)),
    mpLowerEdge: Number(mpLowerEdge.toFixed(3)),
    signalEigenvalueCount,
    topEigenvalue: Number(topEigenvalue.toFixed(3)),
    topEigenvalueShare: Number(topEigenvalueShare.toFixed(4)),
    top3EigenvalueShare: Number(top3EigenvalueShare.toFixed(4)),
    spectralEntropy: Number(spectralEntropy.toFixed(4)),
    effectiveIndependentBets: Number(effectiveIndependentBets.toFixed(2)),
    participationRatioBets: Number(participationRatioBets.toFixed(2)),
    diversificationRatio: Number(diversificationRatio.toFixed(4)),
    eigenvectorStability,
    subspaceOverlapTop2,
    fiedlerValue: Number(fiedlerValue.toFixed(4)),
    diversificationScale,
    portfolioVolBps,
    positiveOnlyVolBps,
    signedHedgeReductionPct,
    clusters,
    symbolMetrics,
    contributions: contributions.slice(0, 20),
    ledoitWolfShadow,
    cfDecomposition,
  };
}

/**
 * Computes per-order spectral sizing multiplier and cluster-level exposure
 * given the current spectral state and open portfolio holdings.
 */
export function computeSpectralOrderAdjustments(
  summary: SpectralControlSummary | null | undefined,
  positions: Record<SymbolId, Position>,
  totalEquity: number,
  targetSymbol: SymbolId,
  marketBySymbol?: Record<SymbolId, ReadonlyArray<RawCandle>>
): SpectralOrderAdjustment {
  if (!summary) {
    return {
      clusterId: null,
      clusterLabel: 'Unclustered',
      clusterOpenValue: 0,
      clusterExposurePct: 0,
      avgCorrToHoldings: 0,
      spectralSizeScale: 1,
    };
  }

  const metrics = summary.symbolMetrics[targetSymbol];
  if (!metrics) {
    return {
      clusterId: null,
      clusterLabel: 'Unclustered',
      clusterOpenValue: 0,
      clusterExposurePct: 0,
      avgCorrToHoldings: 0,
      spectralSizeScale: summary.diversificationScale,
    };
  }

  const cluster = summary.clusters.find((c) => c.clusterId === metrics.clusterId);
  const memberSet = new Set(cluster?.members ?? [targetSymbol]);

  let clusterOpenValue = 0;
  let totalHoldingValue = 0;
  let weightedCentralityRisk = 0;
  for (const [sym, pos] of Object.entries(positions)) {
    if (!pos || pos.quantity <= 0) continue;
    const val = pos.quantity * pos.marketPrice;
    totalHoldingValue += val;
    if (memberSet.has(sym)) {
      clusterOpenValue += val;
    }
    const peerMetrics = summary.symbolMetrics[sym];
    if (peerMetrics) {
      // Approximate pair correlation via shared cluster + PC1 loading alignment if full matrix isn't passed
      const sameCluster = peerMetrics.clusterId === metrics.clusterId ? 0.55 : 0.1;
      const pc1SignProd = Math.sign(metrics.pc1Loading * peerMetrics.pc1Loading);
      const approxPair = clamp(
        sameCluster + 0.35 * pc1SignProd * Math.sqrt(Math.abs(metrics.pc1Loading * peerMetrics.pc1Loading)),
        -0.8,
        0.95
      );
      weightedCentralityRisk += val * approxPair;
    }
  }

  // Exact trailing signed correlation to held portfolio if marketBySymbol is available
  let avgCorrToHoldings =
    totalHoldingValue > 0 ? weightedCentralityRisk / totalHoldingValue : metrics.avgSignedCorr;
  if (marketBySymbol && totalHoldingValue > 0 && marketBySymbol[targetSymbol]?.length) {
    const targetBars = marketBySymbol[targetSymbol];
    let exactWeightedCorr = 0;
    let exactWeight = 0;
    for (const [sym, pos] of Object.entries(positions)) {
      if (!pos || pos.quantity <= 0 || sym === targetSymbol) continue;
      const peerBars = marketBySymbol[sym];
      if (!peerBars || peerBars.length < 15) continue;
      const corr = computeQuickSameSessionCorr(targetBars, peerBars, 60);
      if (corr !== null) {
        const val = pos.quantity * pos.marketPrice;
        exactWeightedCorr += val * corr;
        exactWeight += val;
      }
    }
    if (exactWeight > 0) {
      avgCorrToHoldings = exactWeightedCorr / exactWeight;
    }
  }

  const clusterExposurePct =
    totalEquity > 0 ? Number(((clusterOpenValue / totalEquity) * 100).toFixed(2)) : 0;

  let scale = summary.diversificationScale;
  // Reward genuinely diversifying / negatively-correlated additions when holdings already exist
  if (totalHoldingValue > 0) {
    if (avgCorrToHoldings < 0.08) {
      scale *= 1 + clamp((0.08 - avgCorrToHoldings) * 0.16, 0, 0.08);
    } else if (avgCorrToHoldings > 0.45) {
      scale *= 1 - clamp((avgCorrToHoldings - 0.45) * 0.25, 0, 0.16);
    }
  }
  // Dampen central hub stocks when eigenvalue concentration is elevated
  if (summary.topEigenvalueShare > 0.26 && metrics.eigenvectorCentrality > 0.72) {
    scale *= 1 - clamp((metrics.eigenvectorCentrality - 0.72) * 0.22, 0, 0.1);
  }
  // Dampen crowded cluster additions softly before the hard Risk Gateway cluster cap triggers
  if (clusterExposurePct > 28) {
    scale *= 1 - clamp(((clusterExposurePct - 28) / 100) * 0.65, 0, 0.15);
  }

  return {
    clusterId: metrics.clusterId,
    clusterLabel: metrics.clusterLabel,
    clusterOpenValue,
    clusterExposurePct,
    avgCorrToHoldings: Number(avgCorrToHoldings.toFixed(3)),
    spectralSizeScale: Number(clamp(scale, 0.6, 1.12).toFixed(3)),
  };
}

function computeQuickSameSessionCorr(
  barsA: ReadonlyArray<RawCandle>,
  barsB: ReadonlyArray<RawCandle>,
  maxBars: number
): number | null {
  const mapB = new Map<string, RawCandle>();
  for (const b of barsB.slice(-maxBars - 10)) {
    if (b.isRegularHours && b.close > 0) mapB.set(b.timestamp, b);
  }
  const rA: number[] = [];
  const rB: number[] = [];
  const sliceA = barsA.slice(-maxBars - 10);
  for (let i = 1; i < sliceA.length; i++) {
    const prevA = sliceA[i - 1];
    const currA = sliceA[i];
    if (!prevA.isRegularHours || !currA.isRegularHours) continue;
    if (extractSessionKey(prevA.timestamp) !== extractSessionKey(currA.timestamp)) continue;
    const prevB = mapB.get(prevA.timestamp);
    const currB = mapB.get(currA.timestamp);
    if (!prevB || !currB || prevA.close <= 0 || prevB.close <= 0) continue;
    rA.push((currA.close - prevA.close) / prevA.close);
    rB.push((currB.close - prevB.close) / prevB.close);
  }
  if (rA.length < 12) return null;
  const n = rA.length;
  const mA = rA.reduce((s, v) => s + v, 0) / n;
  const mB = rB.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let ssA = 0;
  let ssB = 0;
  for (let i = 0; i < n; i++) {
    const dA = rA[i] - mA;
    const dB = rB[i] - mB;
    num += dA * dB;
    ssA += dA * dA;
    ssB += dB * dB;
  }
  const den = Math.sqrt(ssA * ssB);
  return den > 1e-12 ? clamp(num / den, -0.999, 0.999) : 0;
}
