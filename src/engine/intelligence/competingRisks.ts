import { getUsMarketCloseScheduleForTimestamp } from '../data/marketCalendar';
import { getEtMinutesFromTimestamp } from '../risk';
import type {
  Candle,
  CompetingRisksShadowPrediction,
  CompetingRisksShadowState,
  CzarAttributionRecord,
  QuantSignalSnapshot,
  StrategyConfig,
  StrategyId,
} from '../types';

function parseEtMinutesFromTimestamp(timestamp: string): number | null {
  return getEtMinutesFromTimestamp(timestamp);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function sigmoid(x: number): number {
  if (x >= 35) return 1;
  if (x <= -35) return 0;
  return 1 / (1 + Math.exp(-x));
}

/**
 * Standard normal CDF approximation (Abramowitz & Stegun 7.1.26) for parametric
 * first-passage / barrier prior initialization.
 */
function normalCdf(z: number): number {
  const x = clamp(z, -8, 8);
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absX);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
    t;
  const erf = 1 - poly * Math.exp(-absX * absX);
  return 0.5 * (1 + sign * erf);
}

function classifySessionWindow(minsEt: number | null): 'MORNING' | 'MIDDAY' | 'LATE' {
  if (minsEt === null) return 'MIDDAY';
  if (minsEt < 11 * 60) return 'MORNING';
  if (minsEt >= 14 * 60 + 30) return 'LATE';
  return 'MIDDAY';
}

export function createInitialCompetingRisksState(): CompetingRisksShadowState {
  return {
    betaTp: [0, 0, 0, 0, 0],
    betaSl: [0, 0, 0, 0, 0],
    betaEodPos: [0, 0, 0, 0, 0],
    betaVertPos: [0, 0, 0, 0, 0],
    updates: 0,
    eodTruncCount: 0,
    vertTruncCount: 0,
    eodPosEma: 0.42,
    vertPosEma: 0.66,
    eodWinMagEma: 0.0025,
    eodLossMagEma: 0.0025,
    vertWinMagEma: 0.0045,
    vertLossMagEma: 0.0035,
    todCounts: { MORNING: 0, MIDDAY: 0, LATE: 0 },
    todPosEma: { MORNING: 0.5, MIDDAY: 0.5, LATE: 0.5 },
    todWinMagEma: { MORNING: 0.003, MIDDAY: 0.0028, LATE: 0.0022 },
    todLossMagEma: { MORNING: 0.003, MIDDAY: 0.0026, LATE: 0.0024 },
  };
}

function buildFeatureVector(params: {
  candle: Candle;
  metaPassProb: number;
  postCzarBuyProb: number;
  stopLossPct: number;
  takeProfitPct: number;
  horizonBars: number;
  quantSignal?: QuantSignalSnapshot;
}): [number, number, number, number, number] {
  const { candle, metaPassProb, postCzarBuyProb, stopLossPct, takeProfitPct, horizonBars, quantSignal } = params;
  // Compact 5-element orthogonalized causal state vector centered at neutral 0.50 (not inflated 0.58/0.62)
  const dirEdge = clamp((postCzarBuyProb - 0.5) * 3.0, -1.5, 1.5);
  const metaDev = clamp((metaPassProb - 0.5) * 3.0, -1.5, 1.5);
  const vtp = typeof quantSignal?.vtpScore === 'number' ? clamp(quantSignal.vtpScore, -2, 2) : 0;
  const atrNorm = clamp((candle.atrPct20Norm ?? 1) - 1, -0.5, 0.8);
  const rewardRiskSkew = clamp((takeProfitPct - stopLossPct) / Math.max(0.004, stopLossPct), -1, 2);
  const volTrendComposite = clamp(0.4 * vtp + 0.15 * atrNorm + 0.2 * (candle.czarTrendDelta ?? 0) * 3, -2, 2);
  const horizonPressure = clamp((horizonBars - 6) / 6 - 0.25 * rewardRiskSkew, -1.5, 1.5);
  return [1, dirEdge, metaDev, volTrendComposite, horizonPressure];
}

function dot(weights: readonly number[], features: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < features.length; i++) {
    sum += (weights[i] ?? 0) * features[i];
  }
  return clamp(sum, -3.0, 3.0);
}

