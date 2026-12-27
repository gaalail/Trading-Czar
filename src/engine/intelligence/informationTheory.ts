import { resolveSymbolProfile } from '../data/marketData';
import { computeCausalQuantSeriesForPanel } from './quantSignals';
import type {
  Candle,
  ConditionalInformationMetric,
  CzarAttributionRecord,
  InformationTheoryDiagnostics,
  SymbolId,
  SymbolPermutationEntropy,
} from '../types';

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function factorial(n: number): number {
  let res = 1;
  for (let i = 2; i <= n; i++) res *= i;
  return res;
}

function extractSessionKey(ts: string): string {
  const spaceIdx = ts.indexOf(' ');
  if (spaceIdx > 0) return ts.slice(0, spaceIdx);
  return ts.slice(0, 10);
}

/**
 * Deterministic LCG PRNG for reproducible within-stratum permutation-shuffle nulls.
 */
function createSeededPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * Computes Normalized Permutation Entropy H_norm = H_perm / ln(m!) in [0, 1]
 * on a numeric sequence using strictly causal trailing `window` elements.
 * - Near 0: highly repetitive ordinal patterns
 * - Near 1: maximally diverse ordinal patterns
 */
export function computePermutationEntropy(
  values: ReadonlyArray<number>,
  order: 4 | 5 = 4,
  window = 60
): { hNorm: number; patternCount: number; adequate: boolean } | null {
  const slice = values.length > window ? values.slice(-window) : values;
  const patternCount = slice.length - order + 1;
  if (patternCount < 8) return null;

  const counts = new Map<string, number>();
  const rankScratch: Array<{ val: number; pos: number }> = new Array(order);

  for (let i = 0; i <= slice.length - order; i++) {
    for (let k = 0; k < order; k++) {
      rankScratch[k] = { val: slice[i + k], pos: k };
    }
    rankScratch.sort((a, b) => (a.val !== b.val ? a.val - b.val : a.pos - b.pos));
    let key = '';
    for (let k = 0; k < order; k++) {
      key += String(rankScratch[k].pos);
    }
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / patternCount;
    if (p > 0) entropy -= p * Math.log(p);
  }

  const maxEntropy = Math.log(factorial(order));
  const hNorm = maxEntropy > 0 ? clamp(entropy / maxEntropy, 0, 1) : 0;
  const adequate = order === 4 ? patternCount >= 36 : patternCount >= 120;

  return {
    hNorm: Number(hNorm.toFixed(4)),
    patternCount,
    adequate,
  };
}

function computeConditionalEntropyBits(
  condKeys: ReadonlyArray<number>,
  targetBins: ReadonlyArray<number>
): { entropyBits: number; populatedCells: number } {
  const n = condKeys.length;
  if (n === 0) return { entropyBits: 0, populatedCells: 0 };

  const condCounts = new Map<number, number>();
  const jointCounts = new Map<number, Map<number, number>>();

  for (let i = 0; i < n; i++) {
    const c = condKeys[i];
    const t = targetBins[i];
    condCounts.set(c, (condCounts.get(c) ?? 0) + 1);
    let inner = jointCounts.get(c);
    if (!inner) {
      inner = new Map<number, number>();
      jointCounts.set(c, inner);
    }
    inner.set(t, (inner.get(t) ?? 0) + 1);
  }

  let hBits = 0;
  let populatedCells = 0;
  for (const [c, tMap] of jointCounts.entries()) {
    const cCount = condCounts.get(c) ?? 1;
    const pC = cCount / n;
    let hGivenC = 0;
    for (const jt of tMap.values()) {
      populatedCells += 1;
      const pTGivenC = jt / cCount;
      if (pTGivenC > 0) {
        hGivenC -= pTGivenC * Math.log2(pTGivenC);
      }
    }
    hBits += pC * hGivenC;
  }

  return { entropyBits: hBits, populatedCells };
}

