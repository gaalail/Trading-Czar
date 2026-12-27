import type { CzarAttributionRecord } from '../types';

export interface WfoShadowRow {
  rowNumber: number;
  scope: string;
  strategy: string;
  symbol: string;
  openedAt: string;
  openedDate: string;
  openedTime: string;
  openedIndex: number;
  status: string;
  finalAction: string;
  blockedStage: string;
  admissionEffect: string;
  preCzarProb: number | null;
  postCzarProb: number | null;
  czarScoreDelta: number | null;
  czarSizeScale: number | null;
  metaPassProb: number | null;
  metaUncensoredProb?: number | null;
  metaSessionCensoring?: number | null;
  czarVetoOnlyAction?: string;
  netEvBps: number | null;
  czarFactor: number | null;
  czarYield: number | null;
  czarElasticEnergy: number | null;
  czarFracturePower: number | null;
  czarLiquidityFriction: number | null;
  czarLiquidityRegime: string;
  czarElasticState: string;
  czarTrendDelta: number | null;
  czarVolZ: number | null;
  czarRegimeScale: number | null;
  regime: string;
  atrNorm: number | null;
  breadthSupport: number | null;
  volumeSource: string;
  obsRangeImpactZ: number | null;
  obsReturnImpactZ?: number | null;
  obsSectorBench: string;
  obsSectorRes4Bps: number | null;
  rle: number | null;
  rleZ: number | null;
  rleRankPct: number | null;
  rlePersistence: number | null;
  rleInfoRatio: number | null;
  laa: number | null;
  cis: number | null;
  vtp: number | null;
  preQuantProb: number | null;
  postQuantProb: number | null;
  quantScoreDelta: number | null;
  quantSizeScale: number | null;
  quantAdmissionEffect: string;
  crHorizonBars: number | null;
  crRemainingMin: number | null;
  crTruncationMode: string;
  crPTp: number | null;
  crPSl: number | null;
  crPSurv: number | null;
  crPTruncPos: number | null;
  crPWin: number | null;
  crPLoss: number | null;
  crNetEvBps: number | null;
  crBrier: number | null;
  exitReason: string;
  barsHeld: number | null;
  virtualNetPnlPct: number | null;
  outcomeLabel: number | null;
}

export interface WfoShadowDataset {
  fileName: string;
  totalRows: number;
  resolvedRows: number;
  openRows: number;
  strategies: string[];
  symbols: string[];
  regimes: string[];
  blockedStages: string[];
  dateRangeLabel: string;
  rows: WfoShadowRow[];
}

export interface ShadowSliceStats {
  key: string;
  label: string;
  totalCount: number;
  sharePct: number;
  resolvedCount: number;
  winCount: number;
  winRatePct: number | null;
  avgNetPnlPct: number | null;
  sumNetPnlPct: number;
  tpCount: number;
  slCount: number;
  verticalCount: number;
  eodCount: number;
}

export interface ShadowDailyStats {
  date: string;
  allCount: number;
  allResolved: number;
  allWinRatePct: number | null;
  allAvgNetPnlPct: number | null;
  executedCount: number;
  executedWinCount: number;
  executedWinRatePct: number | null;
  executedAvgNetPnlPct: number | null;
  executedSumNetPnlPct: number;
  evGateCount: number;
  evGateWinRatePct: number | null;
  evGateSumNetPnlPct: number;
}

export interface ShadowFeatureSeparationRow {
  field: keyof WfoShadowRow;
  label: string;
  sampleCount: number;
  meanWin: number;
  meanLoss: number;
  deltaWinMinusLoss: number;
  bottomQuartileWinRatePct: number | null;
  bottomQuartileAvgPnlPct: number | null;
  topQuartileWinRatePct: number | null;
  topQuartileAvgPnlPct: number | null;
  quartileSpreadWrPct: number | null;
  signalDirection: 'Aligned' | 'Inverted' | 'Flat';
}

export interface ShadowForensicFinding {
  id: string;
  severity: 'critical' | 'warning' | 'positive';
  title: string;
  metricSummary: string;
  detail: string;
}

export interface ShadowReplayFilters {
  scopeMode: 'EXECUTED_ONLY' | 'ALL_RESOLVED' | 'PASSED_META_OR_EV';
  strategy: string;
  regime: string;
  blockedStage: string;
  excludeMorningWindow: boolean;
  maxObsRangeImpactZ: number | null;
  minBreadthSupport: number | null;
  minMetaPassProb: number | null;
  rleZBand: 'ALL' | 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';
}

export interface ShadowReplayOutcome {
  matchedCount: number;
  winCount: number;
  winRatePct: number | null;
  avgNetPnlPct: number | null;
  sumNetPnlPct: number;
  tpCount: number;
  slCount: number;
  verticalCount: number;
  eodCount: number;
  baselineExecutedCount: number;
  baselineExecutedWinRatePct: number | null;
  baselineExecutedAvgPnlPct: number | null;
  deltaWinRatePct: number | null;
  deltaAvgPnlPct: number | null;
}

export interface ShadowSleeveGateBreakdown {
  strategy: string;
  totalCount: number;
  resolvedCount: number;
  executed: ShadowSliceStats;
  rejected: ShadowSliceStats;
  selectivityDeltaWrPct: number | null;
  selectivityDeltaAvgPnlPct: number | null;
  byBlockedStage: ShadowSliceStats[];
}

export interface ShadowDecisionStageReplayStep {
  stageKey: string;
  stageLabel: string;
  gateApplied: string | null;
  remainingCount: number;
  remainingSharePct: number;
  eliminatedHereCount: number;
  eliminatedHereWrPct: number | null;
  eliminatedHereAvgPnlPct: number | null;
  winCount: number;
  winRatePct: number | null;
  avgNetPnlPct: number | null;
  sumNetPnlPct: number;
  deltaAvgPnlVsPriorPct: number | null;
  tpCount: number;
  slCount: number;
  verticalCount: number;
  eodCount: number;
}

export interface ShadowSleeveStageReplay {
  strategy: string;
  label: string;
  totalResolved: number;
  steps: ShadowDecisionStageReplayStep[];
}

export interface WfoShadowAnalysis {
  totalRows: number;
  resolvedCount: number;
  openCount: number;
  executedCount: number;
  executedWinCount: number;
  executedWinRatePct: number | null;
  executedAvgNetPnlPct: number | null;
  executedSumNetPnlPct: number;
  allResolvedWinRatePct: number | null;
  allResolvedAvgNetPnlPct: number | null;
  selectivityLiftWrPct: number | null;
  selectivityLiftAvgPnlPct: number | null;
  avgBarsHeld: number | null;
  byBlockedStage: ShadowSliceStats[];
  byCzarAdmission: ShadowSliceStats[];
  byQuantAdmission: ShadowSliceStats[];
  byStrategy: ShadowSliceStats[];
  byStrategyAndStage: ShadowSleeveGateBreakdown[];
  decisionStageReplayByStrategy: ShadowSleeveStageReplay[];
  byRegime: ShadowSliceStats[];
  byElasticState: ShadowSliceStats[];
  byLiquidityRegime: ShadowSliceStats[];
  byExitReason: ShadowSliceStats[];
  byBarsHeldBucket: ShadowSliceStats[];
  byClockSlot: ShadowSliceStats[];
  bySessionDate: ShadowDailyStats[];
  topSymbolsByPnl: ShadowSliceStats[];
  bottomSymbolsByPnl: ShadowSliceStats[];
  featureSeparation: ShadowFeatureSeparationRow[];
  findings: ShadowForensicFinding[];
}

export const DEFAULT_SHADOW_REPLAY_FILTERS: ShadowReplayFilters = {
  scopeMode: 'EXECUTED_ONLY',
  strategy: 'ALL',
  regime: 'ALL',
  blockedStage: 'ALL',
  excludeMorningWindow: false,
  maxObsRangeImpactZ: null,
  minBreadthSupport: null,
  minMetaPassProb: null,
  rleZBand: 'ALL',
};

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function toOptNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim().replace(/%$/, '');
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

