import type {
  CompetingRisksShadowState,
  CzarAttributionRecord,
  ShadowTrade,
  StrategyId,
  TradeFill,
} from '../types';
import { buildModelProvenance } from './modelProvenance';
import type { WfoShadowAnalysis, WfoShadowDataset, WfoShadowRow } from './shadowCsvAnalyzer';
import {
  computeCompetingRisksSessionSplit,
  computeCzarVetoOnlyShadow,
  computeLiquidityImpactShadowLab,
  computeMetaCalibrationShadowLab,
} from './shadowLabs';
import {
  computeCpcvShadowReport,
  computeImpactHawkesShadowReport,
  computeNcoShadowReport,
} from './advancedShadowLabs';

export interface ShadowSleeveSnapshot {
  strategyId: StrategyId;
  strategyName: string;
  closedTrades: number;
  winRatePct: number | null;
  realizedNetPnl: number;
  profitFactor: number | null;
  attributionCount: number;
  resolvedAttributionCount: number;
  activeShadowEpisodes: number;
  shadowUpdates: number;
  shadowEvaluated: number;
  shadowFalseNegatives: number;
  shadowBrier: number | null;
  brierCusum: number;
  rollingBrierEma: number;
  cusumLocked: boolean;
  cusumLockTrips: number;
  competingRisksState?: CompetingRisksShadowState;
  trades: TradeFill[];
  attributionLog: CzarAttributionRecord[];
  shadowTrades: ShadowTrade[];
}

export interface CompetingRisksModeSummary {
  mode: 'ALL' | 'EOD' | 'VERTICAL';
  totalCount: number;
  resolvedCount: number;
  meanPWin: number | null;
  actualWinRatePct: number | null;
  calibrationBias: number | null;
  brierScore: number | null;
  meanCrEvBps: number | null;
  meanActualNetPnlPct: number | null;
  tpCount: number;
  slCount: number;
  truncCount: number;
}

export interface CalibrationQuartileRow {
  bucket: string;
  count: number;
  meanPredictedProb: number;
  actualWinRatePct: number;
  avgNetPnlPct: number;
}

export interface CompetingRisksForensics {
  totalWithCr: number;
  resolvedWithCr: number;
  byMode: CompetingRisksModeSummary[];
  quartilesAll: CalibrationQuartileRow[];
  quartilesEod: CalibrationQuartileRow[];
  quartilesNonEod: CalibrationQuartileRow[];
}

export interface PhasePowerSlice {
  key: string;
  label: string;
  count: number;
  winRatePct: number | null;
  avgNetPnlPct: number | null;
  sumNetPnlPct: number;
}

export interface ViscousElasticForensics {
  rowsWithPhase: number;
  rowsWithYield: number;
  newPowerDeadZeroPct: number | null;
  oldYieldZeroPct: number | null;
  meanElasticEnergy: number | null;
  meanFracturePower: number | null;
  byLiquidityRegime: PhasePowerSlice[];
  byPowerQuadrant: PhasePowerSlice[];
}

export interface MetaCalibrationSplitRow {
  group: 'ALL' | 'EOD' | 'NON_EOD';
  sampleCount: number;
  bottomQuartileWrPct: number | null;
  topQuartileWrPct: number | null;
  spreadWrPct: number | null;
  bottomQuartileAvgPnlPct: number | null;
  topQuartileAvgPnlPct: number | null;
  direction: 'Aligned' | 'Inverted' | 'Flat' | 'Insufficient';
}

export interface ShadowProjectOverviewCard {
  id: 'gate-attribution' | 'competing-risks' | 'viscous-elastic' | 'quant-overlay' | 'meta-shadow';
  name: string;
  mode: 'LIVE + SHADOW' | 'SHADOW-ONLY' | 'LIVE TELEMETRY';
  status: 'Active' | 'Warming' | 'Locked' | 'No Data';
  sampleCount: number;
  resolvedCount: number;
  primaryMetricLabel: string;
  primaryMetricValue: string;
  secondaryMetric: string;
  readinessNote: string;
}

function isWinRow(r: WfoShadowRow): boolean {
  if (r.outcomeLabel !== null) return r.outcomeLabel === 1;
  return (r.virtualNetPnlPct ?? 0) > 0;
}

function mean(vals: number[]): number | null {
  if (vals.length === 0) return null;
  return vals.reduce((s, v) => s + v, 0) / vals.length;
}

function fmtOpt(val: number | null, digits = 3, suffix = ''): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${val.toFixed(digits)}${suffix}`;
}

function fmtSignedOpt(val: number | null, digits = 3, suffix = ''): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${val >= 0 ? '+' : ''}${val.toFixed(digits)}${suffix}`;
}

function csvCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function computeCalibrationQuartiles(
  pairs: ReadonlyArray<{ prob: number; win: boolean; pnl: number }>
): CalibrationQuartileRow[] {
  if (pairs.length < 8) return [];
  const sorted = [...pairs].sort((a, b) => a.prob - b.prob);
  const rows: CalibrationQuartileRow[] = [];
  for (let q = 0; q < 4; q++) {
    const start = Math.floor((q * sorted.length) / 4);
    const end = Math.floor(((q + 1) * sorted.length) / 4);
    const slice = sorted.slice(start, end);
    if (slice.length === 0) continue;
    const wins = slice.filter((x) => x.win).length;
    rows.push({
      bucket: `Q${q + 1}`,
      count: slice.length,
      meanPredictedProb: Number((slice.reduce((s, x) => s + x.prob, 0) / slice.length).toFixed(4)),
      actualWinRatePct: Number(((wins / slice.length) * 100).toFixed(1)),
      avgNetPnlPct: Number((slice.reduce((s, x) => s + x.pnl, 0) / slice.length).toFixed(3)),
    });
  }
  return rows;
}

