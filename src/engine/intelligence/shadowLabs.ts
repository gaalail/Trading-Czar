import { getUsMarketCloseScheduleForTimestamp } from '../data/marketCalendar';
import { getEtMinutesFromTimestamp } from '../risk';
import { computeSessionCensoring, DEFAULT_STRATEGY_META_WEIGHTS } from '../strategies';
import type { StrategyId } from '../types';
import type { WfoShadowRow } from './shadowCsvAnalyzer';

export interface MetaTargetBenchmarkRow {
  label: string;
  thresholdPct: number;
  ratePct: number;
  brier: number;
  constBrier: number;
  bssPct: number;
  recenteredBrier: number;
  auc: number | null;
}

export interface MetaReliabilityBin {
  label: string;
  count: number;
  avgPredPct: number;
  actualWrPct: number;
}

export interface MetaCalibrationLabSlice {
  strategy: string;
  count: number;
  winRatePct: number;
  avgPredPct: number;
  gapPp: number;
  brier: number;
  uncertainty: number;
  reliability: number;
  resolution: number;
  meanBiasSq: number;
  auc: number | null;
  logitShiftNeeded: number;
  recenteredBrier: number;
  plattSlope: number;
  plattIntercept: number;
  plattBrier: number;
  metaCorrPnl: number | null;
  preCzarCorrPnl: number | null;
  postCzarCorrPnl: number | null;
  uncensoredAvgPredPct: number | null;
  uncensoredBrier: number | null;
  uncensoredAuc: number | null;
  censoredRowsCount: number;
  uniqueSymbols: number;
  uniqueBars: number;
  icc: number;
  deff: number;
  effectiveN: number;
  targets: MetaTargetBenchmarkRow[];
  bins: MetaReliabilityBin[];
}

export interface CzarVetoSlice {
  key: string;
  label: string;
  count: number;
  winRatePct: number | null;
  avgNetPnlPct: number | null;
  sumNetPnlPct: number;
}

export interface CzarVetoOnlyShadowReport {
  vetoOnlySummary: CzarVetoSlice[];
  isolatedCrossTab: CzarVetoSlice[];
  byStrategy: Array<{
    strategy: string;
    vetoOnlyHold: CzarVetoSlice;
    scoreRejected: CzarVetoSlice;
    czarOnlyAdmitted: CzarVetoSlice;
    quantOnlyAdmitted: CzarVetoSlice;
    bothAdmitted: CzarVetoSlice;
    passUnchanged: CzarVetoSlice;
  }>;
}

export interface LiquidityDemeanedRow {
  regime: string;
  count: number;
  winRatePct: number | null;
  rawAvgPct: number | null;
  medianPct: number | null;
  sdPct: number | null;
  slHits: number;
  sleeveDemeanedPct: number | null;
  barDemeanedPct: number | null;
  dedupCount: number;
  dedupAvgPct: number | null;
}

export interface LiquiditySpreadTest {
  label: string;
  diffBps: number | null;
  seBps: number | null;
  tStat: number | null;
  nA: number;
  nB: number;
}

export interface LiquidityImpactShadowLabReport {
  impactFieldUsed: 'ObsReturnImpactZ' | 'ObsRangeImpactZ' | 'Mixed';
  byRegime: LiquidityDemeanedRow[];
  participationByWindow: CzarVetoSlice[];
  fragileImpactCombos: CzarVetoSlice[];
  dedupSpreadTests: LiquiditySpreadTest[];
}

export interface CrSessionSplitRow {
  strategy: string;
  windowKey: 'ALL' | 'MORNING' | 'MIDDAY' | 'LATE';
  windowLabel: string;
  count: number;
  avgPredPct: number | null;
  actualWrPct: number | null;
  gapPp: number | null;
  brier: number | null;
  constBrier: number | null;
  bssPct: number | null;
  recenteredBrier: number | null;
  aucPWin: number | null;
  corrEvPnl: number | null;
  evPosCount: number;
  evPosAvgPct: number | null;
  evPosWrPct: number | null;
  evNegCount: number;
  evNegAvgPct: number | null;
  evNegWrPct: number | null;
}

function isWin(r: WfoShadowRow): boolean {
  if (r.outcomeLabel !== null) return r.outcomeLabel === 1;
  return (r.virtualNetPnlPct ?? 0) > 0;
}