/** Parses probabilities formatted as either decimals ("0.642") or percentages ("64.2%"). */
function toOptProb(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const isPct = trimmed.endsWith('%');
  const n = Number(trimmed.replace(/%$/, ''));
  if (!Number.isFinite(n)) return null;
  if (isPct || n > 1.5) return Number((n / 100).toFixed(4));
  return n;
}

function normalizeLiquidityRegime(raw: string | undefined | null): string {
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
}

export function isWfoShadowCsvText(csvText: string): boolean {
  const firstLine = csvText.trim().split(/\r?\n/, 1)[0] ?? '';
  const cols = parseCsvLine(firstLine).map((c) => c.trim().toLowerCase());
  const hasStrategy =
    cols.includes('strategy') || cols.includes('strategyid') || cols.includes('sleeve');
  return (
    cols.includes('blockedstage') &&
    hasStrategy &&
    cols.includes('symbol') &&
    cols.includes('virtualnetpnlpct')
  );
}

/**
 * Converts live in-memory `CzarAttributionRecord[]` across all sleeves directly into a
 * normalized `WfoShadowDataset` without downloading or re-uploading CSVs.
 */
export function buildShadowDatasetFromAttributionRecords(
  records: ReadonlyArray<CzarAttributionRecord>,
  fileName = 'Live Desk (In-Memory)'
): WfoShadowDataset {
  const rows: WfoShadowRow[] = [];
  const strategiesSet = new Set<string>();
  const symbolsSet = new Set<string>();
  const regimesSet = new Set<string>();
  const blockedStagesSet = new Set<string>();

  records.forEach((rec, i) => {
    const openedAt = rec.openedAtTimestamp || '';
    const [openedDateRaw, openedTimeRaw] = openedAt.trim().split(/[\sT]+/);
    const openedDate = openedDateRaw || openedAt || 'Unknown';
    const openedTime = openedTimeRaw || '00:00';
    const regime = rec.regime || 'Unknown';
    const blockedStage = rec.blockedStage || 'NONE';
    const cr = rec.competingRisksShadow;
    const outcome =
      typeof rec.outcomeLabel === 'number' && Number.isFinite(rec.outcomeLabel)
        ? rec.outcomeLabel
        : null;
    const crBrier =
      cr && rec.status === 'RESOLVED' && (outcome === 0 || outcome === 1)
        ? Number(((cr.pWin - outcome) ** 2).toFixed(4))
        : null;

    strategiesSet.add(rec.strategyId);
    symbolsSet.add(rec.symbol);
    regimesSet.add(regime);
    blockedStagesSet.add(blockedStage);

    rows.push({
      rowNumber: i + 1,
      scope: 'LIVE',
      strategy: rec.strategyId,
      symbol: rec.symbol,
      openedAt,
      openedDate,
      openedTime,
      openedIndex: rec.openedAtIndex ?? i,
      status: rec.status,
      finalAction: rec.finalAction,
      blockedStage,
      admissionEffect: rec.admissionEffect || 'pass-unchanged',
      preCzarProb: Number.isFinite(rec.preCzarBuyProb) ? rec.preCzarBuyProb : null,
      postCzarProb: Number.isFinite(rec.postCzarBuyProb) ? rec.postCzarBuyProb : null,
      czarScoreDelta: Number.isFinite(rec.czarScoreDelta) ? rec.czarScoreDelta : null,
      czarSizeScale: Number.isFinite(rec.czarSizeScale) ? rec.czarSizeScale : null,
      metaPassProb:
        typeof rec.metaPassProb === 'number' && Number.isFinite(rec.metaPassProb)
          ? rec.metaPassProb
          : null,
      metaUncensoredProb:
        typeof rec.metaUncensoredProb === 'number' && Number.isFinite(rec.metaUncensoredProb)
          ? rec.metaUncensoredProb
          : null,
      metaSessionCensoring:
        typeof rec.metaSessionCensoring === 'number' && Number.isFinite(rec.metaSessionCensoring)
          ? rec.metaSessionCensoring
          : null,
      czarVetoOnlyAction:
        rec.czarVetoOnlyAction ?? (blockedStage === 'CZAR_HARD_VETO' ? 'HOLD' : 'PASS'),
      netEvBps:
        typeof rec.netEvBps === 'number' && Number.isFinite(rec.netEvBps) ? rec.netEvBps : null,
      czarFactor:
        typeof rec.czarFactor === 'number' && Number.isFinite(rec.czarFactor)
          ? rec.czarFactor
          : null,
      czarYield:
        typeof rec.czarYield === 'number' && Number.isFinite(rec.czarYield) ? rec.czarYield : null,
      czarElasticEnergy:
        typeof rec.czarElasticEnergy === 'number' && Number.isFinite(rec.czarElasticEnergy)
          ? rec.czarElasticEnergy
          : null,
      czarFracturePower:
        typeof rec.czarFracturePower === 'number' && Number.isFinite(rec.czarFracturePower)
          ? rec.czarFracturePower
          : null,
      czarLiquidityFriction:
        typeof rec.czarLiquidityFriction === 'number' && Number.isFinite(rec.czarLiquidityFriction)
          ? rec.czarLiquidityFriction
          : null,
      czarLiquidityRegime: normalizeLiquidityRegime(rec.czarLiquidityRegime),
      czarElasticState: rec.czarElasticState || 'neutral',
      czarTrendDelta:
        typeof rec.czarTrendDelta === 'number' && Number.isFinite(rec.czarTrendDelta)
          ? rec.czarTrendDelta
          : null,
      czarVolZ:
        typeof rec.czarVolZ === 'number' && Number.isFinite(rec.czarVolZ) ? rec.czarVolZ : null,
      czarRegimeScale:
        typeof rec.czarRegimeScale === 'number' && Number.isFinite(rec.czarRegimeScale)
          ? rec.czarRegimeScale
          : null,
      regime,
      atrNorm:
        typeof rec.atrPct20Norm === 'number' && Number.isFinite(rec.atrPct20Norm)
          ? rec.atrPct20Norm
          : null,
      breadthSupport:
        typeof rec.breadthSupport === 'number' && Number.isFinite(rec.breadthSupport)
          ? rec.breadthSupport
          : null,
      volumeSource: rec.volumeSource || 'sim',
      obsRangeImpactZ:
        typeof rec.obsRangeImpactZ === 'number' && Number.isFinite(rec.obsRangeImpactZ)
          ? rec.obsRangeImpactZ
          : null,
      obsReturnImpactZ:
        typeof rec.obsReturnImpactZ === 'number' && Number.isFinite(rec.obsReturnImpactZ)
          ? rec.obsReturnImpactZ
          : null,
      obsSectorBench: rec.obsSectorBench || '',
      obsSectorRes4Bps:
        typeof rec.obsSectorRes4Bps === 'number' && Number.isFinite(rec.obsSectorRes4Bps)
          ? rec.obsSectorRes4Bps
          : null,
      rle: typeof rec.rleRaw === 'number' && Number.isFinite(rec.rleRaw) ? rec.rleRaw : null,
      rleZ: typeof rec.rleZ === 'number' && Number.isFinite(rec.rleZ) ? rec.rleZ : null,
      rleRankPct:
        typeof rec.rleRankPct === 'number' && Number.isFinite(rec.rleRankPct)
          ? rec.rleRankPct
          : null,
      rlePersistence:
        typeof rec.rlePersistence === 'number' && Number.isFinite(rec.rlePersistence)
          ? rec.rlePersistence
          : null,
      rleInfoRatio:
        typeof rec.rleInfoRatio === 'number' && Number.isFinite(rec.rleInfoRatio)
          ? rec.rleInfoRatio
          : null,
      laa: typeof rec.laaScore === 'number' && Number.isFinite(rec.laaScore) ? rec.laaScore : null,
      cis: typeof rec.cisScore === 'number' && Number.isFinite(rec.cisScore) ? rec.cisScore : null,
      vtp: typeof rec.vtpScore === 'number' && Number.isFinite(rec.vtpScore) ? rec.vtpScore : null,
      preQuantProb:
        typeof rec.preQuantBuyProb === 'number' && Number.isFinite(rec.preQuantBuyProb)
          ? rec.preQuantBuyProb
          : null,
      postQuantProb:
        typeof rec.postQuantBuyProb === 'number' && Number.isFinite(rec.postQuantBuyProb)
          ? rec.postQuantBuyProb
          : null,
      quantScoreDelta:
        typeof rec.quantScoreDelta === 'number' && Number.isFinite(rec.quantScoreDelta)
          ? rec.quantScoreDelta
          : null,
      quantSizeScale:
        typeof rec.quantSizeScale === 'number' && Number.isFinite(rec.quantSizeScale)
          ? rec.quantSizeScale
          : null,
      quantAdmissionEffect: rec.quantAdmissionEffect || 'none',
      crHorizonBars: cr ? cr.horizonBars : null,
      crRemainingMin: cr ? cr.remainingMinutesToFlatten : null,
      crTruncationMode: cr ? cr.truncationMode : '',
      crPTp: cr ? cr.pTpBeforeSl : null,
      crPSl: cr ? cr.pSlBeforeTp : null,
      crPSurv: cr ? cr.survivalProbH : null,
      crPTruncPos: cr ? cr.pTruncPositive : null,
      crPWin: cr ? cr.pWin : null,
      crPLoss: cr ? cr.pLoss : null,
      crNetEvBps: cr ? cr.shadowNetEvBps : null,
      crBrier,
      exitReason: rec.exitReason || 'OPEN',
      barsHeld: Number.isFinite(rec.barsHeld) ? rec.barsHeld : null,
      virtualNetPnlPct:
        typeof rec.virtualNetPnlPct === 'number' && Number.isFinite(rec.virtualNetPnlPct)
          ? rec.virtualNetPnlPct
          : null,
      outcomeLabel: outcome,
    });
  });

  const resolvedRows = rows.filter(
    (r) => r.status === 'RESOLVED' && r.virtualNetPnlPct !== null
  ).length;
  const dates = Array.from(new Set(rows.map((r) => r.openedDate))).sort();
  const dateRangeLabel =
    dates.length > 1 ? `${dates[0]} to ${dates[dates.length - 1]}` : (dates[0] ?? 'No records yet');

  return {
    fileName,
    totalRows: rows.length,
    resolvedRows,
    openRows: rows.length - resolvedRows,
    strategies: Array.from(strategiesSet).sort(),
    symbols: Array.from(symbolsSet).sort(),
    regimes: Array.from(regimesSet).sort(),
    blockedStages: Array.from(blockedStagesSet),
    dateRangeLabel,
    rows,
  };
}

