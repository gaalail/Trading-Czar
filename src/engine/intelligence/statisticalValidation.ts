/**
 * Statistical Validation Utilities (Bailey & López de Prado)
 * ----------------------------------------------------------
 * Pure, dependency-free implementations of:
 *  - High-precision Normal CDF and Inverse Normal CDF (Acklam approximation)
 *  - Higher-moment statistics (skewness γ₃, Pearson kurtosis γ₄)
 *  - Probabilistic Sharpe Ratio (PSR)
 *  - Deflated Sharpe Ratio (DSR) correcting for multiple testing & non-normality
 *  - Combinatorial Purged Cross-Validation (CPCV) Probability of Backtest Overfitting (PBO)
 *
 * All Sharpe math operates in consistent per-period (non-annualized) units internally;
 * annualized figures are derived solely for display via sqrt(periodsPerYear).
 */

const EULER_MASCHERONI = 0.5772156649015329;
const INV_SQRT2 = Math.SQRT1_2;

export interface ReturnMomentStats {
  count: number;
  mean: number;
  stdDev: number;
  skewness: number;
  /** Pearson kurtosis (Normal = 3.0). */
  pearsonKurtosis: number;
  /** Excess kurtosis (Normal = 0.0). */
  excessKurtosis: number;
}

export interface PsrResult {
  sampleCount: number;
  periodSr: number;
  annualizedSr: number;
  benchmarkPeriodSr: number;
  benchmarkAnnualizedSr: number;
  /** Non-normality-adjusted standard error denominator of SR estimator. */
  srDenominator: number;
  zScore: number;
  psr: number;
  skewness: number;
  pearsonKurtosis: number;
  excessKurtosis: number;
}

export interface DsrResult extends PsrResult {
  numTrials: number;
  variancePeriodSr: number;
  expectedMaxPeriodSr: number;
  expectedMaxAnnualizedSr: number;
  dsr: number;
  verdict: 'ROBUST' | 'BORDERLINE' | 'OVERFIT_RISK' | 'LOW_SAMPLE';
}

export interface CpcvPboSplitDetail {
  splitIndex: number;
  testGroups: number[];
  trainCount: number;
  testCount: number;
  purgedCount: number;
  embargoedCount: number;
  winnerStrategyId: string;
  winnerIsPeriodSr: number;
  winnerOosPeriodSr: number;
  winnerOosAnnualizedSr: number;
  oosRelativeRank: number;
  logitLambda: number;
}

export interface CpcvPboResult {
  strategyIds: string[];
  totalObservations: number;
  numGroups: number;
  testGroups: number;
  splitCount: number;
  purgeBars: number;
  embargoBars: number;
  /** Probability of Backtest Overfitting: fraction of splits with λ < 0 (OOS rank below median). */
  pbo: number;
  /** Fraction of splits where the IS winner posted negative OOS Sharpe. */
  probNegativeOosSr: number;
  medianLogitLambda: number;
  meanLogitLambda: number;
  /** Linear regression slope of OOS Sharpe on IS Sharpe for IS winners across splits. */
  degradationSlope: number | null;
  degradationIntercept: number | null;
  degradationR2: number | null;
  avgIsAnnualizedSr: number;
  avgOosAnnualizedSr: number;
  winnerFrequency: Record<string, number>;
  /** Full-sample DSR per strategy using numTrials = M and cross-strategy Sharpe variance. */
  strategyDsr: Record<string, DsrResult | null>;
  splits: CpcvPboSplitDetail[];
}

/**
 * Standard normal CDF Φ(x) using Abramowitz & Stegun formula 7.1.26 (|error| < 1.5e-7).
 */
export function normalCdf(x: number): number {
  if (!Number.isFinite(x)) return x > 0 ? 1 : 0;
  const z = x * INV_SQRT2;
  const sign = z < 0 ? -1 : 1;
  const absZ = Math.abs(z);
  const t = 1 / (1 + 0.3275911 * absZ);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const erf = 1 - (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t) * Math.exp(-absZ * absZ);
  return 0.5 * (1 + sign * erf);
}

/**
 * Inverse standard normal CDF Φ⁻¹(p) via Peter Acklam's rational approximation
 * (max relative error < 1.15e-9 across (0, 1)).
 */