function mean(vals: ReadonlyArray<number>): number | null {
  if (vals.length === 0) return null;
  return vals.reduce((s, v) => s + v, 0) / vals.length;
}

function median(vals: ReadonlyArray<number>): number | null {
  if (vals.length === 0) return null;
  const sorted = [...vals].sort((a, b) => a - b);
  const m = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
}

function stdDev(vals: ReadonlyArray<number>): number | null {
  if (vals.length < 2) return null;
  const m = mean(vals)!;
  return Math.sqrt(vals.reduce((s, v) => s + (v - m) ** 2, 0) / vals.length);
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

function getEtHourMinutes(openedTime: string): number {
  const match = (openedTime || '').match(/(\d{2}):(\d{2})/);
  if (!match) return 12 * 60;
  return Number(match[1]) * 60 + Number(match[2]);
}

function classifySessionWindow(openedTime: string): 'MORNING' | 'MIDDAY' | 'LATE' {
  const mins = getEtHourMinutes(openedTime);
  if (mins < 11 * 60) return 'MORNING';
  if (mins >= 14 * 60 + 30) return 'LATE';
  return 'MIDDAY';
}

function summarizeSlice(
  key: string,
  label: string,
  rows: ReadonlyArray<WfoShadowRow>
): CzarVetoSlice {
  const res = rows.filter((r) => r.status === 'RESOLVED' && r.virtualNetPnlPct !== null);
  const wins = res.filter(isWin).length;
  const sum = res.reduce((s, r) => s + (r.virtualNetPnlPct ?? 0), 0);
  return {
    key,
    label,
    count: res.length,
    winRatePct: res.length > 0 ? Number(((wins / res.length) * 100).toFixed(1)) : null,
    avgNetPnlPct: res.length > 0 ? Number((sum / res.length).toFixed(3)) : null,
    sumNetPnlPct: Number(sum.toFixed(2)),
  };
}

function computeMetaSlice(
  strategy: string,
  subset: ReadonlyArray<WfoShadowRow>
): MetaCalibrationLabSlice | null {
  const pts = subset
    .filter(
      (r) =>
        r.status === 'RESOLVED' &&
        r.virtualNetPnlPct !== null &&
        r.metaPassProb !== null &&
        Number.isFinite(r.metaPassProb)
    )
    .map((r) => {
      const p = r.metaPassProb!;
      const y: 0 | 1 = isWin(r) ? 1 : 0;
      const pnl = r.virtualNetPnlPct!;
      const defaultPenalty =
        DEFAULT_STRATEGY_META_WEIGHTS[r.strategy as StrategyId]?.sessionCensoringPenalty ?? -1.45;
      const censoring =
        typeof r.metaSessionCensoring === 'number' && Number.isFinite(r.metaSessionCensoring)
          ? r.metaSessionCensoring
          : (() => {
              const strict = computeSessionCensoring(r.openedAt, true);
              if (strict > 0 || getEtMinutesFromTimestamp(r.openedAt) !== null) return strict;
              const assumedMins = getEtMinutesFromTimestamp(r.openedAt, { assumeNaiveTimezone: 'America/New_York' });
              if (assumedMins === null) return 0;
              const { flattenMins } = getUsMarketCloseScheduleForTimestamp(r.openedAt);
              const remainingBars = Math.max(0, Math.floor((flattenMins - (assumedMins + 15)) / 15));
              if (remainingBars >= 12) return 0;
              return Number(
                Math.min(1, Math.max(0, 1 - Math.sqrt(remainingBars / 12))).toFixed(4)
              );
            })();
      const pUncensored =
        typeof r.metaUncensoredProb === 'number' && Number.isFinite(r.metaUncensoredProb)
          ? r.metaUncensoredProb
          : sigmoid(safeLogit(p) - defaultPenalty * censoring);
      return {
        p,
        pUncensored,
        censoring,
        y,
        pnl,
        preCzarProb: r.preCzarProb,
        postCzarProb: r.postCzarProb,
        symbol: r.symbol,
        ts: r.openedAt,
      };
    });

  if (pts.length < 4) return null;

  const n = pts.length;
  const oBar = pts.reduce((s, x) => s + x.y, 0) / n;
  const pBar = pts.reduce((s, x) => s + x.p, 0) / n;
  const unc = oBar * (1 - oBar);
  const brier = pts.reduce((s, x) => s + (x.p - x.y) ** 2, 0) / n;
  const meanBiasSq = (pBar - oBar) ** 2;

  const binSpecs: Array<{ label: string; min: number; max: number }> = [
    { label: '0–20%', min: 0, max: 0.2 },
    { label: '20–30%', min: 0.2, max: 0.3 },
    { label: '30–40%', min: 0.3, max: 0.4 },
    { label: '40–50%', min: 0.4, max: 0.5 },
    { label: '50–60%', min: 0.5, max: 0.6 },
    { label: '60%+', min: 0.6, max: 1.01 },
  ];

  let reliability = 0;
  let resolution = 0;
  const bins: MetaReliabilityBin[] = [];
  for (const spec of binSpecs) {
    const members = pts.filter((x) => x.p >= spec.min && x.p < spec.max);
    if (members.length === 0) continue;
    const fk = members.reduce((s, x) => s + x.p, 0) / members.length;
    const ok = members.reduce((s, x) => s + x.y, 0) / members.length;
    reliability += (members.length / n) * (fk - ok) ** 2;
    resolution += (members.length / n) * (ok - oBar) ** 2;
    bins.push({
      label: spec.label,
      count: members.length,
      avgPredPct: Number((fk * 100).toFixed(1)),
      actualWrPct: Number((ok * 100).toFixed(1)),
    });
  }

  // Solve logit intercept shift alpha so mean(sigmoid(logit(p) + alpha)) === oBar
  let lo = -5;
  let hi = 5;
  const logits = pts.map((x) => safeLogit(x.p));
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    const m = logits.reduce((s, l) => s + sigmoid(l + mid), 0) / n;
    if (m < oBar) lo = mid;
    else hi = mid;
  }
  const logitShiftNeeded = (lo + hi) / 2;
  const recenteredBrier =
    pts.reduce((s, x, i) => s + (sigmoid(logits[i] + logitShiftNeeded) - x.y) ** 2, 0) / n;

  // Shadow-only L2-regularized Platt recalibration: sigmoid(a * logit(p) + b)
  let plattA = 1.0;
  let plattB = logitShiftNeeded;
  const regLambda = 0.05;
  for (let iter = 0; iter < 60; iter++) {
    let gA = 0;
    let gB = 0;
    let hAA = regLambda;
    let hAB = 0;
    let hBB = 1e-4;
    for (let i = 0; i < n; i++) {
      const li = logits[i];
      const pi = sigmoid(plattA * li + plattB);
      const err = pi - pts[i].y;
      const w = Math.max(1e-5, pi * (1 - pi));
      gA += err * li;
      gB += err;
      hAA += w * li * li;
      hAB += w * li;
      hBB += w;
    }
    gA += regLambda * (plattA - 1.0);
    const det = hAA * hBB - hAB * hAB;
    if (Math.abs(det) < 1e-12) break;
    const stepA = (hBB * gA - hAB * gB) / det;
    const stepB = (-hAB * gA + hAA * gB) / det;
    plattA = Math.min(3.5, Math.max(0.05, plattA - Math.min(0.5, Math.max(-0.5, stepA))));
    plattB = Math.min(5.0, Math.max(-5.0, plattB - Math.min(0.5, Math.max(-0.5, stepB))));
    if (Math.abs(stepA) < 1e-4 && Math.abs(stepB) < 1e-4) break;
  }
  const plattBrier =
    pts.reduce((s, x, i) => s + (sigmoid(plattA * logits[i] + plattB) - x.y) ** 2, 0) / n;

  const metaCorrPnl = computeCorr(
    pts.map((x) => x.p),
    pts.map((x) => x.pnl)
  );
  const prePairs = pts.filter((x) => typeof x.preCzarProb === 'number' && Number.isFinite(x.preCzarProb));
  const preCzarCorrPnl = computeCorr(
    prePairs.map((x) => x.preCzarProb!),
    prePairs.map((x) => x.pnl)
  );
  const postPairs = pts.filter((x) => typeof x.postCzarProb === 'number' && Number.isFinite(x.postCzarProb));
  const postCzarCorrPnl = computeCorr(
    postPairs.map((x) => x.postCzarProb!),
    postPairs.map((x) => x.pnl)
  );

  const uncensoredAvgP = pts.reduce((s, x) => s + x.pUncensored, 0) / n;
  const uncensoredBrier = pts.reduce((s, x) => s + (x.pUncensored - x.y) ** 2, 0) / n;
  const uncensoredAuc = computeAuc(pts.map((x) => ({ x: x.pUncensored, y: x.y })));
  const auc = computeAuc(pts.map((x) => ({ x: x.p, y: x.y })));

  // Parallel win-magnitude targets (with BSS & intercept-recentered Brier for target-alignment clarity)
  const targets: MetaTargetBenchmarkRow[] = [0.0, 0.1, 0.2, 0.3].map((thr) => {
    const yArr: Array<0 | 1> = pts.map((x) => (x.pnl > thr ? 1 : 0));
    const rate = yArr.reduce<number>((s, v) => s + v, 0) / n;
    const constB = rate * (1 - rate);
    const tBrier = pts.reduce((s, x, i) => s + (x.p - yArr[i]) ** 2, 0) / n;
    let rLo = -5;
    let rHi = 5;
    for (let k = 0; k < 40; k++) {
      const mid = (rLo + rHi) / 2;
      const m = logits.reduce((s, l) => s + sigmoid(l + mid), 0) / n;
      if (m < rate) rLo = mid;
      else rHi = mid;
    }
    const shift = (rLo + rHi) / 2;
    const recB = pts.reduce((s, _, i) => s + (sigmoid(logits[i] + shift) - yArr[i]) ** 2, 0) / n;
    const bss = constB > 1e-6 ? (1 - tBrier / constB) * 100 : 0;
    const tAuc = computeAuc(pts.map((x, i) => ({ x: x.p, y: yArr[i] })));
    return {
      label: `net > ${thr.toFixed(1)}%`,
      thresholdPct: thr,
      ratePct: Number((rate * 100).toFixed(1)),
      brier: Number(tBrier.toFixed(4)),
      constBrier: Number(constB.toFixed(4)),
      bssPct: Number(bss.toFixed(1)),
      recenteredBrier: Number(recB.toFixed(4)),
      auc: tAuc !== null ? Number(tAuc.toFixed(3)) : null,
    };
  });

  // Within-bar clustering / effective sample size estimate
  const uniqueSymbols = new Set(pts.map((x) => x.symbol)).size;
  const byBar = new Map<string, typeof pts>();
  for (const x of pts) {
    const arr = byBar.get(x.ts);
    if (arr) arr.push(x);
    else byBar.set(x.ts, [x]);
  }
  const uniqueBars = byBar.size;
  let icc = 0;
  let deff = 1;
  if (uniqueBars > 1 && n > uniqueBars) {
    let ssb = 0;
    let ssw = 0;
    let sumSqCluster = 0;
    for (const members of byBar.values()) {
      const mk = members.reduce((s, x) => s + x.y, 0) / members.length;
      ssb += members.length * (mk - oBar) ** 2;
      for (const x of members) ssw += (x.y - mk) ** 2;
      sumSqCluster += members.length ** 2;
    }
    const msb = ssb / (uniqueBars - 1);
    const msw = ssw / (n - uniqueBars);
    const n0 = (n - sumSqCluster / n) / (uniqueBars - 1);
    const denom = msb + (n0 - 1) * msw;
    if (denom > 1e-9) {
      icc = Math.max(0, (msb - msw) / denom);
      const avgCluster = n / uniqueBars;
      deff = 1 + (avgCluster - 1) * icc;
    }
  }

  return {
    strategy,
    count: n,
    winRatePct: Number((oBar * 100).toFixed(1)),
    avgPredPct: Number((pBar * 100).toFixed(1)),
    gapPp: Number(((pBar - oBar) * 100).toFixed(1)),
    brier: Number(brier.toFixed(4)),
    uncertainty: Number(unc.toFixed(4)),
    reliability: Number(reliability.toFixed(4)),
    resolution: Number(resolution.toFixed(4)),
    meanBiasSq: Number(meanBiasSq.toFixed(4)),
    auc: auc !== null ? Number(auc.toFixed(3)) : null,
    logitShiftNeeded: Number(logitShiftNeeded.toFixed(3)),
    recenteredBrier: Number(recenteredBrier.toFixed(4)),
    plattSlope: Number(plattA.toFixed(3)),
    plattIntercept: Number(plattB.toFixed(3)),
    plattBrier: Number(plattBrier.toFixed(4)),
    metaCorrPnl: metaCorrPnl !== null ? Number(metaCorrPnl.toFixed(3)) : null,
    preCzarCorrPnl: preCzarCorrPnl !== null ? Number(preCzarCorrPnl.toFixed(3)) : null,
    postCzarCorrPnl: postCzarCorrPnl !== null ? Number(postCzarCorrPnl.toFixed(3)) : null,
    uncensoredAvgPredPct: Number((uncensoredAvgP * 100).toFixed(1)),
    uncensoredBrier: Number(uncensoredBrier.toFixed(4)),
    uncensoredAuc: uncensoredAuc !== null ? Number(uncensoredAuc.toFixed(3)) : null,
    censoredRowsCount: pts.filter((x) => x.censoring > 0).length,
    uniqueSymbols,
    uniqueBars,
    icc: Number(icc.toFixed(3)),
    deff: Number(deff.toFixed(2)),
    effectiveN: Number((n / Math.max(1, deff)).toFixed(1)),
    targets,
    bins,
  };
}