export function parseWfoShadowCsv(
  csvText: string,
  fileName = 'wfo-shadow.csv'
): WfoShadowDataset {
  const lines = csvText
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error('Shadow CSV is empty or missing data rows.');
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const idx = new Map<string, number>();
  headers.forEach((h, i) => idx.set(h, i));

  const hasStrategy = idx.has('Strategy') || idx.has('StrategyId') || idx.has('Sleeve');
  if (!hasStrategy) {
    throw new Error(
      'Missing required Shadow column "Strategy" (or "StrategyId" / "Sleeve"). Expected a WFO Shadow, Unified Shadow, or Gate Attribution CSV.'
    );
  }
  const required = ['Symbol', 'OpenedAt', 'Status', 'FinalAction', 'BlockedStage'];
  for (const col of required) {
    if (!idx.has(col)) {
      throw new Error(
        `Missing required Shadow column "${col}". Expected a WFO Shadow, Unified Shadow, or Gate Attribution CSV.`
      );
    }
  }

  const idxLower = new Map<string, number>();
  headers.forEach((h, i) => {
    const key = h.toLowerCase();
    if (!idxLower.has(key)) idxLower.set(key, i);
  });

  const getAny = (cols: string[], names: ReadonlyArray<string>): string => {
    for (const name of names) {
      const pos = idx.get(name) ?? idxLower.get(name.toLowerCase());
      if (pos !== undefined && cols[pos] !== undefined) {
        const val = cols[pos].trim();
        if (val !== '') return val;
      }
    }
    return '';
  };

  const rows: WfoShadowRow[] = [];
  const strategiesSet = new Set<string>();
  const symbolsSet = new Set<string>();
  const regimesSet = new Set<string>();
  const blockedStagesSet = new Set<string>();

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length < 6) continue;

    const strategy = getAny(cols, ['Strategy', 'StrategyId', 'Sleeve']);
    const symbol = getAny(cols, ['Symbol']);
    const openedAt = getAny(cols, ['OpenedAt']);
    if (!strategy || !symbol || !openedAt) continue;

    const [openedDateRaw, openedTimeRaw] = openedAt.trim().split(/[\sT]+/);
    const openedDate = openedDateRaw || openedAt;
    const openedTime = openedTimeRaw || '00:00';
    const regime = getAny(cols, ['Regime']) || 'Unknown';
    const blockedStage = getAny(cols, ['BlockedStage']) || 'NONE';

    strategiesSet.add(strategy);
    symbolsSet.add(symbol);
    regimesSet.add(regime);
    blockedStagesSet.add(blockedStage);

    const status = getAny(cols, ['Status']) || 'RESOLVED';
    const outcomeLabel = toOptNumber(getAny(cols, ['OutcomeLabel']));
    const crPWin = toOptProb(getAny(cols, ['CR_P_Win']));
    const explicitCrBrier = toOptNumber(getAny(cols, ['CR_Brier']));
    const crBrier =
      explicitCrBrier !== null
        ? explicitCrBrier
        : crPWin !== null && status === 'RESOLVED' && (outcomeLabel === 0 || outcomeLabel === 1)
          ? Number(((crPWin - outcomeLabel) ** 2).toFixed(4))
          : null;

    rows.push({
      rowNumber: i,
      scope:
        getAny(cols, ['Scope']) || (idx.has('StrategyId') || idx.has('Sleeve') ? 'LIVE' : 'ALL'),
      strategy,
      symbol,
      openedAt,
      openedDate,
      openedTime,
      openedIndex: toOptNumber(getAny(cols, ['OpenedIndex'])) ?? i,
      status,
      finalAction: getAny(cols, ['FinalAction']) || 'HOLD',
      blockedStage,
      admissionEffect: getAny(cols, ['AdmissionEffect', 'CzarGateEffect']) || 'pass-unchanged',
      preCzarProb: toOptProb(getAny(cols, ['PreCzarProb', 'PreCzarBuyProb'])),
      postCzarProb: toOptProb(getAny(cols, ['PostCzarProb', 'PostCzarBuyProb'])),
      czarScoreDelta: toOptNumber(getAny(cols, ['CzarScoreDelta'])),
      czarSizeScale: toOptNumber(getAny(cols, ['CzarSizeScale'])),
      metaPassProb: toOptProb(getAny(cols, ['MetaPassProb'])),
      metaUncensoredProb: toOptProb(getAny(cols, ['MetaUncensoredProb'])),
      metaSessionCensoring: toOptNumber(getAny(cols, ['MetaSessionCensoring'])),
      czarVetoOnlyAction:
        getAny(cols, ['CzarVetoOnlyAction']) ||
        (blockedStage === 'CZAR_HARD_VETO' ? 'HOLD' : 'PASS'),
      netEvBps: toOptNumber(getAny(cols, ['NetEvBps'])),
      czarFactor: toOptNumber(getAny(cols, ['CzarFactor'])),
      czarYield: toOptNumber(getAny(cols, ['CzarYield', 'CzarYield_Y'])),
      czarElasticEnergy: toOptNumber(getAny(cols, ['CzarElasticEnergy'])),
      czarFracturePower: toOptNumber(getAny(cols, ['CzarFracturePower'])),
      czarLiquidityFriction: toOptNumber(getAny(cols, ['CzarLiquidityFriction'])),
      czarLiquidityRegime: normalizeLiquidityRegime(
        getAny(cols, [
          'CzarLiquidityRegime',
          'LiquidityRegime',
          'czar_liquidity_regime',
          'czarLiquidityRegime',
        ])
      ),
      czarElasticState: getAny(cols, ['CzarElasticState']) || 'neutral',
      czarTrendDelta: toOptNumber(getAny(cols, ['CzarTrendDelta'])),
      czarVolZ: toOptNumber(getAny(cols, ['CzarVolZ'])),
      czarRegimeScale: toOptNumber(getAny(cols, ['CzarRegimeScale', 'CzarRegimeScale_R'])),
      regime,
      atrNorm: toOptNumber(getAny(cols, ['AtrNorm', 'AtrPct20Norm'])),
      breadthSupport: toOptProb(getAny(cols, ['BreadthSupport'])),
      volumeSource: getAny(cols, ['VolumeSource']) || 'sim',
      obsRangeImpactZ: toOptNumber(getAny(cols, ['ObsRangeImpactZ', 'Obs_RangeImpactZ'])),
      obsReturnImpactZ: toOptNumber(getAny(cols, ['ObsReturnImpactZ', 'Obs_ReturnImpactZ'])),
      obsSectorBench: getAny(cols, ['ObsSectorBench', 'Obs_SectorBench']),
      obsSectorRes4Bps: toOptNumber(getAny(cols, ['ObsSectorRes4Bps', 'Obs_SectorRes4_bps'])),
      rle: toOptNumber(getAny(cols, ['RLE'])),
      rleZ: toOptNumber(getAny(cols, ['RLE_Z'])),
      rleRankPct: toOptNumber(getAny(cols, ['RLE_RankPct'])),
      rlePersistence: toOptNumber(getAny(cols, ['RLE_Persistence'])),
      rleInfoRatio: toOptNumber(getAny(cols, ['RLE_InfoRatio'])),
      laa: toOptNumber(getAny(cols, ['LAA'])),
      cis: toOptNumber(getAny(cols, ['CIS'])),
      vtp: toOptNumber(getAny(cols, ['VTP'])),
      preQuantProb: toOptProb(getAny(cols, ['PreQuantProb', 'PreQuantBuyProb'])),
      postQuantProb: toOptProb(getAny(cols, ['PostQuantProb', 'PostQuantBuyProb'])),
      quantScoreDelta: toOptNumber(getAny(cols, ['QuantScoreDelta'])),
      quantSizeScale: toOptNumber(getAny(cols, ['QuantSizeScale'])),
      quantAdmissionEffect: getAny(cols, ['QuantAdmissionEffect']) || 'none',
      crHorizonBars: toOptNumber(getAny(cols, ['CR_HorizonBars'])),
      crRemainingMin: toOptNumber(getAny(cols, ['CR_RemainingMin', 'CR_RemainingMinToFlatten'])),
      crTruncationMode: getAny(cols, ['CR_TruncationMode']),
      crPTp: toOptProb(getAny(cols, ['CR_P_TP'])),
      crPSl: toOptProb(getAny(cols, ['CR_P_SL'])),
      crPSurv: toOptProb(getAny(cols, ['CR_P_Surv'])),
      crPTruncPos: toOptProb(getAny(cols, ['CR_P_TruncPos'])),
      crPWin,
      crPLoss: toOptProb(getAny(cols, ['CR_P_Loss'])),
      crNetEvBps: toOptNumber(getAny(cols, ['CR_NetEvBps'])),
      crBrier,
      exitReason: getAny(cols, ['ExitReason', 'VirtualExitReason']) || 'OPEN',
      barsHeld: toOptNumber(getAny(cols, ['BarsHeld'])),
      virtualNetPnlPct: toOptNumber(getAny(cols, ['VirtualNetPnlPct'])),
      outcomeLabel,
    });
  }

  if (rows.length === 0) {
    throw new Error('No valid candidate rows found in Shadow CSV.');
  }

  const resolvedRows = rows.filter(
    (r) => r.status === 'RESOLVED' && r.virtualNetPnlPct !== null
  ).length;
  const dates = Array.from(new Set(rows.map((r) => r.openedDate))).sort();
  const dateRangeLabel =
    dates.length > 1 ? `${dates[0]} to ${dates[dates.length - 1]}` : (dates[0] ?? 'Unknown');

  return {
    fileName,
    totalRows: rows.length,
    resolvedRows,
    openRows: rows.length - resolvedRows,
    strategies: Array.from(strategiesSet).sort(),
    symbols: Array.from(symbolsSet).sort(),
    regimes: Array.from(regimesSet).sort(),
    blockedStages: Array.from(blockedStagesSet),
    dateRangeLabel,
    rows,
  };
}

