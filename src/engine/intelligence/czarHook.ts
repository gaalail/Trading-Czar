import {
  computeCzarFactor,
  computeCzarFactorRaw,
  computeCzarVolumeMultiplier,
} from './indicators';
import type {
  Candle,
  CzarAdvisoryAssessment,
  CzarBand,
  CzarCounterfactualBucket,
  CzarIntegrationMode,
  CzarSignalContext,
  CzarTurnState,
  SignalAction,
  StrategyId,
  TradeFill,
} from '../types';

/**
 * Dormant Czar Factor 2.0 Integration Seam (Groundwork Only — Non-Acting)
 * -----------------------------------------------------------------------
 * Centralizes read-only feature extraction, shadow advisory tagging, and
 * round-trip counterfactual attribution so CF₂ can later be audited across
 * weeks of live paper trades before any live strategy logic reads it.
 *
 * Contract: `applied` is always `false`. Callers MUST NOT mutate `action`,
 * `score`, `confidence`, or order size from this output until explicitly promoted.
 */

export const CZAR_SHADOW_THRESHOLDS = {
  deepDip: -1.5,
  dip: -1.0,
  rally: 1.0,
  extendedRally: 1.5,
  pullbackMinTrend: 0.5,
  pullbackMaxStretch: -0.75,
  turnDeltaEps: 0.02,
  fallingKnifeDelta: -0.1,
  extremeFallingKnifeDelta: -0.15,
  thinTapeLogVolZ: -1.0,
  maxShadowScoreDelta: 0.35,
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

  const czarVolMult = Number(computeCzarVolumeMultiplier(czarVolZ).toFixed(4));
  const band = classifyCzarBand(czarFactor);
  const turnState = classifyCzarTurnState(czarFactor, czarTrendDelta);
  const thinTape = czarVolZ < CZAR_SHADOW_THRESHOLDS.thinTapeLogVolZ;
  const pullbackInUptrend =
    czarTrend >= CZAR_SHADOW_THRESHOLDS.pullbackMinTrend &&
    czarFactor <= CZAR_SHADOW_THRESHOLDS.pullbackMaxStretch;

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
 * Evaluates a strictly observational shadow advisory for a strategy bar.
 * Reflects the asymmetric long-only hypotheses observed on intraday bars:
 *  - Dip dislocation (`CF₂ <= -1.0`) especially when turning (`ΔT > 0`) or pulling back inside an uptrend
 *  - Chasing caution on extended rallies (`CF₂ >= +1.5`)
 *  - Falling-knife caution when `CF₂ <= -1.0` and `ΔT <= -0.10`
 *  - Thin-tape participation warning when session-bucketed `logV < -1.0`
 */
export function evaluateCzarAdvisory(
  candle: Candle,
  strategyId: StrategyId,
  proposedAction: SignalAction,
  mode: CzarIntegrationMode = 'observational'
): CzarAdvisoryAssessment {
  const ctx = buildCzarSignalContext(candle);
  const { czarFactor, czarTrendDelta, czarVolZ, pullbackInUptrend, thinTape } = ctx;

  const wouldFavorDip = czarFactor <= CZAR_SHADOW_THRESHOLDS.dip || pullbackInUptrend;
  const wouldFlagFallingKnife =
    czarFactor <= CZAR_SHADOW_THRESHOLDS.dip &&
    czarTrendDelta <= CZAR_SHADOW_THRESHOLDS.fallingKnifeDelta;
  const wouldFlagChasing = czarFactor >= CZAR_SHADOW_THRESHOLDS.extendedRally;
  const wouldFlagThinTape = thinTape;

  const extremeKnife =
    czarFactor <= CZAR_SHADOW_THRESHOLDS.deepDip &&
    czarTrendDelta <= CZAR_SHADOW_THRESHOLDS.extremeFallingKnifeDelta;
  const wouldVetoBuy = proposedAction === 'BUY' && (wouldFlagChasing || extremeKnife);

  // Hypothetical bounded nudge logged for offline score attribution only (never applied).
  let rawDelta = 0;
  if (strategyId === 'mean-reversion') {
    if (czarFactor <= CZAR_SHADOW_THRESHOLDS.dip) {
      rawDelta += czarTrendDelta > 0 ? 0.3 : wouldFlagFallingKnife ? -0.1 : 0.15;
    } else if (wouldFlagChasing) {
      rawDelta -= 0.3;
    }
  } else {
    if (pullbackInUptrend) {
      rawDelta += czarTrendDelta >= 0 ? 0.3 : 0.15;
    } else if (czarFactor <= CZAR_SHADOW_THRESHOLDS.dip && czarTrendDelta > 0) {
      rawDelta += 0.2;
    } else if (wouldFlagChasing) {
      rawDelta -= 0.25;
    } else if (extremeKnife) {
      rawDelta -= 0.25;
    }
  }
  if (wouldFlagThinTape) {
    rawDelta -= 0.05;
  }
  const shadowScoreDelta = Number(
    clamp(
      rawDelta,
      -CZAR_SHADOW_THRESHOLDS.maxShadowScoreDelta,
      CZAR_SHADOW_THRESHOLDS.maxShadowScoreDelta
    ).toFixed(3)
  );

  let stance: CzarAdvisoryAssessment['stance'] = 'neutral';
  const notes: string[] = [];

  if (wouldFlagChasing) {
    stance = 'caution';
    notes.push(`extended rally (${czarFactor >= 0 ? '+' : ''}${czarFactor.toFixed(2)})`);
  } else if (pullbackInUptrend) {
    stance = 'supportive';
    notes.push(
      `uptrend pullback (CF₂ ${czarFactor.toFixed(2)}, T +${ctx.czarTrend.toFixed(2)})`
    );
  } else if (wouldFlagFallingKnife) {
    stance = 'caution';
    notes.push(
      `falling dip (CF₂ ${czarFactor.toFixed(2)}, ΔT ${czarTrendDelta.toFixed(2)})`
    );
  } else if (czarFactor <= CZAR_SHADOW_THRESHOLDS.dip) {
    stance = 'supportive';
    notes.push(
      czarTrendDelta > 0
        ? `dip curling up (CF₂ ${czarFactor.toFixed(2)}, ΔT +${czarTrendDelta.toFixed(2)})`
        : `oversold dip (CF₂ ${czarFactor.toFixed(2)})`
    );
  }

  if (wouldFlagThinTape) {
    if (stance === 'neutral') stance = 'caution';
    notes.push(`thin tape (logV ${czarVolZ.toFixed(2)})`);
  }

  const summary =
    notes.length > 0
      ? `Shadow ${stance}: ${notes.join(' · ')}`
      : `Shadow neutral (CF₂ ${czarFactor >= 0 ? '+' : ''}${czarFactor.toFixed(2)}, ΔT ${czarTrendDelta >= 0 ? '+' : ''}${czarTrendDelta.toFixed(2)})`;

  return {
    mode,
    applied: false,
    stance,
    wouldFavorDip,
    wouldFlagFallingKnife,
    wouldFlagChasing,
    wouldFlagThinTape,
    wouldVetoBuy,
    shadowScoreDelta,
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
  // Ledger stores newest-first in UI state; sort oldest-first safely by candleIndex preserving input order ties.
  const indexed = trades.map((t, i) => ({ t, i }));
  indexed.sort((a, b) => {
    if (a.t.candleIndex !== b.t.candleIndex) return a.t.candleIndex - b.t.candleIndex;
    if (a.t.timestamp !== b.t.timestamp) return a.t.timestamp.localeCompare(b.t.timestamp);
    // In newest-first ledgers, reverse original index restores chronological execution order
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
 * Aggregates recorded closed round-trip fills by their entry `CF₂` state so
 * accumulated paper-trading ledgers can evaluate candidate guardrails cleanly.
 */
export function summarizeCzarEntryCounterfactuals(
  trades: ReadonlyArray<TradeFill>
): CzarCounterfactualBucket[] {
  const paired = pairClosedTradesFifo(trades);
  const defs: Array<{ id: string; label: string; match: (p: PairedRoundTrip) => boolean }> = [
    { id: 'all', label: 'All Tagged Round-Trips', match: () => true },
    {
      id: 'dip',
      label: 'Dip Entries (CF₂ ≤ −1.0)',
      match: ({ entry }) => (entry.czarFactor ?? 0) <= CZAR_SHADOW_THRESHOLDS.dip,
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
      id: 'pullback-uptrend',
      label: 'Uptrend Pullback (T ≥ +0.5, CF₂ ≤ −0.75)',
      match: ({ entry }) =>
        (entry.czarTrend ?? 0) >= CZAR_SHADOW_THRESHOLDS.pullbackMinTrend &&
        (entry.czarFactor ?? 0) <= CZAR_SHADOW_THRESHOLDS.pullbackMaxStretch,
    },
    {
      id: 'chasing',
      label: 'Extended Rally (CF₂ ≥ +1.5)',
      match: ({ entry }) => (entry.czarFactor ?? 0) >= CZAR_SHADOW_THRESHOLDS.extendedRally,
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
      label: 'Shadow Veto (Chasing or Extreme Knife)',
      match: ({ entry }) => {
        const cf2 = entry.czarFactor ?? 0;
        const dt = entry.czarTrendDelta ?? 0;
        return (
          cf2 >= CZAR_SHADOW_THRESHOLDS.extendedRally ||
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