export function computeMetaCalibrationShadowLab(
  rows: ReadonlyArray<WfoShadowRow>
): MetaCalibrationLabSlice[] {
  const strategies = Array.from(new Set(rows.map((r) => r.strategy))).sort();
  const slices: MetaCalibrationLabSlice[] = [];
  const all = computeMetaSlice('ALL', rows);
  if (all) slices.push(all);
  for (const s of strategies) {
    const sl = computeMetaSlice(
      s,
      rows.filter((r) => r.strategy === s)
    );
    if (sl) slices.push(sl);
  }
  return slices;
}

export function computeCzarVetoOnlyShadow(
  rows: ReadonlyArray<WfoShadowRow>
): CzarVetoOnlyShadowReport {
  const resolved = rows.filter((r) => r.status === 'RESOLVED' && r.virtualNetPnlPct !== null);
  const isVetoOnlyHold = (r: WfoShadowRow) =>
    r.czarVetoOnlyAction === 'HOLD' || r.blockedStage === 'CZAR_HARD_VETO';

  const vetoOnlySummary: CzarVetoSlice[] = [
    summarizeSlice(
      'veto-only-pass',
      'Veto-Only PASS (no hard fracture veto)',
      resolved.filter((r) => !isVetoOnlyHold(r))
    ),
    summarizeSlice(
      'veto-only-hold',
      'Veto-Only HOLD (hard fracture / stall veto)',
      resolved.filter(isVetoOnlyHold)
    ),
    summarizeSlice(
      'score-rejected',
      'Czar Score-Shift Rejected (rejected-by-czar-score)',
      resolved.filter((r) => r.admissionEffect === 'rejected-by-czar-score')
    ),
  ];

  const classifyCross = (r: WfoShadowRow): string => {
    const c = r.admissionEffect;
    const q = r.quantAdmissionEffect;
    if (c === 'admitted-by-czar' && q === 'admitted-by-quant') return 'both-admitted';
    if (c === 'admitted-by-czar') return 'czar-only-admitted';
    if (q === 'admitted-by-quant') return 'quant-only-admitted';
    if (c === 'rejected-by-czar-score' && q === 'rejected-by-quant') return 'both-rejected';
    if (c === 'rejected-by-czar-score') return 'czar-only-rejected';
    if (q === 'rejected-by-quant') return 'quant-only-rejected';
    if (c === 'pass-unchanged' && (q === 'pass-unchanged' || q === 'none' || !q)) {
      return 'pass-unchanged';
    }
    return 'fail-unchanged';
  };

  const crossSpecs: Array<[string, string]> = [
    ['both-admitted', 'Both Admitted (Czar + Quant)'],
    ['czar-only-admitted', 'Czar-Only Admitted'],
    ['quant-only-admitted', 'Quant-Only Admitted'],
    ['pass-unchanged', 'Pass Unchanged (Both)'],
    ['czar-only-rejected', 'Czar-Only Rejected (Score Shift)'],
    ['quant-only-rejected', 'Quant-Only Rejected'],
    ['both-rejected', 'Both Rejected'],
    ['fail-unchanged', 'Fail Unchanged'],
  ];

  const isolatedCrossTab = crossSpecs
    .map(([key, label]) =>
      summarizeSlice(
        key,
        label,
        resolved.filter((r) => classifyCross(r) === key)
      )
    )
    .filter((s) => s.count > 0);

  const strategies = Array.from(new Set(resolved.map((r) => r.strategy))).sort();
  const byStrategy = strategies.map((strategy) => {
    const sRows = resolved.filter((r) => r.strategy === strategy);
    return {
      strategy,
      vetoOnlyHold: summarizeSlice(`${strategy}:veto`, 'Veto-Only HOLD', sRows.filter(isVetoOnlyHold)),
      scoreRejected: summarizeSlice(
        `${strategy}:score-rej`,
        'Score Rejected',
        sRows.filter((r) => r.admissionEffect === 'rejected-by-czar-score')
      ),
      czarOnlyAdmitted: summarizeSlice(
        `${strategy}:czar-only`,
        'Czar-Only Admitted',
        sRows.filter((r) => classifyCross(r) === 'czar-only-admitted')
      ),
      quantOnlyAdmitted: summarizeSlice(
        `${strategy}:quant-only`,
        'Quant-Only Admitted',
        sRows.filter((r) => classifyCross(r) === 'quant-only-admitted')
      ),
      bothAdmitted: summarizeSlice(
        `${strategy}:both-adm`,
        'Both Admitted',
        sRows.filter((r) => classifyCross(r) === 'both-admitted')
      ),
      passUnchanged: summarizeSlice(
        `${strategy}:pass`,
        'Pass Unchanged',
        sRows.filter((r) => classifyCross(r) === 'pass-unchanged')
      ),
    };
  });

  return {
    vetoOnlySummary,
    isolatedCrossTab,
    byStrategy,
  };
}