function isResolvedWin(r: WfoShadowRow): boolean {
  if (r.outcomeLabel !== null) return r.outcomeLabel === 1;
  return (r.virtualNetPnlPct ?? 0) > 0;
}

function summarizeGroup(
  key: string,
  label: string,
  subset: ReadonlyArray<WfoShadowRow>,
  denominatorCount: number
): ShadowSliceStats {
  const resolved = subset.filter(
    (r) => r.status === 'RESOLVED' && r.virtualNetPnlPct !== null
  );
  let winCount = 0;
  let sumPnl = 0;
  let tpCount = 0;
  let slCount = 0;
  let verticalCount = 0;
  let eodCount = 0;

  for (const r of resolved) {
    if (isResolvedWin(r)) winCount += 1;
    sumPnl += r.virtualNetPnlPct ?? 0;
    if (r.exitReason === 'TP') tpCount += 1;
    else if (r.exitReason === 'SL') slCount += 1;
    else if (r.exitReason === 'VERTICAL') verticalCount += 1;
    else if (r.exitReason === 'EOD') eodCount += 1;
  }

  return {
    key,
    label,
    totalCount: subset.length,
    sharePct:
      denominatorCount > 0 ? Number(((subset.length / denominatorCount) * 100).toFixed(1)) : 0,
    resolvedCount: resolved.length,
    winCount,
    winRatePct:
      resolved.length > 0 ? Number(((winCount / resolved.length) * 100).toFixed(1)) : null,
    avgNetPnlPct:
      resolved.length > 0 ? Number((sumPnl / resolved.length).toFixed(3)) : null,
    sumNetPnlPct: Number(sumPnl.toFixed(2)),
    tpCount,
    slCount,
    verticalCount,
    eodCount,
  };
}

function groupByField(
  rows: ReadonlyArray<WfoShadowRow>,
  getKey: (r: WfoShadowRow) => string,
  labelMap?: Record<string, string>,
  preferredOrder?: ReadonlyArray<string>
): ShadowSliceStats[] {
  const buckets = new Map<string, WfoShadowRow[]>();
  for (const r of rows) {
    const k = getKey(r);
    const list = buckets.get(k);
    if (list) list.push(r);
    else buckets.set(k, [r]);
  }
  const keys = Array.from(buckets.keys());
  keys.sort((a, b) => {
    if (preferredOrder) {
      const ia = preferredOrder.indexOf(a);
      const ib = preferredOrder.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
    }
    return (buckets.get(b)?.length ?? 0) - (buckets.get(a)?.length ?? 0);
  });
  return keys.map((k) =>
    summarizeGroup(k, labelMap?.[k] ?? k, buckets.get(k) ?? [], rows.length)
  );
}

const STAGE_LABELS: Record<string, string> = {
  NONE: 'NONE (Executed BUY)',
  EV_GATE: 'EV_GATE (Session EV Blocked)',
  BOLLINGER_GATE: 'BOLLINGER_GATE (BB %B / Width Guard)',
  ORDER_FLOW_GATE: 'ORDER_FLOW_GATE (VWAP Reclaim / CVD Tilt)',
  META_LABELER: 'META_LABELER (Meta Prob Blocked)',
  CZAR_HARD_VETO: 'CZAR_HARD_VETO (Stall / Fracture)',
  CONFIDENCE_GATE: 'CONFIDENCE_GATE (Score Below Gate)',
  LIQUIDITY_CHOP_GUARD: 'LIQUIDITY_CHOP_GUARD (Thin / Chop / Spike)',
  OPEN_STABILIZATION: 'OPEN_STABILIZATION (09:30–09:59)',
  COOLDOWN_GUARD: 'COOLDOWN_GUARD (Post-Loss Cooldown)',
  RISK_GATEWAY: 'RISK_GATEWAY (Exposure / Sector Cap)',
};

