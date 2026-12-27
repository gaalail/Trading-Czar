import React, { useMemo, useState } from 'react';
import type { WfoShadowRow } from '../engine/intelligence/shadowCsvAnalyzer';
import {
  computeCompetingRisksSessionSplit,
  computeCzarVetoOnlyShadow,
  computeLiquidityImpactShadowLab,
  computeMetaCalibrationShadowLab,
} from '../engine/intelligence/shadowLabs';
import {
  computeCpcvShadowReport,
  computeImpactHawkesShadowReport,
  computeNcoShadowReport,
} from '../engine/intelligence/advancedShadowLabs';

function fmtSigned(val: number | null, digits = 3, suffix = '%'): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${val >= 0 ? '+' : ''}${val.toFixed(digits)}${suffix}`;
}

function fmtPct(val: number | null, digits = 1): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${val.toFixed(digits)}%`;
}

function fmtNum(val: number | null, digits = 3): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return val.toFixed(digits);
}

function pnlTone(val: number | null): string {
  if (val === null || !Number.isFinite(val) || Math.abs(val) < 1e-6) {
    return 'text-slate-600 dark:text-slate-400';
  }
  return val > 0
    ? 'text-emerald-600 dark:text-emerald-400'
    : 'text-rose-600 dark:text-rose-400';
}