export function computeCompetingRisksForensics(
  rows: ReadonlyArray<WfoShadowRow>
): CompetingRisksForensics {
  const withCr = rows.filter((r) => r.crPWin !== null && Number.isFinite(r.crPWin));
  const resolvedCr = withCr.filter(
    (r) => r.status === 'RESOLVED' && r.virtualNetPnlPct !== null
  );

  const summarizeMode = (
    mode: 'ALL' | 'EOD' | 'VERTICAL',
    allSubset: ReadonlyArray<WfoShadowRow>,
    resSubset: ReadonlyArray<WfoShadowRow>
  ): CompetingRisksModeSummary => {
    const pWins = resSubset
      .map((r) => r.crPWin)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const briers = resSubset
      .map((r) => {
        if (r.crBrier !== null && Number.isFinite(r.crBrier)) return r.crBrier;
        if (r.crPWin === null) return null;
        const y = isWinRow(r) ? 1 : 0;
        return (r.crPWin - y) ** 2;
      })
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const evs = resSubset
      .map((r) => r.crNetEvBps)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const pnls = resSubset
      .map((r) => r.virtualNetPnlPct)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const wins = resSubset.filter(isWinRow).length;
    const meanPWin = mean(pWins);
    const actualWinRatePct = resSubset.length > 0 ? (wins / resSubset.length) * 100 : null;

    return {
      mode,
      totalCount: allSubset.length,
      resolvedCount: resSubset.length,
      meanPWin: meanPWin !== null ? Number(meanPWin.toFixed(4)) : null,
      actualWinRatePct: actualWinRatePct !== null ? Number(actualWinRatePct.toFixed(1)) : null,
      calibrationBias:
        meanPWin !== null && actualWinRatePct !== null
          ? Number((actualWinRatePct / 100 - meanPWin).toFixed(4))
          : null,
      brierScore: (() => {
        const b = mean(briers);
        return b !== null ? Number(b.toFixed(4)) : null;
      })(),
      meanCrEvBps: (() => {
        const e = mean(evs);
        return e !== null ? Number(e.toFixed(2)) : null;
      })(),
      meanActualNetPnlPct: (() => {
        const p = mean(pnls);
        return p !== null ? Number(p.toFixed(3)) : null;
      })(),
      tpCount: resSubset.filter((r) => r.exitReason === 'TP').length,
      slCount: resSubset.filter((r) => r.exitReason === 'SL').length,
      truncCount: resSubset.filter((r) => r.exitReason === 'EOD' || r.exitReason === 'VERTICAL')
        .length,
    };
  };

  const eodAll = withCr.filter((r) => r.crTruncationMode === 'EOD');
  const eodRes = resolvedCr.filter((r) => r.crTruncationMode === 'EOD');
  const vertAll = withCr.filter((r) => r.crTruncationMode === 'VERTICAL');
  const vertRes = resolvedCr.filter((r) => r.crTruncationMode === 'VERTICAL');

  const toPairs = (subset: ReadonlyArray<WfoShadowRow>) =>
    subset
      .filter((r) => r.crPWin !== null && r.virtualNetPnlPct !== null)
      .map((r) => ({ prob: r.crPWin!, win: isWinRow(r), pnl: r.virtualNetPnlPct! }));

  return {
    totalWithCr: withCr.length,
    resolvedWithCr: resolvedCr.length,
    byMode: [
      summarizeMode('ALL', withCr, resolvedCr),
      summarizeMode('EOD', eodAll, eodRes),
      summarizeMode('VERTICAL', vertAll, vertRes),
    ],
    quartilesAll: computeCalibrationQuartiles(toPairs(resolvedCr)),
    quartilesEod: computeCalibrationQuartiles(toPairs(eodRes)),
    quartilesNonEod: computeCalibrationQuartiles(
      toPairs(resolvedCr.filter((r) => r.exitReason !== 'EOD'))
    ),
  };
}

export function computeViscousElasticForensics(
  rows: ReadonlyArray<WfoShadowRow>
): ViscousElasticForensics {
  const withYield = rows.filter((r) => r.czarYield !== null && Number.isFinite(r.czarYield));
  const withPhase = rows.filter(
    (r) => r.czarFracturePower !== null && Number.isFinite(r.czarFracturePower)
  );
  const resolved = rows.filter((r) => r.status === 'RESOLVED' && r.virtualNetPnlPct !== null);

  const summarizeSlice = (
    key: string,
    label: string,
    subset: ReadonlyArray<WfoShadowRow>
  ): PhasePowerSlice => {
    const wins = subset.filter(isWinRow).length;
    const sum = subset.reduce((s, r) => s + (r.virtualNetPnlPct ?? 0), 0);
    return {
      key,
      label,
      count: subset.length,
      winRatePct: subset.length > 0 ? Number(((wins / subset.length) * 100).toFixed(1)) : null,
      avgNetPnlPct: subset.length > 0 ? Number((sum / subset.length).toFixed(3)) : null,
      sumNetPnlPct: Number(sum.toFixed(2)),
    };
  };

  const regimeSpecs: Array<[string, string]> = [
    ['absorption', 'Absorption (High Vol / Small Move)'],
    ['fragile-vacuum', 'Fragile Vacuum (Low Vol / Big Move)'],
    ['participation', 'Participation (High Vol / Big Move)'],
    ['neutral', 'Neutral'],
    ['unclassified', 'Unclassified (Missing / Pre-2.1)'],
  ];
  const normLiq = (raw: string | undefined | null): string => {
    const v = (raw ?? '').trim().toLowerCase();
    if (
      v === 'absorption' ||
      v === 'fragile-vacuum' ||
      v === 'participation' ||
      v === 'neutral'
    ) {
      return v;
    }
    return 'unclassified';
  };

  const resolvedPhase = resolved.filter((r) => r.czarFracturePower !== null);
  const byPowerQuadrant: PhasePowerSlice[] = [
    summarizeSlice(
      'curl-down',
      'Elastic Curl (CF₂ < −0.5, P ≤ −0.06)',
      resolvedPhase.filter((r) => (r.czarFactor ?? 0) < -0.5 && (r.czarFracturePower ?? 0) <= -0.06)
    ),
    summarizeSlice(
      'stretch-down',
      'Falling Stretch (CF₂ < −0.5, P ≥ +0.20)',
      resolvedPhase.filter((r) => (r.czarFactor ?? 0) < -0.5 && (r.czarFracturePower ?? 0) >= 0.2)
    ),
    summarizeSlice(
      'rollover-up',
      'Upside Rollover (CF₂ > +0.5, P ≤ −0.06)',
      resolvedPhase.filter((r) => (r.czarFactor ?? 0) > 0.5 && (r.czarFracturePower ?? 0) <= -0.06)
    ),
    summarizeSlice(
      'expand-up',
      'Upside Expansion (CF₂ > +0.5, P ≥ +0.20)',
      resolvedPhase.filter((r) => (r.czarFactor ?? 0) > 0.5 && (r.czarFracturePower ?? 0) >= 0.2)
    ),
    summarizeSlice(
      'quiet-mid',
      'Quiet / Transitional',
      resolvedPhase.filter((r) => {
        const cf = r.czarFactor ?? 0;
        const p = r.czarFracturePower ?? 0;
        return !(
          (cf < -0.5 && (p <= -0.06 || p >= 0.2)) ||
          (cf > 0.5 && (p <= -0.06 || p >= 0.2))
        );
      })
    ),
  ];

  const energies = withPhase
    .map((r) => r.czarElasticEnergy)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const powers = withPhase
    .map((r) => r.czarFracturePower)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  return {
    rowsWithPhase: withPhase.length,
    rowsWithYield: withYield.length,
    newPowerDeadZeroPct:
      withPhase.length > 0
        ? Number(
            (
              (withPhase.filter((r) => Math.abs(r.czarFracturePower ?? 0) < 0.001).length /
                withPhase.length) *
              100
            ).toFixed(1)
          )
        : null,
    oldYieldZeroPct:
      withYield.length > 0
        ? Number(
            ((withYield.filter((r) => (r.czarYield ?? 0) === 0).length / withYield.length) * 100).toFixed(
              1
            )
          )
        : null,
    meanElasticEnergy: (() => {
      const m = mean(energies);
      return m !== null ? Number(m.toFixed(3)) : null;
    })(),
    meanFracturePower: (() => {
      const m = mean(powers);
      return m !== null ? Number(m.toFixed(3)) : null;
    })(),
    byLiquidityRegime: regimeSpecs
      .map(([k, lbl]) =>
        summarizeSlice(
          k,
          lbl,
          resolved.filter((r) => normLiq(r.czarLiquidityRegime) === k)
        )
      )
      .filter((s) => s.key !== 'unclassified' || s.count > 0),
    byPowerQuadrant,
  };
}