const STAGE_ORDER = [
  'NONE',
  'EV_GATE',
  'BOLLINGER_GATE',
  'ORDER_FLOW_GATE',
  'META_LABELER',
  'CZAR_HARD_VETO',
  'CONFIDENCE_GATE',
  'LIQUIDITY_CHOP_GUARD',
  'OPEN_STABILIZATION',
  'COOLDOWN_GUARD',
  'RISK_GATEWAY',
];

const PIPELINE_STAGE_SEQUENCE: ReadonlyArray<{
  stageKey: string;
  stageLabel: string;
  gateApplied: string | null;
  blockedStagesRemovedHere: ReadonlyArray<string>;
}> = [
  {
    stageKey: 'UNFILTERED',
    stageLabel: '0. Unfiltered Candidates (Base Signal Pool)',
    gateApplied: null,
    blockedStagesRemovedHere: [],
  },
  {
    stageKey: 'AFTER_CONFIDENCE_GATE',
    stageLabel: '1. After Confidence Gate (Primary + Czar + Quant)',
    gateApplied: 'CONFIDENCE_GATE',
    blockedStagesRemovedHere: ['CONFIDENCE_GATE'],
  },
  {
    stageKey: 'AFTER_OPEN_STABILIZATION',
    stageLabel: '2. After Open Stabilization (09:30–09:59 ET)',
    gateApplied: 'OPEN_STABILIZATION',
    blockedStagesRemovedHere: ['OPEN_STABILIZATION'],
  },
  {
    stageKey: 'AFTER_LIQUIDITY_CHOP',
    stageLabel: '3. After Liquidity / Chop / Range-Impact Guard',
    gateApplied: 'LIQUIDITY_CHOP_GUARD',
    blockedStagesRemovedHere: ['LIQUIDITY_CHOP_GUARD'],
  },
  {
    stageKey: 'AFTER_CZAR_HARD_VETO',
    stageLabel: '4. After Czar Hard Veto (Stall / Fracture)',
    gateApplied: 'CZAR_HARD_VETO',
    blockedStagesRemovedHere: ['CZAR_HARD_VETO'],
  },
  {
    stageKey: 'AFTER_META_LABELER',
    stageLabel: '5. After Meta-Labeler Probability Gate',
    gateApplied: 'META_LABELER',
    blockedStagesRemovedHere: ['META_LABELER'],
  },
  {
    stageKey: 'AFTER_EV_GATE',
    stageLabel: '6. After Session-Horizon EV Gate',
    gateApplied: 'EV_GATE',
    blockedStagesRemovedHere: ['EV_GATE'],
  },
  {
    stageKey: 'AFTER_BOLLINGER_GATE',
    stageLabel: '7. After Bollinger Guard (MR BBW / Ensemble %B)',
    gateApplied: 'BOLLINGER_GATE',
    blockedStagesRemovedHere: ['BOLLINGER_GATE'],
  },
  {
    stageKey: 'AFTER_ORDER_FLOW_GATE',
    stageLabel: '8. After Order-Flow Turn Guard (MR VWAP Reclaim / CVD Tilt)',
    gateApplied: 'ORDER_FLOW_GATE',
    blockedStagesRemovedHere: ['ORDER_FLOW_GATE'],
  },
  {
    stageKey: 'FINAL_EXECUTED',
    stageLabel: '9. Final Executed BUY (After Cooldown & Risk Caps)',
    gateApplied: 'COOLDOWN_GUARD / RISK_GATEWAY',
    blockedStagesRemovedHere: ['COOLDOWN_GUARD', 'RISK_GATEWAY'],
  },
];

function buildDecisionStageReplay(
  strategy: string,
  label: string,
  resolvedRows: ReadonlyArray<WfoShadowRow>
): ShadowSleeveStageReplay {
  const totalResolved = resolvedRows.length;
  let surviving = [...resolvedRows];
  const steps: ShadowDecisionStageReplayStep[] = [];
  let priorAvgPnl: number | null = null;

  for (let i = 0; i < PIPELINE_STAGE_SEQUENCE.length; i++) {
    const spec = PIPELINE_STAGE_SEQUENCE[i];
    const isFirst = i === 0;
    const isLast = i === PIPELINE_STAGE_SEQUENCE.length - 1;
    let eliminatedHere: WfoShadowRow[] = [];
    if (!isFirst) {
      if (isLast) {
        eliminatedHere = surviving.filter((r) => r.blockedStage !== 'NONE');
        surviving = surviving.filter((r) => r.blockedStage === 'NONE');
      } else {
        eliminatedHere = surviving.filter((r) =>
          spec.blockedStagesRemovedHere.includes(r.blockedStage)
        );
        surviving = surviving.filter(
          (r) => !spec.blockedStagesRemovedHere.includes(r.blockedStage)
        );
      }
    }

    const remStats = summarizeGroup(spec.stageKey, spec.stageLabel, surviving, totalResolved);
    const elimStats = summarizeGroup(
      `${spec.stageKey}-elim`,
      spec.gateApplied ?? 'None',
      eliminatedHere,
      totalResolved
    );
    const deltaAvgPnlVsPriorPct =
      priorAvgPnl !== null && remStats.avgNetPnlPct !== null
        ? Number((remStats.avgNetPnlPct - priorAvgPnl).toFixed(3))
        : null;
    priorAvgPnl = remStats.avgNetPnlPct;

    steps.push({
      stageKey: spec.stageKey,
      stageLabel: spec.stageLabel,
      gateApplied: spec.gateApplied,
      remainingCount: remStats.resolvedCount,
      remainingSharePct:
        totalResolved > 0 ? Number(((remStats.resolvedCount / totalResolved) * 100).toFixed(1)) : 0,
      eliminatedHereCount: elimStats.resolvedCount,
      eliminatedHereWrPct: elimStats.winRatePct,
      eliminatedHereAvgPnlPct: elimStats.avgNetPnlPct,
      winCount: remStats.winCount,
      winRatePct: remStats.winRatePct,
      avgNetPnlPct: remStats.avgNetPnlPct,
      sumNetPnlPct: remStats.sumNetPnlPct,
      deltaAvgPnlVsPriorPct,
      tpCount: remStats.tpCount,
      slCount: remStats.slCount,
      verticalCount: remStats.verticalCount,
      eodCount: remStats.eodCount,
    });
  }

  return {
    strategy,
    label,
    totalResolved,
    steps,
  };
}

const FEATURE_SPECS: Array<{ field: keyof WfoShadowRow; label: string }> = [
  { field: 'obsRangeImpactZ', label: 'ObsRangeImpactZ (Bar Range Impact)' },
  { field: 'breadthSupport', label: 'BreadthSupport (% Above EMA21)' },
  { field: 'netEvBps', label: 'NetEvBps (Expected Value)' },
  { field: 'metaPassProb', label: 'MetaPassProb (Meta-Labeler)' },
  { field: 'postCzarProb', label: 'PostCzarProb (Final Entry Prob)' },
  { field: 'preCzarProb', label: 'PreCzarProb (Base Model Prob)' },
  { field: 'rleZ', label: 'RLE_Z (Residual Leadership Z)' },
  { field: 'laa', label: 'LAA (Liquidity-Adj Acceleration)' },
  { field: 'cis', label: 'CIS (Cross-Sectional Impulse)' },
  { field: 'vtp', label: 'VTP (Volatility Tension Pressure)' },
  { field: 'czarFactor', label: 'CzarFactor (CF2 Strain)' },
  { field: 'czarYield', label: 'CzarYield (Continuous Y)' },
  { field: 'czarElasticEnergy', label: 'CzarElasticEnergy (Phase Energy E)' },
  { field: 'czarFracturePower', label: 'CzarFracturePower (Signed Power P)' },
  { field: 'czarLiquidityFriction', label: 'CzarLiquidityFriction (Ratio R)' },
  { field: 'czarTrendDelta', label: 'CzarTrendDelta (dT Curl)' },
  { field: 'czarVolZ', label: 'CzarVolZ (Clock Volume Z)' },
  { field: 'crPWin', label: 'CR_P_Win (Competing Risks Prob)' },
  { field: 'crNetEvBps', label: 'CR_NetEvBps (Competing Risks EV)' },
  { field: 'atrNorm', label: 'AtrNorm (Relative Volatility)' },
];

