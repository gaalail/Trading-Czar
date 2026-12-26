import {
  classifyCzarElasticState,
  computeCzarFactor,
  computeCzarFactorRaw,
  computeCzarTailExcess,
  computeCzarViscousElasticPhase,
  computeCzarVolumeMultiplier,
  computeCzarYieldIndex,
} from './indicators';
import { computeInformationTheoryDiagnostics } from './informationTheory';
import { buildModelProvenance } from './modelProvenance';
import { computeSpectralControlSummary } from './spectral';
import type {
  Candle,
  CzarAdvisoryAssessment,
  CzarAttributionRecord,
  CzarAttributionStageStats,
  CzarAttributionSummary,
  CzarBand,
  CzarConditionSlice,
  CzarCounterfactualBucket,
  CzarElasticState,
  CzarIntegrationMode,
  CzarScoreDeltaRegimeRow,
  CzarSignalContext,
  CzarStallExitHorizonStats,
  CzarStateDwellRow,
  CzarStateTransitionStats,
  CzarThinTapeAttributionRow,
  CzarTurnState,
  CzarWalkForwardDiagnostics,
  MarketRegime,
  SignalAction,
  StrategyId,
  SymbolId,
  TradeFill,
} from '../types';

/**
 * Czar Factor 2.1 — Elastic Liquidity Absorption Engine
 * -----------------------------------------------------
 * Pairs `CF₂` (bounded dealer inventory strain normalized by channel capacity `R`)
 * with the continuous viscous-elastic phase-space submodel (zero clip dead-zone):
 *   E_t   = 0.5 * Z_p^2 + 2 * deltaT^2                  (elastic energy >= 0)
 *   P_t   = phi_t * Z_p * (2 * deltaT)                  (signed fracture power)
 *   Y_t   = 0.25 * max(0, P_t)                          (continuous fracture yield)
 *   Regime: 'absorption' | 'fragile-vacuum' | 'participation' | 'neutral'
 *
 * Economic behavior across sleeves when `mode === 'active'`:
 *  - Elastic dips (CF₂ <= -1.0, Y_t < 0.15) are supportive for mean-reversion;
 *    negative signed fracture power (P_t <= -0.06) captures pre-tail elastic snap-back curls,
 *    while absorption damping reinforces genuine dip absorption vs fragile vacuums.
 *  - Plastic dip fractures (Z_p < 0, Y_t >= 0.20, or deep extreme falling knife) veto BUY entries.
 *  - Stalled elastic rallies (CF₂ >= +1.50, Y_t < 0.05) veto chasing BUYs in Momentum & Ensemble;
 *    upside rollover (CF₂ >= +1.0, P_t <= -0.06) flags cooling momentum before deep reversal.
 *  - Plastic upside breakouts (CF₂ >= +1.25, Y_t >= 0.05) are NOT vetoed in Momentum & Ensemble,
 *    but fragile-vacuum breakouts are damped relative to participation-backed expansions.
 *  - Uptrend elastic pullbacks (T >= +0.40, CF₂ <= -0.60, Y_t < 0.15) boost trend sleeves.
 *
 * In `'observational' | 'shadow-gate' | 'shadow-score'` modes, `applied` is strictly `false`
 * and strategies behave identically to baseline without Czar modulation.
 */

export const CZAR_SHADOW_THRESHOLDS = {
  deepDip: -1.5,
  dip: -1.0,
  rally: 1.0,
  mildStallRally: 1.25,
  extendedRally: 1.5,
  pullbackMinTrend: 0.4,
  pullbackMaxStretch: -0.6,
  turnDeltaEps: 0.02,
  fallingKnifeDelta: -0.1,
  extremeFallingKnifeDelta: -0.15,
  thinTapeLogVolZ: -1.0,
  /** Yield/Fracture index thresholds (derived from softClip residual * aligned deltaT). */
  rallyBreakoutYield: 0.05,
  dipElasticPeakYield: 0.05,
  dipTensionYield: 0.15,
  dipFractureYield: 0.2,
  maxPositiveScoreDelta: 0.4,
  maxNegativeScoreDelta: -0.55,
  minSizeScale: 0.75,
  maxSizeScale: 1.12,
} as const;

function classifyCzarBand(cf2: number): CzarBand {
  if (cf2 <= CZAR_SHADOW_THRESHOLDS.deepDip) return 'deep-dip';
  if (cf2 <= CZAR_SHADOW_THRESHOLDS.dip) return 'dip';
  if (cf2 >= CZAR_SHADOW_THRESHOLDS.extendedRally) return 'extended-rally';
  if (cf2 >= CZAR_SHADOW_THRESHOLDS.rally) return 'rally';
  return 'neutral';
}

function classifyCzarTurnState(cf2: number, trendDelta: number): CzarTurnState {
  if (Math.abs(trendDelta) < CZAR_SHADOW_THRESHOLDS.turnDeltaEps) return 'flat';
  if (cf2 < 0) {
    return trendDelta > 0 ? 'curling-up' : 'falling';
  }
  return trendDelta > 0 ? 'accelerating' : 'cooling';
}