export function computeMetaCalibrationSplit(
  rows: ReadonlyArray<WfoShadowRow>
): MetaCalibrationSplitRow[] {
  const resolved = rows.filter(
    (r) =>
      r.status === 'RESOLVED' &&
      r.virtualNetPnlPct !== null &&
      r.metaPassProb !== null &&
      Number.isFinite(r.metaPassProb)
  );

  const computeRow = (
    group: 'ALL' | 'EOD' | 'NON_EOD',
    subset: ReadonlyArray<WfoShadowRow>
  ): MetaCalibrationSplitRow => {
    if (subset.length < 16) {
      return {
        group,
        sampleCount: subset.length,
        bottomQuartileWrPct: null,
        topQuartileWrPct: null,
        spreadWrPct: null,
        bottomQuartileAvgPnlPct: null,
        topQuartileAvgPnlPct: null,
        direction: 'Insufficient',
      };
    }
    const sorted = [...subset].sort((a, b) => (a.metaPassProb ?? 0) - (b.metaPassProb ?? 0));
    const q = Math.max(4, Math.floor(sorted.length * 0.25));
    const bot = sorted.slice(0, q);
    const top = sorted.slice(sorted.length - q);
    const botWr = (bot.filter(isWinRow).length / bot.length) * 100;
    const topWr = (top.filter(isWinRow).length / top.length) * 100;
    const spread = topWr - botWr;
    const botAvg = bot.reduce((s, r) => s + (r.virtualNetPnlPct ?? 0), 0) / bot.length;
    const topAvg = top.reduce((s, r) => s + (r.virtualNetPnlPct ?? 0), 0) / top.length;
    return {
      group,
      sampleCount: subset.length,
      bottomQuartileWrPct: Number(botWr.toFixed(1)),
      topQuartileWrPct: Number(topWr.toFixed(1)),
      spreadWrPct: Number(spread.toFixed(1)),
      bottomQuartileAvgPnlPct: Number(botAvg.toFixed(3)),
      topQuartileAvgPnlPct: Number(topAvg.toFixed(3)),
      direction: Math.abs(spread) < 2.0 ? 'Flat' : spread > 0 ? 'Aligned' : 'Inverted',
    };
  };

  return [
    computeRow('ALL', resolved),
    computeRow(
      'EOD',
      resolved.filter((r) => r.exitReason === 'EOD')
    ),
    computeRow(
      'NON_EOD',
      resolved.filter((r) => r.exitReason !== 'EOD')
    ),
  ];
}