export function analyzeWfoShadowDataset(rows: ReadonlyArray<WfoShadowRow>): WfoShadowAnalysis {
  const resolved = rows.filter(
    (r) => r.status === 'RESOLVED' && r.virtualNetPnlPct !== null
  );
  const openCount = rows.length - resolved.length;
  const executed = resolved.filter((r) => r.blockedStage === 'NONE');

  const execStats = summarizeGroup('NONE', 'Executed BUY', executed, rows.length);
  const allStats = summarizeGroup('ALL', 'All Resolved', resolved, rows.length);

  const selectivityLiftWrPct =
    execStats.winRatePct !== null && allStats.winRatePct !== null
      ? Number((execStats.winRatePct - allStats.winRatePct).toFixed(1))
      : null;
  const selectivityLiftAvgPnlPct =
    execStats.avgNetPnlPct !== null && allStats.avgNetPnlPct !== null
      ? Number((execStats.avgNetPnlPct - allStats.avgNetPnlPct).toFixed(3))
      : null;

  const heldVals = resolved
    .map((r) => r.barsHeld)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const avgBarsHeld =
    heldVals.length > 0
      ? Number((heldVals.reduce((s, v) => s + v, 0) / heldVals.length).toFixed(2))
      : null;

  const byBlockedStage = groupByField(
    rows,
    (r) => r.blockedStage,
    STAGE_LABELS,
    STAGE_ORDER
  );
  const byCzarAdmission = groupByField(
    rows,
    (r) => r.admissionEffect,
    undefined,
    ['admitted-by-czar', 'rejected-by-czar-score', 'pass-unchanged', 'fail-unchanged']
  );
  const byQuantAdmission = groupByField(
    rows,
    (r) => r.quantAdmissionEffect,
    undefined,
    ['admitted-by-quant', 'rejected-by-quant', 'pass-unchanged', 'fail-unchanged']
  );
  const byStrategy = groupByField(rows, (r) => r.strategy);
  const byRegime = groupByField(rows, (r) => r.regime);
  const byElasticState = groupByField(rows, (r) => r.czarElasticState);
  const byLiquidityRegime = groupByField(
    rows,
    (r) => normalizeLiquidityRegime(r.czarLiquidityRegime),
    {
      absorption: 'Absorption (High Vol / Small Move)',
      'fragile-vacuum': 'Fragile Vacuum (Low Vol / Big Move)',
      participation: 'Participation (High Vol / Big Move)',
      neutral: 'Neutral',
      unclassified: 'Unclassified (Missing / Pre-2.1)',
    },
    ['absorption', 'fragile-vacuum', 'participation', 'neutral', 'unclassified']
  );
  const byExitReason = groupByField(
    resolved,
    (r) => r.exitReason,
    undefined,
    ['TP', 'SL', 'VERTICAL', 'EOD']
  );

  const byBarsHeldBucket = groupByField(
    resolved,
    (r) => {
      const b = r.barsHeld ?? 0;
      if (b <= 1) return '1 bar';
      if (b <= 4) return '2–4 bars';
      if (b <= 9) return '5–9 bars';
      return '10+ bars';
    },
    undefined,
    ['1 bar', '2–4 bars', '5–9 bars', '10+ bars']
  );

  const byClockSlot = groupByField(rows, (r) => r.openedTime).sort((a, b) =>
    a.key.localeCompare(b.key)
  );

  // Daily breakdown comparing All Candidates vs Executed vs EV_GATE
  const dayMap = new Map<string, WfoShadowRow[]>();
  for (const r of rows) {
    const list = dayMap.get(r.openedDate);
    if (list) list.push(r);
    else dayMap.set(r.openedDate, [r]);
  }
  const bySessionDate: ShadowDailyStats[] = Array.from(dayMap.keys())
    .sort()
    .map((date) => {
      const dayRows = dayMap.get(date) ?? [];
      const dayAll = summarizeGroup(date, date, dayRows, dayRows.length);
      const dayExec = summarizeGroup(
        `${date}-exec`,
        date,
        dayRows.filter((r) => r.blockedStage === 'NONE'),
        dayRows.length
      );
      const dayEv = summarizeGroup(
        `${date}-ev`,
        date,
        dayRows.filter((r) => r.blockedStage === 'EV_GATE'),
        dayRows.length
      );
      return {
        date,
        allCount: dayAll.totalCount,
        allResolved: dayAll.resolvedCount,
        allWinRatePct: dayAll.winRatePct,
        allAvgNetPnlPct: dayAll.avgNetPnlPct,
        executedCount: dayExec.resolvedCount,
        executedWinCount: dayExec.winCount,
        executedWinRatePct: dayExec.winRatePct,
        executedAvgNetPnlPct: dayExec.avgNetPnlPct,
        executedSumNetPnlPct: dayExec.sumNetPnlPct,
        evGateCount: dayEv.resolvedCount,
        evGateWinRatePct: dayEv.winRatePct,
        evGateSumNetPnlPct: dayEv.sumNetPnlPct,
      };
    });

  const symbolSlices = groupByField(resolved, (r) => r.symbol).filter(
    (s) => s.resolvedCount >= 5
  );
  const topSymbolsByPnl = [...symbolSlices]
    .sort((a, b) => (b.avgNetPnlPct ?? -999) - (a.avgNetPnlPct ?? -999))
    .slice(0, 8);
  const bottomSymbolsByPnl = [...symbolSlices]
    .sort((a, b) => (a.avgNetPnlPct ?? 999) - (b.avgNetPnlPct ?? 999))
    .slice(0, 8);

  // Feature separation (Wins vs Losses + Top/Bottom Quartile hit rate)
  const featureSeparation: ShadowFeatureSeparationRow[] = [];
  for (const spec of FEATURE_SPECS) {
    const pairs: Array<{ val: number; win: boolean; pnl: number }> = [];
    for (const r of resolved) {
      const raw = r[spec.field];
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        pairs.push({
          val: raw,
          win: isResolvedWin(r),
          pnl: r.virtualNetPnlPct ?? 0,
        });
      }
    }
    if (pairs.length < 20) continue;

    let winSum = 0;
    let winCount = 0;
    let lossSum = 0;
    let lossCount = 0;
    for (const p of pairs) {
      if (p.win) {
        winSum += p.val;
        winCount += 1;
      } else {
        lossSum += p.val;
        lossCount += 1;
      }
    }
    const meanWin = winCount > 0 ? winSum / winCount : 0;
    const meanLoss = lossCount > 0 ? lossSum / lossCount : 0;
    const deltaWinMinusLoss = meanWin - meanLoss;

    const sorted = [...pairs].sort((a, b) => a.val - b.val);
    const qSize = Math.max(5, Math.floor(sorted.length * 0.25));
    const bot = sorted.slice(0, qSize);
    const top = sorted.slice(sorted.length - qSize);

    const botWr = (bot.filter((x) => x.win).length / bot.length) * 100;
    const botAvg = bot.reduce((s, x) => s + x.pnl, 0) / bot.length;
    const topWr = (top.filter((x) => x.win).length / top.length) * 100;
    const topAvg = top.reduce((s, x) => s + x.pnl, 0) / top.length;
    const spreadWr = topWr - botWr;

    const signalDirection: ShadowFeatureSeparationRow['signalDirection'] =
      Math.abs(spreadWr) < 1.5 && Math.abs(deltaWinMinusLoss) < 0.01
        ? 'Flat'
        : spreadWr >= 0
          ? 'Aligned'
          : 'Inverted';

    featureSeparation.push({
      field: spec.field,
      label: spec.label,
      sampleCount: pairs.length,
      meanWin: Number(meanWin.toFixed(3)),
      meanLoss: Number(meanLoss.toFixed(3)),
      deltaWinMinusLoss: Number(deltaWinMinusLoss.toFixed(3)),
      bottomQuartileWinRatePct: Number(botWr.toFixed(1)),
      bottomQuartileAvgPnlPct: Number(botAvg.toFixed(3)),
      topQuartileWinRatePct: Number(topWr.toFixed(1)),
      topQuartileAvgPnlPct: Number(topAvg.toFixed(3)),
      quartileSpreadWrPct: Number(spreadWr.toFixed(1)),
      signalDirection,
    });
  }

  // Deterministic forensic findings extracted directly from dataset statistics
  const findings: ShadowForensicFinding[] = [];
  if (
    execStats.resolvedCount > 0 &&
    execStats.winRatePct !== null &&
    allStats.winRatePct !== null &&
    selectivityLiftWrPct !== null &&
    selectivityLiftWrPct < -3
  ) {
    findings.push({
      id: 'adverse-gate-selectivity',
      severity: 'critical',
      title: 'Active Gate Funnel Exhibits Adverse Selection vs. Unfiltered Baseline',
      metricSummary: `Executed (${execStats.resolvedCount}): ${execStats.winRatePct.toFixed(1)}% WR (${execStats.avgNetPnlPct?.toFixed(3)}%) vs All (${allStats.resolvedCount}): ${allStats.winRatePct.toFixed(1)}% WR (${allStats.avgNetPnlPct?.toFixed(3)}%)`,
      detail: `Candidates clearing all active gates underperformed the unfiltered candidate pool by ${Math.abs(selectivityLiftWrPct).toFixed(1)} WR pts. Inspect EV_GATE and morning session clustering below.`,
    });
  }

  const evGateSlice = byBlockedStage.find((s) => s.key === 'EV_GATE');
  if (
    evGateSlice &&
    evGateSlice.resolvedCount >= 10 &&
    evGateSlice.winRatePct !== null &&
    execStats.winRatePct !== null &&
    evGateSlice.winRatePct > execStats.winRatePct + 5
  ) {
    findings.push({
      id: 'ev-gate-inversion',
      severity: 'critical',
      title: 'EV_GATE Blocked Higher-Expectancy Candidates Than Executed Trades',
      metricSummary: `EV_GATE (${evGateSlice.resolvedCount}): ${evGateSlice.winRatePct.toFixed(1)}% WR (${evGateSlice.avgNetPnlPct?.toFixed(3)}%) vs NONE (${execStats.resolvedCount}): ${execStats.winRatePct.toFixed(1)}% WR`,
      detail:
        'Session-horizon decay shrinks rewardBps while keeping riskBps fixed at stopLossPct, rejecting higher-WR afternoon setups and concentrating executions in early-session volatility.',
    });
  }

  const czarAdmitted = byCzarAdmission.find((s) => s.key === 'admitted-by-czar');
  const quantAdmitted = byQuantAdmission.find((s) => s.key === 'admitted-by-quant');
  if (
    czarAdmitted &&
    czarAdmitted.resolvedCount >= 10 &&
    (czarAdmitted.avgNetPnlPct ?? 0) > 0
  ) {
    findings.push({
      id: 'czar-quant-admission-edge',
      severity: 'positive',
      title: 'Czar & Quant Score Admissions Outperformed Base Unchanged Passes',
      metricSummary: `admitted-by-czar (${czarAdmitted.resolvedCount}): ${czarAdmitted.winRatePct?.toFixed(1)}% WR, +${czarAdmitted.avgNetPnlPct?.toFixed(3)}%${
        quantAdmitted && quantAdmitted.resolvedCount >= 10
          ? ` · admitted-by-quant (${quantAdmitted.resolvedCount}): ${quantAdmitted.winRatePct?.toFixed(1)}% WR, ${(quantAdmitted.avgNetPnlPct ?? 0) >= 0 ? '+' : ''}${quantAdmitted.avgNetPnlPct?.toFixed(3)}%`
          : ''
      }`,
      detail:
        'Marginal candidates lifted over the threshold by Czar 2.1 or cross-sectional Quant signals delivered positive virtual net expectancy.',
    });
  }

  const impactSep = featureSeparation.find((f) => f.field === 'obsRangeImpactZ');
  if (impactSep && impactSep.quartileSpreadWrPct !== null && impactSep.quartileSpreadWrPct <= -5) {
    findings.push({
      id: 'range-impact-toxicity',
      severity: 'warning',
      title: 'High Bar Range Impact (ObsRangeImpactZ) Predicts Immediate Stop-Outs',
      metricSummary: `Bottom Q25 WR ${impactSep.bottomQuartileWinRatePct?.toFixed(1)}% (${impactSep.bottomQuartileAvgPnlPct?.toFixed(3)}%) vs Top Q25 WR ${impactSep.topQuartileWinRatePct?.toFixed(1)}% (${impactSep.topQuartileAvgPnlPct?.toFixed(3)}%)`,
      detail:
        'Wide intrabar range expansion relative to trailing volume produces adverse fill selection and rapid stop-loss hits.',
    });
  }

  const totalSlCount = resolved.reduce((s, r) => s + (r.exitReason === 'SL' ? 1 : 0), 0);
  const overallSlRatePct = resolved.length > 0 ? (totalSlCount / resolved.length) * 100 : 0;
  const qualifiedRegimes = byRegime
    .filter((r) => r.resolvedCount >= 10 && r.avgNetPnlPct !== null)
    .sort((a, b) => (b.avgNetPnlPct ?? -Infinity) - (a.avgNetPnlPct ?? -Infinity));
  const topRegime = qualifiedRegimes[0];
  if (topRegime && (topRegime.avgNetPnlPct ?? 0) > 0.05) {
    const slRateOf = (r: ShadowSliceStats) =>
      r.resolvedCount > 0 ? (r.slCount / r.resolvedCount) * 100 : 0;
    const fmtRegime = (r: ShadowSliceStats) => {
      const avg = r.avgNetPnlPct ?? 0;
      return `${r.label} (${r.resolvedCount}): ${r.winRatePct?.toFixed(1) ?? '—'}% WR, ${avg >= 0 ? '+' : ''}${avg.toFixed(3)}%, ${r.slCount} SL (${slRateOf(r).toFixed(1)}%)`;
    };
    const trendingRows = resolved.filter(
      (r) => r.regime === 'Trend Up' || r.regime === 'Trend Down'
    );
    const rangeRows = resolved.filter(
      (r) => r.regime === 'Mean Reverting' || r.regime === 'Consolidation'
    );
    const meanNet = (arr: ReadonlyArray<WfoShadowRow>) =>
      arr.length > 0
        ? arr.reduce((s, r) => s + (r.virtualNetPnlPct ?? 0), 0) / arr.length
        : null;
    const trendMean = meanNet(trendingRows);
    const rangeMean = meanNet(rangeRows);
    const compareText =
      trendMean !== null && rangeMean !== null
        ? `Trending (${trendingRows.length}): ${trendMean >= 0 ? '+' : ''}${trendMean.toFixed(3)}% avg vs non-trending (${rangeRows.length}): ${rangeMean >= 0 ? '+' : ''}${rangeMean.toFixed(3)}% avg.`
        : '';
    const highSlRegimes = qualifiedRegimes.filter(
      (r) => r.slCount >= 5 && slRateOf(r) >= overallSlRatePct + 5
    );
    const slText =
      highSlRegimes.length > 0
        ? `Elevated SL rate in ${highSlRegimes.map((r) => `${r.label} (${r.slCount}/${r.resolvedCount}, ${slRateOf(r).toFixed(1)}%)`).join(', ')} vs ${overallSlRatePct.toFixed(1)}% overall.`
        : `Stop-losses are low across the resolved sample (${totalSlCount}/${resolved.length}, ${overallSlRatePct.toFixed(1)}%).`;
    findings.push({
      id: 'regime-edge',
      severity: 'positive',
      title: `${topRegime.label} Leads Regime Expectancy`,
      metricSummary: qualifiedRegimes.slice(0, 3).map(fmtRegime).join(' · '),
      detail: [compareText, slText].filter(Boolean).join(' '),
    });
  }

  const strategyKeys = byStrategy.map((s) => s.key);
  const byStrategyAndStage: ShadowSleeveGateBreakdown[] = strategyKeys.map((stratKey) => {
    const stratRows = rows.filter((r) => r.strategy === stratKey);
    const stratResolved = stratRows.filter(
      (r) => r.status === 'RESOLVED' && r.virtualNetPnlPct !== null
    );
    const stratExec = summarizeGroup(
      `${stratKey}:NONE`,
      'Executed (BUY)',
      stratResolved.filter((r) => r.blockedStage === 'NONE'),
      stratResolved.length
    );
    const stratRej = summarizeGroup(
      `${stratKey}:HOLD`,
      'Rejected (All HOLD)',
      stratResolved.filter((r) => r.blockedStage !== 'NONE'),
      stratResolved.length
    );
    const selectivityDeltaWrPct =
      stratExec.winRatePct !== null && stratRej.winRatePct !== null
        ? Number((stratExec.winRatePct - stratRej.winRatePct).toFixed(1))
        : null;
    const selectivityDeltaAvgPnlPct =
      stratExec.avgNetPnlPct !== null && stratRej.avgNetPnlPct !== null
        ? Number((stratExec.avgNetPnlPct - stratRej.avgNetPnlPct).toFixed(3))
        : null;
    return {
      strategy: stratKey,
      totalCount: stratRows.length,
      resolvedCount: stratResolved.length,
      executed: stratExec,
      rejected: stratRej,
      selectivityDeltaWrPct,
      selectivityDeltaAvgPnlPct,
      byBlockedStage: groupByField(stratRows, (r) => r.blockedStage, STAGE_LABELS, STAGE_ORDER),
    };
  });

  const decisionStageReplayByStrategy: ShadowSleeveStageReplay[] = [
    buildDecisionStageReplay('ALL', 'All Sleeves Combined', resolved),
    ...strategyKeys.map((stratKey) =>
      buildDecisionStageReplay(
        stratKey,
        stratKey,
        resolved.filter((r) => r.strategy === stratKey)
      )
    ),
  ];

  const divergentSleeves = byStrategyAndStage.filter(
    (s) =>
      s.executed.resolvedCount >= 3 &&
      s.rejected.resolvedCount >= 3 &&
      s.selectivityDeltaWrPct !== null &&
      Math.abs(s.selectivityDeltaWrPct) >= 12
  );
  if (divergentSleeves.length > 0) {
    const summaryParts = divergentSleeves.map(
      (s) =>
        `${s.strategy}: BUY ${s.executed.winRatePct?.toFixed(1)}% (${s.executed.resolvedCount}) vs HOLD ${s.rejected.winRatePct?.toFixed(1)}% (${s.rejected.resolvedCount})`
    );
    const hasInversion = divergentSleeves.some((s) => (s.selectivityDeltaWrPct ?? 0) < 0);
    findings.push({
      id: 'sleeve-conditioned-gate-divergence',
      severity: hasInversion ? 'warning' : 'positive',
      title: hasInversion
        ? 'Sleeve-Conditioned Gate Divergence: Shared Filters Invert Certain Sleeves'
        : 'Sleeve-Conditioned Gate Divergence Across Strategies',
      metricSummary: summaryParts.join(' · '),
      detail:
        'Shared gates affect momentum, ensemble, and mean-reversion candidates asymmetrically. Audit the sleeve-conditioned Decision-Stage Replay table before adjusting thresholds.',
    });
  }

  return {
    totalRows: rows.length,
    resolvedCount: resolved.length,
    openCount,
    executedCount: execStats.resolvedCount,
    executedWinCount: execStats.winCount,
    executedWinRatePct: execStats.winRatePct,
    executedAvgNetPnlPct: execStats.avgNetPnlPct,
    executedSumNetPnlPct: execStats.sumNetPnlPct,
    allResolvedWinRatePct: allStats.winRatePct,
    allResolvedAvgNetPnlPct: allStats.avgNetPnlPct,
    selectivityLiftWrPct,
    selectivityLiftAvgPnlPct,
    avgBarsHeld,
    byBlockedStage,
    byCzarAdmission,
    byQuantAdmission,
    byStrategy,
    byStrategyAndStage,
    decisionStageReplayByStrategy,
    byRegime,
    byElasticState,
    byLiquidityRegime,
    byExitReason,
    byBarsHeldBucket,
    byClockSlot,
    bySessionDate,
    topSymbolsByPnl,
    bottomSymbolsByPnl,
    featureSeparation,
    findings,
  };
}