export const ShadowLabsPanel: React.FC<{ rows: ReadonlyArray<WfoShadowRow> }> = ({ rows }) => {
  const [selectedMetaSleeve, setSelectedMetaSleeve] = useState<string>('ALL');
  const [selectedCrSleeve, setSelectedCrSleeve] = useState<string>('ALL');

  const metaLab = useMemo(() => computeMetaCalibrationShadowLab(rows), [rows]);
  const czarLab = useMemo(() => computeCzarVetoOnlyShadow(rows), [rows]);
  const liqLab = useMemo(() => computeLiquidityImpactShadowLab(rows), [rows]);
  const crSplit = useMemo(() => computeCompetingRisksSessionSplit(rows), [rows]);
  const cpcvLab = useMemo(() => computeCpcvShadowReport(rows), [rows]);
  const ncoLab = useMemo(() => computeNcoShadowReport(rows), [rows]);
  const impactHawkesLab = useMemo(() => computeImpactHawkesShadowReport(rows), [rows]);

  const activeMetaSlice = useMemo(() => {
    if (metaLab.length === 0) return null;
    return metaLab.find((m) => m.strategy === selectedMetaSleeve) ?? metaLab[0];
  }, [metaLab, selectedMetaSleeve]);

  const crStrategies = useMemo(
    () => Array.from(new Set(crSplit.map((r) => r.strategy))),
    [crSplit]
  );
  const filteredCrSplit = useMemo(() => {
    const target = crStrategies.includes(selectedCrSleeve) ? selectedCrSleeve : (crStrategies[0] ?? 'ALL');
    return crSplit.filter((r) => r.strategy === target);
  }, [crSplit, crStrategies, selectedCrSleeve]);

  return (
    <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
      {/* Experiment 1: Meta Calibration Lab (Murphy + Uncensored + Magnitude Targets) */}
      <div>
        <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              6. Shadow Lab — Meta Calibration (Murphy, Uncensored Counterfactual &amp; Win Targets)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Separates global level shift (REL / MeanBias²) from ranking skill (AUC / RES) and compares live censored vs. uncensored probability without touching gates.
            </p>
          </div>
          {metaLab.length > 0 && (
            <select
              aria-label="Select strategy for Meta Calibration Lab"
              value={activeMetaSlice?.strategy ?? 'ALL'}
              onChange={(e) => setSelectedMetaSleeve(e.target.value)}
              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-mono text-slate-800 dark:text-slate-200"
            >
              {metaLab.map((m) => (
                <option key={m.strategy} value={m.strategy}>
                  {m.strategy} (n={m.count})
                </option>
              ))}
            </select>
          )}
        </div>

        {metaLab.length === 0 ? (
          <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
            Need at least 4 resolved rows with MetaPassProb to compute Murphy decomposition.
          </div>
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <th scope="col" className="py-2 px-4">Sleeve</th>
                    <th scope="col" className="py-2 px-3 text-right">N (N_eff)</th>
                    <th scope="col" className="py-2 px-3 text-right">Avg P / WR</th>
                    <th scope="col" className="py-2 px-3 text-right">Brier (UNC)</th>
                    <th scope="col" className="py-2 px-3 text-right">REL / RES</th>
                    <th scope="col" className="py-2 px-3 text-right">AUC</th>
                    <th scope="col" className="py-2 px-3 text-right">Recentered / Platt</th>
                    <th scope="col" className="py-2 px-3 text-right">r(PnL) Meta / Pre / Post</th>
                    <th scope="col" className="py-2 px-4 text-right">Uncensored (P / Brier / AUC)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                  {metaLab.map((m) => (
                    <tr
                      key={m.strategy}
                      className={m.strategy === activeMetaSlice?.strategy ? 'bg-slate-50/90 dark:bg-slate-800/40' : ''}
                    >
                      <td className="py-1.5 px-4 font-sans font-semibold text-slate-900 dark:text-slate-100">
                        {m.strategy}
                      </td>
                      <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                        {m.count} ({m.effectiveN.toFixed(0)})
                      </td>
                      <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                        {m.avgPredPct.toFixed(1)}% / {m.winRatePct.toFixed(1)}%{' '}
                        <span className={pnlTone(m.gapPp)}>({m.gapPp >= 0 ? '+' : ''}{m.gapPp.toFixed(1)}pp)</span>
                      </td>
                      <td
                        className={`py-1.5 px-3 text-right font-semibold ${
                          m.brier <= m.uncertainty
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {m.brier.toFixed(4)} ({m.uncertainty.toFixed(4)})
                      </td>
                      <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">
                        {m.reliability.toFixed(4)} / {m.resolution.toFixed(4)}
                      </td>
                      <td className="py-1.5 px-3 text-right font-semibold text-slate-900 dark:text-slate-100">
                        {fmtNum(m.auc, 3)}
                      </td>
                      <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                        {m.recenteredBrier.toFixed(4)}{' '}
                        <span className="text-[11px] text-slate-500">
                          / {m.plattBrier.toFixed(4)} (a={m.plattSlope.toFixed(2)}, b={m.plattIntercept >= 0 ? '+' : ''}{m.plattIntercept.toFixed(2)})
                        </span>
                      </td>
                      <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                        <span className={`font-semibold ${pnlTone(m.metaCorrPnl)}`}>{fmtSigned(m.metaCorrPnl, 2, '')}</span>
                        {' / '}
                        <span className={pnlTone(m.preCzarCorrPnl)}>{fmtSigned(m.preCzarCorrPnl, 2, '')}</span>
                        {' / '}
                        <span className={pnlTone(m.postCzarCorrPnl)}>{fmtSigned(m.postCzarCorrPnl, 2, '')}</span>
                      </td>
                      <td className="py-1.5 px-4 text-right text-slate-700 dark:text-slate-300">
                        {fmtPct(m.uncensoredAvgPredPct)} / {fmtNum(m.uncensoredBrier, 4)} / {fmtNum(m.uncensoredAuc, 3)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {activeMetaSlice && (
              <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-slate-200/70 dark:divide-slate-800/70">
                <div className="overflow-x-auto">
                  <div className="px-4 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800/70">
                    Parallel Win-Magnitude Targets — {activeMetaSlice.strategy}
                  </div>
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <th scope="col" className="py-1.5 px-4">Target</th>
                        <th scope="col" className="py-1.5 px-3 text-right">Base Rate</th>
                        <th scope="col" className="py-1.5 px-3 text-right">Meta Brier (Rec.)</th>
                        <th scope="col" className="py-1.5 px-3 text-right">Const / BSS</th>
                        <th scope="col" className="py-1.5 px-4 text-right">AUC</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                      {activeMetaSlice.targets.map((t) => (
                        <tr key={t.label}>
                          <td className="py-1.5 px-4 font-medium text-slate-800 dark:text-slate-200">
                            {t.label}
                          </td>
                          <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                            {t.ratePct.toFixed(1)}%
                          </td>
                          <td
                            className={`py-1.5 px-3 text-right font-semibold ${
                              t.brier <= t.constBrier
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {t.brier.toFixed(4)} <span className="font-normal text-slate-500">({t.recenteredBrier.toFixed(4)})</span>
                          </td>
                          <td className="py-1.5 px-3 text-right text-slate-500 dark:text-slate-400">
                            {t.constBrier.toFixed(4)}{' '}
                            <span className={t.bssPct > 0 ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600 dark:text-amber-400'}>
                              ({t.bssPct >= 0 ? '+' : ''}{t.bssPct.toFixed(1)}%)
                            </span>
                          </td>
                          <td className="py-1.5 px-4 text-right font-semibold text-slate-900 dark:text-slate-100">
                            {fmtNum(t.auc, 3)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="overflow-x-auto">
                  <div className="px-4 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800/70">
                    Reliability Bins — {activeMetaSlice.strategy} · {activeMetaSlice.uniqueSymbols} sym / {activeMetaSlice.uniqueBars} bars · ICC {activeMetaSlice.icc.toFixed(3)} · DEFF {activeMetaSlice.deff.toFixed(2)}
                  </div>
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <th scope="col" className="py-1.5 px-4">Bin</th>
                        <th scope="col" className="py-1.5 px-3 text-right">N</th>
                        <th scope="col" className="py-1.5 px-3 text-right">Avg Pred</th>
                        <th scope="col" className="py-1.5 px-4 text-right">Actual WR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                      {activeMetaSlice.bins.map((b) => (
                        <tr key={b.label}>
                          <td className="py-1.5 px-4 text-slate-800 dark:text-slate-200">
                            {b.label}
                          </td>
                          <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">
                            {b.count}
                          </td>
                          <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                            {b.avgPredPct.toFixed(1)}%
                          </td>
                          <td className="py-1.5 px-4 text-right font-semibold text-slate-900 dark:text-slate-100">
                            {b.actualWrPct.toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Experiment 2: Czar Veto-Only A/B & Isolated Cross-Tab */}
      <div>
        <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              7. Shadow Lab — Czar Veto-Only A/B &amp; Czar × Quant Isolation
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Separates hard fracture/stall vetoes from continuous score shifts and removes overlap between admitted-by-czar and admitted-by-quant.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-slate-200/80 dark:divide-slate-800/80">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th scope="col" className="py-2 px-4">Veto-Only Decision</th>
                  <th scope="col" className="py-2 px-3 text-right">N</th>
                  <th scope="col" className="py-2 px-3 text-right">WR</th>
                  <th scope="col" className="py-2 px-3 text-right">Avg Net %</th>
                  <th scope="col" className="py-2 px-4 text-right">Sum %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {czarLab.vetoOnlySummary.map((r) => (
                  <tr key={r.key}>
                    <td className="py-1.5 px-4 font-medium text-slate-800 dark:text-slate-200">
                      {r.label}
                    </td>
                    <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {r.count}
                    </td>
                    <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {fmtPct(r.winRatePct)}
                    </td>
                    <td className={`py-1.5 px-3 text-right font-mono font-semibold tabular-nums ${pnlTone(r.avgNetPnlPct)}`}>
                      {fmtSigned(r.avgNetPnlPct)}
                    </td>
                    <td className={`py-1.5 px-4 text-right font-mono tabular-nums ${pnlTone(r.sumNetPnlPct)}`}>
                      {fmtSigned(r.sumNetPnlPct, 2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th scope="col" className="py-2 px-4">Isolated Czar × Quant Bucket</th>
                  <th scope="col" className="py-2 px-3 text-right">N</th>
                  <th scope="col" className="py-2 px-3 text-right">WR</th>
                  <th scope="col" className="py-2 px-4 text-right">Avg Net %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {czarLab.isolatedCrossTab.map((r) => (
                  <tr key={r.key}>
                    <td className="py-1.5 px-4 font-medium text-slate-800 dark:text-slate-200">
                      {r.label}
                    </td>
                    <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {r.count}
                    </td>
                    <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {fmtPct(r.winRatePct)}
                    </td>
                    <td className={`py-1.5 px-4 text-right font-mono font-semibold tabular-nums ${pnlTone(r.avgNetPnlPct)}`}>
                      {fmtSigned(r.avgNetPnlPct)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Experiment 3: Confound-Adjusted Liquidity + Impact Lab */}
      <div>
        <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              8. Shadow Lab — Confound-Adjusted Liquidity &amp; Impact ({liqLab.impactFieldUsed})
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Sleeve- and bar-demeaned returns check for Simpson&apos;s paradox while isolating fragile-vacuum and high price-impact bars.
            </p>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {liqLab.dedupSpreadTests
              .filter((t) => t.diffBps !== null)
              .map((t) => `${t.label}: ${t.diffBps! >= 0 ? '+' : ''}${t.diffBps}bp (t=${t.tStat?.toFixed(2) ?? '—'})`)
              .join(' · ')}
          </span>
        </div>
        <div className="overflow-x-auto border-b border-slate-200/70 dark:border-slate-800/70">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <th scope="col" className="py-2 px-4">Liquidity Regime</th>
                <th scope="col" className="py-2 px-3 text-right">N</th>
                <th scope="col" className="py-2 px-3 text-right">WR</th>
                <th scope="col" className="py-2 px-3 text-right">Raw Avg</th>
                <th scope="col" className="py-2 px-3 text-right">Median</th>
                <th scope="col" className="py-2 px-3 text-right">SD</th>
                <th scope="col" className="py-2 px-3 text-right">SL</th>
                <th scope="col" className="py-2 px-3 text-right">Sleeve-Dem</th>
                <th scope="col" className="py-2 px-3 text-right">Bar-Dem</th>
                <th scope="col" className="py-2 px-4 text-right">Dedup (N / Avg)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
              {liqLab.byRegime.map((r) => (
                <tr key={r.regime}>
                  <td className="py-1.5 px-4 font-sans font-semibold text-slate-900 dark:text-slate-100">
                    {r.regime}
                  </td>
                  <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">{r.count}</td>
                  <td className="py-1.5 px-3 text-right text-slate-800 dark:text-slate-200">{fmtPct(r.winRatePct)}</td>
                  <td className={`py-1.5 px-3 text-right font-semibold ${pnlTone(r.rawAvgPct)}`}>{fmtSigned(r.rawAvgPct)}</td>
                  <td className={`py-1.5 px-3 text-right ${pnlTone(r.medianPct)}`}>{fmtSigned(r.medianPct)}</td>
                  <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">{fmtPct(r.sdPct, 3)}</td>
                  <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">{r.slHits}</td>
                  <td className={`py-1.5 px-3 text-right font-semibold ${pnlTone(r.sleeveDemeanedPct)}`}>{fmtSigned(r.sleeveDemeanedPct)}</td>
                  <td className={`py-1.5 px-3 text-right font-semibold ${pnlTone(r.barDemeanedPct)}`}>{fmtSigned(r.barDemeanedPct)}</td>
                  <td className={`py-1.5 px-4 text-right ${pnlTone(r.dedupAvgPct)}`}>
                    {r.dedupCount} / {fmtSigned(r.dedupAvgPct)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-slate-200/80 dark:divide-slate-800/80">
          <div className="overflow-x-auto">
            <div className="px-4 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800/70">
              Participation Regime Split (Early Breakout vs. Midday Continuation)
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th scope="col" className="py-1.5 px-4">Window</th>
                  <th scope="col" className="py-1.5 px-3 text-right">N</th>
                  <th scope="col" className="py-1.5 px-3 text-right">WR</th>
                  <th scope="col" className="py-1.5 px-4 text-right">Avg Net %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                {liqLab.participationByWindow.map((w) => (
                  <tr key={w.key}>
                    <td className="py-1.5 px-4 font-sans text-slate-800 dark:text-slate-200">{w.label}</td>
                    <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">{w.count}</td>
                    <td className="py-1.5 px-3 text-right text-slate-800 dark:text-slate-200">{fmtPct(w.winRatePct)}</td>
                    <td className={`py-1.5 px-4 text-right font-semibold ${pnlTone(w.avgNetPnlPct)}`}>{fmtSigned(w.avgNetPnlPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="overflow-x-auto">
            <div className="px-4 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800/70">
              Combined Shadow Guard Tag (Fragile-Vacuum × High Impact)
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th scope="col" className="py-1.5 px-4">Group</th>
                  <th scope="col" className="py-1.5 px-3 text-right">N</th>
                  <th scope="col" className="py-1.5 px-3 text-right">WR</th>
                  <th scope="col" className="py-1.5 px-4 text-right">Avg Net %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                {liqLab.fragileImpactCombos.map((c) => (
                  <tr key={c.key}>
                    <td className="py-1.5 px-4 font-sans text-slate-800 dark:text-slate-200">{c.label}</td>
                    <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">{c.count}</td>
                    <td className="py-1.5 px-3 text-right text-slate-800 dark:text-slate-200">{fmtPct(c.winRatePct)}</td>
                    <td className={`py-1.5 px-4 text-right font-semibold ${pnlTone(c.avgNetPnlPct)}`}>{fmtSigned(c.avgNetPnlPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Experiment 4: Competing-Risks Morning vs Midday Split */}
      <div>
        <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              9. Shadow Lab — Competing-Risks Morning vs. Midday Split
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Diagnoses whether Competing-Risks EV inversions concentrate in morning breakout chases or persist across the entire session.
            </p>
          </div>
          {crStrategies.length > 0 && (
            <select
              aria-label="Select strategy for Competing-Risks Session Split"
              value={crStrategies.includes(selectedCrSleeve) ? selectedCrSleeve : crStrategies[0]}
              onChange={(e) => setSelectedCrSleeve(e.target.value)}
              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-mono text-slate-800 dark:text-slate-200"
            >
              {crStrategies.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}
        </div>
        {filteredCrSplit.length === 0 ? (
          <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
            No resolved competing-risks predictions in this dataset yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th scope="col" className="py-2 px-4">Window</th>
                  <th scope="col" className="py-2 px-3 text-right">N</th>
                  <th scope="col" className="py-2 px-3 text-right">Pred / WR (Gap)</th>
                  <th scope="col" className="py-2 px-3 text-right">CR Brier (Rec. / Const / BSS)</th>
                  <th scope="col" className="py-2 px-3 text-right">AUC(P_Win)</th>
                  <th scope="col" className="py-2 px-3 text-right">r(EV, PnL)</th>
                  <th scope="col" className="py-2 px-3 text-right">EV &gt; 0 (N / WR / Avg)</th>
                  <th scope="col" className="py-2 px-4 text-right">EV ≤ 0 (N / WR / Avg)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                {filteredCrSplit.map((r) => (
                  <tr key={`${r.strategy}-${r.windowKey}`}>
                    <td className="py-1.5 px-4 font-sans font-medium text-slate-800 dark:text-slate-200">
                      {r.windowLabel}
                    </td>
                    <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                      {r.count}
                    </td>
                    <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                      {fmtPct(r.avgPredPct, 1)} / {fmtPct(r.actualWrPct, 1)}{' '}
                      <span className={pnlTone(r.gapPp !== null ? -Math.abs(r.gapPp) : null)}>
                        ({r.gapPp !== null ? `${r.gapPp >= 0 ? '+' : ''}${r.gapPp.toFixed(1)}pp` : '—'})
                      </span>
                    </td>
                    <td
                      className={`py-1.5 px-3 text-right font-semibold ${
                        r.brier !== null && r.constBrier !== null && r.brier <= r.constBrier
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {fmtNum(r.brier, 4)}{' '}
                      <span className="font-normal text-slate-500">
                        ({fmtNum(r.recenteredBrier, 4)} / {fmtNum(r.constBrier, 4)} /{' '}
                        {r.bssPct !== null ? `${r.bssPct >= 0 ? '+' : ''}${r.bssPct.toFixed(1)}%` : '—'})
                      </span>
                    </td>
                    <td className="py-1.5 px-3 text-right text-slate-800 dark:text-slate-200">
                      {fmtNum(r.aucPWin, 3)}
                    </td>
                    <td className={`py-1.5 px-3 text-right font-semibold ${pnlTone(r.corrEvPnl)}`}>
                      {r.corrEvPnl !== null ? `${r.corrEvPnl >= 0 ? '+' : ''}${r.corrEvPnl.toFixed(3)}` : '—'}
                    </td>
                    <td className={`py-1.5 px-3 text-right ${pnlTone(r.evPosAvgPct)}`}>
                      {r.evPosCount} / {fmtPct(r.evPosWrPct, 0)} / {fmtSigned(r.evPosAvgPct)}
                    </td>
                    <td className={`py-1.5 px-4 text-right ${pnlTone(r.evNegAvgPct)}`}>
                      {r.evNegCount} / {fmtPct(r.evNegWrPct, 0)} / {fmtSigned(r.evNegAvgPct)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Experiment 5: skfolio Blueprint — Research Validation Service (CPCV) & NCO */}
      <div>
        <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              10. Research Validation Service — CPCV &amp; Nested Clustered Optimization (NCO)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Offline validation only (never blocks live trades). Reports causal ΔBrier vs. train-fold base rate (negative = better), separates AUC from calibration bias, and tracks multi-level dependence.
            </p>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {cpcvLab.provenance.tier} · {cpcvLab.provenance.datasetFingerprint} · {cpcvLab.provenance.modelVersion} ({cpcvLab.provenance.featureVersion}) · {cpcvLab.globalDependenceLevels.uniqueTradingDays}d / {cpcvLab.globalDependenceLevels.uniqueSymbols}sym / {cpcvLab.globalDependenceLevels.uniqueBars}b / N_eff={cpcvLab.globalEffectiveSamples.toFixed(1)}
          </span>
        </div>

        {/* CPCV Table */}
        <div className="overflow-x-auto border-b border-slate-200/70 dark:border-slate-800/70">
          <div className="px-4 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800/70">
            {cpcvLab.provenance.validationConfig} — Purged + Embargoed Out-of-Sample Platt Validation · Axis: {cpcvLab.usedTimestampAxis ? 'openedAt timestamps' : 'openedIndex'}
          </div>
          {cpcvLab.byStrategy.length === 0 ? (
            <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
              Need at least 16 resolved rows spanning 6 distinct bars to run CPCV splits.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th scope="col" className="py-2 px-4">Sleeve (Prob)</th>
                  <th scope="col" className="py-2 px-3 text-right">N / N_eff (d·s·b)</th>
                  <th scope="col" className="py-2 px-3 text-right">Splits (Ret%)</th>
                  <th scope="col" className="py-2 px-3 text-right">In / Naive / Purged Brier</th>
                  <th scope="col" className="py-2 px-3 text-right">Causal Base / ΔBrier</th>
                  <th scope="col" className="py-2 px-3 text-right">AUC</th>
                  <th scope="col" className="py-2 px-3 text-right">Cal Bias</th>
                  <th scope="col" className="py-2 px-4 text-right">&gt; Base %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                {cpcvLab.byStrategy.map((c) => (
                  <tr key={c.strategy}>
                    <td className="py-1.5 px-4 font-sans font-semibold text-slate-900 dark:text-slate-100">
                      {c.strategy}{' '}
                      <span className="font-mono text-[10px] font-normal text-slate-500">({c.probSource})</span>
                    </td>
                    <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                      {c.sampleCount} / {c.effectiveSamples.toFixed(1)}{' '}
                      <span className="text-[10px] text-slate-500">
                        ({c.dependenceLevels.uniqueTradingDays}·{c.dependenceLevels.uniqueSymbols}·{c.dependenceLevels.uniqueBars})
                      </span>
                    </td>
                    <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">
                      {c.splitCount} ({c.avgTrainRetentionPct.toFixed(0)}%)
                    </td>
                    <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                      {c.rawInSampleBrier.toFixed(4)} / {c.naiveOosBrier.toFixed(4)} /{' '}
                      <span
                        className={`font-semibold ${
                          c.deltaBrierVsCausalBaseline <= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {c.purgedOosBrier.toFixed(4)}
                      </span>
                    </td>
                    <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">
                      {c.causalBaseRateOosBrier.toFixed(4)} /{' '}
                      <span
                        className={`font-semibold ${
                          c.deltaBrierVsCausalBaseline <= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {c.deltaBrierVsCausalBaseline >= 0 ? '+' : ''}{c.deltaBrierVsCausalBaseline.toFixed(4)}
                      </span>
                    </td>
                    <td className="py-1.5 px-3 text-right font-semibold text-slate-900 dark:text-slate-100">
                      {fmtNum(c.purgedOosAuc, 3)}
                    </td>
                    <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                      {c.purgedCalibrationBiasPp >= 0 ? '+' : ''}{c.purgedCalibrationBiasPp.toFixed(1)}pp
                    </td>
                    <td
                      className={`py-1.5 px-4 text-right font-semibold ${
                        c.underperformCausalBaselinePct <= 50
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {c.underperformCausalBaselinePct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Unconstrained Multi-Signal Sign & Strength Audit */}
        {cpcvLab.signalComparison.length > 0 && (
          <div className="overflow-x-auto border-b border-slate-200/70 dark:border-slate-800/70">
            <div className="px-4 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800/70">
              Unconstrained Signal Sign &amp; Strength Audit (CF2 vs. Primary / Post-Czar / Meta — catches inverted slopes automatically)
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th scope="col" className="py-1.5 px-4">Sleeve</th>
                  <th scope="col" className="py-1.5 px-3">Signal</th>
                  <th scope="col" className="py-1.5 px-3 text-right">N (Splits)</th>
                  <th scope="col" className="py-1.5 px-3 text-right">Raw / Fit AUC</th>
                  <th scope="col" className="py-1.5 px-3 text-right">Slope (% Neg)</th>
                  <th scope="col" className="py-1.5 px-3 text-right">ΔBrier</th>
                  <th scope="col" className="py-1.5 px-4 text-right">&gt; Base %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                {cpcvLab.signalComparison.map((row) => (
                  <tr key={`${row.strategy}-${row.signal}`}>
                    <td className="py-1.5 px-4 font-sans text-slate-800 dark:text-slate-200">{row.strategy}</td>
                    <td className="py-1.5 px-3 font-semibold text-slate-900 dark:text-slate-100">{row.signal}</td>
                    <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">
                      {row.sampleCount} ({row.splitCount})
                    </td>
                    <td className="py-1.5 px-3 text-right text-slate-800 dark:text-slate-200">
                      {fmtNum(row.rawOosAuc, 3)} / <span className="font-semibold">{fmtNum(row.fitOosAuc, 3)}</span>
                    </td>
                    <td
                      className={`py-1.5 px-3 text-right font-semibold ${
                        row.negSlopePct >= 75
                          ? 'text-rose-600 dark:text-rose-400'
                          : row.negSlopePct <= 10
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {row.meanSlope >= 0 ? '+' : ''}{row.meanSlope.toFixed(2)} ({row.negSlopePct.toFixed(0)}%)
                    </td>
                    <td
                      className={`py-1.5 px-3 text-right font-semibold ${
                        row.deltaBrierVsCausalBaseline <= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {row.deltaBrierVsCausalBaseline >= 0 ? '+' : ''}{row.deltaBrierVsCausalBaseline.toFixed(4)}
                    </td>
                    <td className="py-1.5 px-4 text-right text-slate-700 dark:text-slate-300">
                      {row.underperformCausalBaselinePct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* NCO Comparison & Cluster Composition */}
        {!ncoLab ? (
          <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
            Need at least 4 symbols with ≥ 3 active bars each to compute NCO clustering.
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-slate-200/80 dark:divide-slate-800/80">
            <div className="overflow-x-auto">
              <div className="px-4 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800/70">
                NCO Allocation Benchmark — {ncoLab.symbolCount} syms · {ncoLab.barCount} bars · Shrinkage λ={ncoLab.shrinkageLambda.toFixed(2)} · Mean ρ {ncoLab.avgRawPairCorr.toFixed(2)} → {ncoLab.avgShrunkPairCorr.toFixed(2)}
              </div>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <th scope="col" className="py-1.5 px-4">Scheme</th>
                    <th scope="col" className="py-1.5 px-3 text-right">Sum %</th>
                    <th scope="col" className="py-1.5 px-3 text-right">Bar Vol</th>
                    <th scope="col" className="py-1.5 px-3 text-right">Bar Sharpe</th>
                    <th scope="col" className="py-1.5 px-3 text-right">Max DD</th>
                    <th scope="col" className="py-1.5 px-4 text-right">N_eff Bets / Max Clust</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                  {ncoLab.comparisons.map((s) => (
                    <tr key={s.scheme} className={s.scheme === 'NCO' ? 'bg-slate-50/90 dark:bg-slate-800/40' : ''}>
                      <td className="py-1.5 px-4 font-sans font-semibold text-slate-900 dark:text-slate-100">
                        {s.scheme}
                      </td>
                      <td className={`py-1.5 px-3 text-right font-semibold ${pnlTone(s.totalReturnPct)}`}>
                        {fmtSigned(s.totalReturnPct, 3)}
                      </td>
                      <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                        {s.barVolPct.toFixed(3)}%
                      </td>
                      <td className={`py-1.5 px-3 text-right font-semibold ${pnlTone(s.perBarSharpe)}`}>
                        {s.perBarSharpe !== null ? `${s.perBarSharpe >= 0 ? '+' : ''}${s.perBarSharpe.toFixed(3)}` : '—'}
                      </td>
                      <td className={`py-1.5 px-3 text-right ${pnlTone(s.maxDrawdownPct)}`}>
                        {fmtSigned(s.maxDrawdownPct, 3)}
                      </td>
                      <td className="py-1.5 px-4 text-right text-slate-700 dark:text-slate-300">
                        {s.effectiveBets.toFixed(1)} / {s.worstClusterWeightPct.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="overflow-x-auto">
              <div className="px-4 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800/70">
                Correlation Clusters (Outer NCO Weight vs. Equal-Weight Share)
              </div>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <th scope="col" className="py-1.5 px-4">Cluster</th>
                    <th scope="col" className="py-1.5 px-3 text-right">N</th>
                    <th scope="col" className="py-1.5 px-3 text-right">NCO / EQ Wt</th>
                    <th scope="col" className="py-1.5 px-3 text-right">Avg %</th>
                    <th scope="col" className="py-1.5 px-3 text-right">Vol %</th>
                    <th scope="col" className="py-1.5 px-4 text-right">SL</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                  {ncoLab.clusters.map((cl) => (
                    <tr key={cl.clusterId}>
                      <td className="py-1.5 px-4 font-sans text-slate-800 dark:text-slate-200" title={cl.symbols.join(', ')}>
                        <span className="font-semibold">C{cl.clusterId}</span> {cl.label}
                        <span className="ml-1.5 text-[10px] text-slate-500">
                          [{cl.symbols.slice(0, 4).join(',')}{cl.symbols.length > 4 ? `+${cl.symbols.length - 4}` : ''}]
                        </span>
                      </td>
                      <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">{cl.symbolCount}</td>
                      <td className="py-1.5 px-3 text-right text-slate-800 dark:text-slate-200">
                        <span className="font-semibold">{cl.outerWeightPct.toFixed(1)}%</span> / {cl.equalWeightPct.toFixed(1)}%
                      </td>
                      <td className={`py-1.5 px-3 text-right ${pnlTone(cl.avgReturnPct)}`}>{fmtSigned(cl.avgReturnPct, 3)}</td>
                      <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">{cl.barVolPct.toFixed(3)}%</td>
                      <td className="py-1.5 px-4 text-right text-slate-700 dark:text-slate-300">{cl.slHits}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Experiment 6: FranklinMa810 / Gatheral Blueprint — Impact & Causal Hawkes */}
      <div>
        <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              11. Shadow Lab — Gatheral / Almgren-Chriss Proxy Impact &amp; Causal Hawkes Process
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Square-root impact proxy elasticity (δ̂ vs. 0.50 law using bar volume/impact proxies, not live L2 fills) and discrete causal exponential Hawkes MLE on unique Entry-Arrival &amp; Adverse-Loss bars (dt ≥ 1, exitSeq &lt; t).
            </p>
          </div>
          {impactHawkesLab && (
            <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              Proxy δ̂={fmtNum(impactHawkesLab.empiricalImpactExponent, 3)} (Δ vs 0.50: {fmtSigned(impactHawkesLab.sqrtLawResidual, 3, '')}) · Mean est drag {impactHawkesLab.avgEstImpactDragBps.toFixed(1)}bp
            </span>
          )}
        </div>

        {!impactHawkesLab ? (
          <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
            Need at least 6 resolved rows to fit Almgren-Chriss proxy impact and Hawkes intensity models.
          </div>
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
            {/* Top row: Impact Urgency Tertiles & Hawkes MLE Fits */}
            <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-slate-200/80 dark:divide-slate-800/80">
              <div className="overflow-x-auto">
                <div className="px-4 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800/70">
                  Almgren-Chriss Proxy Urgency Tertiles (Raw vs. Impact-Adjusted)
                </div>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      <th scope="col" className="py-1.5 px-4">Urgency Bucket</th>
                      <th scope="col" className="py-1.5 px-3 text-right">N</th>
                      <th scope="col" className="py-1.5 px-3 text-right">WR</th>
                      <th scope="col" className="py-1.5 px-3 text-right">Raw Avg</th>
                      <th scope="col" className="py-1.5 px-3 text-right">Est Drag</th>
                      <th scope="col" className="py-1.5 px-3 text-right">Adj Avg</th>
                      <th scope="col" className="py-1.5 px-4 text-right">SL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                    {impactHawkesLab.urgencyBuckets.map((b) => (
                      <tr key={b.key}>
                        <td className="py-1.5 px-4 font-sans text-slate-800 dark:text-slate-200">{b.label}</td>
                        <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">{b.count}</td>
                        <td className="py-1.5 px-3 text-right text-slate-800 dark:text-slate-200">{fmtPct(b.winRatePct)}</td>
                        <td className={`py-1.5 px-3 text-right ${pnlTone(b.rawAvgPct)}`}>{fmtSigned(b.rawAvgPct)}</td>
                        <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">
                          {b.estImpactDragBps !== null ? `-${b.estImpactDragBps.toFixed(1)}bp` : '—'}
                        </td>
                        <td className={`py-1.5 px-3 text-right font-semibold ${pnlTone(b.impactAdjAvgPct)}`}>
                          {fmtSigned(b.impactAdjAvgPct)}
                        </td>
                        <td className="py-1.5 px-4 text-right text-slate-700 dark:text-slate-300">{b.slHits}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto">
                <div className="px-4 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800/70">
                  Discrete Exponential Hawkes MLE Fits (λ(t) = μ + Σ α·e^(−β·Δt))
                </div>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      <th scope="col" className="py-1.5 px-4">Process</th>
                      <th scope="col" className="py-1.5 px-3 text-right">Events</th>
                      <th scope="col" className="py-1.5 px-3 text-right">μ / α / β</th>
                      <th scope="col" className="py-1.5 px-3 text-right">n̂ = α/β</th>
                      <th scope="col" className="py-1.5 px-3 text-right">τ½</th>
                      <th scope="col" className="py-1.5 px-4 text-right">ΔLL vs Pois</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                    {[impactHawkesLab.hawkesEntryFit, impactHawkesLab.hawkesLossFit].map((fit) => (
                      <tr key={fit.process}>
                        <td className="py-1.5 px-4 font-sans font-semibold text-slate-900 dark:text-slate-100">
                          {fit.process}
                        </td>
                        <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                          {fit.eventCount} ({fit.streamCount}s)
                        </td>
                        <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">
                          {fit.muBaseRate.toFixed(3)} / {fit.alphaExcitation.toFixed(3)} / {fit.betaDecay.toFixed(2)}
                        </td>
                        <td
                          className={`py-1.5 px-3 text-right font-semibold ${
                            fit.isSelfExciting
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {fit.branchingRatio.toFixed(3)}
                        </td>
                        <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                          {fit.halfLifeBars.toFixed(1)}b ({fit.halfLifeMinutes}m)
                        </td>
                        <td
                          className={`py-1.5 px-4 text-right font-semibold ${
                            fit.isSelfExciting
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          +{fit.llGainVsPoisson.toFixed(1)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Bottom row: Observational Excitation Buckets (cooldown rule nixed after OOS flip) */}
            <div className="overflow-x-auto">
              <div className="px-4 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800/70">
                Causal Entry &amp; Adverse-Loss Excitation Buckets (Observational Only — Hard Cooldown Retired After OOS Sign Flip)
              </div>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <th scope="col" className="py-1.5 px-4">Excitation State</th>
                    <th scope="col" className="py-1.5 px-3 text-right">N</th>
                    <th scope="col" className="py-1.5 px-3 text-right">WR</th>
                    <th scope="col" className="py-1.5 px-3 text-right">Avg Net %</th>
                    <th scope="col" className="py-1.5 px-3 text-right">Sum Net %</th>
                    <th scope="col" className="py-1.5 px-4 text-right">SL</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                  {[...impactHawkesLab.entryExcitationBuckets, ...impactHawkesLab.lossExcitationBuckets].map((b) => (
                    <tr key={b.key}>
                      <td className="py-1.5 px-4 font-sans text-slate-800 dark:text-slate-200">{b.label}</td>
                      <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">{b.count}</td>
                      <td className="py-1.5 px-3 text-right text-slate-800 dark:text-slate-200">{fmtPct(b.winRatePct)}</td>
                      <td className={`py-1.5 px-3 text-right font-semibold ${pnlTone(b.avgNetPnlPct)}`}>{fmtSigned(b.avgNetPnlPct)}</td>
                      <td className={`py-1.5 px-3 text-right ${pnlTone(b.sumNetPnlPct)}`}>{fmtSigned(b.sumNetPnlPct, 2)}</td>
                      <td className="py-1.5 px-4 text-right text-slate-700 dark:text-slate-300">{b.slHits}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