export function buildShadowProjectsOverview(
  rows: ReadonlyArray<WfoShadowRow>,
  analysis: WfoShadowAnalysis,
  sleeveSnapshots?: ReadonlyArray<ShadowSleeveSnapshot>
): ShadowProjectOverviewCard[] {
  const cr = computeCompetingRisksForensics(rows);
  const ve = computeViscousElasticForensics(rows);
  const crAll = cr.byMode[0];
  const quantRows = rows.filter((r) => r.rleZ !== null && Number.isFinite(r.rleZ));
  const quantResolved = quantRows.filter(
    (r) => r.status === 'RESOLVED' && r.virtualNetPnlPct !== null
  );
  const quantReject = analysis.byQuantAdmission.find((s) => s.key === 'rejected-by-quant');
  const quantAdmit = analysis.byQuantAdmission.find((s) => s.key === 'admitted-by-quant');

  const metaTotalEval = sleeveSnapshots
    ? sleeveSnapshots.reduce((s, sl) => s + sl.shadowEvaluated, 0)
    : 0;
  const metaTotalFn = sleeveSnapshots
    ? sleeveSnapshots.reduce((s, sl) => s + sl.shadowFalseNegatives, 0)
    : 0;
  const metaActiveOpen = sleeveSnapshots
    ? sleeveSnapshots.reduce((s, sl) => s + sl.activeShadowEpisodes, 0)
    : 0;
  const lockedCount = sleeveSnapshots
    ? sleeveSnapshots.filter((sl) => sl.cusumLocked).length
    : 0;
  const crUpdates = sleeveSnapshots
    ? sleeveSnapshots.reduce((s, sl) => s + (sl.competingRisksState?.updates ?? 0), 0)
    : 0;

  return [
    {
      id: 'gate-attribution',
      name: 'Gate Attribution Shadow',
      mode: 'LIVE + SHADOW',
      status: rows.length === 0 ? 'No Data' : analysis.resolvedCount >= 20 ? 'Active' : 'Warming',
      sampleCount: rows.length,
      resolvedCount: analysis.resolvedCount,
      primaryMetricLabel: 'Selectivity Lift',
      primaryMetricValue:
        analysis.selectivityLiftAvgPnlPct !== null
          ? fmtSignedOpt(analysis.selectivityLiftAvgPnlPct, 3, '%')
          : '—',
      secondaryMetric: `Exec ${fmtOpt(analysis.executedWinRatePct, 1, '%')} WR · All ${fmtOpt(analysis.allResolvedWinRatePct, 1, '%')} WR`,
      readinessNote:
        analysis.resolvedCount >= 100
          ? 'Statistically useful for gate tuning'
          : 'Keep accumulating resolved episodes',
    },
    {
      id: 'competing-risks',
      name: 'Competing-Risks Barrier Model',
      mode: 'SHADOW-ONLY',
      status: cr.totalWithCr === 0 ? 'No Data' : cr.resolvedWithCr >= 25 ? 'Active' : 'Warming',
      sampleCount: cr.totalWithCr,
      resolvedCount: cr.resolvedWithCr,
      primaryMetricLabel: 'Shadow Brier',
      primaryMetricValue: fmtOpt(crAll?.brierScore ?? null, 4),
      secondaryMetric: `Bias ${fmtSignedOpt(crAll?.calibrationBias ?? null, 3)} · ${crUpdates} online updates`,
      readinessNote:
        cr.resolvedWithCr === 0
          ? 'Waiting for new post-upgrade bars to resolve'
          : cr.resolvedWithCr >= 50
            ? 'Ready for EOD vs VERTICAL comparison'
            : 'Shadow accumulating — zero live interference',
    },
    {
      id: 'viscous-elastic',
      name: 'Czar 2.1 Viscous-Elastic Phase',
      mode: 'LIVE TELEMETRY',
      status: ve.rowsWithPhase === 0 ? 'No Data' : 'Active',
      sampleCount: ve.rowsWithPhase,
      resolvedCount: ve.byPowerQuadrant.reduce((s, q) => s + q.count, 0),
      primaryMetricLabel: 'Dead-Zero P_t',
      primaryMetricValue: fmtOpt(ve.newPowerDeadZeroPct, 1, '%'),
      secondaryMetric: `Mean E=${fmtOpt(ve.meanElasticEnergy, 2)} · Mean P=${fmtSignedOpt(ve.meanFracturePower, 3)}`,
      readinessNote:
        ve.rowsWithPhase === 0
          ? 'Legacy snapshot lacks phase columns (new bars populate automatically)'
          : `Zero-yield legacy rate: ${fmtOpt(ve.oldYieldZeroPct, 1, '%')}`,
    },
    {
      id: 'quant-overlay',
      name: 'Cross-Sectional Quant Overlay',
      mode: 'LIVE + SHADOW',
      status: quantRows.length === 0 ? 'No Data' : quantResolved.length >= 20 ? 'Active' : 'Warming',
      sampleCount: quantRows.length,
      resolvedCount: quantResolved.length,
      primaryMetricLabel: 'Admit / Reject',
      primaryMetricValue: `${quantAdmit?.resolvedCount ?? 0} / ${quantReject?.resolvedCount ?? 0}`,
      secondaryMetric: `Admit ${fmtSignedOpt(quantAdmit?.avgNetPnlPct ?? null, 3, '%')} · Reject ${fmtSignedOpt(quantReject?.avgNetPnlPct ?? null, 3, '%')}`,
      readinessNote:
        quantResolved.length >= 50
          ? 'Ready for RLE / LAA / VTP audit'
          : 'Collect more cross-sectional resolved rows',
    },
    {
      id: 'meta-shadow',
      name: 'Meta-Labeler Counterfactuals',
      mode: 'LIVE + SHADOW',
      status:
        !sleeveSnapshots || (metaTotalEval === 0 && metaActiveOpen === 0)
          ? 'No Data'
          : lockedCount > 0
            ? 'Locked'
            : 'Active',
      sampleCount: metaTotalEval + metaActiveOpen,
      resolvedCount: metaTotalEval,
      primaryMetricLabel: 'Shadow FN Rate',
      primaryMetricValue:
        metaTotalEval > 0 ? `${((metaTotalFn / metaTotalEval) * 100).toFixed(1)}%` : '—',
      secondaryMetric: `${metaActiveOpen} open · ${lockedCount}/${sleeveSnapshots?.length ?? 0} CUSUM locked`,
      readinessNote:
        lockedCount > 0
          ? 'Drift lock clears when CUSUM ≤ 0.18 AND EMA Brier < 0.23'
          : 'Adapting causally inside calibration bounds',
    },
  ];
}