export function inverseNormalCdf(p: number): number {
  if (!Number.isFinite(p)) return 0;
  const clamped = Math.min(1 - 1e-12, Math.max(1e-12, p));

  const a1 = -3.969683028665376e1;
  const a2 = 2.209460984245205e2;
  const a3 = -2.759285104469687e2;
  const a4 = 1.383577518672690e2;
  const a5 = -3.066479806614716e1;
  const a6 = 2.506628277459239e0;

  const b1 = -5.447609879822406e1;
  const b2 = 1.615858368580409e2;
  const b3 = -1.556989798598866e2;
  const b4 = 6.680131188771972e1;
  const b5 = -1.328068155288572e1;

  const c1 = -7.784894002430293e-3;
  const c2 = -3.223964580411365e-1;
  const c3 = -2.400758277161838e0;
  const c4 = -2.549732539343734e0;
  const c5 = 4.374664141464968e0;
  const c6 = 2.938163982698783e0;

  const d1 = 7.784695709041462e-3;
  const d2 = 3.224671290700398e-1;
  const d3 = 2.445134137142996e0;
  const d4 = 3.754408661907416e0;

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (clamped < pLow) {
    const q = Math.sqrt(-2 * Math.log(clamped));
    return (
      (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
    );
  }
  if (clamped <= pHigh) {
    const q = clamped - 0.5;
    const r = q * q;
    return (
      ((((((a1 * r + a2) * r + a3) * r + a4) * r + a5) * r + a6) * q) /
      (((((b1 * r + b2) * r + b3) * r + b4) * r + b5) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - clamped));
  return -(
    (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
    ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
  );
}

/**
 * Computes sample mean, sample standard deviation (N-1), skewness γ₃, and
 * Pearson kurtosis γ₄ (where a Gaussian distribution has γ₃ = 0, γ₄ = 3).
 */
export function computeReturnMoments(values: ReadonlyArray<number>): ReturnMomentStats | null {
  const clean = values.filter((v) => Number.isFinite(v));
  const n = clean.length;
  if (n < 2) return null;

  const mean = clean.reduce((s, v) => s + v, 0) / n;
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (let i = 0; i < n; i++) {
    const d = clean[i] - mean;
    const d2 = d * d;
    m2 += d2;
    m3 += d2 * d;
    m4 += d2 * d2;
  }
  const sampleVar = m2 / Math.max(1, n - 1);
  const stdDev = Math.sqrt(sampleVar);
  const popVar = m2 / n;
  if (popVar <= 1e-18) {
    return {
      count: n,
      mean,
      stdDev: 0,
      skewness: 0,
      pearsonKurtosis: 3,
      excessKurtosis: 0,
    };
  }
  const popStd = Math.sqrt(popVar);
  const skewness = m3 / n / (popStd * popStd * popStd);
  const pearsonKurtosis = m4 / n / (popVar * popVar);
  return {
    count: n,
    mean,
    stdDev,
    skewness: Number.isFinite(skewness) ? skewness : 0,
    pearsonKurtosis: Number.isFinite(pearsonKurtosis) ? pearsonKurtosis : 3,
    excessKurtosis: Number.isFinite(pearsonKurtosis) ? pearsonKurtosis - 3 : 0,
  };
}

/**
 * Probabilistic Sharpe Ratio PSR(SR*) per Bailey & López de Prado (2012).
 * Accepts raw period returns (NOT annualized percentages) and annualizes using periodsPerYear.
 */
export function computeProbabilisticSharpeRatio(params: {
  returns: ReadonlyArray<number>;
  periodsPerYear: number;
  rfAnnual?: number;
  benchmarkPeriodSr?: number;
  stdFloor?: number;
}): PsrResult | null {
  const { returns, periodsPerYear, rfAnnual = 0, benchmarkPeriodSr = 0, stdFloor = 0 } = params;
  if (!Number.isFinite(periodsPerYear) || periodsPerYear <= 0) return null;
  const rfPerPeriod = rfAnnual / periodsPerYear;
  const excess = returns.filter((r) => Number.isFinite(r)).map((r) => r - rfPerPeriod);
  if (excess.length < 4) return null;

  const moments = computeReturnMoments(excess);
  if (!moments) return null;
  const denomStd = Math.max(moments.stdDev, stdFloor);
  if (denomStd <= 1e-12) return null;

  const periodSr = moments.mean / denomStd;
  const sqrtAnn = Math.sqrt(periodsPerYear);
  const annualizedSr = periodSr * sqrtAnn;

  const srVarTerm =
    1 -
    moments.skewness * periodSr +
    ((moments.pearsonKurtosis - 1) / 4) * periodSr * periodSr;
  const srDenominator = Math.sqrt(Math.max(1e-9, srVarTerm));
  const zScore = ((periodSr - benchmarkPeriodSr) * Math.sqrt(excess.length - 1)) / srDenominator;
  const psr = normalCdf(zScore);

  return {
    sampleCount: excess.length,
    periodSr,
    annualizedSr,
    benchmarkPeriodSr,
    benchmarkAnnualizedSr: benchmarkPeriodSr * sqrtAnn,
    srDenominator,
    zScore,
    psr,
    skewness: moments.skewness,
    pearsonKurtosis: moments.pearsonKurtosis,
    excessKurtosis: moments.excessKurtosis,
  };
}

/**
 * Expected maximum period Sharpe Ratio under the null hypothesis of N independent trials
 * with cross-trial period Sharpe variance `variancePeriodSr` (Bailey & López de Prado 2014).
 */
export function computeExpectedMaxSharpe(numTrials: number, variancePeriodSr: number): number {
  const n = Math.max(1, Math.floor(numTrials));
  if (n <= 1 || !Number.isFinite(variancePeriodSr) || variancePeriodSr <= 0) return 0;
  const srStd = Math.sqrt(variancePeriodSr);
  const term1 = (1 - EULER_MASCHERONI) * inverseNormalCdf(1 - 1 / n);
  const term2 = EULER_MASCHERONI * inverseNormalCdf(1 - 1 / (n * Math.E));
  return srStd * (term1 + term2);
}

/**
 * Deflated Sharpe Ratio (DSR) correcting PSR for both non-Normal returns and selection bias
 * across `numTrials` tested strategies/configurations.
 */
export function computeDeflatedSharpeRatio(params: {
  returns: ReadonlyArray<number>;
  periodsPerYear: number;
  rfAnnual?: number;
  numTrials: number;
  /** Variance of period (non-annualized) Sharpe ratios across the tested trials. */
  variancePeriodSr: number;
  /** Optional minimum benchmark period SR when numTrials === 1. */
  benchmarkPeriodSr?: number;
  stdFloor?: number;
}): DsrResult | null {
  const numTrials = Math.max(1, Math.floor(params.numTrials));
  const variancePeriodSr = Math.max(0, Number.isFinite(params.variancePeriodSr) ? params.variancePeriodSr : 0);
  const expectedMaxPeriodSr =
    numTrials > 1
      ? computeExpectedMaxSharpe(numTrials, variancePeriodSr)
      : (params.benchmarkPeriodSr ?? 0);

  const psrRes = computeProbabilisticSharpeRatio({
    returns: params.returns,
    periodsPerYear: params.periodsPerYear,
    rfAnnual: params.rfAnnual,
    benchmarkPeriodSr: expectedMaxPeriodSr,
    stdFloor: params.stdFloor,
  });
  if (!psrRes) return null;

  const sqrtAnn = Math.sqrt(params.periodsPerYear);
  const verdict: DsrResult['verdict'] =
    psrRes.sampleCount < 20
      ? 'LOW_SAMPLE'
      : psrRes.psr >= 0.95
        ? 'ROBUST'
        : psrRes.psr >= 0.5
          ? 'BORDERLINE'
          : 'OVERFIT_RISK';

  return {
    ...psrRes,
    numTrials,
    variancePeriodSr,
    expectedMaxPeriodSr,
    expectedMaxAnnualizedSr: expectedMaxPeriodSr * sqrtAnn,
    dsr: psrRes.psr,
    verdict,
  };
}

export function equityCurveToReturns(equitySeries: ReadonlyArray<number>): number[] {
  const returns: number[] = [];
  for (let i = 1; i < equitySeries.length; i++) {
    const prev = equitySeries[i - 1];
    const curr = equitySeries[i];
    if (Number.isFinite(prev) && Number.isFinite(curr) && prev > 0) {
      returns.push((curr - prev) / prev);
    }
  }
  return returns;
}

function periodSharpeOf(values: ReadonlyArray<number>, rfPerPeriod: number): number {
  const n = values.length;
  if (n < 2) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += values[i] - rfPerPeriod;
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - rfPerPeriod - mean;
    sq += d * d;
  }
  const std = Math.sqrt(sq / Math.max(1, n - 1));
  return std > 1e-10 ? mean / std : 0;
}

function buildCombinations(n: number, k: number): number[][] {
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

function computeMedian(vals: ReadonlyArray<number>): number {
  if (vals.length === 0) return 0;
  const s = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Combinatorial Purged Cross-Validation (CPCV) + Probability of Backtest Overfitting (PBO)
 * per Bailey, Borwein, López de Prado, & Zhu (2015).
 *
 * Accepts a map of strategy/variant ID -> aligned equal-length period returns.
 * Splits timeline into `numGroups` contiguous chronological blocks, tests all C(S, S/2)
 * combinations with optional `purgeBars` before and `embargoBars` after each test block.
 */
export function computeCpcvPboDiagnostics(params: {
  returnsByStrategy: Record<string, ReadonlyArray<number>>;
  periodsPerYear: number;
  rfAnnual?: number;
  numGroups?: number;
  purgeBars?: number;
  embargoBars?: number;
}): CpcvPboResult | null {
  const strategyIds = Object.keys(params.returnsByStrategy).sort();
  if (strategyIds.length < 2) return null;

  const totalObservations = Math.min(
    ...strategyIds.map((id) => params.returnsByStrategy[id]?.length ?? 0)
  );
  const rawGroups = params.numGroups ?? 6;
  const evenGroups = Math.max(4, Math.min(10, rawGroups % 2 === 0 ? rawGroups : rawGroups - 1));
  if (totalObservations < evenGroups * 4) return null;

  const testGroups = evenGroups / 2;
  const purgeBars = Math.max(0, Math.min(8, Math.floor(params.purgeBars ?? 0)));
  const embargoBars = Math.max(0, Math.min(8, Math.floor(params.embargoBars ?? 0)));
  const rfAnnual = params.rfAnnual ?? 0;
  const rfPerPeriod = rfAnnual / params.periodsPerYear;
  const sqrtAnn = Math.sqrt(params.periodsPerYear);

  // Align all strategies to the same trailing window of length totalObservations
  const aligned: Record<string, number[]> = {};
  for (const id of strategyIds) {
    const src = params.returnsByStrategy[id];
    aligned[id] = src.slice(src.length - totalObservations).map((v) => (Number.isFinite(v) ? v : 0));
  }

  // Assign each observation index 0..T-1 to contiguous chronological group 0..S-1
  const groupStarts: number[] = [];
  const groupEnds: number[] = [];
  const groupOf = new Array<number>(totalObservations).fill(0);
  for (let g = 0; g < evenGroups; g++) {
    const start = Math.floor((g * totalObservations) / evenGroups);
    const end = Math.floor(((g + 1) * totalObservations) / evenGroups) - 1;
    groupStarts.push(start);
    groupEnds.push(end);
    for (let t = start; t <= end; t++) groupOf[t] = g;
  }

  const combos = buildCombinations(evenGroups, testGroups);
  const splits: CpcvPboSplitDetail[] = [];
  const winnerFrequency: Record<string, number> = {};
  for (const id of strategyIds) winnerFrequency[id] = 0;

  let belowMedianCount = 0;
  let negOosCount = 0;
  const m = strategyIds.length;
  const rankLo = 1 / (m + 1);
  const rankHi = m / (m + 1);

  for (let sIdx = 0; sIdx < combos.length; sIdx++) {
    const tg = combos[sIdx];
    const tgSet = new Set(tg);
    const testIdx: number[] = [];
    const trainIdx: number[] = [];
    let purgedCount = 0;
    let embargoedCount = 0;

    for (let t = 0; t < totalObservations; t++) {
      if (tgSet.has(groupOf[t])) {
        testIdx.push(t);
        continue;
      }
      const inPurge =
        purgeBars > 0 && tg.some((g) => t >= groupStarts[g] - purgeBars && t < groupStarts[g]);
      if (inPurge) {
        purgedCount += 1;
        continue;
      }
      const inEmbargo =
        embargoBars > 0 && tg.some((g) => t > groupEnds[g] && t <= groupEnds[g] + embargoBars);
      if (inEmbargo) {
        embargoedCount += 1;
        continue;
      }
      trainIdx.push(t);
    }

    if (trainIdx.length < 4 || testIdx.length < 4) continue;

    // Score each strategy strictly inside purged+embargoed train partition
    let bestId = strategyIds[0];
    let bestIsSr = -Infinity;
    for (const id of strategyIds) {
      const trainVals = trainIdx.map((t) => aligned[id][t]);
      const isSr = periodSharpeOf(trainVals, rfPerPeriod);
      if (isSr > bestIsSr) {
        bestIsSr = isSr;
        bestId = id;
      }
    }

    // Evaluate all strategies on the OOS test partition & compute mid-rank of IS winner
    const oosScores = strategyIds.map((id) => ({
      id,
      oosSr: periodSharpeOf(
        testIdx.map((t) => aligned[id][t]),
        rfPerPeriod
      ),
    }));
    const winnerOosSr = oosScores.find((x) => x.id === bestId)?.oosSr ?? 0;
    let strictlyLess = 0;
    let tied = 0;
    for (const sc of oosScores) {
      if (sc.oosSr < winnerOosSr - 1e-12) strictlyLess += 1;
      else if (Math.abs(sc.oosSr - winnerOosSr) <= 1e-12) tied += 1;
    }
    const midRank = strictlyLess + 0.5 * (tied + 1);
    const omega = Math.min(rankHi, Math.max(rankLo, midRank / (m + 1)));
    const lambda = Math.log(omega / (1 - omega));

    if (lambda < 0) belowMedianCount += 1;
    if (winnerOosSr < 0) negOosCount += 1;
    winnerFrequency[bestId] = (winnerFrequency[bestId] ?? 0) + 1;

    splits.push({
      splitIndex: sIdx,
      testGroups: tg,
      trainCount: trainIdx.length,
      testCount: testIdx.length,
      purgedCount,
      embargoedCount,
      winnerStrategyId: bestId,
      winnerIsPeriodSr: bestIsSr,
      winnerOosPeriodSr: winnerOosSr,
      winnerOosAnnualizedSr: winnerOosSr * sqrtAnn,
      oosRelativeRank: omega,
      logitLambda: lambda,
    });
  }

  if (splits.length === 0) return null;

  const lambdas = splits.map((s) => s.logitLambda);
  const isSrs = splits.map((s) => s.winnerIsPeriodSr * sqrtAnn);
  const oosSrs = splits.map((s) => s.winnerOosAnnualizedSr);

  const avgIs = isSrs.reduce((s, v) => s + v, 0) / isSrs.length;
  const avgOos = oosSrs.reduce((s, v) => s + v, 0) / oosSrs.length;

  let cov = 0;
  let varIs = 0;
  let varOos = 0;
  for (let i = 0; i < isSrs.length; i++) {
    const dx = isSrs[i] - avgIs;
    const dy = oosSrs[i] - avgOos;
    cov += dx * dy;
    varIs += dx * dx;
    varOos += dy * dy;
  }
  const degradationSlope = varIs > 1e-10 ? cov / varIs : null;
  const degradationIntercept = degradationSlope !== null ? avgOos - degradationSlope * avgIs : null;
  const degradationR2 =
    varIs > 1e-10 && varOos > 1e-10 ? (cov * cov) / (varIs * varOos) : null;

  // Full-sample cross-strategy Sharpe variance for DSR
  const fullPeriodSrs = strategyIds.map((id) => periodSharpeOf(aligned[id], rfPerPeriod));
  const meanSr = fullPeriodSrs.reduce((s, v) => s + v, 0) / fullPeriodSrs.length;
  const variancePeriodSr =
    fullPeriodSrs.length > 1
      ? fullPeriodSrs.reduce((s, v) => s + (v - meanSr) ** 2, 0) / (fullPeriodSrs.length - 1)
      : 0;

  const strategyDsr: Record<string, DsrResult | null> = {};
  for (const id of strategyIds) {
    strategyDsr[id] = computeDeflatedSharpeRatio({
      returns: aligned[id],
      periodsPerYear: params.periodsPerYear,
      rfAnnual,
      numTrials: m,
      variancePeriodSr,
    });
  }

  return {
    strategyIds,
    totalObservations,
    numGroups: evenGroups,
    testGroups,
    splitCount: splits.length,
    purgeBars,
    embargoBars,
    pbo: belowMedianCount / splits.length,
    probNegativeOosSr: negOosCount / splits.length,
    medianLogitLambda: computeMedian(lambdas),
    meanLogitLambda: lambdas.reduce((s, v) => s + v, 0) / lambdas.length,
    degradationSlope,
    degradationIntercept,
    degradationR2,
    avgIsAnnualizedSr: avgIs,
    avgOosAnnualizedSr: avgOos,
    winnerFrequency,
    strategyDsr,
    splits,
  };
}
