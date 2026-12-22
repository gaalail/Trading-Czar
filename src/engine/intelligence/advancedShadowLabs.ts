import type { WfoShadowRow } from './shadowCsvAnalyzer';
import {
  CODE_FINGERPRINT,
  CZAR_FACTOR_VERSION,
  CZAR_MODEL_ID,
  YIELD_FRACTURE_VERSION,
  computeDeterministicFingerprint,
} from './modelProvenance';

// ---------------------------------------------------------------------------
// Shared numeric & chronological helpers (zero live gate side effects)
// ---------------------------------------------------------------------------

function mean(vals: ReadonlyArray<number>): number | null {
  if (vals.length === 0) return null;
  return vals.reduce((s, v) => s + v, 0) / vals.length;
}

function stdDev(vals: ReadonlyArray<number>): number | null {
  if (vals.length < 2) return null;
  const m = mean(vals)!;
  return Math.sqrt(vals.reduce((s, v) => s + (v - m) ** 2, 0) / (vals.length - 1));
}

function sigmoid(x: number): number {
  if (x >= 20) return 1;
  if (x <= -20) return 0;
  return 1 / (1 + Math.exp(-x));
}

function safeLogit(p: number): number {
  const cl = Math.min(1 - 1e-6, Math.max(1e-6, p));
  return Math.log(cl / (1 - cl));
}

function isWin(r: WfoShadowRow): boolean {
  if (r.outcomeLabel !== null) return r.outcomeLabel === 1;
  return (r.virtualNetPnlPct ?? 0) > 0;
}

function parseSortableTimeKey(r: WfoShadowRow): string {
  const d = (r.openedDate || '').trim();
  const t = (r.openedTime || '').trim();
  if (d && t) return `${d} ${t}`;
  return (r.openedAt || '').trim();
}

interface TimelineRow {
  row: WfoShadowRow;
  barSeq: number;
  endSeq: number;
  timeKey: string;
}

/**
 * Assigns strictly monotonic integer bar indices from openedAt timestamps first
 * (handles live CSVs where openedIndex stays constant across the entire session),
 * falling back to openedIndex when timestamps are unavailable or tied.
 */
function buildChronologicalTimeline(rows: ReadonlyArray<WfoShadowRow>): {
  items: TimelineRow[];
  totalBars: number;
  usedTimestampAxis: boolean;
} {
  const resolved = rows.filter((r) => r.status === 'RESOLVED' && r.virtualNetPnlPct !== null);
  const timeKeys = Array.from(new Set(resolved.map(parseSortableTimeKey).filter(Boolean))).sort();
  const usedTimestampAxis = timeKeys.length >= 3;

  const keyToSeq = new Map<string, number>();
  timeKeys.forEach((k, idx) => keyToSeq.set(k, idx));

  const items: TimelineRow[] = resolved
    .map((row) => {
      const tk = parseSortableTimeKey(row);
      const barSeq = usedTimestampAxis
        ? (keyToSeq.get(tk) ?? 0)
        : Math.max(0, Math.floor(row.openedIndex || 0));
      const holdBars = Math.max(
        1,
        Math.round(
          typeof row.barsHeld === 'number' && row.barsHeld > 0
            ? row.barsHeld
            : typeof row.crHorizonBars === 'number' && row.crHorizonBars > 0
              ? row.crHorizonBars
              : 1
        )
      );
      return {
        row,
        barSeq,
        endSeq: barSeq + Math.max(0, holdBars - 1),
        timeKey: tk || `bar-${barSeq}`,
      };
    })
    .sort((a, b) => a.barSeq - b.barSeq || a.row.symbol.localeCompare(b.row.symbol));

  const totalBars = items.length > 0 ? Math.max(...items.map((x) => x.endSeq)) + 1 : 0;
  return { items, totalBars, usedTimestampAxis };
}

function fitPlatt(
  logits: ReadonlyArray<number>,
  ys: ReadonlyArray<0 | 1>,
  regLambda = 0.1
): { a: number; b: number } {
  const n = logits.length;
  if (n < 4) return { a: 1, b: 0 };
  const oBar = ys.reduce<number>((s, y) => s + y, 0) / n;
  let a = 1.0;
  let b = safeLogit(Math.min(0.98, Math.max(0.02, oBar)));
  for (let iter = 0; iter < 50; iter++) {
    let gA = 0;
    let gB = 0;
    let hAA = regLambda;
    let hAB = 0;
    let hBB = 1e-3;
    for (let i = 0; i < n; i++) {
      const li = logits[i];
      const pi = sigmoid(a * li + b);
      const err = pi - ys[i];
      const w = Math.max(1e-5, pi * (1 - pi));
      gA += err * li;
      gB += err;
      hAA += w * li * li;
      hAB += w * li;
      hBB += w;
    }
    gA += regLambda * (a - 1.0);
    const det = hAA * hBB - hAB * hAB;
    if (Math.abs(det) < 1e-12) break;
    const stepA = (hBB * gA - hAB * gB) / det;
    const stepB = (-hAB * gA + hAA * gB) / det;
    a = Math.min(3.0, Math.max(0.05, a - Math.min(0.5, Math.max(-0.5, stepA))));
    b = Math.min(4.0, Math.max(-4.0, b - Math.min(0.5, Math.max(-0.5, stepB))));
    if (Math.abs(stepA) < 1e-4 && Math.abs(stepB) < 1e-4) break;
  }
  return { a, b };
}

function computeAuc(pairs: ReadonlyArray<{ x: number; y: 0 | 1 }>): number | null {
  const pos = pairs.filter((p) => p.y === 1).map((p) => p.x);
  const neg = pairs.filter((p) => p.y === 0).map((p) => p.x);
  if (pos.length === 0 || neg.length === 0) return null;
  let wins = 0;
  for (const a of pos) {
    for (const b of neg) {
      if (a > b) wins += 1;
      else if (a === b) wins += 0.5;
    }
  }
  return wins / (pos.length * neg.length);
}