export function replayShadowFilters(
  rows: ReadonlyArray<WfoShadowRow>,
  filters: ShadowReplayFilters
): ShadowReplayOutcome {
  const resolved = rows.filter(
    (r) => r.status === 'RESOLVED' && r.virtualNetPnlPct !== null
  );
  const baselineExec = resolved.filter((r) => r.blockedStage === 'NONE');
  const baselineStats = summarizeGroup('BASE', 'Baseline', baselineExec, resolved.length);

  const matched = resolved.filter((r) => {
    if (filters.scopeMode === 'EXECUTED_ONLY' && r.blockedStage !== 'NONE') return false;
    if (
      filters.scopeMode === 'PASSED_META_OR_EV' &&
      r.blockedStage !== 'NONE' &&
      r.blockedStage !== 'EV_GATE'
    ) {
      return false;
    }
    if (filters.strategy !== 'ALL' && r.strategy !== filters.strategy) return false;
    if (filters.regime !== 'ALL' && r.regime !== filters.regime) return false;
    if (filters.blockedStage !== 'ALL' && r.blockedStage !== filters.blockedStage) return false;
    if (
      filters.excludeMorningWindow &&
      (r.openedTime === '09:30' ||
        r.openedTime === '09:45' ||
        r.openedTime === '10:00' ||
        r.openedTime === '10:15')
    ) {
      return false;
    }
    if (
      filters.maxObsRangeImpactZ !== null &&
      (r.obsRangeImpactZ === null || r.obsRangeImpactZ > filters.maxObsRangeImpactZ)
    ) {
      return false;
    }
    if (
      filters.minBreadthSupport !== null &&
      (r.breadthSupport === null || r.breadthSupport < filters.minBreadthSupport)
    ) {
      return false;
    }
    if (
      filters.minMetaPassProb !== null &&
      (r.metaPassProb === null || r.metaPassProb < filters.minMetaPassProb)
    ) {
      return false;
    }
    if (filters.rleZBand === 'POSITIVE' && (r.rleZ === null || r.rleZ <= 0.5)) return false;
    if (
      filters.rleZBand === 'NEUTRAL' &&
      (r.rleZ === null || r.rleZ < -0.5 || r.rleZ > 0.5)
    ) {
      return false;
    }
    if (filters.rleZBand === 'NEGATIVE' && (r.rleZ === null || r.rleZ >= -0.5)) return false;
    return true;
  });

  const stats = summarizeGroup('REPLAY', 'Filtered', matched, resolved.length);
  const deltaWinRatePct =
    stats.winRatePct !== null && baselineStats.winRatePct !== null
      ? Number((stats.winRatePct - baselineStats.winRatePct).toFixed(1))
      : null;
  const deltaAvgPnlPct =
    stats.avgNetPnlPct !== null && baselineStats.avgNetPnlPct !== null
      ? Number((stats.avgNetPnlPct - baselineStats.avgNetPnlPct).toFixed(3))
      : null;

  return {
    matchedCount: stats.resolvedCount,
    winCount: stats.winCount,
    winRatePct: stats.winRatePct,
    avgNetPnlPct: stats.avgNetPnlPct,
    sumNetPnlPct: stats.sumNetPnlPct,
    tpCount: stats.tpCount,
    slCount: stats.slCount,
    verticalCount: stats.verticalCount,
    eodCount: stats.eodCount,
    baselineExecutedCount: baselineStats.resolvedCount,
    baselineExecutedWinRatePct: baselineStats.winRatePct,
    baselineExecutedAvgPnlPct: baselineStats.avgNetPnlPct,
    deltaWinRatePct,
    deltaAvgPnlPct,
  };
}