/**
 * Strictly read-only / shadow discrete-time competing-risks barrier probability model.
 * Models absorbing hazards over horizon H = min(effectiveMaxBars, remainingSessionBars):
 *   h_{T,k}, h_{S,k}, h_{C,k} = 1 - h_{T,k} - h_{S,k}
 *   P_TP = sum_{k=1..H} S_{k-1} * h_{T,k}
 *   P_SL = sum_{k=1..H} S_{k-1} * h_{S,k}
 *   S_H  = prod_{k=1..H} h_{C,k}
 * Split explicitly by terminal truncation mode (EOD vs VERTICAL) so short afternoon bars
 * are separated cleanly from full-duration vertical barrier exits.
 */
export function evaluateCompetingRisksShadow(params: {
  candle: Candle;
  config: StrategyConfig;
  guards: { stopLossPct: number; takeProfitPct: number; sizeScale: number };
  effectiveMaxBars: number;
  postCzarBuyProb: number;
  metaPassProb?: number;
  roundTripCostBps?: number;
  flattenBeforeClose?: boolean;
  quantSignal?: QuantSignalSnapshot;
  state?: CompetingRisksShadowState;
}): CompetingRisksShadowPrediction {
  const {
    candle,
    config,
    guards,
    effectiveMaxBars,
    postCzarBuyProb,
    metaPassProb = postCzarBuyProb,
    roundTripCostBps = 2 * config.feeBps + 3.0,
    flattenBeforeClose = true,
    quantSignal,
    state = createInitialCompetingRisksState(),
  } = params;

  const minsEt = parseEtMinutesFromTimestamp(candle.timestamp);
  const minsCloseEt = minsEt !== null ? minsEt + 15 : null;
  const { flattenMins } = getUsMarketCloseScheduleForTimestamp(
    candle.timestamp,
    typeof candle.barEpochMs === 'number' && Number.isFinite(candle.barEpochMs)
      ? new Date(candle.barEpochMs).getUTCFullYear()
      : undefined
  );
  const remainingMinutesToFlatten =
    flattenBeforeClose && candle.isRegularHours && minsCloseEt !== null
      ? Math.max(0, flattenMins - minsCloseEt)
      : Math.max(15, effectiveMaxBars * 15);
  const remainingSessionBars =
    flattenBeforeClose && candle.isRegularHours && minsCloseEt !== null
      ? Math.max(1, Math.floor(remainingMinutesToFlatten / 15))
      : Math.max(4, effectiveMaxBars);

  const verticalCapBars = Math.max(4, effectiveMaxBars);
  const horizonBars = Math.max(1, Math.min(verticalCapBars, remainingSessionBars));
  const truncationMode: 'EOD' | 'VERTICAL' =
    remainingSessionBars <= verticalCapBars ? 'EOD' : 'VERTICAL';

  // Causal close-to-close step sigma derived from Wilder ATR using Brownian range-to-sigma ratio
  // E[High - Low] / sigma = sqrt(8 / pi) ≈ 1.5958, preventing range inflation on high-ATR bars.
  const RANGE_TO_SIGMA_BROWNIAN = Math.sqrt(8 / Math.PI);
  const rawAtrPct =
    candle.close > 0 && candle.atr14 > 0 ? candle.atr14 / candle.close : 0.0045;
  const rawStepSigma = rawAtrPct / RANGE_TO_SIGMA_BROWNIAN;
  const todVolScale = clamp(candle.atrPct20Norm ?? 1, 0.75, 1.2);
  const effStepSigma = clamp(rawStepSigma * (0.85 + 0.15 * todVolScale), 0.0012, 0.016);

  const costPct = roundTripCostBps / 10000;
  const netTpDistance = Math.max(0.0025, guards.takeProfitPct + costPct * 0.5);
  const netSlDistance = Math.max(0.0025, guards.stopLossPct);

  // Tightly shrunk symmetric drift prior centered at 0.50 (prevents entry score bias from inflating TP odds)
  const erBlend = clamp(0.6 * (candle.er5 ?? 0.5) + 0.4 * (candle.er20 ?? 0.5), 0.1, 0.95);
  const rawDriftZ =
    clamp((postCzarBuyProb - 0.5) * 0.12, -0.045, 0.045) * (0.65 + 0.35 * erBlend) +
    clamp((candle.czarTrendDelta ?? 0) * 0.05, -0.015, 0.015);
  const driftZ = clamp(rawDriftZ, -0.06, 0.06);

  const x = buildFeatureVector({
    candle,
    metaPassProb,
    postCzarBuyProb,
    stopLossPct: guards.stopLossPct,
    takeProfitPct: guards.takeProfitPct,
    horizonBars,
    quantSignal,
  });

  const betaTpAdj = dot(state.betaTp, x);
  const betaSlAdj = dot(state.betaSl, x);

  // Reflection-principle cumulative first-passage probability by step k (symmetric shrunk drift)
  const cumulativeFirstPassage = (distPct: number, stepK: number, signedDrift: number): number => {
    if (stepK <= 0) return 0;
    const sigmaRootK = effStepSigma * Math.sqrt(stepK);
    const sqrtK = Math.sqrt(stepK);
    const driftExponent = clamp((2 * signedDrift * distPct) / effStepSigma, -8, 8);
    const term1 = normalCdf(-(distPct / sigmaRootK) + signedDrift * sqrtK);
    const term2 = Math.exp(driftExponent) * normalCdf(-(distPct / sigmaRootK) - signedDrift * sqrtK);
    return clamp(term1 + term2, 0, 0.9999);
  };

  // Integrate marginal discrete competing hazards k = 1..H with mutual absorbing attenuation
  // (accounts for paths that would already have hit the opposite barrier before reaching step k).
  let survival = 1.0;
  let probTp = 0.0;
  let probSl = 0.0;
  let prevFTp = 0.0;
  let prevFSl = 0.0;

  for (let k = 1; k <= horizonBars; k++) {
    const fTp = cumulativeFirstPassage(netTpDistance, k, driftZ);
    const fSl = cumulativeFirstPassage(netSlDistance, k, -driftZ);
    const rawDeltaTp = Math.max(0, fTp - prevFTp);
    const rawDeltaSl = Math.max(0, fSl - prevFSl);
    const deltaTp = rawDeltaTp * Math.max(0.15, 1 - prevFSl);
    const deltaSl = rawDeltaSl * Math.max(0.15, 1 - prevFTp);
    prevFTp = Math.max(prevFTp, fTp);
    prevFSl = Math.max(prevFSl, fSl);

    const baseRemTp = Math.max(1e-4, 1 - prevFTp + rawDeltaTp);
    const baseRemSl = Math.max(1e-4, 1 - prevFSl + rawDeltaSl);
    const priorTpStep = clamp(deltaTp / baseRemTp, 0.0002, 0.35);
    const priorSlStep = clamp(deltaSl / baseRemSl, 0.0002, 0.35);

    const baseLogitTp = Math.log(priorTpStep / Math.max(1e-4, 1 - priorTpStep));
    const baseLogitSl = Math.log(priorSlStep / Math.max(1e-4, 1 - priorSlStep));

    const learnScale = state.updates > 0 ? 0.55 : 0;
    const etaT = clamp(baseLogitTp + learnScale * betaTpAdj, -9, 1.5);
    const etaS = clamp(baseLogitSl + learnScale * betaSlAdj, -9, 1.5);

    const expT = Math.exp(etaT);
    const expS = Math.exp(etaS);
    const denom = 1 + expT + expS;
    const hT = expT / denom;
    const hS = expS / denom;
    const hC = Math.max(0, 1 - hT - hS);

    probTp += survival * hT;
    probSl += survival * hS;
    survival *= hC;
  }

  // Normalize strictly to simplex (P_TP + P_SL + S_H === 1)
  const totalMass = probTp + probSl + survival;
  const pTpBeforeSl = clamp(probTp / Math.max(1e-9, totalMass), 0, 1);
  const pSlBeforeTp = clamp(probSl / Math.max(1e-9, totalMass), 0, 1);
  const survivalProbH = clamp(1 - pTpBeforeSl - pSlBeforeTp, 0, 1);

  const sessionWindow = classifySessionWindow(minsEt);
  // Empirical-Bayes TOD-conditioned TR prior anchored at neutral 0.50 (fixes static 0.42/0.66 bias
  // that inflated Morning/VERTICAL P(Win) and under-predicted EOD/Late timeouts).
  const modePrior = truncationMode === 'EOD' ? state.eodPosEma : state.vertPosEma;
  const modeCount = truncationMode === 'EOD' ? state.eodTruncCount : state.vertTruncCount;
  const modeWeight = modeCount / (modeCount + 16);
  const neutralBlendedMode = (1 - modeWeight) * 0.5 + modeWeight * modePrior;

  const todCount = state.todCounts?.[sessionWindow] ?? 0;
  const todPos = state.todPosEma?.[sessionWindow] ?? 0.5;
  // Strong empirical-Bayes shrinkage (pseudo-count 80) + slow EMA prevents chasing 12-trade noise
  // (CPCV C(6,2) on 5,856 trades showed fast pseudo-count 12 inflated OOS Brier 0.250 -> 0.280).
  const todWeight = todCount / (todCount + 80);
  const truncPrior = (1 - todWeight) * neutralBlendedMode + todWeight * todPos;

  const truncBeta = truncationMode === 'EOD' ? state.betaEodPos : state.betaVertPos;
  const priorLogit = Math.log(clamp(truncPrior, 0.08, 0.92) / (1 - clamp(truncPrior, 0.08, 0.92)));
  const shortEodPenalty =
    truncationMode === 'EOD' && horizonBars <= 4 && todCount < 8
      ? -clamp((5 - horizonBars) * 0.08, 0, 0.32)
      : 0;
  const pTruncPositive = clamp(
    sigmoid(priorLogit + 0.45 * dot(truncBeta, x) + 0.1 * (postCzarBuyProb - 0.5) * 2 + shortEodPenalty),
    0.05,
    0.95
  );

  const pWin = clamp(pTpBeforeSl + survivalProbH * pTruncPositive, 0, 1);
  const pLoss = clamp(1 - pWin, 0, 1);

  const modeWinMag = truncationMode === 'EOD' ? state.eodWinMagEma : state.vertWinMagEma;
  const modeLossMag = truncationMode === 'EOD' ? state.eodLossMagEma : state.vertLossMagEma;
  const todWinMag = state.todWinMagEma?.[sessionWindow] ?? modeWinMag;
  const todLossMag = state.todLossMagEma?.[sessionWindow] ?? modeLossMag;
  const truncWinMag = (1 - todWeight) * modeWinMag + todWeight * todWinMag;
  const truncLossMag = (1 - todWeight) * modeLossMag + todWeight * todLossMag;
  const truncExpectedReturn =
    pTruncPositive * truncWinMag - (1 - pTruncPositive) * truncLossMag;

  const grossEvPct =
    pTpBeforeSl * guards.takeProfitPct -
    pSlBeforeTp * guards.stopLossPct +
    survivalProbH * truncExpectedReturn;
  const shadowNetEvBps = Number((grossEvPct * 10000 - roundTripCostBps).toFixed(2));

  return {
    horizonBars,
    remainingMinutesToFlatten,
    truncationMode,
    sessionWindow,
    pTpBeforeSl: Number(pTpBeforeSl.toFixed(4)),
    pSlBeforeTp: Number(pSlBeforeTp.toFixed(4)),
    survivalProbH: Number(survivalProbH.toFixed(4)),
    pTruncPositive: Number(pTruncPositive.toFixed(4)),
    pWin: Number(pWin.toFixed(4)),
    pLoss: Number(pLoss.toFixed(4)),
    shadowNetEvBps,
    roundTripCostBps: Number(roundTripCostBps.toFixed(2)),
    features: x,
  };
}