function computeUnconditionalEntropyBits(targetBins: ReadonlyArray<number>): number {
  const n = targetBins.length;
  if (n === 0) return 0;
  const counts = new Map<number, number>();
  for (const t of targetBins) counts.set(t, (counts.get(t) ?? 0) + 1);
  let h = 0;
  for (const c of counts.values()) {
    const p = c / n;
    if (p > 0) h -= p * Math.log2(p);
  }
  return h;
}

/**
 * Evaluates Conditional Mutual Information I(Z ; T | X) = H(T | X) - H(T | X, Z)
 * along with Miller-Madow finite-sample bias adjustment and a within-stratum X
 * permutation-shuffle null distribution (testing true conditional independence Z _|_ T | X).
 */
export function evaluateConditionalMutualInformation(params: {
  id: string;
  label: string;
  targetLabel: string;
  conditioningLabel: string;
  xBins: ReadonlyArray<number>;
  zBins: ReadonlyArray<number>;
  targetBins: ReadonlyArray<number>;
  unconditionalMode?: boolean;
  seed?: number;
}): ConditionalInformationMetric {
  const {
    id,
    label,
    targetLabel,
    conditioningLabel,
    xBins,
    zBins,
    targetBins,
    unconditionalMode = false,
    seed = 20261212,
  } = params;

  const n = Math.min(xBins.length, zBins.length, targetBins.length);
  if (n < 12) {
    return {
      id,
      label,
      targetLabel,
      conditioningLabel,
      sampleCount: n,
      baseEntropyBits: 0,
      fullEntropyBits: 0,
      cmiRawBits: 0,
      cmiBiasCorrectedBits: 0,
      shuffleNullMeanBits: 0,
      shuffleNullP95Bits: 0,
      entropyReductionPct: 0,
      incrementalSignalDetected: false,
    };
  }

  const xArr = xBins.slice(0, n);
  const zArr = zBins.slice(0, n);
  const tArr = targetBins.slice(0, n);

  const combinedXZ = new Array<number>(n);
  const strataIndices = new Map<number, number[]>();
  const activeTBins = new Set<number>();
  const activeXZKeys = new Set<number>();

  for (let i = 0; i < n; i++) {
    const x = unconditionalMode ? 0 : xArr[i];
    const xz = x * 32 + zArr[i];
    combinedXZ[i] = xz;
    activeTBins.add(tArr[i]);
    activeXZKeys.add(xz);
    let idxList = strataIndices.get(x);
    if (!idxList) {
      idxList = [];
      strataIndices.set(x, idxList);
    }
    idxList.push(i);
  }

  const baseStats = unconditionalMode
    ? {
        entropyBits: computeUnconditionalEntropyBits(tArr),
        populatedCells: activeTBins.size,
      }
    : computeConditionalEntropyBits(xArr, tArr);

  const fullStats = computeConditionalEntropyBits(combinedXZ, tArr);

  const baseEntropyBits = Math.max(0, baseStats.entropyBits);
  const fullEntropyBits = Math.max(0, fullStats.entropyBits);
  const cmiRawBits = Math.max(0, baseEntropyBits - fullEntropyBits);

  // Miller-Madow finite-sample bias adjustment
  const activeBaseConds = unconditionalMode ? 1 : strataIndices.size;
  const kT = Math.max(1, activeTBins.size);
  const dfBase = activeBaseConds * (kT - 1);
  const dfFull = activeXZKeys.size * (kT - 1);
  const mmBias = Math.max(0, dfFull - dfBase) / (2 * n * Math.LN2);
  const cmiBiasCorrectedBits = Math.max(0, cmiRawBits - mmBias);

  // Within-stratum permutation-shuffle baseline (64 deterministic permutations)
  const rng = createSeededPrng(seed);
  const numShuffles = 64;
  const nullCmis: number[] = [];
  const shuffledCombined = new Array<number>(n);

  for (let s = 0; s < numShuffles; s++) {
    for (const [xVal, indices] of strataIndices.entries()) {
      const m = indices.length;
      const permZ = indices.map((idx) => zArr[idx]);
      for (let i = m - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = permZ[i];
        permZ[i] = permZ[j];
        permZ[j] = tmp;
      }
      for (let k = 0; k < m; k++) {
        shuffledCombined[indices[k]] = xVal * 32 + permZ[k];
      }
    }
    const nullFull = computeConditionalEntropyBits(shuffledCombined, tArr).entropyBits;
    nullCmis.push(Math.max(0, baseEntropyBits - nullFull));
  }

  nullCmis.sort((a, b) => a - b);
  const shuffleNullMeanBits =
    nullCmis.reduce((acc, v) => acc + v, 0) / Math.max(1, nullCmis.length);
  const p95Idx = Math.min(nullCmis.length - 1, Math.floor(0.95 * nullCmis.length));
  const shuffleNullP95Bits = nullCmis[p95Idx] ?? 0;

  const entropyReductionPct =
    baseEntropyBits > 1e-6 ? ((baseEntropyBits - fullEntropyBits) / baseEntropyBits) * 100 : 0;

  const incrementalSignalDetected =
    n >= 60 && cmiRawBits > shuffleNullP95Bits && cmiBiasCorrectedBits > 0.005;

  return {
    id,
    label,
    targetLabel,
    conditioningLabel,
    sampleCount: n,
    baseEntropyBits: Number(baseEntropyBits.toFixed(4)),
    fullEntropyBits: Number(fullEntropyBits.toFixed(4)),
    cmiRawBits: Number(cmiRawBits.toFixed(4)),
    cmiBiasCorrectedBits: Number(cmiBiasCorrectedBits.toFixed(4)),
    shuffleNullMeanBits: Number(shuffleNullMeanBits.toFixed(4)),
    shuffleNullP95Bits: Number(shuffleNullP95Bits.toFixed(4)),
    entropyReductionPct: Number(entropyReductionPct.toFixed(2)),
    incrementalSignalDetected,
  };
}