export function buildCzarSignalContext(candle: Candle): CzarSignalContext {
  const safeAtr = Math.max(candle.atr14, candle.close * 0.001, 1e-4);
  const czarPriceZ =
    typeof candle.czarPriceZ === 'number' && Number.isFinite(candle.czarPriceZ)
      ? candle.czarPriceZ
      : candle.zScore20;
  const czarVolZ =
    typeof candle.czarVolZ === 'number' && Number.isFinite(candle.czarVolZ)
      ? candle.czarVolZ
      : candle.volumeZ;
  const czarRegimeScale =
    typeof candle.czarRegimeScale === 'number' && Number.isFinite(candle.czarRegimeScale)
      ? candle.czarRegimeScale
      : 1.0;

  const czarFactor =
    typeof candle.czarFactor === 'number' && Number.isFinite(candle.czarFactor)
      ? candle.czarFactor
      : computeCzarFactor(czarPriceZ, czarVolZ, czarRegimeScale);
  const czarFactorRaw =
    typeof candle.czarFactorRaw === 'number' && Number.isFinite(candle.czarFactorRaw)
      ? candle.czarFactorRaw
      : computeCzarFactorRaw(czarPriceZ, czarVolZ, czarRegimeScale);

  const emaAtr =
    typeof candle.czarEmaAtr === 'number' && Number.isFinite(candle.czarEmaAtr)
      ? candle.czarEmaAtr
      : (candle.ema9 - candle.ema21) / safeAtr;
  const czarTrend =
    typeof candle.czarTrend === 'number' && Number.isFinite(candle.czarTrend)
      ? candle.czarTrend
      : computeCzarFactor(emaAtr, czarVolZ, czarRegimeScale);
  const czarTrendChange =
    typeof candle.czarTrendChange === 'number' && Number.isFinite(candle.czarTrendChange)
      ? candle.czarTrendChange
      : 0;
  const czarTrendDelta =
    typeof candle.czarTrendDelta === 'number' && Number.isFinite(candle.czarTrendDelta)
      ? candle.czarTrendDelta
      : 0;
  const rawImpulse = 0.65 * ((candle.close - candle.open) / safeAtr) + 0.35 * (candle.clv ?? 0);
  const czarImpulse =
    typeof candle.czarImpulse === 'number' && Number.isFinite(candle.czarImpulse)
      ? candle.czarImpulse
      : computeCzarFactor(rawImpulse, czarVolZ, czarRegimeScale);

  const czarTailExcess =
    typeof candle.czarTailExcess === 'number' && Number.isFinite(candle.czarTailExcess)
      ? candle.czarTailExcess
      : computeCzarTailExcess(czarPriceZ, 3);
  const computedPhase = computeCzarViscousElasticPhase(czarPriceZ, czarTrendDelta, czarVolZ);
  const czarYield =
    typeof candle.czarYield === 'number' && Number.isFinite(candle.czarYield)
      ? candle.czarYield
      : computedPhase.yieldIndex;
  const czarElasticEnergy =
    typeof candle.czarElasticEnergy === 'number' && Number.isFinite(candle.czarElasticEnergy)
      ? candle.czarElasticEnergy
      : computedPhase.elasticEnergy;
  const czarFracturePower =
    typeof candle.czarFracturePower === 'number' && Number.isFinite(candle.czarFracturePower)
      ? candle.czarFracturePower
      : computedPhase.fracturePower;
  const czarLiquidityFriction =
    typeof candle.czarLiquidityFriction === 'number' &&
    Number.isFinite(candle.czarLiquidityFriction)
      ? candle.czarLiquidityFriction
      : computedPhase.liquidityFriction;
  const czarLiquidityRegime = candle.czarLiquidityRegime ?? computedPhase.liquidityRegime;
  const elasticState = classifyCzarElasticState(czarFactor, czarPriceZ, czarYield);

  const czarVolMult = Number(computeCzarVolumeMultiplier(czarVolZ).toFixed(4));
  const band = classifyCzarBand(czarFactor);
  const turnState = classifyCzarTurnState(czarFactor, czarTrendDelta);
  const thinTape = czarVolZ < CZAR_SHADOW_THRESHOLDS.thinTapeLogVolZ;
  const pullbackInUptrend =
    czarTrend >= CZAR_SHADOW_THRESHOLDS.pullbackMinTrend &&
    czarFactor <= CZAR_SHADOW_THRESHOLDS.pullbackMaxStretch &&
    czarYield < CZAR_SHADOW_THRESHOLDS.dipTensionYield;

  return {
    czarFactor,
    czarFactorRaw,
    czarPriceZ,
    czarTrend,
    czarTrendChange,
    czarTrendDelta,
    czarImpulse,
    czarVolZ,
    czarVolMult,
    czarVolNormTier: candle.czarVolNormTier,
    czarRegimeScale,
    czarTailExcess,
    czarYield,
    czarElasticEnergy,
    czarFracturePower,
    czarLiquidityFriction,
    czarLiquidityRegime,
    elasticState,
    band,
    turnState,
    thinTape,
    pullbackInUptrend,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Evaluates Czar Factor 2.1 score adjustment, entry veto, and sizing multiplier for a strategy bar.
 * When `mode === 'active'`, callers apply `shadowScoreDelta`, `thresholdShift`, `sizeScale`, and
 * `wouldVetoBuy` (for entry BUY signals only — never impairs protective exits).
 */
export function evaluateCzarAdvisory(
  candle: Candle,
  strategyId: StrategyId,
  proposedAction: SignalAction,
  mode: CzarIntegrationMode = 'observational',
  options?: { isTrendingEnsemble?: boolean }
): CzarAdvisoryAssessment {
  const ctx = buildCzarSignalContext(candle);
  const {
    czarFactor,
    czarPriceZ,
    czarTrendDelta,
    czarVolZ,
    czarYield,
    czarElasticEnergy,
    czarFracturePower,
    czarLiquidityRegime,
    pullbackInUptrend,
    thinTape,
  } = ctx;

  const isDipFracture =
    czarPriceZ < 0 && czarYield >= CZAR_SHADOW_THRESHOLDS.dipFractureYield;
  const isDipTension =
    czarPriceZ < 0 &&
    czarYield >= CZAR_SHADOW_THRESHOLDS.dipTensionYield &&
    czarYield < CZAR_SHADOW_THRESHOLDS.dipFractureYield;
  const isDeepFallingKnife =
    czarFactor <= CZAR_SHADOW_THRESHOLDS.deepDip &&
    czarTrendDelta <= CZAR_SHADOW_THRESHOLDS.extremeFallingKnifeDelta;

  const wouldFlagDipFracture = isDipFracture || isDeepFallingKnife;
  const wouldFlagFallingKnife =
    wouldFlagDipFracture ||
    isDipTension ||
    (czarFactor <= CZAR_SHADOW_THRESHOLDS.dip &&
      czarTrendDelta <= CZAR_SHADOW_THRESHOLDS.fallingKnifeDelta);

  const wouldFlagUpsideBreakout =
    czarFactor >= CZAR_SHADOW_THRESHOLDS.mildStallRally &&
    czarYield >= CZAR_SHADOW_THRESHOLDS.rallyBreakoutYield;
  const isMildElasticStall =
    czarFactor >= CZAR_SHADOW_THRESHOLDS.mildStallRally &&
    czarFactor < CZAR_SHADOW_THRESHOLDS.extendedRally &&
    czarYield < CZAR_SHADOW_THRESHOLDS.rallyBreakoutYield;
  const wouldFlagChasing =
    czarFactor >= CZAR_SHADOW_THRESHOLDS.extendedRally &&
    czarYield < CZAR_SHADOW_THRESHOLDS.rallyBreakoutYield;

  const isTurnedOrFlatDip = czarTrendDelta >= -CZAR_SHADOW_THRESHOLDS.turnDeltaEps;
  const wouldFavorDip =
    (czarFactor <= CZAR_SHADOW_THRESHOLDS.dip &&
      !wouldFlagFallingKnife &&
      isTurnedOrFlatDip) ||
    (pullbackInUptrend && !wouldFlagFallingKnife);
  const wouldFlagThinTape = thinTape;

  const isQuietModerateDip =
    czarPriceZ > -2.0 &&
    czarPriceZ <= -1.0 &&
    czarYield < CZAR_SHADOW_THRESHOLDS.dipTensionYield &&
    czarVolZ >= CZAR_SHADOW_THRESHOLDS.thinTapeLogVolZ &&
    czarVolZ <= 0;

  let vetoReason: string | undefined;
  if (wouldFlagDipFracture) {
    vetoReason = isDipFracture
      ? `plastic dip fracture (Y=${czarYield.toFixed(3)} ≥ ${CZAR_SHADOW_THRESHOLDS.dipFractureYield.toFixed(2)}, Zp=${czarPriceZ.toFixed(2)}, ΔT=${czarTrendDelta.toFixed(2)})`
      : `extreme falling knife (CF₂=${czarFactor.toFixed(2)}, ΔT=${czarTrendDelta.toFixed(2)})`;
  } else if (wouldFlagChasing) {
    vetoReason = `exhausted elastic rally stall (CF₂=+${czarFactor.toFixed(2)}, Y=${czarYield.toFixed(3)} < ${CZAR_SHADOW_THRESHOLDS.rallyBreakoutYield.toFixed(2)})`;
  }

  const wouldVetoBuy = proposedAction === 'BUY' && Boolean(vetoReason);

  let rawDelta = 0;
  let thresholdShift = 0;
  let rawSizeScale = 1.0;

  const useTrendBranch =
    strategyId === 'neural-perceptron' ||
    (strategyId === 'regime-ensemble' && Boolean(options?.isTrendingEnsemble));

  const isElasticDipCurl =
    czarPriceZ <= -0.5 &&
    czarFracturePower <= -0.06 &&
    czarYield < CZAR_SHADOW_THRESHOLDS.dipTensionYield &&
    czarLiquidityRegime !== 'fragile-vacuum';
  const isPreTailDipStretch =
    czarPriceZ < -0.5 &&
    czarFracturePower >= 0.2 &&
    !isDipFracture &&
    !isDipTension &&
    !isDeepFallingKnife;
  const isUpsideRollover =
    czarFactor >= CZAR_SHADOW_THRESHOLDS.rally &&
    czarFracturePower <= -0.06 &&
    !wouldFlagChasing;
  const isFragileVacuumBreakout =
    wouldFlagUpsideBreakout && czarLiquidityRegime === 'fragile-vacuum';

  if (strategyId === 'mean-reversion' || !useTrendBranch) {
    // Mean-Reversion Z-Score (and Regime Ensemble in non-trending mode): Elastic Reversion Hunter
    if (isDipFracture || isDeepFallingKnife) {
      rawDelta -= 0.5;
      thresholdShift += 0.06;
      rawSizeScale *= 0.78;
    } else if (isDipTension) {
      rawDelta -= 0.38;
      thresholdShift += 0.04;
      rawSizeScale *= 0.82;
    } else if (wouldFlagFallingKnife) {
      // Uncurled dip with sharply falling trend acceleration (ΔT <= -0.10): defend against knife catches
      rawDelta -= czarLiquidityRegime === 'fragile-vacuum' ? 0.32 : 0.26;
      thresholdShift += 0.03;
      rawSizeScale *= 0.86;
    } else if (czarFactor <= CZAR_SHADOW_THRESHOLDS.dip) {
      if (czarTrendDelta > 0) {
        rawDelta += czarLiquidityRegime === 'absorption' ? 0.36 : 0.32;
        rawSizeScale *= 1.08;
      } else if (isTurnedOrFlatDip) {
        if (czarPriceZ < 0 && czarYield >= CZAR_SHADOW_THRESHOLDS.dipElasticPeakYield) {
          // Peak elastic stress band (0.05 <= Y < 0.15) once downward curl has stabilized
          rawDelta += 0.24;
          rawSizeScale *= 1.05;
        } else {
          rawDelta += 0.16;
        }
      } else if (isPreTailDipStretch) {
        // Continuous pre-tail downward stretching: defend gently before reaching old clip dead-zone edge
        rawDelta -= czarLiquidityRegime === 'fragile-vacuum' ? 0.18 : 0.1;
        rawSizeScale *= 0.92;
      }
      if (isQuietModerateDip && isTurnedOrFlatDip) {
        rawDelta += 0.1;
      }
    } else if (isElasticDipCurl) {
      // Continuous pre-tail elastic snap-back curl (negative signed fracture power)
      rawDelta += czarLiquidityRegime === 'absorption' ? 0.2 : 0.14;
      rawSizeScale *= 1.04;
    } else if (isPreTailDipStretch) {
      rawDelta -= czarLiquidityRegime === 'fragile-vacuum' ? 0.18 : 0.1;
      rawSizeScale *= 0.92;
    } else if (isQuietModerateDip && isTurnedOrFlatDip) {
      rawDelta += 0.1;
    } else if (wouldFlagChasing) {
      rawDelta -= 0.4;
      rawSizeScale *= 0.8;
    } else if (isMildElasticStall || (strategyId === 'mean-reversion' && wouldFlagUpsideBreakout)) {
      rawDelta -= 0.3;
      rawSizeScale *= 0.85;
    }
  } else {
    // Momentum Perceptron (and Regime Ensemble in trending mode): Breakout vs. Stall / Rollover Filter
    const atrNorm = candle.atrPct20Norm ?? 1;
    if (wouldFlagChasing) {
      rawDelta -= 0.45;
      thresholdShift += 0.05;
      rawSizeScale *= 0.78;
    } else if (isMildElasticStall) {
      const calmClimb = atrNorm < 0.9 && czarTrendDelta >= 0;
      rawDelta -= calmClimb ? 0.1 : 0.28;
      thresholdShift += calmClimb ? 0 : 0.02;
      rawSizeScale *= calmClimb ? 0.94 : 0.84;
    } else if (isUpsideRollover) {
      // Stretched rally rolling over with negative fracture power (cooling stall across 1.0..1.5 CF2)
      rawDelta -= czarFactor >= CZAR_SHADOW_THRESHOLDS.mildStallRally ? 0.32 : 0.22;
      thresholdShift += 0.02;
      rawSizeScale *= 0.85;
    } else if (isDipFracture || isDeepFallingKnife) {
      rawDelta -= 0.45;
      thresholdShift += 0.05;
      rawSizeScale *= 0.78;
    } else if (wouldFlagFallingKnife) {
      rawDelta -= 0.24;
      thresholdShift += 0.03;
      rawSizeScale *= 0.88;
    } else if (pullbackInUptrend) {
      const curlLift =
        czarFracturePower < 0 || czarLiquidityRegime === 'absorption' ? 0.04 : 0;
      rawDelta += (czarTrendDelta >= 0 ? 0.34 : 0.22) + curlLift;
      rawSizeScale *= 1.08;
    } else if (wouldFlagUpsideBreakout) {
      // Genuine plastic upside expansion (Y >= 0.05) — do NOT veto; separate participation vs fragile vacuum
      if (isFragileVacuumBreakout) {
        rawDelta -= 0.18;
        rawSizeScale *= 0.86;
      } else if (atrNorm >= 1.0 || czarFactor >= 1.5 || czarElasticEnergy >= 4.5) {
        rawDelta -= atrNorm >= 1.05 || czarElasticEnergy >= 5.5 ? 0.14 : 0.06;
        rawSizeScale *= 0.94;
      } else {
        rawSizeScale *= 0.94;
      }
    } else if (czarFactor <= CZAR_SHADOW_THRESHOLDS.dip && czarTrendDelta > 0 && !isDipTension) {
      rawDelta += 0.2;
      rawSizeScale *= 1.04;
    }
  }

  // Direct continuous viscous-elastic liquidity friction (R_t = M_v / max(r_t, 0.35)) tilt:
  // Separates high-friction absorption (63.2% WR / +0.085% at R_t >= 1.5 on 12-21) from thin/fast vacuums
  // (39.4% WR / -0.101% at R_t < 0.65) without burying R_t inside 1/sqrt(R_t) fracture power.
  const { czarLiquidityFriction } = ctx;
  if (typeof czarLiquidityFriction === 'number' && Number.isFinite(czarLiquidityFriction)) {
    if (czarLiquidityFriction < 0.65) {
      const fPen = clamp((0.65 - czarLiquidityFriction) / 0.45, 0, 1);
      rawDelta -= 0.1 * fPen;
      rawSizeScale *= 1 - 0.08 * fPen;
    } else if (czarLiquidityFriction >= 1.0) {
      const fLift = clamp((czarLiquidityFriction - 1.0) / 0.6, 0, 1);
      rawDelta += 0.06 * fLift;
      rawSizeScale *= 1 + 0.04 * fLift;
    }
  }

  if (wouldFlagThinTape) {
    rawDelta -= 0.08;
    rawSizeScale *= 0.88;
  }

  const shadowScoreDelta = Number(
    clamp(
      rawDelta,
      CZAR_SHADOW_THRESHOLDS.maxNegativeScoreDelta,
      CZAR_SHADOW_THRESHOLDS.maxPositiveScoreDelta
    ).toFixed(3)
  );
  const sizeScale = Number(
    clamp(
      rawSizeScale,
      CZAR_SHADOW_THRESHOLDS.minSizeScale,
      CZAR_SHADOW_THRESHOLDS.maxSizeScale
    ).toFixed(3)
  );

  let stance: CzarAdvisoryAssessment['stance'] = 'neutral';
  const notes: string[] = [];

  if (wouldFlagDipFracture) {
    stance = 'caution';
    notes.push(
      `dip fracture (CF₂ ${czarFactor.toFixed(2)}, Y ${czarYield.toFixed(3)}, ΔT ${czarTrendDelta.toFixed(2)})`
    );
  } else if (wouldFlagChasing) {
    stance = 'caution';
    notes.push(`elastic stall (CF₂ +${czarFactor.toFixed(2)}, Y ${czarYield.toFixed(3)})`);
  } else if (isDipTension) {
    stance = 'caution';
    notes.push(`dip tension (CF₂ ${czarFactor.toFixed(2)}, Y ${czarYield.toFixed(3)})`);
  } else if (wouldFlagFallingKnife) {
    stance = 'caution';
    notes.push(
      `falling dip (CF₂ ${czarFactor.toFixed(2)}, ΔT ${czarTrendDelta.toFixed(2)})`
    );
  } else if (pullbackInUptrend) {
    stance = 'supportive';
    notes.push(
      `uptrend pullback (CF₂ ${czarFactor.toFixed(2)}, T +${ctx.czarTrend.toFixed(2)}, Y ${czarYield.toFixed(3)})`
    );
  } else if (isUpsideRollover && useTrendBranch) {
    stance = 'caution';
    notes.push(
      `upside rollover (CF₂ +${czarFactor.toFixed(2)}, P ${czarFracturePower.toFixed(2)}, E ${czarElasticEnergy.toFixed(2)})`
    );
  } else if (isFragileVacuumBreakout && useTrendBranch) {
    stance = 'caution';
    notes.push(
      `vacuum breakout (CF₂ +${czarFactor.toFixed(2)}, P ${czarFracturePower.toFixed(2)}, ${czarLiquidityRegime})`
    );
  } else if (wouldFlagUpsideBreakout && useTrendBranch) {
    stance = 'supportive';
    notes.push(
      `upside breakout (CF₂ +${czarFactor.toFixed(2)}, Y ${czarYield.toFixed(3)}, ${czarLiquidityRegime})`
    );
  } else if (isMildElasticStall) {
    stance = 'caution';
    notes.push(`mild stall (CF₂ +${czarFactor.toFixed(2)}, Y ${czarYield.toFixed(3)})`);
  } else if (czarFactor <= CZAR_SHADOW_THRESHOLDS.dip && isTurnedOrFlatDip) {
    stance = 'supportive';
    notes.push(
      czarTrendDelta > 0
        ? `elastic dip curling (CF₂ ${czarFactor.toFixed(2)}, P ${czarFracturePower.toFixed(2)}, ${czarLiquidityRegime})`
        : `elastic dip stabilized (CF₂ ${czarFactor.toFixed(2)}, ΔT ${czarTrendDelta.toFixed(2)})`
    );
  } else if (isElasticDipCurl && !useTrendBranch) {
    stance = 'supportive';
    notes.push(
      `elastic curl (Zp ${czarPriceZ.toFixed(2)}, P ${czarFracturePower.toFixed(2)}, ${czarLiquidityRegime})`
    );
  } else if (isPreTailDipStretch && !useTrendBranch) {
    stance = 'caution';
    notes.push(
      `pre-tail stretch (Zp ${czarPriceZ.toFixed(2)}, P +${czarFracturePower.toFixed(2)}, ${czarLiquidityRegime})`
    );
  } else if (czarFactor <= CZAR_SHADOW_THRESHOLDS.dip) {
    stance = 'neutral';
    notes.push(`un-curled dip (CF₂ ${czarFactor.toFixed(2)}, ΔT ${czarTrendDelta.toFixed(2)})`);
  } else if (isQuietModerateDip && isTurnedOrFlatDip) {
    stance = 'supportive';
    notes.push(`quiet dip pocket (Zp ${czarPriceZ.toFixed(2)}, logV ${czarVolZ.toFixed(2)})`);
  }

  if (wouldFlagThinTape) {
    if (stance === 'neutral') stance = 'caution';
    notes.push(`thin tape (logV ${czarVolZ.toFixed(2)})`);
  }

  const applied = mode === 'active';
  const prefix = applied ? 'Czar 2.1' : 'Shadow';
  const summary =
    notes.length > 0
      ? `${prefix} ${stance}: ${notes.join(' · ')}`
      : `${prefix} neutral (CF₂ ${czarFactor >= 0 ? '+' : ''}${czarFactor.toFixed(2)}, Y ${czarYield.toFixed(3)}, ΔT ${czarTrendDelta >= 0 ? '+' : ''}${czarTrendDelta.toFixed(2)})`;

  return {
    mode,
    applied,
    stance,
    wouldFavorDip,
    wouldFlagFallingKnife,
    wouldFlagDipFracture,
    wouldFlagChasing,
    wouldFlagUpsideBreakout,
    wouldFlagThinTape,
    wouldVetoBuy,
    shadowScoreDelta,
    thresholdShift: Number(thresholdShift.toFixed(3)),
    sizeScale,
    vetoReason,
    summary,
    context: ctx,
  };
}

interface PairedRoundTrip {
  entry: TradeFill;
  exit: TradeFill;
  netPnl: number;
}

function pairClosedTradesFifo(trades: ReadonlyArray<TradeFill>): PairedRoundTrip[] {
  const indexed = trades.map((t, i) => ({ t, i }));
  indexed.sort((a, b) => {
    if (a.t.candleIndex !== b.t.candleIndex) return a.t.candleIndex - b.t.candleIndex;
    if (a.t.timestamp !== b.t.timestamp) return a.t.timestamp.localeCompare(b.t.timestamp);
    return b.i - a.i;
  });

  const openBySymbol = new Map<string, TradeFill[]>();
  const paired: PairedRoundTrip[] = [];

  for (const { t } of indexed) {
    if (t.side === 'BUY') {
      const q = openBySymbol.get(t.symbol) ?? [];
      q.push(t);
      openBySymbol.set(t.symbol, q);
    } else if (t.side === 'SELL' && t.realizedPnl !== null) {
      const q = openBySymbol.get(t.symbol);
      const entry = q?.shift();
      if (entry && typeof entry.czarFactor === 'number' && Number.isFinite(entry.czarFactor)) {
        paired.push({ entry, exit: t, netPnl: t.realizedPnl });
      }
    }
  }
  return paired;
}

/**
 * Aggregates recorded closed round-trip fills by their entry `CF₂` / `Y_t` state so
 * accumulated paper-trading ledgers can evaluate performance across regimes cleanly.
 */
export function summarizeCzarEntryCounterfactuals(
  trades: ReadonlyArray<TradeFill>
): CzarCounterfactualBucket[] {
  const paired = pairClosedTradesFifo(trades);
  const entryYield = (e: TradeFill) =>
    typeof e.czarYield === 'number' && Number.isFinite(e.czarYield)
      ? e.czarYield
      : computeCzarYieldIndex(e.czarPriceZ ?? e.zScore20 ?? 0, e.czarTrendDelta ?? 0, 3);

  const defs: Array<{ id: string; label: string; match: (p: PairedRoundTrip) => boolean }> = [
    { id: 'all', label: 'All Tagged Round-Trips', match: () => true },
    {
      id: 'dip',
      label: 'Elastic Dip (CF₂ ≤ −1.0, Y < 0.15)',
      match: ({ entry }) =>
        (entry.czarFactor ?? 0) <= CZAR_SHADOW_THRESHOLDS.dip &&
        entryYield(entry) < CZAR_SHADOW_THRESHOLDS.dipTensionYield,
    },
    {
      id: 'dip-turning',
      label: 'Dip Turning Up (CF₂ ≤ −1.0, ΔT > 0)',
      match: ({ entry }) =>
        (entry.czarFactor ?? 0) <= CZAR_SHADOW_THRESHOLDS.dip && (entry.czarTrendDelta ?? 0) > 0,
    },
    {
      id: 'dip-falling',
      label: 'Falling Dip (CF₂ ≤ −1.0, ΔT ≤ −0.10)',
      match: ({ entry }) =>
        (entry.czarFactor ?? 0) <= CZAR_SHADOW_THRESHOLDS.dip &&
        (entry.czarTrendDelta ?? 0) <= CZAR_SHADOW_THRESHOLDS.fallingKnifeDelta,
    },
    {
      id: 'dip-fracture',
      label: 'Plastic Dip Fracture (Zp < 0, Y ≥ 0.20)',
      match: ({ entry }) =>
        (entry.czarPriceZ ?? entry.zScore20 ?? 0) < 0 &&
        entryYield(entry) >= CZAR_SHADOW_THRESHOLDS.dipFractureYield,
    },
    {
      id: 'pullback-uptrend',
      label: 'Uptrend Pullback (T ≥ +0.4, CF₂ ≤ −0.6)',
      match: ({ entry }) =>
        (entry.czarTrend ?? 0) >= CZAR_SHADOW_THRESHOLDS.pullbackMinTrend &&
        (entry.czarFactor ?? 0) <= CZAR_SHADOW_THRESHOLDS.pullbackMaxStretch &&
        entryYield(entry) < CZAR_SHADOW_THRESHOLDS.dipTensionYield,
    },
    {
      id: 'upside-breakout',
      label: 'Upside Breakout (CF₂ ≥ +1.25, Y ≥ 0.05)',
      match: ({ entry }) =>
        (entry.czarFactor ?? 0) >= CZAR_SHADOW_THRESHOLDS.mildStallRally &&
        entryYield(entry) >= CZAR_SHADOW_THRESHOLDS.rallyBreakoutYield,
    },
    {
      id: 'chasing',
      label: 'Elastic Rally Stall (CF₂ ≥ +1.5, Y < 0.05)',
      match: ({ entry }) =>
        (entry.czarFactor ?? 0) >= CZAR_SHADOW_THRESHOLDS.extendedRally &&
        entryYield(entry) < CZAR_SHADOW_THRESHOLDS.rallyBreakoutYield,
    },
    {
      id: 'thin-tape',
      label: 'Thin Tape (logV < −1.0)',
      match: ({ entry }) =>
        typeof entry.czarVolZ === 'number' &&
        entry.czarVolZ < CZAR_SHADOW_THRESHOLDS.thinTapeLogVolZ,
    },
    {
      id: 'would-veto',
      label: 'Veto Zone (Elastic Stall or Fracture)',
      match: ({ entry }) => {
        const cf2 = entry.czarFactor ?? 0;
        const dt = entry.czarTrendDelta ?? 0;
        const zp = entry.czarPriceZ ?? entry.zScore20 ?? 0;
        const y = entryYield(entry);
        return (
          (cf2 >= CZAR_SHADOW_THRESHOLDS.extendedRally &&
            y < CZAR_SHADOW_THRESHOLDS.rallyBreakoutYield) ||
          (zp < 0 && y >= CZAR_SHADOW_THRESHOLDS.dipFractureYield) ||
          (cf2 <= CZAR_SHADOW_THRESHOLDS.deepDip &&
            dt <= CZAR_SHADOW_THRESHOLDS.extremeFallingKnifeDelta)
        );
      },
    },
  ];

  return defs.map((d) => {
    const subset = paired.filter(d.match);
    const winCount = subset.filter((p) => p.netPnl > 0).length;
    const totalNetPnl = Number(subset.reduce((s, p) => s + p.netPnl, 0).toFixed(2));
    return {
      id: d.id,
      label: d.label,
      tradeCount: subset.length,
      winCount,
      winRatePct: subset.length > 0 ? Number(((winCount / subset.length) * 100).toFixed(1)) : null,
      totalNetPnl,
      avgNetPnl: subset.length > 0 ? Number((totalNetPnl / subset.length).toFixed(2)) : null,
    };
  });
}

function summarizeAttributionSubset(records: ReadonlyArray<CzarAttributionRecord>): {
  count: number;
  resolvedCount: number;
  winRatePct: number | null;
  avgNetPnlPct: number | null;
} {
  const resolved = records.filter(
    (r) => r.status === 'RESOLVED' && typeof r.virtualNetPnlPct === 'number'
  );
  if (resolved.length === 0) {
    return {
      count: records.length,
      resolvedCount: 0,
      winRatePct: null,
      avgNetPnlPct: null,
    };
  }
  const wins = resolved.filter((r) => (r.virtualNetPnlPct ?? 0) > 0).length;
  const pnlSum = resolved.reduce((acc, r) => acc + (r.virtualNetPnlPct ?? 0), 0);
  return {
    count: records.length,
    resolvedCount: resolved.length,
    winRatePct: Number(((wins / resolved.length) * 100).toFixed(1)),
    avgNetPnlPct: Number((pnlSum / resolved.length).toFixed(3)),
  };
}

/**
 * Strictly passive summary of Czar / Meta / EV gate attribution logs.
 * Breaks down candidate resolution by blocking stage, Czar admissions vs score/hard-veto rejections,
 * and high vs low observed range-impact Z-score regimes.
 */
export function summarizeCzarAttributionLog(
  records: ReadonlyArray<CzarAttributionRecord>
): CzarAttributionSummary {
  const resolved = records.filter((r) => r.status === 'RESOLVED');
  const executedBuys = records.filter((r) => r.finalAction === 'BUY').length;

  const admitted = records.filter((r) => r.admissionEffect === 'admitted-by-czar');
  const rejected = records.filter(
    (r) =>
      r.admissionEffect === 'rejected-by-czar-score' ||
      r.blockedStage === 'CZAR_HARD_VETO'
  );
  const admittedStats = summarizeAttributionSubset(admitted);
  const rejectedStats = summarizeAttributionSubset(rejected);

  const stageOrder = [
    'NONE',
    'CONFIDENCE_GATE',
    'LIQUIDITY_CHOP_GUARD',
    'META_LABELER',
    'CZAR_HARD_VETO',
    'EV_GATE',
    'BOLLINGER_GATE',
    'ORDER_FLOW_GATE',
    'OPEN_STABILIZATION',
    'COOLDOWN_GUARD',
    'RISK_GATEWAY',
  ] as const;

  const byBlockedStage: CzarAttributionStageStats[] = stageOrder
    .map((stage) => {
      const sub = records.filter((r) => r.blockedStage === stage);
      const stats = summarizeAttributionSubset(sub);
      return {
        stage,
        count: stats.count,
        resolvedCount: stats.resolvedCount,
        winRatePct: stats.winRatePct,
        avgNetPnlPct: stats.avgNetPnlPct,
      };
    })
    .filter((row) => row.count > 0 || row.stage === 'NONE');

  const highImpact = resolved.filter(
    (r) => typeof r.obsRangeImpactZ === 'number' && r.obsRangeImpactZ >= 1.0
  );
  const lowImpact = resolved.filter(
    (r) => typeof r.obsRangeImpactZ === 'number' && r.obsRangeImpactZ < 1.0
  );
  const highImpactStats = summarizeAttributionSubset(highImpact);
  const lowImpactStats = summarizeAttributionSubset(lowImpact);

  return {
    totalCandidates: records.length,
    resolvedCandidates: resolved.length,
    executedBuys,
    admittedByCzarCount: admittedStats.count,
    admittedByCzarWinRatePct: admittedStats.winRatePct,
    admittedByCzarAvgPnlPct: admittedStats.avgNetPnlPct,
    rejectedByCzarCount: rejectedStats.count,
    rejectedByCzarWinRatePct: rejectedStats.winRatePct,
    rejectedByCzarAvgPnlPct: rejectedStats.avgNetPnlPct,
    byBlockedStage,
    highImpactCount: highImpactStats.count,
    highImpactWinRatePct: highImpactStats.winRatePct,
    lowImpactWinRatePct: lowImpactStats.winRatePct,
  };
}

const ELASTIC_STATE_ORDER: ReadonlyArray<CzarElasticState> = [
  'neutral',
  'elastic-dip',
  'dip-tension',
  'dip-fracture',
  'elastic-stall',
  'upside-breakout',
];

const REGIME_ORDER: ReadonlyArray<MarketRegime> = [
  'Trend Up',
  'Trend Down',
  'Mean Reverting',
  'High Volatility',
  'Consolidation',
];

/**
 * Measures dwell lengths, state frequencies, and 1-bar ping-pong chatter (A -> B -> A)
 * across the six operational Czar 2.1 states. Strictly passive read-only telemetry.
 */
export function computeCzarStateTransitionStats(
  marketBySymbol: Record<SymbolId, ReadonlyArray<Candle>>,
  startIndex = 25
): CzarStateTransitionStats {
  const barCounts = new Map<CzarElasticState, number>();
  const episodes = new Map<CzarElasticState, number>();
  const dwellSums = new Map<CzarElasticState, number>();
  const transitionCounts = new Map<string, number>();

  let totalBars = 0;
  let totalTransitions = 0;
  let pingPongFlips = 0;

  for (const state of ELASTIC_STATE_ORDER) {
    barCounts.set(state, 0);
    episodes.set(state, 0);
    dwellSums.set(state, 0);
  }

  for (const candles of Object.values(marketBySymbol)) {
    const seq = candles.filter((c) => c.index >= startIndex && c.isRegularHours);
    if (seq.length === 0) continue;

    let runState: CzarElasticState | null = null;
    let runLen = 0;
    let prevPrevState: CzarElasticState | null = null;
    let prevState: CzarElasticState | null = null;

    for (const c of seq) {
      const st = c.czarElasticState ?? 'neutral';
      totalBars += 1;
      barCounts.set(st, (barCounts.get(st) ?? 0) + 1);

      if (runState === null) {
        runState = st;
        runLen = 1;
      } else if (st === runState) {
        runLen += 1;
      } else {
        episodes.set(runState, (episodes.get(runState) ?? 0) + 1);
        dwellSums.set(runState, (dwellSums.get(runState) ?? 0) + runLen);
        totalTransitions += 1;
        const key = `${runState}->${st}`;
        transitionCounts.set(key, (transitionCounts.get(key) ?? 0) + 1);
        if (runLen === 1 && prevPrevState !== null && st === prevPrevState) {
          pingPongFlips += 1;
        }
        runState = st;
        runLen = 1;
      }

      prevPrevState = prevState;
      prevState = st;
    }

    if (runState !== null) {
      episodes.set(runState, (episodes.get(runState) ?? 0) + 1);
      dwellSums.set(runState, (dwellSums.get(runState) ?? 0) + runLen);
    }
  }

  const byState: CzarStateDwellRow[] = ELASTIC_STATE_ORDER.map((state) => {
    const barCount = barCounts.get(state) ?? 0;
    const episodeCount = episodes.get(state) ?? 0;
    const dwellTotal = dwellSums.get(state) ?? 0;
    return {
      state,
      barCount,
      sharePct: totalBars > 0 ? Number(((barCount / totalBars) * 100).toFixed(1)) : 0,
      episodeCount,
      avgDwellBars: episodeCount > 0 ? Number((dwellTotal / episodeCount).toFixed(2)) : 0,
    };
  });

  const topTransitions = Array.from(transitionCounts.entries())
    .map(([key, count]) => {
      const [from, to] = key.split('->') as [CzarElasticState, CzarElasticState];
      return { from, to, count };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  return {
    totalBars,
    totalTransitions,
    pingPongFlips,
    pingPongRatePct:
      totalTransitions > 0 ? Number(((pingPongFlips / totalTransitions) * 100).toFixed(1)) : 0,
    byState,
    topTransitions,
  };
}

function summarizeConditionSlice(
  id: string,
  label: string,
  records: ReadonlyArray<CzarAttributionRecord>
): CzarConditionSlice {
  const stats = summarizeAttributionSubset(records);
  const wins = records.filter(
    (r) => r.status === 'RESOLVED' && (r.virtualNetPnlPct ?? 0) > 0
  ).length;
  return {
    id,
    label,
    count: stats.resolvedCount,
    winCount: wins,
    winRatePct: stats.winRatePct,
    avgNetPnlPct: stats.avgNetPnlPct,
  };
}

/**
 * Strictly passive diagnostic aggregator for Walk-Forward validation:
 * 1) Stall-exit counterfactual Exit Value Added (R_actual - R_hold_h) at h = 1, 2, 4, 8 bars
 * 2) Elastic-dip regime conditioning & regime-stratified score-delta attribution
 * 3) Six-state dwell & ping-pong transition stability
 * 4) Thin-tape vs observed feed liquidity attribution
 */
export function summarizeWalkForwardCzarDiagnostics(params: {
  marketBySymbol: Record<SymbolId, ReadonlyArray<Candle>>;
  attributionRecords: ReadonlyArray<CzarAttributionRecord>;
  closedTrades: ReadonlyArray<TradeFill>;
  splitIndex: number;
  scope?: 'OOS' | 'ALL';
}): CzarWalkForwardDiagnostics {
  const { marketBySymbol, attributionRecords, closedTrades, splitIndex, scope = 'OOS' } = params;

  const scopedAttr =
    scope === 'OOS'
      ? attributionRecords.filter((r) => r.openedAtIndex >= splitIndex)
      : [...attributionRecords];
  const resolvedAttr = scopedAttr.filter(
    (r) => r.status === 'RESOLVED' && typeof r.virtualNetPnlPct === 'number'
  );

  const scopedSells = closedTrades.filter(
    (t) =>
      t.side === 'SELL' &&
      t.realizedPnl !== null &&
      (scope === 'OOS' ? t.candleIndex >= splitIndex : true)
  );

  // Build quick index map per symbol for O(1) counterfactual bar lookup
  const candleLookupBySymbol = new Map<
    SymbolId,
    { series: ReadonlyArray<Candle>; posByCandleIndex: Map<number, number> }
  >();
  for (const [sym, series] of Object.entries(marketBySymbol)) {
    const posMap = new Map<number, number>();
    series.forEach((c, idx) => posMap.set(c.index, idx));
    candleLookupBySymbol.set(sym, { series, posByCandleIndex: posMap });
  }

  // 1. Stall exit counterfactuals: Exit Value Added = R_actual_exit - R_hold_h
  const horizons: ReadonlyArray<1 | 2 | 4 | 8> = [1, 2, 4, 8];
  const stallExitHorizons: CzarStallExitHorizonStats[] = horizons.map((h) => {
    const stallDeltas: number[] = [];
    const elasticStateDeltas: number[] = [];
    const otherDeltas: number[] = [];

    for (const fill of scopedSells) {
      const entryPx = fill.entryPrice;
      if (!entryPx || entryPx <= 0) continue;
      const lookup = candleLookupBySymbol.get(fill.symbol);
      if (!lookup) continue;
      const arrIdx = lookup.posByCandleIndex.get(fill.candleIndex);
      if (arrIdx === undefined) continue;
      const futureBar = lookup.series[arrIdx + h];
      if (!futureBar || futureBar.close <= 0) continue;

      const actualRetPct = ((fill.price - entryPx) / entryPx) * 100;
      const holdRetPct = ((futureBar.close - entryPx) / entryPx) * 100;
      const exitValueAdded = actualRetPct - holdRetPct;

      const isExplicitStall = fill.reason.toLowerCase().includes('elastic rally stall');
      const isElasticStallBar = fill.czarElasticState === 'elastic-stall';

      if (isExplicitStall) {
        stallDeltas.push(exitValueAdded);
      } else if (isElasticStallBar) {
        elasticStateDeltas.push(exitValueAdded);
      } else {
        otherDeltas.push(exitValueAdded);
      }
    }

    const avg = (arr: number[]) =>
      arr.length > 0
        ? Number((arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(3))
        : null;
    const beatPct = (arr: number[]) =>
      arr.length > 0
        ? Number(((arr.filter((v) => v > 0).length / arr.length) * 100).toFixed(1))
        : null;

    return {
      horizonBars: h,
      stallCount: stallDeltas.length,
      stallValueAddedPct: avg(stallDeltas),
      stallWinBeatPct: beatPct(stallDeltas),
      elasticStateExitCount: elasticStateDeltas.length,
      elasticStateValueAddedPct: avg(elasticStateDeltas),
      otherExitCount: otherDeltas.length,
      otherValueAddedPct: avg(otherDeltas),
    };
  });

  // 2. Elastic-dip regime conditioning
  const elasticDips = resolvedAttr.filter((r) => r.czarElasticState === 'elastic-dip');
  const elasticDipSlices: CzarConditionSlice[] = [
    summarizeConditionSlice('dip-all', 'All Elastic-Dip Candidates', elasticDips),
    summarizeConditionSlice(
      'dip-high-vol',
      'High Volatility (ATR >= 1.25x or High Vol)',
      elasticDips.filter(
        (r) => (r.atrPct20Norm ?? 1) >= 1.25 || r.regime === 'High Volatility'
      )
    ),
    summarizeConditionSlice(
      'dip-ord-vol',
      'Ordinary Volatility (ATR < 1.25x)',
      elasticDips.filter(
        (r) => (r.atrPct20Norm ?? 1) < 1.25 && r.regime !== 'High Volatility'
      )
    ),
    summarizeConditionSlice(
      'dip-dt-pos',
      'Trend Accel Positive (dT > 0)',
      elasticDips.filter((r) => (r.czarTrendDelta ?? 0) > 0)
    ),
    summarizeConditionSlice(
      'dip-dt-neg',
      'Trend Accel Negative (dT <= 0)',
      elasticDips.filter((r) => (r.czarTrendDelta ?? 0) <= 0)
    ),
    summarizeConditionSlice(
      'dip-breadth-up',
      'Breadth Supportive (>= 50% up)',
      elasticDips.filter((r) => (r.breadthSupport ?? 0.5) >= 0.5)
    ),
    summarizeConditionSlice(
      'dip-breadth-dn',
      'Breadth Weak (< 50% up)',
      elasticDips.filter((r) => (r.breadthSupport ?? 0.5) < 0.5)
    ),
    summarizeConditionSlice(
      'dip-meta-pass',
      'Meta-Labeler Accepted',
      elasticDips.filter(
        (r) =>
          typeof r.metaPassProb === 'number' &&
          r.metaPassProb >= (r.metaThreshold ?? 0.54)
      )
    ),
    summarizeConditionSlice(
      'dip-meta-reject',
      'Meta-Labeler Rejected',
      elasticDips.filter((r) => r.blockedStage === 'META_LABELER')
    ),
    summarizeConditionSlice(
      'dip-cap-expanded',
      'Channel Capacity R >= 1.0',
      elasticDips.filter((r) => (r.czarRegimeScale ?? 1) >= 1.0)
    ),
    summarizeConditionSlice(
      'dip-cap-compressed',
      'Channel Capacity R < 1.0',
      elasticDips.filter((r) => (r.czarRegimeScale ?? 1) < 1.0)
    ),
  ];

  // Regime-stratified score delta attribution (confounding control)
  const scoreDeltaByRegime: CzarScoreDeltaRegimeRow[] = REGIME_ORDER.map((regime) => {
    const inRegime = resolvedAttr.filter((r) => r.regime === regime);
    const neg = summarizeAttributionSubset(inRegime.filter((r) => r.czarScoreDelta < 0));
    const pos = summarizeAttributionSubset(inRegime.filter((r) => r.czarScoreDelta > 0));
    return {
      regime,
      negCount: neg.resolvedCount,
      negWinRatePct: neg.winRatePct,
      negAvgPnlPct: neg.avgNetPnlPct,
      posCount: pos.resolvedCount,
      posWinRatePct: pos.winRatePct,
      posAvgPnlPct: pos.avgNetPnlPct,
    };
  }).filter((row) => row.negCount > 0 || row.posCount > 0);

  // 3. State transition stability across universe
  const stateStability = computeCzarStateTransitionStats(
    marketBySymbol,
    scope === 'OOS' ? splitIndex : 25
  );

  // 4. Thin-tape vs observed feed liquidity attribution
  const impactByTradeKey = new Map<string, number>();
  for (const t of closedTrades) {
    if (t.side === 'BUY') {
      impactByTradeKey.set(`${t.strategyId ?? ''}-${t.symbol}-${t.candleIndex}`, t.impactBps);
    }
  }
  const summarizeThinTapeBucket = (
    id: string,
    label: string,
    subset: ReadonlyArray<CzarAttributionRecord>
  ): CzarThinTapeAttributionRow => {
    const base = summarizeAttributionSubset(subset);
    const resolved = subset.filter((r) => r.status === 'RESOLVED');
    const impactZs = resolved
      .map((r) => r.obsRangeImpactZ)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const execImpacts = resolved
      .map((r) => impactByTradeKey.get(`${r.strategyId}-${r.symbol}-${r.openedAtIndex}`))
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

    return {
      id,
      label,
      count: base.resolvedCount,
      winRatePct: base.winRatePct,
      avgNetPnlPct: base.avgNetPnlPct,
      avgRangeImpactZ:
        impactZs.length > 0
          ? Number((impactZs.reduce((s, v) => s + v, 0) / impactZs.length).toFixed(3))
          : null,
      avgImpactBps:
        execImpacts.length > 0
          ? Number((execImpacts.reduce((s, v) => s + v, 0) / execImpacts.length).toFixed(2))
          : null,
    };
  };

  const thinTapeAttribution: CzarThinTapeAttributionRow[] = [
    summarizeThinTapeBucket(
      'thin-tape',
      'Thin Tape (clock logV < -1.0)',
      resolvedAttr.filter((r) => (r.czarVolZ ?? 0) < CZAR_SHADOW_THRESHOLDS.thinTapeLogVolZ)
    ),
    summarizeThinTapeBucket(
      'normal-tape',
      'Normal / Active Tape (clock logV >= -1.0)',
      resolvedAttr.filter((r) => (r.czarVolZ ?? 0) >= CZAR_SHADOW_THRESHOLDS.thinTapeLogVolZ)
    ),
    ...(['alpaca-iex', 'yahoo-consolidated', 'alpaca-sip', 'sim'] as const)
      .map((src) =>
        summarizeThinTapeBucket(
          `feed-${src}`,
          `Feed Source: ${src}`,
          resolvedAttr.filter((r) => (r.volumeSource ?? 'sim') === src)
        )
      )
      .filter((row) => row.count > 0),
  ];

  const spectralControl = computeSpectralControlSummary(marketBySymbol, { lookbackBars: 120 });
  const informationTheory = computeInformationTheoryDiagnostics({
    marketBySymbol,
    attributionRecords: scopedAttr,
    scopeStartIndex: scope === 'OOS' ? splitIndex : 25,
  });

  return {
    scopeLabel: scope,
    splitIndex,
    modelProvenance: buildModelProvenance('1.9.2'),
    attributionSummary: summarizeCzarAttributionLog(scopedAttr),
    attributionRecords: scopedAttr,
    stallExitHorizons,
    elasticDipSlices,
    scoreDeltaByRegime,
    stateStability,
    thinTapeAttribution,
    spectralControl,
    informationTheory,
  };
}