/**
 * Updates the isolated competing-risks shadow parameters from resolved attribution records.
 * Uses L2-regularized online logistic gradient steps clustered by episode and never modifies
 * primary, Meta-Labeler, or CUSUM drift-lock state.
 */
export function updateCompetingRisksShadowState(
  prevState: CompetingRisksShadowState | undefined,
  resolved: CzarAttributionRecord,
  strategyId?: StrategyId
): CompetingRisksShadowState {
  const prev = prevState ?? createInitialCompetingRisksState();
  const pred = resolved.competingRisksShadow;
  const label = resolved.outcomeLabel;
  if (!pred || (label !== 0 && label !== 1) || !resolved.exitReason) {
    return prev;
  }

  const features = pred.features ?? [1, 0, 0, 0, 0];
  const lr = strategyId === 'mean-reversion' ? 0.04 : 0.035;
  const l2 = 0.04;

  const isTp = resolved.exitReason === 'TP' ? 1 : 0;
  const isSl = resolved.exitReason === 'SL' ? 1 : 0;
  const isTrunc = resolved.exitReason === 'EOD' || resolved.exitReason === 'VERTICAL';

  const errTp = isTp - pred.pTpBeforeSl;
  const errSl = isSl - pred.pSlBeforeTp;

  const nextBetaTp = prev.betaTp.map((w, i) =>
    Number(clamp(w + lr * (errTp * features[i] - l2 * w), -1.8, 1.8).toFixed(5))
  );
  const nextBetaSl = prev.betaSl.map((w, i) =>
    Number(clamp(w + lr * (errSl * features[i] - l2 * w), -1.8, 1.8).toFixed(5))
  );

  let nextBetaEodPos = prev.betaEodPos;
  let nextBetaVertPos = prev.betaVertPos;
  let eodTruncCount = prev.eodTruncCount;
  let vertTruncCount = prev.vertTruncCount;
  let eodPosEma = prev.eodPosEma;
  let vertPosEma = prev.vertPosEma;
  let eodWinMagEma = prev.eodWinMagEma;
  let eodLossMagEma = prev.eodLossMagEma;
  let vertWinMagEma = prev.vertWinMagEma;
  let vertLossMagEma = prev.vertLossMagEma;

  const todCounts = {
    MORNING: prev.todCounts?.MORNING ?? 0,
    MIDDAY: prev.todCounts?.MIDDAY ?? 0,
    LATE: prev.todCounts?.LATE ?? 0,
  };
  const todPosEma = {
    MORNING: prev.todPosEma?.MORNING ?? 0.5,
    MIDDAY: prev.todPosEma?.MIDDAY ?? 0.5,
    LATE: prev.todPosEma?.LATE ?? 0.5,
  };
  const todWinMagEma = {
    MORNING: prev.todWinMagEma?.MORNING ?? 0.003,
    MIDDAY: prev.todWinMagEma?.MIDDAY ?? 0.0028,
    LATE: prev.todWinMagEma?.LATE ?? 0.0022,
  };
  const todLossMagEma = {
    MORNING: prev.todLossMagEma?.MORNING ?? 0.003,
    MIDDAY: prev.todLossMagEma?.MIDDAY ?? 0.0026,
    LATE: prev.todLossMagEma?.LATE ?? 0.0024,
  };

  if (isTrunc) {
    const netRet = typeof resolved.virtualNetPnlPct === 'number' ? resolved.virtualNetPnlPct / 100 : 0;
    const magAlpha = 0.08;
    const posErr = label - pred.pTruncPositive;
    const sw = pred.sessionWindow ?? classifySessionWindow(parseEtMinutesFromTimestamp(resolved.openedAtTimestamp));

    const todAlpha = 0.015;
    todCounts[sw] += 1;
    todPosEma[sw] = Number(clamp((1 - todAlpha) * todPosEma[sw] + todAlpha * label, 0.1, 0.9).toFixed(4));
    if (netRet > 0) {
      todWinMagEma[sw] = Number(clamp((1 - magAlpha) * todWinMagEma[sw] + magAlpha * netRet, 0.0005, 0.04).toFixed(5));
    } else {
      todLossMagEma[sw] = Number(clamp((1 - magAlpha) * todLossMagEma[sw] + magAlpha * Math.abs(netRet), 0.0005, 0.04).toFixed(5));
    }

    if (resolved.exitReason === 'EOD') {
      eodTruncCount += 1;
      eodPosEma = Number(clamp((1 - magAlpha) * eodPosEma + magAlpha * label, 0.1, 0.9).toFixed(4));
      nextBetaEodPos = prev.betaEodPos.map((w, i) =>
        Number(clamp(w + lr * 1.2 * (posErr * features[i] - l2 * w), -1.8, 1.8).toFixed(5))
      );
      if (netRet > 0) {
        eodWinMagEma = Number(clamp((1 - magAlpha) * eodWinMagEma + magAlpha * netRet, 0.0005, 0.03).toFixed(5));
      } else {
        eodLossMagEma = Number(clamp((1 - magAlpha) * eodLossMagEma + magAlpha * Math.abs(netRet), 0.0005, 0.03).toFixed(5));
      }
    } else {
      vertTruncCount += 1;
      vertPosEma = Number(clamp((1 - magAlpha) * vertPosEma + magAlpha * label, 0.15, 0.92).toFixed(4));
      nextBetaVertPos = prev.betaVertPos.map((w, i) =>
        Number(clamp(w + lr * 1.2 * (posErr * features[i] - l2 * w), -1.8, 1.8).toFixed(5))
      );
      if (netRet > 0) {
        vertWinMagEma = Number(clamp((1 - magAlpha) * vertWinMagEma + magAlpha * netRet, 0.0008, 0.04).toFixed(5));
      } else {
        vertLossMagEma = Number(clamp((1 - magAlpha) * vertLossMagEma + magAlpha * Math.abs(netRet), 0.0008, 0.04).toFixed(5));
      }
    }
  }

  return {
    betaTp: nextBetaTp,
    betaSl: nextBetaSl,
    betaEodPos: nextBetaEodPos,
    betaVertPos: nextBetaVertPos,
    updates: prev.updates + 1,
    eodTruncCount,
    vertTruncCount,
    eodPosEma,
    vertPosEma,
    eodWinMagEma,
    eodLossMagEma,
    vertWinMagEma,
    vertLossMagEma,
    todCounts,
    todPosEma,
    todWinMagEma,
    todLossMagEma,
  };
}

