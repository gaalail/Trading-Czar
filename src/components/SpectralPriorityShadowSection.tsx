import React from 'react';
import type { SpectralControlSummary } from '../engine/types';

export const SpectralPriorityShadowSection: React.FC<{
  spectralControl: SpectralControlSummary;
}> = ({ spectralControl }) => {
  const lw = spectralControl.ledoitWolfShadow;
  const cf = spectralControl.cfDecomposition;
  if (!lw && !cf) return null;

  return (
    <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
      {lw && (
        <div>
          <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-amber-600 dark:text-amber-400">
                {lw.priority}
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Ledoit–Wolf Shrinkage (Identity Target)
              </span>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              Observational only — live sizing unchanged · δ = {lw.shrinkageDelta.toFixed(2)} · r̄ = {lw.avgOffDiagCorr.toFixed(3)}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80 dark:divide-slate-800/80 text-xs">
            <div className="px-5 py-3">
              <div className="text-slate-500 dark:text-slate-400">Condition #</div>
              <div className="mt-1 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {lw.rawConditionNumber.toFixed(0)} → {lw.shrunkConditionNumber.toFixed(0)}
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Raw → LW matrix
              </div>
            </div>
            <div className="px-5 py-3">
              <div className="text-slate-500 dark:text-slate-400">N_eff Shift</div>
              <div className="mt-1 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {spectralControl.effectiveIndependentBets.toFixed(1)} → {lw.effectiveIndependentBets.toFixed(1)}
              </div>
              <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {(lw.diversificationRatio * 100).toFixed(0)}% breadth
              </div>
            </div>
            <div className="px-5 py-3">
              <div className="text-slate-500 dark:text-slate-400">λ₁ Share</div>
              <div className="mt-1 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {(spectralControl.topEigenvalueShare * 100).toFixed(1)}% → {(lw.topEigenvalueShare * 100).toFixed(1)}%
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Top mode weight
              </div>
            </div>
            <div className="px-5 py-3">
              <div className="text-slate-500 dark:text-slate-400">Signal Modes</div>
              <div className="mt-1 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {spectralControl.signalEigenvalueCount} → {lw.signalEigenvalueCount}
              </div>
              <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                vs MP λ₊ {spectralControl.mpUpperEdge.toFixed(2)}
              </div>
            </div>
            <div className="px-5 py-3">
              <div className="text-slate-500 dark:text-slate-400">Shadow Scale Δ</div>
              <div className="mt-1 font-mono text-xs font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                {lw.diversificationScaleRaw.toFixed(3)}× → {lw.diversificationScaleShadow.toFixed(3)}×
              </div>
              <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {lw.scaleDelta >= 0 ? '+' : ''}{lw.scaleDelta.toFixed(3)}× if uncalibrated
              </div>
            </div>
            <div className="px-5 py-3">
              <div className="text-slate-500 dark:text-slate-400">LW Port. Vol</div>
              <div className="mt-1 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {spectralControl.portfolioVolBps.toFixed(1)} → {lw.portfolioVolBps.toFixed(1)} bps
              </div>
              <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Hedge cr. {lw.signedHedgeReductionPct >= 0 ? '-' : '+'}{Math.abs(lw.signedHedgeReductionPct).toFixed(1)}%
              </div>
            </div>
          </div>
        </div>
      )}

      {cf && (() => {
        const rq = cf.researchQuadrant;
        const ageMs = cf.asOfEpochMs !== null ? Math.max(0, Date.now() - cf.asOfEpochMs) : null;
        const freshnessLabel =
          ageMs === null
            ? cf.asOfTimestamp
            : ageMs < 60 * 60_000
              ? `${Math.max(1, Math.round(ageMs / 60_000))}m ago`
              : ageMs < 24 * 60 * 60_000
                ? `${(ageMs / 3_600_000).toFixed(1)}h ago`
                : `${(ageMs / 86_400_000).toFixed(1)}d ago`;
        const isStale = ageMs !== null && ageMs > 2 * 3_600_000;
        const fmtBps = (v: number | null, digits = 1) =>
          v === null || !Number.isFinite(v)
            ? '—'
            : `${v >= 0 ? '+' : ''}${v.toFixed(digits)} bps`;
        const fmtRho = (v: number | null) =>
          v === null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;

        return (
          <div>
            <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-amber-600 dark:text-amber-400">
                  {cf.priority}
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  ·
                </span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  CF₂ Cross-Sectional Decomposition
                </span>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Observational only · {cf.alignedSymbols}-equity universe · No sizing or admission effects
              </span>
            </div>

            <div className="px-5 py-2 border-b border-slate-200/70 dark:border-slate-800/70 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  Window {cf.covarianceWindowUsed}/{cf.covarianceWindowTarget} bars ({cf.barIntervalLabel})
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className={cf.coveragePct < 85 ? 'text-amber-600 dark:text-amber-400 font-medium' : ''}>
                  Coverage {cf.alignedSymbols}/{cf.eligibleSymbols} ({cf.coveragePct.toFixed(0)}%)
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span>
                  LW δ = {cf.shrinkageDelta.toFixed(2)} (target: {cf.shrinkageTarget === 'scaled-identity' ? 'μI' : 'I'})
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span>
                  Cov cond {cf.rawConditionNumber.toFixed(0)} → {cf.shrunkConditionNumber.toFixed(0)}
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span>
                  Mean Var(CF₂) {cf.meanCfVariance.toFixed(2)}
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span>
                  Basis: Cov(c̃) + {cf.shrinkageTarget === 'scaled-identity' ? 'μI' : 'I'}
                </span>
              </div>
              <div className={isStale || !cf.isComplete ? 'text-amber-600 dark:text-amber-400 font-medium' : ''}>
                As of {cf.asOfTimestamp} ({freshnessLabel}){!cf.isComplete ? ' · Incomplete' : ''}
              </div>
            </div>

            {cf.qualityWarning && (
              <div className="px-5 py-1.5 border-b border-amber-200/80 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-950/20 text-[11px] text-amber-700 dark:text-amber-300">
                Estimation caution: {cf.qualityWarning}. Reading is observational and may be noisy.
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200/80 dark:divide-slate-800/80 text-xs">
              <div className="px-5 py-3.5">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  A — Common-mode strain
                </div>
                <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {cf.commonModeStrain.toFixed(2)}{' '}
                  <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                    / {(cf.commonModeShare * 100).toFixed(1)}% share
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  v₁ᵀc̃ {cf.commonModeSigned >= 0 ? '+' : ''}{cf.commonModeSigned.toFixed(2)} · λ₁(Σ_c) {((cf.topCovModeShare ?? cf.topCorrModeShare) * 100).toFixed(1)}%
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Shared deviation around μ_c · 1h dip-reversion assoc. (weak on 15m)
                </div>
              </div>

              <div className="px-5 py-3.5">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  B — Orthogonal strain
                </div>
                <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {cf.orthogonalStrain.toFixed(2)}{' '}
                  <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                    / {(cf.orthogonalShare * 100).toFixed(1)}% share
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  ‖c̃⊥‖² · total ‖c̃‖² = {cf.normSq.toFixed(2)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Independent cross-sectional movement · Dispersion association
                </div>
              </div>

              <div className="px-5 py-3.5">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  C — Covariance-adjusted unusualness
                </div>
                <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  M²_LW {cf.mahalanobisLwId.toFixed(1)}{' '}
                  <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                    (raw {cf.mahalanobisRaw.toFixed(1)}
                    {cf.mahalanobisLwIdentity !== undefined ? ` · I ${cf.mahalanobisLwIdentity.toFixed(1)}` : ''})
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  c̃_t = c_t − μ_c · {cf.shrinkageTarget === 'scaled-identity'
                    ? 'Σ̂_c = (1−δ)Σ_c + δ·μI'
                    : 'Σ̂_c = (1−δ)Σ_c + δI'}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Ledoit–Wolf Mahalanobis distance · Market-shock association
                </div>
              </div>
            </div>

            <div className="border-t border-slate-200/80 dark:border-slate-800/80">
              <div className="px-5 py-2 desk-surface-muted border-b border-slate-200/70 dark:border-slate-800/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Research Quadrant: {rq.label}
                  </span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="text-amber-600 dark:text-amber-400 font-medium">
                    {rq.status}
                  </span>
                  {rq.activeOnLatestBar !== null && (
                    <>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        Latest bar: {rq.activeOnLatestBar ? 'In quadrant' : 'Outside'}
                      </span>
                    </>
                  )}
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  ρ(A,B) {fmtRho(cf.corrAB)} · ρ(A,C) {fmtRho(cf.corrAC)} · ρ(B,C) {fmtRho(cf.corrBC)}
                </span>
              </div>

              <div className="px-5 py-2 text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-200/60 dark:border-slate-800/60 font-mono tabular-nums space-y-1">
                {cf.causalRankTelemetry && (
                  <div className="text-slate-700 dark:text-slate-300">
                    Causal rolling ranks (W={cf.causalRankTelemetry.windowUsed}/{cf.causalRankTelemetry.windowTarget}, zero lookahead):{' '}
                    P(A)={cf.causalRankTelemetry.pA !== null ? `${(cf.causalRankTelemetry.pA * 100).toFixed(0)}%` : '—'} ·{' '}
                    P(B)={cf.causalRankTelemetry.pB !== null ? `${(cf.causalRankTelemetry.pB * 100).toFixed(0)}%` : '—'} ·{' '}
                    P(M²)={cf.causalRankTelemetry.pM2 !== null ? `${(cf.causalRankTelemetry.pM2 * 100).toFixed(0)}%` : '—'} ·{' '}
                    Cell={cf.causalRankTelemetry.rankQuadrant ?? '—'} ·{' '}
                    M² share: Mode1 {cf.causalRankTelemetry.mode1M2Share !== null ? `${(cf.causalRankTelemetry.mode1M2Share * 100).toFixed(1)}%` : '—'} / Tail-Half {cf.causalRankTelemetry.tailHalfM2Share !== null ? `${(cf.causalRankTelemetry.tailHalfM2Share * 100).toFixed(1)}%` : '—'}
                  </div>
                )}
                <div>
                  Legacy {rq.boundaryMode}: B &lt; {rq.bThreshold !== null ? rq.bThreshold.toFixed(2) : '—'} &amp; M²_LW ≥{' '}
                  {rq.m2Threshold !== null ? rq.m2Threshold.toFixed(2) : '—'} (cal n={rq.calibrationBars} bars; note: frozen boundaries drift OOS) · No automated action
                </div>
              </div>

              {rq.horizons.length === 0 ? (
                <div className="px-5 py-3 text-xs text-slate-500 dark:text-slate-400">
                  Insufficient post-calibration history to evaluate forward outcomes for {rq.label} on the current live window.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <th scope="col" className="py-2 px-5">Horizon</th>
                        <th scope="col" className="py-2 px-3 text-right">Quad Bars</th>
                        <th scope="col" className="py-2 px-3 text-right">Dip Events</th>
                        <th scope="col" className="py-2 px-3 text-right">Dip Hedged</th>
                        <th scope="col" className="py-2 px-3 text-right">Dip Raw</th>
                        <th scope="col" className="py-2 px-3 text-right">Base Dip Hed.</th>
                        <th scope="col" className="py-2 px-3 text-right">MFE / MAE</th>
                        <th scope="col" className="py-2 px-5 text-right">SPY |ret| (Base)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                      {rq.horizons.map((hz) => (
                        <tr key={hz.horizonBars}>
                          <td className="py-2 px-5 text-slate-800 dark:text-slate-200">{hz.horizonLabel}</td>
                          <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                            {hz.sampleBars} / {hz.totalBars}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                            {hz.dipEventCount}
                          </td>
                          <td className={`py-2 px-3 text-right font-medium ${hz.dipHedAvgBps !== null && hz.dipHedAvgBps > 0 ? 'text-emerald-600 dark:text-emerald-400' : hz.dipHedAvgBps !== null && hz.dipHedAvgBps < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500'}`}>
                            {fmtBps(hz.dipHedAvgBps)}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-300">
                            {fmtBps(hz.dipRawAvgBps)}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-500 dark:text-slate-400">
                            {fmtBps(hz.baseDipHedAvgBps)}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-300">
                            {fmtBps(hz.avgMfeBps, 0)} / {fmtBps(hz.avgMaeBps, 0)}
                          </td>
                          <td className="py-2 px-5 text-right text-slate-600 dark:text-slate-400">
                            {hz.spyAbsAvgBps !== null ? `${hz.spyAbsAvgBps.toFixed(1)}` : '—'} ({hz.baseSpyAbsAvgBps !== null ? `${hz.baseSpyAbsAvgBps.toFixed(1)}` : '—'}) bps
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="px-5 py-2 border-t border-slate-200/60 dark:border-slate-800/60 text-[11px] text-slate-500 dark:text-slate-400">
                Research note: quadrant boundaries are frozen and never tuned against forward outcomes. Separate horizons may share overlapping market observations; requires an unseen chronological holdout before any admission-rule evaluation.
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