function computeCorr(xs: ReadonlyArray<number>, ys: ReadonlyArray<number>): number | null {
  if (xs.length < 3 || xs.length !== ys.length) return null;
  const mx = mean(xs)!;
  const my = mean(ys)!;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < xs.length; i++) {
    const a = xs[i] - mx;
    const b = ys[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  if (dx <= 1e-12 || dy <= 1e-12) return null;
  return num / Math.sqrt(dx * dy);
}

// ---------------------------------------------------------------------------
// 1A. Combinatorial Purged Cross-Validation (skfolio / López de Prado)
// ---------------------------------------------------------------------------

export type ResearchValidationTier =
  | 'TIER_1_SCREENING'
  | 'TIER_2_VALIDATION'
  | 'TIER_3_PROMOTION_REVIEW';

export interface MultiLevelEffectiveSamples {
  rawCount: number;
  overlapEffectiveN: number;
  uniqueBars: number;
  uniqueSymbols: number;
  uniqueTradingDays: number;
}

export interface ResearchValidationProvenance {
  datasetFingerprint: string;
  modelVersion: string;
  featureVersion: string;
  codeFingerprint: string;
  costAssumptions: string;
  validationConfig: string;
  tier: ResearchValidationTier;
}

export interface CpcvSleeveResult {
  strategy: string;
  probSource: 'MetaPassProb' | 'CR_P_Win';
  sampleCount: number;
  meanUniqueness: number;
  effectiveSamples: number;
  dependenceLevels: MultiLevelEffectiveSamples;
  numGroups: number;
  testGroups: number;
  splitCount: number;
  embargoBars: number;
  avgPurgedCount: number;
  avgEmbargoedCount: number;
  avgTrainRetentionPct: number;
  rawInSampleBrier: number;
  naiveOosBrier: number;
  purgedOosBrier: number;
  /** Strictly causal baseline: predicting the training fold win rate on the test fold. */
  causalBaseRateOosBrier: number;
  /** ΔBrier = Brier_model - Brier_causalBaseline (negative is better). */
  deltaBrierVsCausalBaseline: number;
  /** Context only: oracle test-fold variance p*(1-p). */
  oracleFoldUnc: number;
  overfittingGap: number;
  /** Ranking metric (preserved separately from calibration). */
  purgedOosAuc: number | null;
  /** Calibration gap across pooled purged OOS predictions: mean(pred) - actual WR (percentage points). */
  purgedCalibrationBiasPp: number;
  /** % of valid splits where purged OOS Brier > causal train-fold base-rate Brier. */
  underperformCausalBaselinePct: number;
}

export interface CpcvSignalComparisonRow {
  strategy: string;
  signal: 'CF2' | 'PreCzarProb' | 'PostCzarProb' | 'MetaPassProb';
  sampleCount: number;
  splitCount: number;
  rawOosAuc: number | null;
  fitOosAuc: number | null;
  meanSlope: number;
  negSlopePct: number;
  causalBaseRateOosBrier: number;
  purgedOosBrier: number;
  deltaBrierVsCausalBaseline: number;
  underperformCausalBaselinePct: number;
}

export interface CpcvShadowReport {
  usedTimestampAxis: boolean;
  totalBars: number;
  globalMeanUniqueness: number;
  globalEffectiveSamples: number;
  globalDependenceLevels: MultiLevelEffectiveSamples;
  provenance: ResearchValidationProvenance;
  byStrategy: CpcvSleeveResult[];
  signalComparison: CpcvSignalComparisonRow[];
}

function combinations(n: number, k: number): number[][] {
  const out: number[][] = [];
  const cur: number[] = [];
  const dfs = (start: number) => {
    if (cur.length === k) {
      out.push([...cur]);
      return;
    }
    for (let i = start; i <= n - (k - cur.length); i++) {
      cur.push(i);
      dfs(i + 1);
      cur.pop();
    }
  };
  dfs(0);
  return out;
}

function computeMeanUniqueness(items: ReadonlyArray<TimelineRow>): number {
  if (items.length === 0) return 0;
  const concurrency = new Map<number, number>();
  for (const it of items) {
    for (let t = it.barSeq; t <= it.endSeq; t++) {
      concurrency.set(t, (concurrency.get(t) ?? 0) + 1);
    }
  }
  let sumU = 0;
  for (const it of items) {
    let invSum = 0;
    const len = it.endSeq - it.barSeq + 1;
    for (let t = it.barSeq; t <= it.endSeq; t++) {
      invSum += 1 / Math.max(1, concurrency.get(t) ?? 1);
    }
    sumU += invSum / Math.max(1, len);
  }
  return sumU / items.length;
}

function computeDependenceLevels(
  items: ReadonlyArray<TimelineRow>,
  meanUniqueness: number
): MultiLevelEffectiveSamples {
  const uniqueBars = new Set(items.map((x) => x.barSeq)).size;
  const uniqueSymbols = new Set(items.map((x) => x.row.symbol)).size;
  const uniqueTradingDays = new Set(
    items.map((x) => (x.row.openedDate || '').trim() || x.timeKey.split(/\s+/)[0] || '').filter(Boolean)
  ).size;
  return {
    rawCount: items.length,
    overlapEffectiveN: Number((items.length * meanUniqueness).toFixed(1)),
    uniqueBars,
    uniqueSymbols,
    uniqueTradingDays,
  };
}

export function computeCpcvShadowReport(
  rows: ReadonlyArray<WfoShadowRow>,
  options: { numGroups?: number; testGroups?: number; embargoBars?: number } = {}
): CpcvShadowReport {
  const numGroups = Math.max(4, Math.min(8, options.numGroups ?? 6));
  const testGroups = Math.max(1, Math.min(numGroups - 2, options.testGroups ?? 2));
  const embargoBars = Math.max(0, Math.min(8, options.embargoBars ?? 2));

  const timeline = buildChronologicalTimeline(rows);
  const globalMeanU = computeMeanUniqueness(timeline.items);
  const globalDependenceLevels = computeDependenceLevels(timeline.items, globalMeanU);
  const globalEffectiveSamples = globalDependenceLevels.overlapEffectiveN;

  const firstKey = timeline.items[0]?.timeKey ?? '';
  const lastKey = timeline.items[timeline.items.length - 1]?.timeKey ?? '';
  const symsSig = Array.from(new Set(timeline.items.map((x) => x.row.symbol))).sort().join(',');
  const stratsSig = Array.from(new Set(timeline.items.map((x) => x.row.strategy))).sort().join(',');
  const datasetFingerprint = `cv-${computeDeterministicFingerprint(
    `${timeline.items.length}|${firstKey}|${lastKey}|${symsSig}|${stratsSig}`
  )}`;

  const strategies = ['ALL', ...Array.from(new Set(timeline.items.map((x) => x.row.strategy))).sort()];
  const splits = combinations(numGroups, testGroups);
  const byStrategy: CpcvSleeveResult[] = [];

  for (const strategy of strategies) {
    const base =
      strategy === 'ALL' ? timeline.items : timeline.items.filter((x) => x.row.strategy === strategy);
    const metaCandidates = base.filter(
      (x) => x.row.metaPassProb !== null && Number.isFinite(x.row.metaPassProb)
    );
    const useMeta = metaCandidates.length >= 16;
    const subset = useMeta
      ? metaCandidates
      : base.filter((x) => x.row.crPWin !== null && Number.isFinite(x.row.crPWin));
    if (subset.length < 16) continue;

    const probOf = (it: TimelineRow) => (useMeta ? it.row.metaPassProb! : it.row.crPWin!);
    const meanU = computeMeanUniqueness(subset);
    const dependenceLevels = computeDependenceLevels(subset, meanU);
    const uniqueBarSeqs = Array.from(new Set(subset.map((x) => x.barSeq))).sort((a, b) => a - b);
    if (uniqueBarSeqs.length < numGroups) continue;

    // Assign each distinct bar to a contiguous chronological fold 0..numGroups-1
    const barToGroup = new Map<number, number>();
    uniqueBarSeqs.forEach((b, i) => {
      const g = Math.min(numGroups - 1, Math.floor((i * numGroups) / uniqueBarSeqs.length));
      barToGroup.set(b, g);
    });

    const fullLogits = subset.map((it) => safeLogit(probOf(it)));
    const fullYs: Array<0 | 1> = subset.map((it) => (isWin(it.row) ? 1 : 0));
    const fullPlatt = fitPlatt(fullLogits, fullYs);
    const rawInSampleBrier =
      subset.reduce((s, _, i) => s + (sigmoid(fullPlatt.a * fullLogits[i] + fullPlatt.b) - fullYs[i]) ** 2, 0) /
      subset.length;

    let sumPurged = 0;
    let sumEmbargoed = 0;
    let sumRetainedFrac = 0;
    const naiveBriers: number[] = [];
    const purgedBriers: number[] = [];
    const causalBaseBriers: number[] = [];
    const oracleUncs: number[] = [];
    const aucs: number[] = [];
    const pooledPreds: number[] = [];
    const pooledYs: number[] = [];
    let underperformSplits = 0;
    let validSplits = 0;

    for (const testGroupArr of splits) {
      const testGroupSet = new Set(testGroupArr);
      const testIdx: number[] = [];
      const rawTrainIdx: number[] = [];
      for (let i = 0; i < subset.length; i++) {
        const g = barToGroup.get(subset[i].barSeq) ?? 0;
        if (testGroupSet.has(g)) testIdx.push(i);
        else rawTrainIdx.push(i);
      }
      if (testIdx.length < 2 || rawTrainIdx.length < 4) continue;

      // Build test group bar spans for purging & post-test embargoing
      const testIntervals = testIdx.map((i) => ({
        start: subset[i].barSeq,
        end: subset[i].endSeq,
      }));
      const testGroupEnds = testGroupArr.map((g) => {
        const endBars = subset
          .filter((it) => (barToGroup.get(it.barSeq) ?? 0) === g)
          .map((it) => it.barSeq);
        return endBars.length > 0 ? Math.max(...endBars) : -1;
      });

      const cleanTrainIdx: number[] = [];
      let purged = 0;
      let embargoed = 0;
      for (const j of rawTrainIdx) {
        const cand = subset[j];
        const overlapsTest = testIntervals.some(
          (iv) => cand.barSeq <= iv.end && cand.endSeq >= iv.start
        );
        if (overlapsTest) {
          purged += 1;
          continue;
        }
        const inEmbargo =
          embargoBars > 0 &&
          testGroupEnds.some((gEnd) => gEnd >= 0 && cand.barSeq > gEnd && cand.barSeq <= gEnd + embargoBars);
        if (inEmbargo) {
          embargoed += 1;
          continue;
        }
        cleanTrainIdx.push(j);
      }

      if (cleanTrainIdx.length < 4) continue;
      validSplits += 1;
      sumPurged += purged;
      sumEmbargoed += embargoed;
      sumRetainedFrac += cleanTrainIdx.length / Math.max(1, rawTrainIdx.length);

      // Naive (unpurged) fit & OOS test score
      const naiveFit = fitPlatt(
        rawTrainIdx.map((i) => fullLogits[i]),
        rawTrainIdx.map((i) => fullYs[i])
      );
      const nBrier =
        testIdx.reduce(
          (s, i) => s + (sigmoid(naiveFit.a * fullLogits[i] + naiveFit.b) - fullYs[i]) ** 2,
          0
        ) / testIdx.length;
      naiveBriers.push(nBrier);

      // Purged + Embargoed fit & OOS test score
      const purgedFit = fitPlatt(
        cleanTrainIdx.map((i) => fullLogits[i]),
        cleanTrainIdx.map((i) => fullYs[i])
      );
      const pPreds = testIdx.map((i) => sigmoid(purgedFit.a * fullLogits[i] + purgedFit.b));
      const pBrier =
        testIdx.reduce((s, i, k) => s + (pPreds[k] - fullYs[i]) ** 2, 0) / testIdx.length;
      purgedBriers.push(pBrier);
      pPreds.forEach((p, k) => {
        pooledPreds.push(p);
        pooledYs.push(fullYs[testIdx[k]]);
      });

      // Strictly causal baseline: constant win rate estimated ONLY from purged training fold
      const trainBaseRate =
        cleanTrainIdx.reduce((s, i) => s + fullYs[i], 0) / cleanTrainIdx.length;
      const causalBrier =
        testIdx.reduce((s, i) => s + (trainBaseRate - fullYs[i]) ** 2, 0) / testIdx.length;
      causalBaseBriers.push(causalBrier);
      if (pBrier > causalBrier) underperformSplits += 1;

      const testBaseRate = testIdx.reduce((s, i) => s + fullYs[i], 0) / testIdx.length;
      oracleUncs.push(testBaseRate * (1 - testBaseRate));

      const splitAuc = computeAuc(testIdx.map((i, k) => ({ x: pPreds[k], y: fullYs[i] })));
      if (splitAuc !== null) aucs.push(splitAuc);
    }

    if (validSplits === 0) continue;

    const naiveOosBrier = mean(naiveBriers)!;
    const purgedOosBrier = mean(purgedBriers)!;
    const causalBaseRateOosBrier = mean(causalBaseBriers)!;
    const oracleFoldUnc = mean(oracleUncs)!;
    const avgAuc = mean(aucs);
    const pooledMeanPred = mean(pooledPreds) ?? 0;
    const pooledActualWr = mean(pooledYs) ?? 0;

    byStrategy.push({
      strategy,
      probSource: useMeta ? 'MetaPassProb' : 'CR_P_Win',
      sampleCount: subset.length,
      meanUniqueness: Number(meanU.toFixed(3)),
      effectiveSamples: dependenceLevels.overlapEffectiveN,
      dependenceLevels,
      numGroups,
      testGroups,
      splitCount: validSplits,
      embargoBars,
      avgPurgedCount: Number((sumPurged / validSplits).toFixed(1)),
      avgEmbargoedCount: Number((sumEmbargoed / validSplits).toFixed(1)),
      avgTrainRetentionPct: Number(((sumRetainedFrac / validSplits) * 100).toFixed(1)),
      rawInSampleBrier: Number(rawInSampleBrier.toFixed(4)),
      naiveOosBrier: Number(naiveOosBrier.toFixed(4)),
      purgedOosBrier: Number(purgedOosBrier.toFixed(4)),
      causalBaseRateOosBrier: Number(causalBaseRateOosBrier.toFixed(4)),
      deltaBrierVsCausalBaseline: Number((purgedOosBrier - causalBaseRateOosBrier).toFixed(4)),
      oracleFoldUnc: Number(oracleFoldUnc.toFixed(4)),
      overfittingGap: Number((purgedOosBrier - rawInSampleBrier).toFixed(4)),
      purgedOosAuc: avgAuc !== null ? Number(avgAuc.toFixed(3)) : null,
      purgedCalibrationBiasPp: Number(((pooledMeanPred - pooledActualWr) * 100).toFixed(1)),
      underperformCausalBaselinePct: Number(((underperformSplits / validSplits) * 100).toFixed(1)),
    });
  }

  const allRow = byStrategy.find((s) => s.strategy === 'ALL');
  const maxSplits = allRow?.splitCount ?? 0;
  const days = globalDependenceLevels.uniqueTradingDays;
  const tier: ResearchValidationTier =
    days >= 20 && maxSplits >= 10
      ? 'TIER_3_PROMOTION_REVIEW'
      : days >= 5 && maxSplits >= 6
        ? 'TIER_2_VALIDATION'
        : 'TIER_1_SCREENING';

  const signalComparison = computeCpcvSignalComparison(timeline.items, splits, numGroups, embargoBars);

  return {
    usedTimestampAxis: timeline.usedTimestampAxis,
    totalBars: timeline.totalBars,
    globalMeanUniqueness: Number(globalMeanU.toFixed(3)),
    globalEffectiveSamples: Number(globalEffectiveSamples.toFixed(1)),
    globalDependenceLevels,
    provenance: {
      datasetFingerprint,
      modelVersion: CZAR_MODEL_ID,
      featureVersion: `${CZAR_FACTOR_VERSION}/${YIELD_FRACTURE_VERSION}`,
      codeFingerprint: CODE_FINGERPRINT,
      costAssumptions: 'Source virtualNetPnlPct (paper/WFO net-of-cost model)',
      validationConfig: `CPCV C(${numGroups},${testGroups}) embargo=${embargoBars}b`,
      tier,
    },
    byStrategy,
    signalComparison,
  };
}

function fitPlattFreeSign(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<0 | 1>,
  regLambda = 0.1
): { a: number; b: number } {
  const n = xs.length;
  if (n < 4) return { a: 0, b: 0 };
  const oBar = ys.reduce<number>((s, y) => s + y, 0) / n;
  let a = 0;
  let b = safeLogit(Math.min(0.98, Math.max(0.02, oBar)));
  for (let iter = 0; iter < 50; iter++) {
    let gA = 0;
    let gB = 0;
    let hAA = regLambda;
    let hAB = 0;
    let hBB = 1e-3;
    for (let i = 0; i < n; i++) {
      const xi = xs[i];
      const pi = sigmoid(a * xi + b);
      const err = pi - ys[i];
      const w = Math.max(1e-5, pi * (1 - pi));
      gA += err * xi;
      gB += err;
      hAA += w * xi * xi;
      hAB += w * xi;
      hBB += w;
    }
    gA += regLambda * a;
    const det = hAA * hBB - hAB * hAB;
    if (Math.abs(det) < 1e-12) break;
    const stepA = (hBB * gA - hAB * gB) / det;
    const stepB = (-hAB * gA + hAA * gB) / det;
    a = Math.min(3.0, Math.max(-3.0, a - Math.min(0.5, Math.max(-0.5, stepA))));
    b = Math.min(4.0, Math.max(-4.0, b - Math.min(0.5, Math.max(-0.5, stepB))));
    if (Math.abs(stepA) < 1e-4 && Math.abs(stepB) < 1e-4) break;
  }
  return { a, b };
}

function computeCpcvSignalComparison(
  allItems: ReadonlyArray<TimelineRow>,
  splits: ReadonlyArray<number[]>,
  numGroups: number,
  embargoBars: number
): CpcvSignalComparisonRow[] {
  const specs: Array<{
    signal: CpcvSignalComparisonRow['signal'];
    get: (r: WfoShadowRow) => number | null;
    isProb: boolean;
  }> = [
    { signal: 'CF2', get: (r) => r.czarFactor, isProb: false },
    { signal: 'PreCzarProb', get: (r) => r.preCzarProb, isProb: true },
    { signal: 'PostCzarProb', get: (r) => r.postCzarProb, isProb: true },
    { signal: 'MetaPassProb', get: (r) => r.metaPassProb, isProb: true },
  ];

  const strategies = Array.from(new Set(allItems.map((x) => x.row.strategy))).sort();
  const out: CpcvSignalComparisonRow[] = [];

  for (const strategy of strategies) {
    const stratItems = allItems.filter((x) => x.row.strategy === strategy);
    for (const spec of specs) {
      const subset = stratItems.filter((it) => {
        const v = spec.get(it.row);
        return v !== null && Number.isFinite(v);
      });
      if (subset.length < 16) continue;
      const uBars = Array.from(new Set(subset.map((x) => x.barSeq))).sort((a, b) => a - b);
      if (uBars.length < numGroups) continue;

      const b2g = new Map<number, number>();
      uBars.forEach((b, i) => b2g.set(b, Math.min(numGroups - 1, Math.floor((i * numGroups) / uBars.length))));
      const rawXs = subset.map((it) => (spec.isProb ? safeLogit(spec.get(it.row)!) : spec.get(it.row)!));
      const ys: Array<0 | 1> = subset.map((it) => (isWin(it.row) ? 1 : 0));

      let validSplits = 0;
      let underBase = 0;
      const pBriers: number[] = [];
      const cBriers: number[] = [];
      const rawAucs: number[] = [];
      const fitAucs: number[] = [];
      const slopes: number[] = [];
      let negSlopes = 0;

      for (const tg of splits) {
        const tSet = new Set(tg);
        const testIdx: number[] = [];
        const rawTrainIdx: number[] = [];
        for (let i = 0; i < subset.length; i++) {
          if (tSet.has(b2g.get(subset[i].barSeq) ?? 0)) testIdx.push(i);
          else rawTrainIdx.push(i);
        }
        if (testIdx.length < 2 || rawTrainIdx.length < 4) continue;

        const testIntervals = testIdx.map((i) => ({ start: subset[i].barSeq, end: subset[i].endSeq }));
        const testGroupEnds = tg.map((g) => {
          const endBars = subset.filter((it) => (b2g.get(it.barSeq) ?? 0) === g).map((it) => it.barSeq);
          return endBars.length > 0 ? Math.max(...endBars) : -1;
        });

        const cleanTrainIdx = rawTrainIdx.filter((j) => {
          const cand = subset[j];
          if (testIntervals.some((iv) => cand.barSeq <= iv.end && cand.endSeq >= iv.start)) return false;
          if (embargoBars > 0 && testGroupEnds.some((ge) => ge >= 0 && cand.barSeq > ge && cand.barSeq <= ge + embargoBars)) {
            return false;
          }
          return true;
        });
        if (cleanTrainIdx.length < 4) continue;
        validSplits += 1;

        const trRaw = cleanTrainIdx.map((i) => rawXs[i]);
        const trY = cleanTrainIdx.map((i) => ys[i]);
        // Standardize continuous non-probability signals strictly inside the training fold
        const mu = mean(trRaw) ?? 0;
        const sd = Math.max(1e-4, stdDev(trRaw) ?? 1);
        const trX = spec.isProb ? trRaw : trRaw.map((v) => (v - mu) / sd);
        const teX = spec.isProb ? testIdx.map((i) => rawXs[i]) : testIdx.map((i) => (rawXs[i] - mu) / sd);
        const teY = testIdx.map((i) => ys[i]);

        const fit = fitPlattFreeSign(trX, trY);
        slopes.push(fit.a);
        if (fit.a < 0) negSlopes += 1;

        const preds = teX.map((x) => sigmoid(fit.a * x + fit.b));
        const pBrier = preds.reduce((s, p, k) => s + (p - teY[k]) ** 2, 0) / teY.length;
        const trBase = trY.reduce<number>((s, y) => s + y, 0) / trY.length;
        const cBrier = teY.reduce<number>((s, y) => s + (trBase - y) ** 2, 0) / teY.length;
        pBriers.push(pBrier);
        cBriers.push(cBrier);
        if (pBrier > cBrier) underBase += 1;

        const rAuc = computeAuc(testIdx.map((i, k) => ({ x: rawXs[i], y: teY[k] })));
        if (rAuc !== null) rawAucs.push(rAuc);
        const fAuc = computeAuc(preds.map((p, k) => ({ x: p, y: teY[k] })));
        if (fAuc !== null) fitAucs.push(fAuc);
      }

      if (validSplits === 0) continue;
      const purgedOosBrier = mean(pBriers)!;
      const causalBaseRateOosBrier = mean(cBriers)!;
      const avgRawAuc = mean(rawAucs);
      const avgFitAuc = mean(fitAucs);

      out.push({
        strategy,
        signal: spec.signal,
        sampleCount: subset.length,
        splitCount: validSplits,
        rawOosAuc: avgRawAuc !== null ? Number(avgRawAuc.toFixed(3)) : null,
        fitOosAuc: avgFitAuc !== null ? Number(avgFitAuc.toFixed(3)) : null,
        meanSlope: Number((mean(slopes) ?? 0).toFixed(2)),
        negSlopePct: Number(((negSlopes / validSplits) * 100).toFixed(1)),
        causalBaseRateOosBrier: Number(causalBaseRateOosBrier.toFixed(4)),
        purgedOosBrier: Number(purgedOosBrier.toFixed(4)),
        deltaBrierVsCausalBaseline: Number((purgedOosBrier - causalBaseRateOosBrier).toFixed(4)),
        underperformCausalBaselinePct: Number(((underBase / validSplits) * 100).toFixed(1)),
      });
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// 1B. Nested Clustered Optimization (skfolio / López de Prado)
// ---------------------------------------------------------------------------

export interface NcoClusterSummary {
  clusterId: number;
  label: string;
  symbols: string[];
  symbolCount: number;
  outerWeightPct: number;
  equalWeightPct: number;
  avgReturnPct: number;
  barVolPct: number;
  slHits: number;
  topWeightedSymbols: Array<{ symbol: string; weightPct: number }>;
}

export interface NcoAllocationComparison {
  scheme: 'Equal-Weight' | 'Inverse-Vol' | 'NCO';
  totalReturnPct: number;
  avgBarReturnPct: number;
  barVolPct: number;
  perBarSharpe: number | null;
  maxDrawdownPct: number;
  effectiveBets: number;
  worstClusterWeightPct: number;
}

export interface NcoShadowReport {
  symbolCount: number;
  barCount: number;
  shrinkageLambda: number;
  avgRawPairCorr: number;
  avgShrunkPairCorr: number;
  comparisons: NcoAllocationComparison[];
  clusters: NcoClusterSummary[];
}

function agglomerativeCluster(
  distMatrix: number[][],
  targetClusters: number
): number[][] {
  const m = distMatrix.length;
  const groups: number[][] = Array.from({ length: m }, (_, i) => [i]);
  while (groups.length > targetClusters) {
    let bestI = 0;
    let bestJ = 1;
    let bestDist = Infinity;
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        // Average linkage distance
        let sum = 0;
        let cnt = 0;
        for (const a of groups[i]) {
          for (const b of groups[j]) {
            sum += distMatrix[a][b];
            cnt += 1;
          }
        }
        const avgD = sum / Math.max(1, cnt);
        if (avgD < bestDist) {
          bestDist = avgD;
          bestI = i;
          bestJ = j;
        }
      }
    }
    groups[bestI] = [...groups[bestI], ...groups[bestJ]];
    groups.splice(bestJ, 1);
  }
  return groups;
}

/**
 * Long-only regularized minimum-variance solver via projected gradient descent
 * on w^T Σ w s.t. w >= 0, sum(w) = 1 (guarantees valid weights without external solvers).
 */
function solveLongOnlyMinVar(cov: number[][]): number[] {
  const k = cov.length;
  if (k === 0) return [];
  if (k === 1) return [1];
  const diagAvg = cov.reduce((s, row, i) => s + Math.max(1e-8, row[i]), 0) / k;
  // Initialize inverse-variance
  const invVar = cov.map((row, i) => 1 / Math.max(1e-8, row[i]));
  const invSum = invVar.reduce((s, v) => s + v, 0);
  let w = invVar.map((v) => v / invSum);

  const projectSimplex = (vec: number[]): number[] => {
    const sorted = [...vec].sort((a, b) => b - a);
    let cum = 0;
    let rho = 0;
    for (let i = 0; i < sorted.length; i++) {
      cum += sorted[i];
      if (sorted[i] - (cum - 1) / (i + 1) > 0) rho = i;
    }
    const theta = (sorted.slice(0, rho + 1).reduce((s, v) => s + v, 0) - 1) / (rho + 1);
    return vec.map((v) => Math.max(0, v - theta));
  };

  const step = 0.25 / Math.max(1e-6, diagAvg * k);
  for (let iter = 0; iter < 180; iter++) {
    const grad = new Array<number>(k).fill(0);
    for (let i = 0; i < k; i++) {
      let g = 0;
      for (let j = 0; j < k; j++) g += cov[i][j] * w[j];
      grad[i] = 2 * g;
    }
    const next = projectSimplex(w.map((wi, i) => wi - step * grad[i]));
    let diff = 0;
    for (let i = 0; i < k; i++) diff += Math.abs(next[i] - w[i]);
    w = next;
    if (diff < 1e-6) break;
  }
  const s = w.reduce((acc, v) => acc + v, 0);
  return s > 0 ? w.map((v) => v / s) : new Array<number>(k).fill(1 / k);
}

export function computeNcoShadowReport(
  rows: ReadonlyArray<WfoShadowRow>,
  options: { minBarsPerSymbol?: number; maxClusters?: number } = {}
): NcoShadowReport | null {
  const minBarsPerSymbol = Math.max(2, options.minBarsPerSymbol ?? 3);
  const timeline = buildChronologicalTimeline(rows);
  if (timeline.items.length < 6) return null;

  // Build symbol -> barSeq -> mean return map
  const symBarMap = new Map<string, Map<number, number[]>>();
  const symSlCount = new Map<string, number>();
  const allBarSeqs = Array.from(new Set(timeline.items.map((x) => x.barSeq))).sort((a, b) => a - b);

  for (const it of timeline.items) {
    const sym = it.row.symbol;
    const pnl = it.row.virtualNetPnlPct!;
    const barMap = symBarMap.get(sym) ?? new Map<number, number[]>();
    const arr = barMap.get(it.barSeq) ?? [];
    arr.push(pnl);
    barMap.set(it.barSeq, arr);
    symBarMap.set(sym, barMap);
    if (it.row.exitReason === 'SL') {
      symSlCount.set(sym, (symSlCount.get(sym) ?? 0) + 1);
    }
  }

  const symbols = Array.from(symBarMap.entries())
    .filter(([, bm]) => bm.size >= minBarsPerSymbol)
    .map(([sym]) => sym)
    .sort();
  if (symbols.length < 4 || allBarSeqs.length < 3) return null;

  const m = symbols.length;
  const tCount = allBarSeqs.length;
  // Dense matrix: absent bar for a symbol treated as 0 exposure return on that bar
  const retMatrix: number[][] = symbols.map((sym) => {
    const bm = symBarMap.get(sym)!;
    return allBarSeqs.map((b) => {
      const vals = bm.get(b);
      return vals && vals.length > 0 ? vals.reduce((s, v) => s + v, 0) / vals.length : 0;
    });
  });

  const symMeans = retMatrix.map((arr) => mean(arr) ?? 0);
  const symVols = retMatrix.map((arr) => Math.max(0.05, stdDev(arr) ?? 0.05));

  // Sample correlation matrix
  const rawCorr: number[][] = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  const offDiagCorrs: number[] = [];
  for (let i = 0; i < m; i++) {
    rawCorr[i][i] = 1;
    for (let j = i + 1; j < m; j++) {
      const r = computeCorr(retMatrix[i], retMatrix[j]) ?? 0;
      const cl = Math.max(-0.98, Math.min(0.98, r));
      rawCorr[i][j] = cl;
      rawCorr[j][i] = cl;
      offDiagCorrs.push(cl);
    }
  }

  // Analytical Ledoit-Wolf-style shrinkage intensity bounded for small intraday samples
  const avgRawPairCorr = mean(offDiagCorrs) ?? 0;
  const offVar =
    offDiagCorrs.length > 1
      ? offDiagCorrs.reduce((s, c) => s + (c - avgRawPairCorr) ** 2, 0) / offDiagCorrs.length
      : 0;
  const shrinkageLambda = Math.min(0.7, Math.max(0.2, 0.25 + (1 - Math.min(1, offVar * 4)) * 0.25 + (tCount < 30 ? 0.1 : 0)));

  const shrunkCorr: number[][] = Array.from({ length: m }, (_, i) =>
    Array.from({ length: m }, (__, j) =>
      i === j ? 1 : (1 - shrinkageLambda) * rawCorr[i][j]
    )
  );
  const shrunkCov: number[][] = Array.from({ length: m }, (_, i) =>
    Array.from({ length: m }, (__, j) => shrunkCorr[i][j] * symVols[i] * symVols[j])
  );
  const avgShrunkPairCorr = avgRawPairCorr * (1 - shrinkageLambda);

  // Correlation distance matrix d_ij = sqrt(0.5 * (1 - rho_ij))
  const distMatrix: number[][] = Array.from({ length: m }, (_, i) =>
    Array.from({ length: m }, (__, j) =>
      i === j ? 0 : Math.sqrt(Math.max(0, 0.5 * (1 - shrunkCorr[i][j])))
    )
  );

  const kTarget = Math.max(
    2,
    Math.min(options.maxClusters ?? 5, Math.min(m - 1, Math.round(Math.sqrt(m))))
  );
  const clusterGroups = agglomerativeCluster(distMatrix, kTarget);

  // Inner optimization: long-only shrunk min-variance inside each cluster
  const innerWeightsByCluster: number[][] = [];
  const clusterRetSeries: number[][] = [];
  for (const grp of clusterGroups) {
    const subCov = grp.map((i) => grp.map((j) => shrunkCov[i][j]));
    const iw = solveLongOnlyMinVar(subCov);
    innerWeightsByCluster.push(iw);
    const series = Array.from({ length: tCount }, (_, t) =>
      grp.reduce((s, symIdx, k) => s + iw[k] * retMatrix[symIdx][t], 0)
    );
    clusterRetSeries.push(series);
  }

  // Outer optimization: shrunk min-variance across clusters
  const k = clusterGroups.length;
  const cVols = clusterRetSeries.map((s) => Math.max(0.05, stdDev(s) ?? 0.05));
  const outerCov: number[][] = Array.from({ length: k }, (_, i) =>
    Array.from({ length: k }, (__, j) => {
      if (i === j) return cVols[i] * cVols[i];
      const r = (computeCorr(clusterRetSeries[i], clusterRetSeries[j]) ?? 0) * (1 - shrinkageLambda);
      return r * cVols[i] * cVols[j];
    })
  );
  const outerWeights = solveLongOnlyMinVar(outerCov);

  // Final NCO symbol weights = outerWeight[c] * innerWeight[i]
  const ncoWeights = new Array<number>(m).fill(0);
  clusterGroups.forEach((grp, cIdx) => {
    grp.forEach((symIdx, localIdx) => {
      ncoWeights[symIdx] = outerWeights[cIdx] * innerWeightsByCluster[cIdx][localIdx];
    });
  });

  const eqWeights = new Array<number>(m).fill(1 / m);
  const invVolRaw = symVols.map((v) => 1 / Math.max(0.05, v));
  const invVolSum = invVolRaw.reduce((s, v) => s + v, 0);
  const invVolWeights = invVolRaw.map((v) => v / invVolSum);

  const evalScheme = (
    scheme: NcoAllocationComparison['scheme'],
    weights: number[]
  ): NcoAllocationComparison => {
    const portRets = Array.from({ length: tCount }, (_, t) =>
      weights.reduce((s, w, i) => s + w * retMatrix[i][t], 0)
    );
    const totalReturnPct = portRets.reduce((s, r) => s + r, 0);
    const avgBar = mean(portRets) ?? 0;
    const vol = stdDev(portRets) ?? 0;
    let peak = 0;
    let eq = 0;
    let maxDd = 0;
    for (const r of portRets) {
      eq += r;
      if (eq > peak) peak = eq;
      const dd = peak - eq;
      if (dd > maxDd) maxDd = dd;
    }
    const hhi = weights.reduce((s, w) => s + w * w, 0);
    const clusterWeights = clusterGroups.map((grp) =>
      grp.reduce((s, symIdx) => s + weights[symIdx], 0)
    );
    return {
      scheme,
      totalReturnPct: Number(totalReturnPct.toFixed(3)),
      avgBarReturnPct: Number(avgBar.toFixed(4)),
      barVolPct: Number(vol.toFixed(4)),
      perBarSharpe: vol > 1e-6 ? Number((avgBar / vol).toFixed(3)) : null,
      maxDrawdownPct: Number((-maxDd).toFixed(3)),
      effectiveBets: Number((1 / Math.max(1e-6, hhi)).toFixed(2)),
      worstClusterWeightPct: Number((Math.max(...clusterWeights) * 100).toFixed(1)),
    };
  };

  const clusters: NcoClusterSummary[] = clusterGroups
    .map((grp, idx) => {
      const grpSyms = grp.map((i) => symbols[i]);
      const avgRet = mean(grp.map((i) => symMeans[i])) ?? 0;
      const slHits = grpSyms.reduce((s, sym) => s + (symSlCount.get(sym) ?? 0), 0);
      const topWeighted = grp
        .map((symIdx) => ({
          symbol: symbols[symIdx],
          weightPct: Number((ncoWeights[symIdx] * 100).toFixed(1)),
        }))
        .sort((a, b) => b.weightPct - a.weightPct)
        .slice(0, 4);
      const label = topWeighted.slice(0, 2).map((x) => x.symbol).join(' / ');
      return {
        clusterId: idx + 1,
        label,
        symbols: grpSyms,
        symbolCount: grpSyms.length,
        outerWeightPct: Number((outerWeights[idx] * 100).toFixed(1)),
        equalWeightPct: Number(((grp.length / m) * 100).toFixed(1)),
        avgReturnPct: Number(avgRet.toFixed(3)),
        barVolPct: Number(cVols[idx].toFixed(3)),
        slHits,
        topWeightedSymbols: topWeighted,
      };
    })
    .sort((a, b) => b.outerWeightPct - a.outerWeightPct);

  return {
    symbolCount: m,
    barCount: tCount,
    shrinkageLambda: Number(shrinkageLambda.toFixed(3)),
    avgRawPairCorr: Number(avgRawPairCorr.toFixed(3)),
    avgShrunkPairCorr: Number(avgShrunkPairCorr.toFixed(3)),
    comparisons: [
      evalScheme('Equal-Weight', eqWeights),
      evalScheme('Inverse-Vol', invVolWeights),
      evalScheme('NCO', ncoWeights),
    ],
    clusters,
  };
}

// ---------------------------------------------------------------------------
// 2. Market Impact (Almgren-Chriss / Square-Root Law) & Hawkes Clustering
//    (FranklinMa810 / Gatheral Baruch MFE MTH9879 Blueprint)
// ---------------------------------------------------------------------------

export interface ImpactUrgencyBucket {
  key: string;
  label: string;
  count: number;
  winRatePct: number | null;
  rawAvgPct: number | null;
  estImpactDragBps: number | null;
  impactAdjAvgPct: number | null;
  slHits: number;
}

export interface HawkesFitSummary {
  process: 'Entry-Arrival' | 'Adverse-Loss';
  eventCount: number;
  streamCount: number;
  muBaseRate: number;
  alphaExcitation: number;
  betaDecay: number;
  branchingRatio: number;
  halfLifeBars: number;
  halfLifeMinutes: number;
  llGainVsPoisson: number;
  isSelfExciting: boolean;
}

export interface HawkesBucketRow {
  key: string;
  label: string;
  count: number;
  winRatePct: number | null;
  avgNetPnlPct: number | null;
  sumNetPnlPct: number;
  slHits: number;
}

export interface ImpactHawkesShadowReport {
  sampleCount: number;
  empiricalImpactExponent: number | null;
  sqrtLawResidual: number | null;
  avgEstImpactDragBps: number;
  urgencyBuckets: ImpactUrgencyBucket[];
  hawkesEntryFit: HawkesFitSummary;
  hawkesLossFit: HawkesFitSummary;
  entryExcitationBuckets: HawkesBucketRow[];
  lossExcitationBuckets: HawkesBucketRow[];
}

function fitDiscreteHawkes(
  streams: ReadonlyArray<ReadonlyArray<number>>,
  process: HawkesFitSummary['process'],
  horizonBars: number
): HawkesFitSummary {
  const totalT = Math.max(1, streams.length * Math.max(1, horizonBars));
  const eventCount = streams.reduce((s, arr) => s + arr.length, 0);
  const poisRate = Math.max(1e-4, eventCount / totalT);

  // Homogeneous Poisson log-likelihood: sum(log(mu)) - mu * totalT
  const poissonLl = eventCount > 0 ? eventCount * Math.log(poisRate) - poisRate * totalT : 0;

  let bestLl = poissonLl;
  let bestMu = poisRate;
  let bestAlpha = 0;
  let bestBeta = 0.5;

  if (eventCount >= 5) {
    const betaGrid = [0.2, 0.35, 0.5, 0.75, 1.0, 1.5];
    const ratioGrid = [0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.92];
    const muFracGrid = [0.2, 0.35, 0.5, 0.65, 0.8, 1.0];

    for (const beta of betaGrid) {
      for (const nRatio of ratioGrid) {
        const alpha = nRatio * beta;
        // Exact integral of exponential excitation kernel over [0, T]
        let excIntegral = 0;
        const preEvents: number[] = [];
        for (const stream of streams) {
          let r = 0;
          for (let i = 0; i < stream.length; i++) {
            const ti = stream[i];
            if (i > 0) {
              const dt = Math.max(0, ti - stream[i - 1]);
              r = Math.exp(-beta * dt) * (1 + r);
            } else {
              r = 0;
            }
            preEvents.push(r);
            const rem = Math.max(0, horizonBars - ti);
            excIntegral += (alpha / beta) * (1 - Math.exp(-beta * rem));
          }
        }
        for (const muFrac of muFracGrid) {
          const mu = Math.max(1e-4, poisRate * muFrac);
          let ll = -mu * totalT - excIntegral;
          for (let i = 0; i < preEvents.length; i++) {
            const lam = mu + alpha * preEvents[i];
            ll += Math.log(Math.max(1e-9, lam));
          }
          if (ll > bestLl) {
            bestLl = ll;
            bestMu = mu;
            bestAlpha = alpha;
            bestBeta = beta;
          }
        }
      }
    }
  }

  const branchingRatio = bestBeta > 0 ? bestAlpha / bestBeta : 0;
  const halfLifeBars = Math.LN2 / Math.max(0.05, bestBeta);
  const llGain = Math.max(0, bestLl - poissonLl);

  return {
    process,
    eventCount,
    streamCount: streams.length,
    muBaseRate: Number(bestMu.toFixed(4)),
    alphaExcitation: Number(bestAlpha.toFixed(4)),
    betaDecay: Number(bestBeta.toFixed(3)),
    branchingRatio: Number(branchingRatio.toFixed(3)),
    halfLifeBars: Number(halfLifeBars.toFixed(2)),
    halfLifeMinutes: Number((halfLifeBars * 15).toFixed(0)),
    llGainVsPoisson: Number(llGain.toFixed(2)),
    isSelfExciting: branchingRatio >= 0.25 && llGain >= 2.0,
  };
}

function summarizeHawkesBucket(
  key: string,
  label: string,
  rows: ReadonlyArray<WfoShadowRow>
): HawkesBucketRow {
  const wins = rows.filter(isWin).length;
  const sum = rows.reduce((s, r) => s + (r.virtualNetPnlPct ?? 0), 0);
  return {
    key,
    label,
    count: rows.length,
    winRatePct: rows.length > 0 ? Number(((wins / rows.length) * 100).toFixed(1)) : null,
    avgNetPnlPct: rows.length > 0 ? Number((sum / rows.length).toFixed(3)) : null,
    sumNetPnlPct: Number(sum.toFixed(2)),
    slHits: rows.filter((r) => r.exitReason === 'SL').length,
  };
}

export function computeImpactHawkesShadowReport(
  rows: ReadonlyArray<WfoShadowRow>
): ImpactHawkesShadowReport | null {
  const timeline = buildChronologicalTimeline(rows);
  const items = timeline.items;
  if (items.length < 6) return null;

  // --- A. Almgren-Chriss / Square-Root Market Impact Decomposition ---
  // Proxy participation intensity from standardized volume Z + friction inversion + impact Z
  const impactScored = items.map((it) => {
    const r = it.row;
    const atrNorm = Math.max(0.4, Math.min(2.5, r.atrNorm ?? 1.0));
    const volZ = typeof r.czarVolZ === 'number' && Number.isFinite(r.czarVolZ) ? r.czarVolZ : 0;
    const impZ =
      typeof r.obsReturnImpactZ === 'number' && Number.isFinite(r.obsReturnImpactZ)
        ? r.obsReturnImpactZ
        : typeof r.obsRangeImpactZ === 'number' && Number.isFinite(r.obsRangeImpactZ)
          ? r.obsRangeImpactZ
          : 0;
    const friction =
      typeof r.czarLiquidityFriction === 'number' && Number.isFinite(r.czarLiquidityFriction)
        ? Math.max(0.15, Math.min(4.0, r.czarLiquidityFriction))
        : 1.0;

    // Normalized participation proxy (Q/V relative scale, strictly positive & causal)
    const partProxy = Math.max(0.1, Math.min(6.0, Math.exp(0.35 * volZ + 0.25 * impZ) / Math.sqrt(friction)));
    // Square-root impact drag budget (bps): Y * sigma_bar_bps * sqrt(partProxy)
    const estSigmaBarBps = 22 * atrNorm;
    const estImpactDragBps = Math.max(1.5, Math.min(28, 0.22 * estSigmaBarBps * Math.sqrt(partProxy)));
    const rawPnl = r.virtualNetPnlPct!;
    const adjPnl = rawPnl - estImpactDragBps / 100;
    const absDisp = Math.max(0.01, Math.abs(rawPnl));

    return {
      it,
      partProxy,
      estImpactDragBps,
      rawPnl,
      adjPnl,
      absDisp,
    };
  });

  // Log-log OLS for empirical impact exponent delta: ln(|ΔP|) ~ α + δ * ln(partProxy)
  const xs = impactScored.map((d) => Math.log(d.partProxy));
  const ys = impactScored.map((d) => Math.log(d.absDisp));
  const mx = mean(xs)!;
  const my = mean(ys)!;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  const empiricalImpactExponent = den > 1e-6 ? Number((num / den).toFixed(3)) : null;
  const sqrtLawResidual =
    empiricalImpactExponent !== null ? Number((empiricalImpactExponent - 0.5).toFixed(3)) : null;
  const avgEstImpactDragBps = Number((mean(impactScored.map((d) => d.estImpactDragBps)) ?? 0).toFixed(1));

  // Split into 3 Almgren-Chriss urgency tertiles by estimated impact cost
  const sortedImpact = [...impactScored].sort((a, b) => a.estImpactDragBps - b.estImpactDragBps);
  const t1 = Math.floor(sortedImpact.length / 3);
  const t2 = Math.floor((sortedImpact.length * 2) / 3);
  const bucketDefs = [
    { key: 'low-impact', label: 'Low-Impact / Absorb (Q1)', slice: sortedImpact.slice(0, t1) },
    { key: 'balanced', label: 'Balanced Execution (Q2)', slice: sortedImpact.slice(t1, t2) },
    { key: 'high-impact', label: 'High-Impact / Fragile (Q3)', slice: sortedImpact.slice(t2) },
  ];
  const urgencyBuckets: ImpactUrgencyBucket[] = bucketDefs.map((b) => {
    const n = b.slice.length;
    const wins = b.slice.filter((x) => isWin(x.it.row)).length;
    return {
      key: b.key,
      label: b.label,
      count: n,
      winRatePct: n > 0 ? Number(((wins / n) * 100).toFixed(1)) : null,
      rawAvgPct: n > 0 ? Number((mean(b.slice.map((x) => x.rawPnl)) ?? 0).toFixed(3)) : null,
      estImpactDragBps: n > 0 ? Number((mean(b.slice.map((x) => x.estImpactDragBps)) ?? 0).toFixed(1)) : null,
      impactAdjAvgPct: n > 0 ? Number((mean(b.slice.map((x) => x.adjPnl)) ?? 0).toFixed(3)) : null,
      slHits: b.slice.filter((x) => x.it.row.exitReason === 'SL').length,
    };
  });

  // --- B. Causal Discrete-Time Hawkes Process (Entries & Adverse Exits) ---
  const byStream = new Map<string, TimelineRow[]>();
  for (const it of items) {
    const k = `${it.row.strategy}|${it.row.symbol}`;
    const arr = byStream.get(k) ?? [];
    arr.push(it);
    byStream.set(k, arr);
  }

  const horizonBars = Math.max(4, timeline.totalBars);
  const entryStreams: number[][] = [];
  const lossStreams: number[][] = [];
  for (const stream of byStream.values()) {
    // Deduplicate entry bars as well for safety (0 collisions on live CSV)
    entryStreams.push(Array.from(new Set(stream.map((x) => x.barSeq))).sort((a, b) => a - b));
    // Deduplicate adverse-loss exit bars so simultaneous EOD/SL batch closes
    // (e.g., 8 stacked trades stopping out on the same bar) do not create dt=0 MLE spikes
    const lossEnds = Array.from(
      new Set(
        stream
          .filter((x) => !isWin(x.row) || x.row.exitReason === 'SL')
          .map((x) => x.endSeq)
      )
    ).sort((a, b) => a - b);
    lossStreams.push(lossEnds);
  }

  const hawkesEntryFit = fitDiscreteHawkes(entryStreams, 'Entry-Arrival', horizonBars);
  const hawkesLossFit = fitDiscreteHawkes(lossStreams, 'Adverse-Loss', horizonBars);

  // Compute strictly causal excitation intensity at each row's entry time t
  const entryIso: WfoShadowRow[] = [];
  const entryMod: WfoShadowRow[] = [];
  const entryBurst: WfoShadowRow[] = [];
  const lossIso: WfoShadowRow[] = [];
  const lossBurst: WfoShadowRow[] = [];

  const betaE = Math.max(0.15, hawkesEntryFit.betaDecay);
  const betaL = Math.max(0.15, hawkesLossFit.betaDecay);

  for (const stream of byStream.values()) {
    const sorted = [...stream].sort((a, b) => a.barSeq - b.barSeq);
    const priorEntryTimes: number[] = [];
    const resolvedLosses: Array<{ exitSeq: number; isSl: boolean }> = [];

    for (const it of sorted) {
      const t = it.barSeq;
      let excEntry = 0;
      for (const ti of priorEntryTimes) {
        if (ti < t) excEntry += Math.exp(-betaE * (t - ti));
      }
      // Strictly causal adverse memory: ONLY include losing trades whose exit already completed (exitSeq < t)
      let excLoss = 0;
      for (const le of resolvedLosses) {
        if (le.exitSeq < t) {
          excLoss += (le.isSl ? 2.0 : 1.0) * Math.exp(-betaL * (t - le.exitSeq));
        }
      }

      if (excEntry < 0.25) entryIso.push(it.row);
      else if (excEntry < 1.1) entryMod.push(it.row);
      else entryBurst.push(it.row);

      if (excLoss < 0.35) lossIso.push(it.row);
      else lossBurst.push(it.row);

      priorEntryTimes.push(t);
      if (!isWin(it.row) || it.row.exitReason === 'SL') {
        resolvedLosses.push({ exitSeq: it.endSeq, isSl: it.row.exitReason === 'SL' });
      }
    }
  }

  return {
    sampleCount: items.length,
    empiricalImpactExponent,
    sqrtLawResidual,
    avgEstImpactDragBps,
    urgencyBuckets,
    hawkesEntryFit,
    hawkesLossFit,
    entryExcitationBuckets: [
      summarizeHawkesBucket('entry-isolated', 'Isolated Entry (exc < 0.25)', entryIso),
      summarizeHawkesBucket('entry-moderate', 'Moderate Repeat (0.25–1.10)', entryMod),
      summarizeHawkesBucket('entry-burst', 'Self-Excited Burst (≥ 1.10)', entryBurst),
    ],
    lossExcitationBuckets: [
      summarizeHawkesBucket('loss-cool', 'No Recent Adverse Memory', lossIso),
      summarizeHawkesBucket('loss-hot', 'Active Loss/SL Excitation (≥ 0.35)', lossBurst),
    ],
  };
}