/**
 * Formats competing-risks shadow predictions & barrier resolutions across sleeves into a
 * self-contained CSV for calibration, reliability-by-horizon, and EV attribution audits.
 */
export function buildCompetingRisksShadowCsv(records: CzarAttributionRecord[]): string {
  const header = [
    'Sleeve',
    'ID',
    'OpenedAt',
    'Symbol',
    'Status',
    'FinalAction',
    'BlockedStage',
    'PostCzarBuyProb',
    'MetaPassProb',
    'MetaUncensoredProb',
    'CzarVetoOnlyAction',
    'Obs_ReturnImpactZ',
    'NetEvBps',
    'CR_HorizonBars',
    'CR_RemainingMins',
    'CR_TruncMode',
    'CR_P_TP',
    'CR_P_SL',
    'CR_S_H',
    'CR_P_TruncPos',
    'CR_P_Win',
    'CR_P_Loss',
    'CR_NetEvBps',
    'CR_RoundTripCostBps',
    'CR_Brier',
    'Meta_Brier',
    'Regime',
    'AtrPct20Norm',
    'CzarFactor',
    'RLE_Z',
    'LAA',
    'VTP',
    'StopLossPct',
    'TakeProfitPct',
    'MaxHoldingBars',
    'BarsHeld',
    'ExitTimestamp',
    'ExitPrice',
    'ExitReason',
    'VirtualNetPnlPct',
    'OutcomeLabel',
  ];
  const fmt = (v: number | undefined, d = 4) =>
    typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : '';
  const fmtPct = (v: number | undefined, d = 1) =>
    typeof v === 'number' && Number.isFinite(v) ? `${(v * 100).toFixed(d)}%` : '';
  const sorted = [...records]
    .filter((r) => Boolean(r.competingRisksShadow))
    .sort((a, b) => b.openedAtTimestamp.localeCompare(a.openedAtTimestamp));

  const rows = sorted.map((r) => {
    const cr = r.competingRisksShadow!;
    const resolvedOutcome =
      r.status === 'RESOLVED' && (r.outcomeLabel === 0 || r.outcomeLabel === 1)
        ? r.outcomeLabel
        : undefined;
    const crBrier =
      resolvedOutcome !== undefined ? (cr.pWin - resolvedOutcome) ** 2 : undefined;
    const metaBrier =
      resolvedOutcome !== undefined && typeof r.metaPassProb === 'number'
        ? (r.metaPassProb - resolvedOutcome) ** 2
        : undefined;
    return [
      r.strategyId,
      r.id,
      r.openedAtTimestamp,
      r.symbol,
      r.status,
      r.finalAction,
      r.blockedStage,
      fmtPct(r.postCzarBuyProb, 1),
      fmtPct(r.metaPassProb, 1),
      fmtPct(r.metaUncensoredProb, 1),
      r.czarVetoOnlyAction ?? '',
      fmt(r.obsReturnImpactZ, 3),
      fmt(r.netEvBps, 2),
      cr.horizonBars,
      cr.remainingMinutesToFlatten,
      cr.truncationMode,
      fmt(cr.pTpBeforeSl, 4),
      fmt(cr.pSlBeforeTp, 4),
      fmt(cr.survivalProbH, 4),
      fmt(cr.pTruncPositive, 4),
      fmt(cr.pWin, 4),
      fmt(cr.pLoss, 4),
      fmt(cr.shadowNetEvBps, 2),
      fmt(cr.roundTripCostBps, 2),
      fmt(crBrier, 4),
      fmt(metaBrier, 4),
      r.regime ?? '',
      fmt(r.atrPct20Norm, 3),
      fmt(r.czarFactor, 3),
      fmt(r.rleZ, 3),
      fmt(r.laaScore, 3),
      fmt(r.vtpScore, 3),
      fmtPct(r.stopLossPct, 2),
      fmtPct(r.takeProfitPct, 2),
      r.maxHoldingBars,
      r.barsHeld,
      r.exitTimestamp ?? '',
      fmt(r.exitPrice, 4),
      r.exitReason ?? '',
      fmt(r.virtualNetPnlPct, 3),
      r.outcomeLabel !== undefined ? r.outcomeLabel : '',
    ];
  });

  return [header.join(','), ...rows.map((row) => row.join(','))].join('\n');
}