/**
 * Strictly Observational Information Theory Diagnostics:
 *  1. Rolling causal Normalized Permutation Entropy H_norm for m=4 and m=5
 *  2. Conditional entropy & incremental Mutual Information:
 *       I(CF_2, Y, dT ; MAE_{t+4})
 *       I(CF_2, Y ; MAE_{t+4} | X)
 *       I(CF_2, Y ; R_{t+4} | X)
 *       I(CF_2, Y ; R_{t+1} | X)
 *       I(CF_2, Y ; MetaError | X) when resolved attribution records are provided
 *
 * Contract: Strictly passive. Never mutates market data, decisions, gates, or sizing.
 */
export function computeInformationTheoryDiagnostics(params: {
  marketBySymbol: Record<SymbolId, ReadonlyArray<Candle>>;
  attributionRecords?: ReadonlyArray<CzarAttributionRecord>;
  scopeStartIndex?: number;
  maxBarsPerSymbol?: number;
}): InformationTheoryDiagnostics | null {
  const {
    marketBySymbol,
    attributionRecords,
    scopeStartIndex = 0,
    maxBarsPerSymbol = 260,
  } = params;

  const symbols = Object.keys(marketBySymbol).sort();
  if (symbols.length === 0) return null;

  let latestTs = '--';
  const symbolPeList: SymbolPermutationEntropy[] = [];

  const xBinsAll: number[] = [];
  const czarZBinsAll: number[] = [];
  const czarPlusDtBinsAll: number[] = [];
  const mae4BinsAll: number[] = [];
  const ret4BinsAll: number[] = [];

  const xBins1: number[] = [];
  const czarZBins1: number[] = [];
  const ret1BinsAll: number[] = [];

  const xPlusCzar4Bins: number[] = [];
  const rle4Bins: number[] = [];
  const rleRet4Bins: number[] = [];
  const laaVtpX4Bins: number[] = [];
  const laaVtp4Bins: number[] = [];

  // Precompute causal RLE / LAA / VTP series across the panel for incremental CMI tests
  const quantPanel =
    symbols.length >= 2
      ? computeCausalQuantSeriesForPanel(marketBySymbol, { maxTailBars: maxBarsPerSymbol })
      : null;

  for (const sym of symbols) {
    const rawArr = marketBySymbol[sym] ?? [];
    const sliced = rawArr.filter((b) => b && b.index >= scopeStartIndex && b.close > 0);
    const bars = sliced.length > maxBarsPerSymbol ? sliced.slice(-maxBarsPerSymbol) : sliced;
    if (bars.length < 16) continue;

    const quantByTs = new Map<string, { rleRaw: number; laaRaw: number; vtpScore: number; eligible: boolean }>();
    for (const q of quantPanel?.seriesBySymbol[sym] ?? []) {
      quantByTs.set(q.timestamp, {
        rleRaw: q.rleRaw,
        laaRaw: q.laaRaw,
        vtpScore: q.vtpScore,
        eligible: q.quantEligible,
      });
    }

    // Build same-session RTH return sequence for Permutation Entropy
    const rthBars = bars.filter((b) => b.isRegularHours);
    const lastRthBar = rthBars[rthBars.length - 1];
    if (lastRthBar?.timestamp && (latestTs === '--' || lastRthBar.timestamp > latestTs)) {
      latestTs = lastRthBar.timestamp;
    }
    const peSeq: number[] = [];
    for (let i = 1; i < rthBars.length; i++) {
      const prev = rthBars[i - 1];
      const curr = rthBars[i];
      if (extractSessionKey(prev.timestamp) !== extractSessionKey(curr.timestamp)) continue;
      if (prev.close > 0) {
        peSeq.push((curr.close - prev.close) / prev.close);
      }
    }

    const pe4 = computePermutationEntropy(peSeq, 4, 60);
    const pe5 = peSeq.length >= 60 ? computePermutationEntropy(peSeq, 5, 120) : null;
    if (pe4) {
      symbolPeList.push({
        symbol: sym,
        sector: resolveSymbolProfile(sym).sector,
        hNorm4: pe4.hNorm,
        hNorm5: pe5 ? pe5.hNorm : null,
        windowBars: Math.min(peSeq.length, 60),
        sampleAdequate4: pe4.adequate,
        sampleAdequate5: pe5?.adequate ?? false,
      });
    }

    // Collect strictly causal cross-bar (X_t, Z_t -> future targets) observations
    for (let i = 20; i < bars.length - 1; i++) {
      const b = bars[i];
      if (!b.isRegularHours || b.close <= 0) continue;
      const safeAtr = Math.max(b.atr14 || 0, b.close * 0.0025, 1e-4);

      // Baseline pre-Czar state X_t (4 bins combining EMA trend & stretch)
      const trendUp = b.ema9 > b.ema21 ? 2 : 0;
      const stretched = b.ema9 > b.ema21 ? (b.zScore20 > 0.6 ? 1 : 0) : b.zScore20 >= -0.5 ? 1 : 0;
      const xState = trendUp + stretched; // 0..3

      // Czar structural state Z_t = (CF_2, Y_t) (4 compact bins)
      const cf2 = b.czarFactor ?? 0;
      const yieldVal = b.czarYield ?? 0;
      const dtVal = b.czarTrendDelta ?? b.czarTrendChange ?? 0;

      let zState = 2; // neutral
      if (cf2 <= -0.8 && yieldVal > 0.15) zState = 0; // dip tension
      else if (cf2 <= -0.6) zState = 1; // clean dip
      else if (cf2 >= 0.8) zState = 3; // rally / stall zone

      // Extended Czar tuple (CF_2, Y_t, dT) for unconditional MI
      const dtSign = dtVal >= 0 ? 1 : 0;
      const zPlusDtState = zState * 2 + dtSign;

      const sessKey = extractSessionKey(b.timestamp);

      // 1-bar ahead same-session return
      const b1 = bars[i + 1];
      if (b1 && b1.isRegularHours && extractSessionKey(b1.timestamp) === sessKey) {
        const ret1Atr = (b1.close - b.close) / safeAtr;
        const ret1Bin = ret1Atr < -0.25 ? 0 : ret1Atr > 0.25 ? 2 : 1;
        xBins1.push(xState);
        czarZBins1.push(zState);
        ret1BinsAll.push(ret1Bin);
      }

      // 4-bar ahead same-session MAE & Return
      if (i + 4 < bars.length) {
        let sameSess = true;
        let minLow = Infinity;
        for (let k = 1; k <= 4; k++) {
          const fk = bars[i + k];
          if (!fk || !fk.isRegularHours || extractSessionKey(fk.timestamp) !== sessKey) {
            sameSess = false;
            break;
          }
          if (fk.low < minLow) minLow = fk.low;
        }
        if (sameSess) {
          const b4 = bars[i + 4];
          const maeAtr = Math.max(0, (b.close - minLow) / safeAtr);
          const ret4Atr = (b4.close - b.close) / safeAtr;
          const maeBin = maeAtr <= 0.65 ? 0 : maeAtr <= 1.35 ? 1 : 2;
          const ret4Bin = ret4Atr < -0.45 ? 0 : ret4Atr > 0.45 ? 2 : 1;

          xBinsAll.push(xState);
          czarZBinsAll.push(zState);
          czarPlusDtBinsAll.push(zPlusDtState);
          mae4BinsAll.push(maeBin);
          ret4BinsAll.push(ret4Bin);

          const qp = quantByTs.get(b.timestamp);
          if (qp && qp.eligible) {
            const xCzar = xState * 4 + zState;
            const rleBin = qp.rleRaw <= -0.15 ? 0 : qp.rleRaw >= 0.15 ? 2 : 1;
            const laaBin = qp.laaRaw >= 0 ? 1 : 0;
            const vtpBin = Math.abs(qp.vtpScore) >= 0.5 ? (qp.vtpScore > 0 ? 2 : 0) : 1;
            xPlusCzar4Bins.push(xCzar);
            rle4Bins.push(rleBin);
            rleRet4Bins.push(ret4Bin);
            laaVtpX4Bins.push(xState);
            laaVtp4Bins.push(laaBin * 3 + vtpBin);
          }
        }
      }
    }
  }

  if (symbolPeList.length === 0 && xBinsAll.length === 0) return null;

  const sortedByPe4 = symbolPeList.slice().sort((a, b) => a.hNorm4 - b.hNorm4);
  const meanPermutationEntropy4 =
    symbolPeList.length > 0
      ? Number(
          (symbolPeList.reduce((s, r) => s + r.hNorm4, 0) / symbolPeList.length).toFixed(4)
        )
      : 0;
  const pe5Rows = symbolPeList.filter((r) => r.hNorm5 !== null);
  const meanPermutationEntropy5 =
    pe5Rows.length > 0
      ? Number(
          (pe5Rows.reduce((s, r) => s + (r.hNorm5 ?? 0), 0) / pe5Rows.length).toFixed(4)
        )
      : null;

  const metrics: ConditionalInformationMetric[] = [
    evaluateConditionalMutualInformation({
      id: 'mi-cf2-y-dt-mae4',
      label: 'Unconditional I(CF2, Y, dT ; MAE_t+4)',
      targetLabel: 'MAE_{t+4} (ATR bins)',
      conditioningLabel: 'Unconditional',
      xBins: xBinsAll,
      zBins: czarPlusDtBinsAll,
      targetBins: mae4BinsAll,
      unconditionalMode: true,
      seed: 101,
    }),
    evaluateConditionalMutualInformation({
      id: 'cmi-cf2-y-mae4-given-x',
      label: 'Incremental I(CF2, Y ; MAE_t+4 | X)',
      targetLabel: 'MAE_{t+4} (ATR bins)',
      conditioningLabel: 'Baseline X (EMA/Z)',
      xBins: xBinsAll,
      zBins: czarZBinsAll,
      targetBins: mae4BinsAll,
      seed: 202,
    }),
    evaluateConditionalMutualInformation({
      id: 'cmi-cf2-y-r4-given-x',
      label: 'Incremental I(CF2, Y ; R_t+4 | X)',
      targetLabel: 'R_{t+4} (ATR bins)',
      conditioningLabel: 'Baseline X (EMA/Z)',
      xBins: xBinsAll,
      zBins: czarZBinsAll,
      targetBins: ret4BinsAll,
      seed: 303,
    }),
    evaluateConditionalMutualInformation({
      id: 'cmi-cf2-y-r1-given-x',
      label: 'Incremental I(CF2, Y ; R_t+1 | X)',
      targetLabel: 'R_{t+1} (ATR bins)',
      conditioningLabel: 'Baseline X (EMA/Z)',
      xBins: xBins1,
      zBins: czarZBins1,
      targetBins: ret1BinsAll,
      seed: 404,
    }),
    ...(rle4Bins.length >= 24
      ? [
          evaluateConditionalMutualInformation({
            id: 'cmi-rle-r4-given-x-cf2',
            label: 'Incremental I(RLE ; R_t+4 | X, CF2)',
            targetLabel: 'R_{t+4} (ATR bins)',
            conditioningLabel: 'Baseline X + CF2',
            xBins: xPlusCzar4Bins,
            zBins: rle4Bins,
            targetBins: rleRet4Bins,
            seed: 454,
          }),
          evaluateConditionalMutualInformation({
            id: 'cmi-laa-vtp-r4-given-x',
            label: 'Incremental I(LAA, VTP ; R_t+4 | X)',
            targetLabel: 'R_{t+4} (ATR bins)',
            conditioningLabel: 'Baseline X (EMA/Z)',
            xBins: laaVtpX4Bins,
            zBins: laaVtp4Bins,
            targetBins: rleRet4Bins,
            seed: 474,
          }),
        ]
      : []),
  ];

  // Optional Meta-Labeler error incremental MI over resolved attribution records
  let metaErrorInfoMetric: ConditionalInformationMetric | null = null;
  const resolvedMeta = (attributionRecords ?? []).filter(
    (r) =>
      r.status === 'RESOLVED' &&
      typeof r.metaPassProb === 'number' &&
      (r.outcomeLabel === 0 || r.outcomeLabel === 1)
  );
  if (resolvedMeta.length >= 15) {
    const mx: number[] = [];
    const mz: number[] = [];
    const mt: number[] = [];
    for (const rec of resolvedMeta) {
      const baseBin = rec.preCzarBuyProb >= 0.55 ? 2 : rec.preCzarBuyProb >= 0.48 ? 1 : 0;
      const cf2 = rec.czarFactor ?? 0;
      const y = rec.czarYield ?? 0;
      const zBin = cf2 <= -0.8 && y > 0.15 ? 0 : cf2 <= -0.6 ? 1 : cf2 >= 0.8 ? 3 : 2;
      const predWin = (rec.metaPassProb ?? 0.5) >= 0.5 ? 1 : 0;
      const metaErr = predWin === rec.outcomeLabel ? 0 : 1;
      mx.push(baseBin);
      mz.push(zBin);
      mt.push(metaErr);
    }
    metaErrorInfoMetric = evaluateConditionalMutualInformation({
      id: 'cmi-cf2-y-metaerr-given-x',
      label: 'Incremental I(CF2, Y ; MetaError | X)',
      targetLabel: 'Meta-Labeler Error',
      conditioningLabel: 'Pre-Czar Prob X',
      xBins: mx,
      zBins: mz,
      targetBins: mt,
      seed: 505,
    });
  }

  return {
    observationalOnly: true,
    asOfTimestamp: latestTs,
    symbolCount: symbols.length,
    observationCount: xBinsAll.length,
    meanPermutationEntropy4,
    meanPermutationEntropy5,
    lowestEntropySymbols: sortedByPe4.slice(0, 6),
    highestEntropySymbols: sortedByPe4.slice(-6).reverse(),
    metrics,
    metaErrorInfoMetric,
  };
}