export function computeLiquidityImpactShadowLab(
  rows: ReadonlyArray<WfoShadowRow>
): LiquidityImpactShadowLabReport {
  const resolved = rows.filter((r) => r.status === 'RESOLVED' && r.virtualNetPnlPct !== null);
  const sleeveMeans = new Map<string, number>();
  const barMeans = new Map<string, number>();
  const sAcc = new Map<string, number[]>();
  const bAcc = new Map<string, number[]>();

  for (const r of resolved) {
    const pnl = r.virtualNetPnlPct!;
    const sa = sAcc.get(r.strategy) ?? [];
    sa.push(pnl);
    sAcc.set(r.strategy, sa);
    const ba = bAcc.get(r.openedAt) ?? [];
    ba.push(pnl);
    bAcc.set(r.openedAt, ba);
  }
  for (const [k, vals] of sAcc.entries()) sleeveMeans.set(k, mean(vals) ?? 0);
  for (const [k, vals] of bAcc.entries()) barMeans.set(k, mean(vals) ?? 0);

  // Deduplicate across sleeves on (Symbol, OpenedAt)
  const uniqMap = new Map<string, WfoShadowRow>();
  for (const r of resolved) {
    const key = `${r.symbol}|${r.openedAt}`;
    if (!uniqMap.has(key)) uniqMap.set(key, r);
  }
  const uniqRows = Array.from(uniqMap.values());

  const regimes = ['absorption', 'neutral', 'participation', 'fragile-vacuum'];
  const byRegime: LiquidityDemeanedRow[] = regimes.map((regime) => {
    const sub = resolved.filter((r) => r.czarLiquidityRegime === regime);
    const pnls = sub.map((r) => r.virtualNetPnlPct!);
    const sDem = sub.map((r) => r.virtualNetPnlPct! - (sleeveMeans.get(r.strategy) ?? 0));
    const bDem = sub.map((r) => r.virtualNetPnlPct! - (barMeans.get(r.openedAt) ?? 0));
    const dedupSub = uniqRows.filter((r) => r.czarLiquidityRegime === regime);
    const dedupPnls = dedupSub.map((r) => r.virtualNetPnlPct!);
    const wins = sub.filter(isWin).length;
    return {
      regime,
      count: sub.length,
      winRatePct: sub.length > 0 ? Number(((wins / sub.length) * 100).toFixed(1)) : null,
      rawAvgPct: sub.length > 0 ? Number((mean(pnls) ?? 0).toFixed(3)) : null,
      medianPct: sub.length > 0 ? Number((median(pnls) ?? 0).toFixed(3)) : null,
      sdPct: sdRound(stdDev(pnls)),
      slHits: sub.filter((r) => r.exitReason === 'SL').length,
      sleeveDemeanedPct: sub.length > 0 ? Number((mean(sDem) ?? 0).toFixed(3)) : null,
      barDemeanedPct: sub.length > 0 ? Number((mean(bDem) ?? 0).toFixed(3)) : null,
      dedupCount: dedupSub.length,
      dedupAvgPct: dedupSub.length > 0 ? Number((mean(dedupPnls) ?? 0).toFixed(3)) : null,
    };
  });

  const partRows = resolved.filter((r) => r.czarLiquidityRegime === 'participation');
  const participationByWindow: CzarVetoSlice[] = [
    summarizeSlice(
      'part-morning',
      'Morning Breakout (< 11:00 ET)',
      partRows.filter((r) => classifySessionWindow(r.openedTime) === 'MORNING')
    ),
    summarizeSlice(
      'part-midday',
      'Midday Continuation (11:00–14:29 ET)',
      partRows.filter((r) => classifySessionWindow(r.openedTime) === 'MIDDAY')
    ),
    summarizeSlice(
      'part-late',
      'Late / EOD (≥ 14:30 ET)',
      partRows.filter((r) => classifySessionWindow(r.openedTime) === 'LATE')
    ),
  ];

  const retImpCount = resolved.filter(
    (r) => typeof r.obsReturnImpactZ === 'number' && Number.isFinite(r.obsReturnImpactZ)
  ).length;
  const impactFieldUsed: LiquidityImpactShadowLabReport['impactFieldUsed'] =
    retImpCount === resolved.length && resolved.length > 0
      ? 'ObsReturnImpactZ'
      : retImpCount > 0
        ? 'Mixed'
        : 'ObsRangeImpactZ';

  const isHighImpact = (r: WfoShadowRow): boolean => {
    const val =
      typeof r.obsReturnImpactZ === 'number' && Number.isFinite(r.obsReturnImpactZ)
        ? r.obsReturnImpactZ
        : r.obsRangeImpactZ;
    return typeof val === 'number' && Number.isFinite(val) && val >= 0.5;
  };
  const isFragile = (r: WfoShadowRow): boolean => r.czarLiquidityRegime === 'fragile-vacuum';

  const fragileImpactCombos: CzarVetoSlice[] = [
    summarizeSlice(
      'both',
      'Fragile-Vacuum + High Impact (Z ≥ 0.5)',
      resolved.filter((r) => isFragile(r) && isHighImpact(r))
    ),
    summarizeSlice(
      'fragile-only',
      'Fragile-Vacuum Only',
      resolved.filter((r) => isFragile(r) && !isHighImpact(r))
    ),
    summarizeSlice(
      'impact-only',
      'High Impact Only (Z ≥ 0.5)',
      resolved.filter((r) => !isFragile(r) && isHighImpact(r))
    ),
    summarizeSlice(
      'calm-clean',
      'Neither (Normal / Absorbed Book)',
      resolved.filter((r) => !isFragile(r) && !isHighImpact(r))
    ),
  ];

  const welch = (label: string, a: number[], b: number[]): LiquiditySpreadTest => {
    if (a.length < 2 || b.length < 2) {
      return { label, diffBps: null, seBps: null, tStat: null, nA: a.length, nB: b.length };
    }
    const ma = mean(a)!;
    const mb = mean(b)!;
    const va = a.reduce((s, x) => s + (x - ma) ** 2, 0) / (a.length - 1);
    const vb = b.reduce((s, x) => s + (x - mb) ** 2, 0) / (b.length - 1);
    const se = Math.sqrt(va / a.length + vb / b.length);
    return {
      label,
      diffBps: Number(((ma - mb) * 100).toFixed(1)),
      seBps: Number((se * 100).toFixed(1)),
      tStat: se > 1e-9 ? Number(((ma - mb) / se).toFixed(2)) : null,
      nA: a.length,
      nB: b.length,
    };
  };

  const getDedup = (reg: string) =>
    uniqRows.filter((r) => r.czarLiquidityRegime === reg).map((r) => r.virtualNetPnlPct!);
  const absArr = getDedup('absorption');
  const neuArr = getDedup('neutral');
  const parArr = getDedup('participation');
  const fvArr = getDedup('fragile-vacuum');

  return {
    impactFieldUsed,
    byRegime,
    participationByWindow,
    fragileImpactCombos,
    dedupSpreadTests: [
      welch('absorption − fragile-vacuum', absArr, fvArr),
      welch('neutral − fragile-vacuum', neuArr, fvArr),
      welch('absorption − participation', absArr, parArr),
    ],
  };
}