export function buildNormalizedShadowCsv(rows: ReadonlyArray<WfoShadowRow>): string {
  const header = [
    'Scope',
    'Strategy',
    'Symbol',
    'OpenedAt',
    'OpenedIndex',
    'Status',
    'FinalAction',
    'BlockedStage',
    'AdmissionEffect',
    'PreCzarProb',
    'PostCzarProb',
    'CzarScoreDelta',
    'CzarSizeScale',
    'MetaPassProb',
    'NetEvBps',
    'CzarFactor',
    'CzarYield',
    'CzarElasticEnergy',
    'CzarFracturePower',
    'CzarLiquidityFriction',
    'CzarLiquidityRegime',
    'CzarElasticState',
    'CzarTrendDelta',
    'CzarVolZ',
    'CzarRegimeScale',
    'Regime',
    'AtrNorm',
    'BreadthSupport',
    'VolumeSource',
    'ObsRangeImpactZ',
    'ObsSectorBench',
    'ObsSectorRes4Bps',
    'RLE',
    'RLE_Z',
    'RLE_RankPct',
    'RLE_Persistence',
    'RLE_InfoRatio',
    'LAA',
    'CIS',
    'VTP',
    'PreQuantProb',
    'PostQuantProb',
    'QuantScoreDelta',
    'QuantSizeScale',
    'QuantAdmissionEffect',
    'CR_HorizonBars',
    'CR_RemainingMin',
    'CR_TruncationMode',
    'CR_P_TP',
    'CR_P_SL',
    'CR_P_Surv',
    'CR_P_TruncPos',
    'CR_P_Win',
    'CR_P_Loss',
    'CR_NetEvBps',
    'CR_Brier',
    'MetaUncensoredProb',
    'CzarVetoOnlyAction',
    'ObsReturnImpactZ',
    'ExitReason',
    'BarsHeld',
    'VirtualNetPnlPct',
    'OutcomeLabel',
  ];

  const lines = rows.map((r) =>
    [
      r.scope,
      r.strategy,
      r.symbol,
      r.openedAt,
      r.openedIndex,
      r.status,
      r.finalAction,
      r.blockedStage,
      r.admissionEffect,
      r.preCzarProb,
      r.postCzarProb,
      r.czarScoreDelta,
      r.czarSizeScale,
      r.metaPassProb,
      r.netEvBps,
      r.czarFactor,
      r.czarYield,
      r.czarElasticEnergy,
      r.czarFracturePower,
      r.czarLiquidityFriction,
      r.czarLiquidityRegime,
      r.czarElasticState,
      r.czarTrendDelta,
      r.czarVolZ,
      r.czarRegimeScale,
      r.regime,
      r.atrNorm,
      r.breadthSupport,
      r.volumeSource,
      r.obsRangeImpactZ,
      r.obsSectorBench,
      r.obsSectorRes4Bps,
      r.rle,
      r.rleZ,
      r.rleRankPct,
      r.rlePersistence,
      r.rleInfoRatio,
      r.laa,
      r.cis,
      r.vtp,
      r.preQuantProb,
      r.postQuantProb,
      r.quantScoreDelta,
      r.quantSizeScale,
      r.quantAdmissionEffect,
      r.crHorizonBars,
      r.crRemainingMin,
      r.crTruncationMode,
      r.crPTp,
      r.crPSl,
      r.crPSurv,
      r.crPTruncPos,
      r.crPWin,
      r.crPLoss,
      r.crNetEvBps,
      r.crBrier,
      r.metaUncensoredProb ?? null,
      r.czarVetoOnlyAction ?? '',
      r.obsReturnImpactZ ?? null,
      r.exitReason,
      r.barsHeld,
      r.virtualNetPnlPct,
      r.outcomeLabel,
    ]
      .map(csvCell)
      .join(',')
  );
  return [header.join(','), ...lines].join('\n');
}

export interface ShadowExportContext {
  sourceLabel: string;
  dataset: WfoShadowDataset;
  analysis: WfoShadowAnalysis;
  sleeveSnapshots?: ReadonlyArray<ShadowSleeveSnapshot>;
  generatedAtIso?: string;
}

/**
 * Generates a compact, structured Markdown forensics brief ready to copy and paste
 * directly into chat for rapid refinement rounds.
 */