function sdRound(v: number | null): number | null {
  return v !== null && Number.isFinite(v) ? Number(v.toFixed(3)) : null;
}

export function computeCompetingRisksSessionSplit(
  rows: ReadonlyArray<WfoShadowRow>
): CrSessionSplitRow[] {
  const crRows = rows.filter(
    (r) =>
      r.status === 'RESOLVED' &&
      r.virtualNetPnlPct !== null &&
      r.crPWin !== null &&
      Number.isFinite(r.crPWin)
  );
  const strategies = ['ALL', ...Array.from(new Set(crRows.map((r) => r.strategy))).sort()];
  const windows: Array<{ key: CrSessionSplitRow['windowKey']; label: string }> = [
    { key: 'ALL', label: 'All Session' },
    { key: 'MORNING', label: 'Morning (< 11:00 ET)' },
    { key: 'MIDDAY', label: 'Midday (11:00–14:29 ET)' },
    { key: 'LATE', label: 'Late (≥ 14:30 ET)' },
  ];

  const out: CrSessionSplitRow[] = [];
  for (const strategy of strategies) {
    const sBase = strategy === 'ALL' ? crRows : crRows.filter((r) => r.strategy === strategy);
    for (const w of windows) {
      const sub =
        w.key === 'ALL' ? sBase : sBase.filter((r) => classifySessionWindow(r.openedTime) === w.key);
      if (sub.length === 0) continue;
      const ys: Array<0 | 1> = sub.map((r) => (isWin(r) ? 1 : 0));
      const pWins = sub.map((r) => r.crPWin!);
      const evRows = sub.filter((r) => r.crNetEvBps !== null && Number.isFinite(r.crNetEvBps));
      const evPos = evRows.filter((r) => (r.crNetEvBps ?? 0) > 0);
      const evNeg = evRows.filter((r) => (r.crNetEvBps ?? 0) <= 0);
      const oBar = mean(ys)!;
      const pBar = mean(pWins)!;
      const constB = oBar * (1 - oBar);
      const brier = mean(sub.map((r, i) => (r.crPWin! - ys[i]) ** 2));
      const bssPct = brier !== null && constB > 1e-6 ? (1 - brier / constB) * 100 : null;
      const crLogits = pWins.map(safeLogit);
      let rLo = -5;
      let rHi = 5;
      for (let k = 0; k < 40; k++) {
        const mid = (rLo + rHi) / 2;
        const m = crLogits.reduce((s, l) => s + sigmoid(l + mid), 0) / crLogits.length;
        if (m < oBar) rLo = mid;
        else rHi = mid;
      }
      const shift = (rLo + rHi) / 2;
      const recenteredBrier =
        crLogits.reduce((s, l, i) => s + (sigmoid(l + shift) - ys[i]) ** 2, 0) / crLogits.length;
      const aucPWin = computeAuc(pWins.map((x, i) => ({ x, y: ys[i] })));
      const corrEvPnl = computeCorr(
        evRows.map((r) => r.crNetEvBps!),
        evRows.map((r) => r.virtualNetPnlPct!)
      );
      out.push({
        strategy,
        windowKey: w.key,
        windowLabel: w.label,
        count: sub.length,
        avgPredPct: Number((pBar * 100).toFixed(1)),
        actualWrPct: Number((oBar * 100).toFixed(1)),
        gapPp: Number(((pBar - oBar) * 100).toFixed(1)),
        brier: brier !== null ? Number(brier.toFixed(4)) : null,
        constBrier: Number(constB.toFixed(4)),
        bssPct: bssPct !== null ? Number(bssPct.toFixed(1)) : null,
        recenteredBrier: Number(recenteredBrier.toFixed(4)),
        aucPWin: aucPWin !== null ? Number(aucPWin.toFixed(3)) : null,
        corrEvPnl: corrEvPnl !== null ? Number(corrEvPnl.toFixed(3)) : null,
        evPosCount: evPos.length,
        evPosAvgPct:
          evPos.length > 0 ? Number((mean(evPos.map((r) => r.virtualNetPnlPct!)) ?? 0).toFixed(3)) : null,
        evPosWrPct:
          evPos.length > 0
            ? Number(((evPos.filter(isWin).length / evPos.length) * 100).toFixed(1))
            : null,
        evNegCount: evNeg.length,
        evNegAvgPct:
          evNeg.length > 0 ? Number((mean(evNeg.map((r) => r.virtualNetPnlPct!)) ?? 0).toFixed(3)) : null,
        evNegWrPct:
          evNeg.length > 0
            ? Number(((evNeg.filter(isWin).length / evNeg.length) * 100).toFixed(1))
            : null,
      });
    }
  }
  return out;
}