export function buildShadowMarkdownBrief(ctx: ShadowExportContext): string {
  const { dataset, analysis, sleeveSnapshots, sourceLabel } = ctx;
  const generatedAt = ctx.generatedAtIso ?? new Date().toISOString();
  const cr = computeCompetingRisksForensics(dataset.rows);
  const ve = computeViscousElasticForensics(dataset.rows);
  const metaSplit = computeMetaCalibrationSplit(dataset.rows);
  const projects = buildShadowProjectsOverview(dataset.rows, analysis, sleeveSnapshots);

  const prov = buildModelProvenance('1.9.1');
  const lines: string[] = [];
  lines.push(`# Trading-Czar Shadow Forensics Brief`);
  lines.push(`- **Source**: ${sourceLabel}`);
  lines.push(
    `- **Provenance**: strategy v${prov.strategyVersion} · czarModel=${prov.czarModel} · ${prov.czarFactorVersion} · Y/F=${prov.yieldFractureVersion} · build=${prov.codeFingerprint} · CR=${prov.competingRisksMode}`
  );
  lines.push(`- **Generated**: ${generatedAt}`);
  lines.push(
    `- **Scope**: ${dataset.totalRows} candidates (${dataset.resolvedRows} resolved, ${dataset.openRows} open) · ${dataset.symbols.length} symbols · ${dataset.dateRangeLabel}`
  );
  lines.push(
    `- **Executed vs All**: Exec n=${analysis.executedCount} (${fmtOpt(analysis.executedWinRatePct, 1, '%')} WR, ${fmtSignedOpt(analysis.executedAvgNetPnlPct, 3, '%')} avg) vs All (${fmtOpt(analysis.allResolvedWinRatePct, 1, '%')} WR, ${fmtSignedOpt(analysis.allResolvedAvgNetPnlPct, 3, '%')} avg) · Lift ${fmtSignedOpt(analysis.selectivityLiftAvgPnlPct, 3, '%')}`
  );
  lines.push('');

  lines.push(`## 1. Shadow Projects Status`);
  lines.push(`| Project | Mode | Status | Samples (Resolved) | Primary Metric | Details |`);
  lines.push(`| --- | --- | --- | --- | --- | --- |`);
  for (const p of projects) {
    lines.push(
      `| ${p.name} | ${p.mode} | ${p.status} | ${p.sampleCount} (${p.resolvedCount}) | ${p.primaryMetricLabel}: ${p.primaryMetricValue} | ${p.secondaryMetric} |`
    );
  }
  lines.push('');

  if (sleeveSnapshots && sleeveSnapshots.length > 0) {
    lines.push(`## 2. Live Sleeves & Drift Lock Status`);
    lines.push(
      `| Sleeve | Closed | WR | Net PnL | PF | Shadow FN | Shadow Brier | CUSUM (0.45/0.18) | EMA Brier (<0.23) | Lock |`
    );
    lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
    for (const s of sleeveSnapshots) {
      const fnPct =
        s.shadowEvaluated > 0
          ? `${s.shadowFalseNegatives}/${s.shadowEvaluated} (${((s.shadowFalseNegatives / s.shadowEvaluated) * 100).toFixed(0)}%)`
          : '0/0';
      lines.push(
        `| ${s.strategyId} | ${s.closedTrades} | ${fmtOpt(s.winRatePct, 1, '%')} | ${s.realizedNetPnl >= 0 ? '+' : ''}$${s.realizedNetPnl.toFixed(2)} | ${fmtOpt(s.profitFactor, 2)} | ${fnPct} | ${fmtOpt(s.shadowBrier, 3)} | ${s.brierCusum.toFixed(3)} | ${s.rollingBrierEma.toFixed(3)} | ${s.cusumLocked ? 'LOCKED' : 'OPEN'} |`
      );
    }
    lines.push('');
  }

  lines.push(`## 3. Gate Attribution Funnel`);
  lines.push(`| Blocked Stage | N | Share | WR | Avg Net % | Sum Net % | TP/SL/VERT/EOD |`);
  lines.push(`| --- | --- | --- | --- | --- | --- | --- |`);
  for (const g of analysis.byBlockedStage) {
    lines.push(
      `| ${g.key} | ${g.resolvedCount} | ${g.sharePct.toFixed(1)}% | ${fmtOpt(g.winRatePct, 1, '%')} | ${fmtSignedOpt(g.avgNetPnlPct, 3, '%')} | ${fmtSignedOpt(g.sumNetPnlPct, 2, '%')} | ${g.tpCount}/${g.slCount}/${g.verticalCount}/${g.eodCount} |`
    );
  }
  lines.push('');

  lines.push(`## 4. MetaPassProb Calibration (EOD vs Non-EOD Control)`);
  lines.push(`| Slice | N | Q1 WR | Q4 WR | Spread | Q1 Avg % | Q4 Avg % | Direction |`);
  lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- |`);
  for (const m of metaSplit) {
    lines.push(
      `| ${m.group} | ${m.sampleCount} | ${fmtOpt(m.bottomQuartileWrPct, 1, '%')} | ${fmtOpt(m.topQuartileWrPct, 1, '%')} | ${fmtSignedOpt(m.spreadWrPct, 1, ' pts')} | ${fmtSignedOpt(m.bottomQuartileAvgPnlPct, 3, '%')} | ${fmtSignedOpt(m.topQuartileAvgPnlPct, 3, '%')} | ${m.direction} |`
    );
  }
  lines.push('');

  lines.push(`## 5. Competing-Risks Barrier Shadow`);
  if (cr.totalWithCr === 0) {
    lines.push(`No competing-risks shadow records in this dataset yet.`);
  } else {
    lines.push(`| Mode | N (Res) | Mean P(Win) | Actual WR | Bias | Brier | Mean CR EV (bps) | Avg Net % | TP/SL/TRUNC |`);
    lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
    for (const m of cr.byMode) {
      lines.push(
        `| ${m.mode} | ${m.totalCount} (${m.resolvedCount}) | ${fmtOpt(m.meanPWin, 3)} | ${fmtOpt(m.actualWinRatePct, 1, '%')} | ${fmtSignedOpt(m.calibrationBias, 3)} | ${fmtOpt(m.brierScore, 4)} | ${fmtOpt(m.meanCrEvBps, 1)} | ${fmtSignedOpt(m.meanActualNetPnlPct, 3, '%')} | ${m.tpCount}/${m.slCount}/${m.truncCount} |`
      );
    }
    if (cr.quartilesAll.length > 0) {
      lines.push('');
      lines.push(`Calibration quartiles (All resolved CR): ` + cr.quartilesAll.map((q) => `${q.bucket} n=${q.count} pred=${(q.meanPredictedProb * 100).toFixed(1)}% act=${q.actualWinRatePct.toFixed(1)}% avg=${q.avgNetPnlPct >= 0 ? '+' : ''}${q.avgNetPnlPct.toFixed(3)}%`).join(' | '));
    }
  }
  lines.push('');

  lines.push(`## 6. Czar 2.1 Viscous-Elastic Phase Space`);
  if (ve.rowsWithPhase === 0) {
    lines.push(`Phase-space columns not yet populated in this dataset (${ve.rowsWithYield} rows have legacy yield; zero-yield rate ${fmtOpt(ve.oldYieldZeroPct, 1, '%')}).`);
  } else {
    lines.push(
      `Rows with phase data: ${ve.rowsWithPhase} · Dead-zero P_t: ${fmtOpt(ve.newPowerDeadZeroPct, 1, '%')} (legacy Y=0: ${fmtOpt(ve.oldYieldZeroPct, 1, '%')}) · Mean E=${fmtOpt(ve.meanElasticEnergy, 2)} · Mean P=${fmtSignedOpt(ve.meanFracturePower, 3)}`
    );
    lines.push('');
    lines.push(`| Liquidity Regime | N | WR | Avg Net % | Sum Net % |`);
    lines.push(`| --- | --- | --- | --- | --- |`);
    for (const r of ve.byLiquidityRegime) {
      lines.push(
        `| ${r.key} | ${r.count} | ${fmtOpt(r.winRatePct, 1, '%')} | ${fmtSignedOpt(r.avgNetPnlPct, 3, '%')} | ${fmtSignedOpt(r.sumNetPnlPct, 2, '%')} |`
      );
    }
    lines.push('');
    lines.push(`| Phase-Space Quadrant | N | WR | Avg Net % | Sum Net % |`);
    lines.push(`| --- | --- | --- | --- | --- |`);
    for (const q of ve.byPowerQuadrant) {
      lines.push(
        `| ${q.label} | ${q.count} | ${fmtOpt(q.winRatePct, 1, '%')} | ${fmtSignedOpt(q.avgNetPnlPct, 3, '%')} | ${fmtSignedOpt(q.sumNetPnlPct, 2, '%')} |`
      );
    }
  }
  lines.push('');

  lines.push(`## 7. Top Feature Separations (Top − Bottom Quartile WR)`);
  const topFeatures = [...analysis.featureSeparation]
    .sort((a, b) => Math.abs(b.quartileSpreadWrPct ?? 0) - Math.abs(a.quartileSpreadWrPct ?? 0))
    .slice(0, 10);
  if (topFeatures.length === 0) {
    lines.push(`Need at least 20 resolved rows per feature for quartile separation.`);
  } else {
    lines.push(`| Feature | N | Q1 WR | Q4 WR | Spread | Direction |`);
    lines.push(`| --- | --- | --- | --- | --- | --- |`);
    for (const f of topFeatures) {
      lines.push(
        `| ${f.field} | ${f.sampleCount} | ${fmtOpt(f.bottomQuartileWinRatePct, 1, '%')} | ${fmtOpt(f.topQuartileWinRatePct, 1, '%')} | ${fmtSignedOpt(f.quartileSpreadWrPct, 1, ' pts')} | ${f.signalDirection} |`
      );
    }
  }
  lines.push('');

  if (analysis.findings.length > 0) {
    lines.push(`## 8. Automated Forensic Findings`);
    for (const f of analysis.findings) {
      lines.push(`- **[${f.severity.toUpperCase()}] ${f.title}** (${f.metricSummary}): ${f.detail}`);
    }
    lines.push('');
  }

  const metaLab = computeMetaCalibrationShadowLab(dataset.rows);
  if (metaLab.length > 0) {
    lines.push(`## 9. Shadow Lab — Meta Calibration (Murphy & Uncensored)`);
    lines.push(`| Sleeve | N | Avg P | WR | Brier | UNC | REL | RES | AUC | Uncensored P / Brier / AUC | N_eff |`);
    lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
    for (const m of metaLab) {
      lines.push(
        `| ${m.strategy} | ${m.count} | ${m.avgPredPct.toFixed(1)}% | ${m.winRatePct.toFixed(1)}% | ${m.brier.toFixed(4)} | ${m.uncertainty.toFixed(4)} | ${m.reliability.toFixed(4)} | ${m.resolution.toFixed(4)} | ${fmtOpt(m.auc, 3)} | ${fmtOpt(m.uncensoredAvgPredPct, 1, '%')} / ${fmtOpt(m.uncensoredBrier, 4)} / ${fmtOpt(m.uncensoredAuc, 3)} | ${m.effectiveN.toFixed(1)} |`
      );
    }
    lines.push('');
  }

  const czarLab = computeCzarVetoOnlyShadow(dataset.rows);
  if (czarLab.isolatedCrossTab.length > 0) {
    lines.push(`## 10. Shadow Lab — Czar Veto-Only & Czar × Quant Isolation`);
    lines.push(`| Bucket | N | WR | Avg Net % | Sum % |`);
    lines.push(`| --- | --- | --- | --- | --- |`);
    for (const c of czarLab.isolatedCrossTab) {
      lines.push(`| ${c.label} | ${c.count} | ${fmtOpt(c.winRatePct, 1, '%')} | ${fmtSignedOpt(c.avgNetPnlPct, 3, '%')} | ${fmtSignedOpt(c.sumNetPnlPct, 2, '%')} |`);
    }
    lines.push('');
  }

  const liqLab = computeLiquidityImpactShadowLab(dataset.rows);
  lines.push(`## 11. Shadow Lab — Confound-Adjusted Liquidity & Impact (${liqLab.impactFieldUsed})`);
  lines.push(`| Regime | N | Raw Avg | Sleeve-Dem | Bar-Dem | sd | SL | Dedup (N / Avg) |`);
  lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- |`);
  for (const r of liqLab.byRegime) {
    lines.push(`| ${r.regime} | ${r.count} | ${fmtSignedOpt(r.rawAvgPct, 3, '%')} | ${fmtSignedOpt(r.sleeveDemeanedPct, 3, '%')} | ${fmtSignedOpt(r.barDemeanedPct, 3, '%')} | ${fmtOpt(r.sdPct, 3, '%')} | ${r.slHits} | ${r.dedupCount} / ${fmtSignedOpt(r.dedupAvgPct, 3, '%')} |`);
  }
  lines.push('');

  const cpcv = computeCpcvShadowReport(dataset.rows);
  const nco = computeNcoShadowReport(dataset.rows);
  lines.push(`## 12. Research Validation Service — CPCV & NCO (Offline Only)`);
  lines.push(`Tier: ${cpcv.provenance.tier} · Fingerprint: ${cpcv.provenance.datasetFingerprint} · Model: ${cpcv.provenance.modelVersion} (${cpcv.provenance.featureVersion}) · Config: ${cpcv.provenance.validationConfig}`);
  lines.push(`Axis: ${cpcv.usedTimestampAxis ? 'openedAt timestamps' : 'openedIndex'} · Dependence: ${cpcv.globalDependenceLevels.uniqueTradingDays}d / ${cpcv.globalDependenceLevels.uniqueSymbols}sym / ${cpcv.globalDependenceLevels.uniqueBars}b · N_eff=${cpcv.globalEffectiveSamples.toFixed(1)} (U=${cpcv.globalMeanUniqueness.toFixed(3)})`);
  if (cpcv.byStrategy.length > 0) {
    lines.push(`| Sleeve | Prob | N / N_eff (d·s·b) | Splits (Ret%) | In / Naive / Purged Brier | Causal Base / ΔBrier | AUC | Cal Bias | > Base % |`);
    lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
    for (const c of cpcv.byStrategy) {
      lines.push(
        `| ${c.strategy} | ${c.probSource} | ${c.sampleCount} / ${c.effectiveSamples.toFixed(1)} (${c.dependenceLevels.uniqueTradingDays}·${c.dependenceLevels.uniqueSymbols}·${c.dependenceLevels.uniqueBars}) | ${c.splitCount} (${c.avgTrainRetentionPct.toFixed(0)}%) | ${c.rawInSampleBrier.toFixed(4)} / ${c.naiveOosBrier.toFixed(4)} / ${c.purgedOosBrier.toFixed(4)} | ${c.causalBaseRateOosBrier.toFixed(4)} / ${c.deltaBrierVsCausalBaseline >= 0 ? '+' : ''}${c.deltaBrierVsCausalBaseline.toFixed(4)} | ${fmtOpt(c.purgedOosAuc, 3)} | ${c.purgedCalibrationBiasPp >= 0 ? '+' : ''}${c.purgedCalibrationBiasPp.toFixed(1)}pp | ${c.underperformCausalBaselinePct.toFixed(1)}% |`
      );
    }
  }
  if (cpcv.signalComparison.length > 0) {
    lines.push('');
    lines.push(`Unconstrained Signal Audit (CF2 vs. Primary / Post-Czar / Meta):`);
    lines.push(`| Sleeve | Signal | N (Splits) | Raw / Fit AUC | Slope (% Neg) | ΔBrier | > Base % |`);
    lines.push(`| --- | --- | --- | --- | --- | --- | --- |`);
    for (const r of cpcv.signalComparison) {
      lines.push(
        `| ${r.strategy} | ${r.signal} | ${r.sampleCount} (${r.splitCount}) | ${fmtOpt(r.rawOosAuc, 3)} / ${fmtOpt(r.fitOosAuc, 3)} | ${r.meanSlope >= 0 ? '+' : ''}${r.meanSlope.toFixed(2)} (${r.negSlopePct.toFixed(0)}%) | ${r.deltaBrierVsCausalBaseline >= 0 ? '+' : ''}${r.deltaBrierVsCausalBaseline.toFixed(4)} | ${r.underperformCausalBaselinePct.toFixed(1)}% |`
      );
    }
  }
  if (nco) {
    lines.push('');
    lines.push(`NCO (${nco.symbolCount} syms, ${nco.barCount} bars, λ=${nco.shrinkageLambda.toFixed(2)}, ρ ${nco.avgRawPairCorr.toFixed(2)}→${nco.avgShrunkPairCorr.toFixed(2)}):`);
    lines.push(`| Scheme | Sum % | Bar Vol % | Bar Sharpe | Max DD % | N_eff Bets | Max Clust % |`);
    lines.push(`| --- | --- | --- | --- | --- | --- | --- |`);
    for (const s of nco.comparisons) {
      lines.push(
        `| ${s.scheme} | ${fmtSignedOpt(s.totalReturnPct, 3, '%')} | ${s.barVolPct.toFixed(3)}% | ${fmtSignedOpt(s.perBarSharpe, 3)} | ${fmtSignedOpt(s.maxDrawdownPct, 3, '%')} | ${s.effectiveBets.toFixed(1)} | ${s.worstClusterWeightPct.toFixed(1)}% |`
      );
    }
  }
  lines.push('');

  const ih = computeImpactHawkesShadowReport(dataset.rows);
  if (ih) {
    lines.push(`## 13. Shadow Lab — Gatheral / Almgren-Chriss Proxy Impact & Causal Hawkes`);
    lines.push(`Proxy δ̂=${fmtOpt(ih.empiricalImpactExponent, 3)} (Δ vs 0.50: ${fmtSignedOpt(ih.sqrtLawResidual, 3)}) · Mean est drag=${ih.avgEstImpactDragBps.toFixed(1)}bp`);
    lines.push(`| Hawkes Process | Events | μ / α / β | n̂=α/β | τ½ | ΔLL vs Pois | Self-Exciting |`);
    lines.push(`| --- | --- | --- | --- | --- | --- | --- |`);
    for (const f of [ih.hawkesEntryFit, ih.hawkesLossFit]) {
      lines.push(
        `| ${f.process} | ${f.eventCount} (${f.streamCount}s) | ${f.muBaseRate.toFixed(3)} / ${f.alphaExcitation.toFixed(3)} / ${f.betaDecay.toFixed(2)} | ${f.branchingRatio.toFixed(3)} | ${f.halfLifeBars.toFixed(1)}b (${f.halfLifeMinutes}m) | +${f.llGainVsPoisson.toFixed(1)} | ${f.isSelfExciting ? 'YES' : 'no'} |`
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Generates ONE self-contained JSON forensics packet containing all 5 shadow projects,
 * live sleeve metrics, closed trades, open counterfactual episodes, analysis summaries,
 * and normalized candidate rows — replacing 5–6 separate downloads with one click.
 */
export function buildUnifiedShadowBundleJson(ctx: ShadowExportContext): string {
  const generatedAt = ctx.generatedAtIso ?? new Date().toISOString();
  const competingRisks = computeCompetingRisksForensics(ctx.dataset.rows);
  const viscousElastic = computeViscousElasticForensics(ctx.dataset.rows);
  const metaCalibrationSplit = computeMetaCalibrationSplit(ctx.dataset.rows);
  const projects = buildShadowProjectsOverview(
    ctx.dataset.rows,
    ctx.analysis,
    ctx.sleeveSnapshots
  );

  const metaCalibrationLab = computeMetaCalibrationShadowLab(ctx.dataset.rows);
  const czarVetoOnlyShadow = computeCzarVetoOnlyShadow(ctx.dataset.rows);
  const liquidityImpactLab = computeLiquidityImpactShadowLab(ctx.dataset.rows);
  const competingRisksSessionSplit = computeCompetingRisksSessionSplit(ctx.dataset.rows);
  const cpcvShadow = computeCpcvShadowReport(ctx.dataset.rows);
  const ncoShadow = computeNcoShadowReport(ctx.dataset.rows);
  const impactHawkesShadow = computeImpactHawkesShadowReport(ctx.dataset.rows);

  const payload = {
    schemaVersion: 'trading-czar-shadow-bundle-v1',
    generatedAtIso: generatedAt,
    sourceLabel: ctx.sourceLabel,
    modelProvenance: buildModelProvenance('1.9.1'),
    summary: {
      totalCandidates: ctx.dataset.totalRows,
      resolvedCandidates: ctx.dataset.resolvedRows,
      openCandidates: ctx.dataset.openRows,
      symbols: ctx.dataset.symbols,
      strategies: ctx.dataset.strategies,
      dateRangeLabel: ctx.dataset.dateRangeLabel,
    },
    projects,
    markdownBrief: buildShadowMarkdownBrief({ ...ctx, generatedAtIso: generatedAt }),
    sleeves: (ctx.sleeveSnapshots ?? []).map((s) => ({
      strategyId: s.strategyId,
      strategyName: s.strategyName,
      closedTrades: s.closedTrades,
      winRatePct: s.winRatePct,
      realizedNetPnl: s.realizedNetPnl,
      profitFactor: s.profitFactor,
      attributionCount: s.attributionCount,
      resolvedAttributionCount: s.resolvedAttributionCount,
      activeShadowEpisodes: s.activeShadowEpisodes,
      shadowUpdates: s.shadowUpdates,
      shadowEvaluated: s.shadowEvaluated,
      shadowFalseNegatives: s.shadowFalseNegatives,
      shadowBrier: s.shadowBrier,
      brierCusum: s.brierCusum,
      rollingBrierEma: s.rollingBrierEma,
      cusumLocked: s.cusumLocked,
      cusumLockTrips: s.cusumLockTrips,
      competingRisksState: s.competingRisksState ?? null,
      trades: s.trades,
      openShadowTrades: s.shadowTrades,
    })),
    forensics: {
      metaCalibrationSplit,
      metaCalibrationLab,
      czarVetoOnlyShadow,
      liquidityImpactLab,
      competingRisks,
      competingRisksSessionSplit,
      viscousElastic,
      cpcvShadow,
      ncoShadow,
      impactHawkesShadow,
      analysis: ctx.analysis,
    },
    candidates: ctx.dataset.rows,
  };

  return JSON.stringify(payload, null, 2);
}
