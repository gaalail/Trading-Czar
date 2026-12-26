import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ClipboardCopy, Download, FileJson, FileText, RotateCcw, Search, Upload } from 'lucide-react';
import { buildCompetingRisksShadowCsv } from '../engine/intelligence/competingRisks';
import {
  buildNormalizedShadowCsv,
  buildShadowMarkdownBrief,
  buildShadowProjectsOverview,
  buildUnifiedShadowBundleJson,
  computeCompetingRisksForensics,
  computeMetaCalibrationSplit,
  computeViscousElasticForensics,
  type ShadowSleeveSnapshot,
} from '../engine/intelligence/shadowBundle';
import {
  analyzeWfoShadowDataset,
  buildShadowDatasetFromAttributionRecords,
  DEFAULT_SHADOW_REPLAY_FILTERS,
  parseWfoShadowCsv,
  replayShadowFilters,
  type ShadowReplayFilters,
  type ShadowSliceStats,
  type WfoShadowDataset,
  type WfoShadowRow,
} from '../engine/intelligence/shadowCsvAnalyzer';
import type { SpectralControlSummary } from '../engine/types';
import { downloadTextFile } from '../lib/download';
import { ShadowLabsPanel } from './ShadowLabsPanel';
import { SpectralPriorityShadowSection } from './SpectralPriorityShadowSection';
import { Button } from './ui/Button';
import { SegmentedControl } from './ui/SegmentedControl';
import { Surface, SurfaceDescription, SurfaceHeader, SurfaceTitle } from './ui/Surface';

export const ATTACHED_SHADOW_CSV_URL =
  '/assets/aistudio/trading-czar-wfo-shadow-all_d0e06e57.csv';
export const ATTACHED_SHADOW_CSV_NAME = 'trading-czar-wfo-shadow-all.csv';

const BUNDLED_SHADOW_SAMPLES = [
  {
    id: 'live-12-21',
    label: 'LIVE_12_21',
    fileName: 'trading-czar-shadow-unified-live-2026-12-22.csv (Session Archive)',
    url: '/assets/aistudio/trading-czar-shadow-unified-live-2026-12-22_114352f2.csv',
  },
  {
    id: 'wfo-oos',
    label: 'WFO_OOS',
    fileName: 'trading-czar-wfo-shadow-oos.csv (Historical Sample)',
    url: '/assets/aistudio/trading-czar-wfo-shadow-oos_c8a36921.csv',
  },
  {
    id: 'wfo-all',
    label: 'WFO_ALL',
    fileName: `${ATTACHED_SHADOW_CSV_NAME} (Sample)`,
    url: ATTACHED_SHADOW_CSV_URL,
  },
  {
    id: 'gate-12-17',
    label: '12-17 Gate Attribution',
    fileName: 'trading-czar-gate-attribution-12-17.csv (Historical Archive)',
    url: '/assets/aistudio/trading-czar-gate-attribution_a24c4dd2.csv',
  },
] as const;

type BundledSampleId = (typeof BUNDLED_SHADOW_SAMPLES)[number]['id'];

type AnalyzerSubTab = 'projects' | 'funnel' | 'features' | 'replay' | 'explorer';
type DataSourceMode = 'live' | 'upload' | 'sample';
type ExplorerSortKey =
  | 'rowNumber'
  | 'virtualNetPnlPct'
  | 'postCzarProb'
  | 'metaPassProb'
  | 'netEvBps'
  | 'obsRangeImpactZ'
  | 'czarFracturePower'
  | 'crPWin'
  | 'barsHeld';

interface ShadowCsvAnalyzerProps {
  externalDataset?: WfoShadowDataset | null;
  onDatasetLoaded?: (dataset: WfoShadowDataset) => void;
  liveSleeves?: ReadonlyArray<ShadowSleeveSnapshot>;
  spectralControl?: SpectralControlSummary | null;
  feedMode?: 'simulated' | 'alpaca';
  onStepDesk?: () => void;
  onOpenBacktest?: () => void;
}

function fmtSigned(val: number | null, digits = 3, suffix = '%'): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${val >= 0 ? '+' : ''}${val.toFixed(digits)}${suffix}`;
}

function fmtPct(val: number | null, digits = 1): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${val.toFixed(digits)}%`;
}

function SliceTable({
  title,
  subtitle,
  rows,
  firstColumnLabel,
}: {
  title: string;
  subtitle?: string;
  rows: ShadowSliceStats[];
  firstColumnLabel: string;
}) {
  return (
    <div>
      <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
        {subtitle && (
          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {subtitle}
          </span>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <th scope="col" className="py-2 px-4">
                {firstColumnLabel}
              </th>
              <th scope="col" className="py-2 px-4 text-right">
                N
              </th>
              <th scope="col" className="py-2 px-4 text-right">
                Share
              </th>
              <th scope="col" className="py-2 px-4 text-right">
                Win Rate
              </th>
              <th scope="col" className="py-2 px-4 text-right">
                Avg Net %
              </th>
              <th scope="col" className="py-2 px-4 text-right">
                Sum Net %
              </th>
              <th scope="col" className="py-2 px-4 text-right">
                TP / SL / VERT / EOD
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
            {rows.map((r) => (
              <tr
                key={r.key}
                className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
              >
                <td className="py-1.5 px-4 font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                  {r.label}
                </td>
                <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {r.resolvedCount.toLocaleString()}
                </td>
                <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {r.sharePct.toFixed(1)}%
                </td>
                <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {fmtPct(r.winRatePct)}
                </td>
                <td
                  className={`py-1.5 px-4 text-right font-mono font-semibold tabular-nums ${
                    (r.avgNetPnlPct ?? 0) >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {fmtSigned(r.avgNetPnlPct, 3, '%')}
                </td>
                <td
                  className={`py-1.5 px-4 text-right font-mono tabular-nums ${
                    r.sumNetPnlPct >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {fmtSigned(r.sumNetPnlPct, 2, '%')}
                </td>
                <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {r.tpCount} / {r.slCount} / {r.verticalCount} / {r.eodCount}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export const ShadowCsvAnalyzer: React.FC<ShadowCsvAnalyzerProps> = ({
  externalDataset,
  onDatasetLoaded,
  liveSleeves,
  spectralControl,
  feedMode = 'simulated',
  onStepDesk,
  onOpenBacktest,
}) => {
  const liveAttributionRecords = useMemo(
    () => (liveSleeves ? liveSleeves.flatMap((s) => s.attributionLog) : []),
    [liveSleeves]
  );
  const liveDataset = useMemo(
    () =>
      liveAttributionRecords.length > 0
        ? buildShadowDatasetFromAttributionRecords(
            liveAttributionRecords,
            feedMode === 'alpaca' ? 'Live Alpaca Desk (In-Memory)' : 'Simulated Desk (In-Memory)'
          )
        : null,
    [liveAttributionRecords, feedMode]
  );

  const [sourceMode, setSourceMode] = useState<DataSourceMode>(() => {
    if (externalDataset) return 'upload';
    if (liveDataset) return 'live';
    return 'sample';
  });
  const [uploadedDataset, setUploadedDataset] = useState<WfoShadowDataset | null>(
    externalDataset ?? null
  );
  const [sampleDataset, setSampleDataset] = useState<WfoShadowDataset | null>(null);
  const [activeSampleId, setActiveSampleId] = useState<BundledSampleId>('live-12-21');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedBrief, setCopiedBrief] = useState(false);
  const [subTab, setSubTab] = useState<AnalyzerSubTab>('projects');
  const [replayStageSleeve, setReplayStageSleeve] = useState<string>('ALL');
  const [replayFilters, setReplayFilters] = useState<ShadowReplayFilters>(
    DEFAULT_SHADOW_REPLAY_FILTERS
  );

  // Explorer state
  const [explorerQuery, setExplorerQuery] = useState('');
  const [explorerStage, setExplorerStage] = useState('ALL');
  const [explorerStrategy, setExplorerStrategy] = useState('ALL');
  const [explorerOutcome, setExplorerOutcome] = useState<'ALL' | 'WIN' | 'LOSS'>('ALL');
  const [explorerSortBy, setExplorerSortBy] = useState<ExplorerSortKey>('rowNumber');
  const [explorerSortDir, setExplorerSortDir] = useState<'asc' | 'desc'>('asc');
  const [explorerPage, setExplorerPage] = useState(0);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (externalDataset) {
      setUploadedDataset(externalDataset);
      setSourceMode('upload');
      setError(null);
    }
  }, [externalDataset]);

  const loadBundledCsv = async (
    sampleId: BundledSampleId = activeSampleId,
    switchToSample = true
  ) => {
    const spec =
      BUNDLED_SHADOW_SAMPLES.find((s) => s.id === sampleId) ?? BUNDLED_SHADOW_SAMPLES[0];
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch(spec.url);
      if (!resp.ok) {
        throw new Error(`Unable to fetch ${spec.label} (${resp.status}).`);
      }
      const text = await resp.text();
      const parsed = parseWfoShadowCsv(text, spec.fileName);
      setActiveSampleId(spec.id);
      setSampleDataset(parsed);
      setExplorerPage(0);
      if (switchToSample) setSourceMode('sample');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load sample Shadow CSV.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (sourceMode === 'sample' && !sampleDataset && !externalDataset && !liveDataset) {
      void loadBundledCsv('live-12-21', true);
    }
    // Load bundled sample only when neither live records nor an uploaded CSV are active
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dataset: WfoShadowDataset | null =
    sourceMode === 'live'
      ? liveDataset
      : sourceMode === 'upload'
        ? uploadedDataset
        : sampleDataset;

  const activeSampleSpec =
    BUNDLED_SHADOW_SAMPLES.find((s) => s.id === activeSampleId) ?? BUNDLED_SHADOW_SAMPLES[0];

  const sourceLabel =
    sourceMode === 'live'
      ? feedMode === 'alpaca'
        ? 'Live Alpaca Desk (In-Memory)'
        : 'Simulated Desk (In-Memory)'
      : sourceMode === 'upload'
        ? uploadedDataset?.fileName ?? 'Uploaded CSV'
        : activeSampleSpec.fileName;

  const handleSelectSource = (mode: DataSourceMode) => {
    setSourceMode(mode);
    setError(null);
    setExplorerPage(0);
    if (mode === 'sample' && !sampleDataset) {
      void loadBundledCsv(activeSampleId, true);
    } else if (mode === 'upload' && !uploadedDataset) {
      fileInputRef.current?.click();
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      const text = await file.text();
      const parsed = parseWfoShadowCsv(text, file.name);
      setUploadedDataset(parsed);
      setSourceMode('upload');
      setExplorerPage(0);
      onDatasetLoaded?.(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse Shadow CSV file.');
    } finally {
      setLoading(false);
      e.target.value = '';
    }
  };

  const analysis = useMemo(
    () => (dataset ? analyzeWfoShadowDataset(dataset.rows) : null),
    [dataset]
  );

  const shadowProjects = useMemo(
    () =>
      dataset && analysis
        ? buildShadowProjectsOverview(dataset.rows, analysis, liveSleeves)
        : [],
    [dataset, analysis, liveSleeves]
  );

  const crForensics = useMemo(
    () => (dataset ? computeCompetingRisksForensics(dataset.rows) : null),
    [dataset]
  );

  const veForensics = useMemo(
    () => (dataset ? computeViscousElasticForensics(dataset.rows) : null),
    [dataset]
  );

  const metaSplit = useMemo(
    () => (dataset ? computeMetaCalibrationSplit(dataset.rows) : []),
    [dataset]
  );

  const selectedStageReplay = useMemo(() => {
    if (!analysis) return null;
    return (
      analysis.decisionStageReplayByStrategy.find((r) => r.strategy === replayStageSleeve) ??
      analysis.decisionStageReplayByStrategy[0] ??
      null
    );
  }, [analysis, replayStageSleeve]);

  const replayOutcome = useMemo(
    () => (dataset ? replayShadowFilters(dataset.rows, replayFilters) : null),
    [dataset, replayFilters]
  );

  const filteredExplorerRows = useMemo(() => {
    if (!dataset) return [];
    const q = explorerQuery.trim().toLowerCase();
    const list = dataset.rows.filter((r) => {
      if (explorerStage !== 'ALL' && r.blockedStage !== explorerStage) return false;
      if (explorerStrategy !== 'ALL' && r.strategy !== explorerStrategy) return false;
      if (explorerOutcome === 'WIN' && r.outcomeLabel !== 1) return false;
      if (explorerOutcome === 'LOSS' && r.outcomeLabel !== 0) return false;
      if (q) {
        const hay = `${r.symbol} ${r.strategy} ${r.blockedStage} ${r.regime} ${r.czarElasticState} ${r.czarLiquidityRegime} ${r.crTruncationMode} ${r.exitReason} ${r.openedAt}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      const getVal = (row: WfoShadowRow): number => {
        const raw = row[explorerSortBy];
        return typeof raw === 'number' && Number.isFinite(raw) ? raw : -999999;
      };
      const diff = getVal(a) - getVal(b);
      return explorerSortDir === 'asc' ? diff : -diff;
    });
    return list;
  }, [
    dataset,
    explorerQuery,
    explorerStage,
    explorerStrategy,
    explorerOutcome,
    explorerSortBy,
    explorerSortDir,
  ]);

  const PAGE_SIZE = 50;
  const totalPages = Math.max(1, Math.ceil(filteredExplorerRows.length / PAGE_SIZE));
  const safePage = Math.min(explorerPage, totalPages - 1);
  const pageRows = filteredExplorerRows.slice(
    safePage * PAGE_SIZE,
    (safePage + 1) * PAGE_SIZE
  );

  const handleExportFilteredRows = () => {
    if (filteredExplorerRows.length === 0) return;
    downloadTextFile(
      `shadow-filtered-${filteredExplorerRows.length}.csv`,
      buildNormalizedShadowCsv(filteredExplorerRows),
      'text/csv;charset=utf-8;'
    );
  };

  const exportStamp = () => new Date().toISOString().slice(0, 10);

  const handleCopyBrief = async () => {
    if (!dataset || !analysis) return;
    const md = buildShadowMarkdownBrief({
      sourceLabel,
      dataset,
      analysis,
      sleeveSnapshots: liveSleeves,
    });
    try {
      await navigator.clipboard.writeText(md);
      setCopiedBrief(true);
      window.setTimeout(() => setCopiedBrief(false), 2000);
    } catch {
      downloadTextFile(`trading-czar-shadow-brief-${exportStamp()}.md`, md, 'text/markdown;charset=utf-8;');
    }
  };

  const handleExportBriefMd = () => {
    if (!dataset || !analysis) return;
    const md = buildShadowMarkdownBrief({
      sourceLabel,
      dataset,
      analysis,
      sleeveSnapshots: liveSleeves,
    });
    downloadTextFile(`trading-czar-shadow-brief-${exportStamp()}.md`, md, 'text/markdown;charset=utf-8;');
  };

  const handleExportBundleJson = () => {
    if (!dataset || !analysis) return;
    const json = buildUnifiedShadowBundleJson({
      sourceLabel,
      dataset,
      analysis,
      sleeveSnapshots: liveSleeves,
    });
    downloadTextFile(
      `trading-czar-shadow-bundle-${sourceMode}-${exportStamp()}.json`,
      json,
      'application/json;charset=utf-8;'
    );
  };

  const handleExportUnifiedCsv = () => {
    if (!dataset) return;
    downloadTextFile(
      `trading-czar-shadow-unified-${sourceMode}-${exportStamp()}.csv`,
      buildNormalizedShadowCsv(dataset.rows),
      'text/csv;charset=utf-8;'
    );
  };

  const handleExportCompetingRisksCsv = () => {
    const crRecords = liveAttributionRecords.filter((rec) => Boolean(rec.competingRisksShadow));
    if (crRecords.length === 0) return;
    downloadTextFile(
      `trading-czar-competing-risks-shadow-${exportStamp()}.csv`,
      buildCompetingRisksShadowCsv(crRecords),
      'text/csv;charset=utf-8;'
    );
  };

  const liveCrCount = liveAttributionRecords.filter((rec) => Boolean(rec.competingRisksShadow)).length;

  return (
    <div className="space-y-6">
      {spectralControl && (spectralControl.ledoitWolfShadow || spectralControl.cfDecomposition) && (
        <Surface>
          <SpectralPriorityShadowSection spectralControl={spectralControl} />
        </Surface>
      )}
      <Surface>
        <SurfaceHeader className="flex-col items-stretch gap-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <SurfaceTitle className="text-base">
                Shadow Projects &amp; Forensics Hub
              </SurfaceTitle>
              <SurfaceDescription className="font-mono tabular-nums">
                {dataset
                  ? `${sourceLabel} · ${dataset.totalRows.toLocaleString()} candidates · ${dataset.resolvedRows.toLocaleString()} resolved · ${dataset.symbols.length} symbols · ${dataset.dateRangeLabel}`
                  : 'Inspect live in-memory shadow projects directly or upload any WFO Shadow / Gate Attribution CSV.'}
              </SurfaceDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl<DataSourceMode>
                ariaLabel="Shadow data source"
                value={sourceMode}
                onChange={handleSelectSource}
                options={[
                  {
                    value: 'live',
                    label: liveDataset ? `Live Desk (${liveDataset.totalRows})` : 'Live Desk (0)',
                  },
                  {
                    value: 'upload',
                    label: uploadedDataset ? `CSV (${uploadedDataset.totalRows})` : 'Upload CSV',
                  },
                  { value: 'sample', label: 'Archive / Sample' },
                ]}
              />

              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                aria-label="Upload WFO Shadow or Gate Attribution CSV file"
                onChange={handleFileUpload}
                className="hidden"
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={loading}
              >
                <Upload className="w-3.5 h-3.5" />
                Upload CSV
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800/70">
            <SegmentedControl<AnalyzerSubTab>
              ariaLabel="Shadow forensics section"
              value={subTab}
              onChange={setSubTab}
              options={[
                { value: 'projects', label: 'Shadow Projects' },
                { value: 'funnel', label: 'Gate Funnel' },
                { value: 'features', label: 'Features & Session' },
                { value: 'replay', label: 'Counterfactual Replay' },
                { value: 'explorer', label: 'Candidate Log' },
              ]}
            />

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="primary"
                size="xs"
                onClick={() => void handleCopyBrief()}
                disabled={!dataset || !analysis}
              >
                {copiedBrief ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <ClipboardCopy className="w-3.5 h-3.5" />
                )}
                {copiedBrief ? 'Copied Brief' : 'Copy AI Brief'}
              </Button>
              <Button
                variant="outline"
                size="xs"
                onClick={handleExportBundleJson}
                disabled={!dataset || !analysis}
              >
                <FileJson className="w-3.5 h-3.5" />
                Bundle (.json)
              </Button>
              <Button
                variant="outline"
                size="xs"
                onClick={handleExportUnifiedCsv}
                disabled={!dataset}
              >
                <Download className="w-3.5 h-3.5" />
                Unified CSV
              </Button>
              <Button
                variant="outline"
                size="xs"
                onClick={handleExportBriefMd}
                disabled={!dataset || !analysis}
              >
                <FileText className="w-3.5 h-3.5" />
                Brief (.md)
              </Button>
              {liveCrCount > 0 && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={handleExportCompetingRisksCsv}
                >
                  <Download className="w-3.5 h-3.5" />
                  CR CSV ({liveCrCount})
                </Button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/70 dark:border-slate-800/70">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
              Quick load:
            </span>
            {BUNDLED_SHADOW_SAMPLES.map((spec) => (
              <Button
                key={spec.id}
                variant={sourceMode === 'sample' && activeSampleId === spec.id ? 'primary' : 'outline'}
                size="xs"
                disabled={loading}
                onClick={() => void loadBundledCsv(spec.id, true)}
              >
                {spec.label}
              </Button>
            ))}
          </div>
        </SurfaceHeader>

        {error && (
          <div
            role="alert"
            className="px-5 py-3 text-xs text-rose-600 dark:text-rose-400 border-b border-slate-200/80 dark:border-slate-800/80"
          >
            {error}
          </div>
        )}

        {loading && !analysis && (
          <div className="p-8 text-center text-xs font-mono text-slate-500 dark:text-slate-400">
            Parsing shadow diagnostic dataset...
          </div>
        )}

        {!loading && !analysis && !error && (
          <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
            <div className="p-8 text-center space-y-3">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                {sourceMode === 'live'
                  ? 'No live shadow candidates recorded yet in this session.'
                  : 'No shadow dataset loaded yet.'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl mx-auto">
                {sourceMode === 'live' && feedMode === 'alpaca'
                  ? 'Live Alpaca persistence currently has 0 logged candidates. New records populate automatically as 15-minute bars complete during market hours (or on manual sync). You can also inspect Thursday’s archived Gate Attribution file or WFO shadow snapshots below.'
                  : 'Step or run the desk to populate Live Desk shadow projects automatically, load Thursday’s archived Gate Attribution snapshot or WFO shadow samples below, or upload any CSV.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {sourceMode === 'live' && onStepDesk && (
                  <Button variant="primary" size="sm" onClick={onStepDesk}>
                    {feedMode === 'alpaca' ? 'Sync Live Desk' : 'Step Desk +1 Bar'}
                  </Button>
                )}
                <Button
                  variant={sourceMode === 'live' && onStepDesk ? 'outline' : 'primary'}
                  size="sm"
                  onClick={() => void loadBundledCsv('live-12-21', true)}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Load LIVE_12_21
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void loadBundledCsv('wfo-oos', true)}
                >
                  WFO_OOS
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void loadBundledCsv('wfo-all', true)}
                >
                  WFO_ALL
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void loadBundledCsv('gate-12-17', true)}
                >
                  12-17 Gate Attribution
                </Button>
                {onOpenBacktest && (
                  <Button variant="outline" size="sm" onClick={onOpenBacktest}>
                    Run Backtest
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload CSV
                </Button>
              </div>
            </div>

            {liveSleeves && liveSleeves.length > 0 && (
              <div>
                <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Current Live Sleeve Drift &amp; Shadow State
                  </h3>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Live in-memory state · Drift trips at CUSUM ≥ 0.45
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <th scope="col" className="py-2 px-4">Sleeve</th>
                        <th scope="col" className="py-2 px-3 text-right">Closed</th>
                        <th scope="col" className="py-2 px-3 text-right">Candidates</th>
                        <th scope="col" className="py-2 px-3 text-right">Shadow Episodes</th>
                        <th scope="col" className="py-2 px-3 text-right">CR Updates</th>
                        <th scope="col" className="py-2 px-3 text-right">CUSUM</th>
                        <th scope="col" className="py-2 px-3 text-right">EMA Brier</th>
                        <th scope="col" className="py-2 px-4 text-right">Drift Lock</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                      {liveSleeves.map((s) => (
                        <tr key={s.strategyId}>
                          <td className="py-1.5 px-4 font-sans font-semibold text-slate-900 dark:text-slate-100">
                            {s.strategyName}
                          </td>
                          <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                            {s.closedTrades}
                          </td>
                          <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                            {s.attributionCount}
                          </td>
                          <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                            {s.activeShadowEpisodes}
                          </td>
                          <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                            {s.competingRisksState?.updates ?? 0}
                          </td>
                          <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                            {s.brierCusum.toFixed(3)}
                          </td>
                          <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                            {s.rollingBrierEma.toFixed(3)}
                          </td>
                          <td
                            className={`py-1.5 px-4 text-right font-semibold ${
                              s.cusumLocked
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {s.cusumLocked ? 'LOCKED' : 'OPEN'}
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

        {analysis && dataset && (
          <>
            {/* Top Summary Metrics Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 border-b border-slate-200/80 dark:border-slate-800/80 divide-x divide-y lg:divide-y-0 divide-slate-200/80 dark:divide-slate-800/80">
              <div className="px-4 py-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Executed BUYs (NONE)
                </div>
                <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {analysis.executedCount.toLocaleString()}
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {((analysis.executedCount / Math.max(1, analysis.resolvedCount)) * 100).toFixed(1)}% of resolved
                </div>
              </div>

              <div className="px-4 py-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Executed Win Rate
                </div>
                <div
                  className={`mt-1 text-lg font-semibold font-mono tabular-nums ${
                    (analysis.executedWinRatePct ?? 0) >= 50
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {fmtPct(analysis.executedWinRatePct)}
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {analysis.executedWinCount} wins / {analysis.executedCount} trades
                </div>
              </div>

              <div className="px-4 py-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Executed Avg Net %
                </div>
                <div
                  className={`mt-1 text-lg font-semibold font-mono tabular-nums ${
                    (analysis.executedAvgNetPnlPct ?? 0) >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {fmtSigned(analysis.executedAvgNetPnlPct, 3, '%')}
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Sum {fmtSigned(analysis.executedSumNetPnlPct, 2, '%')}
                </div>
              </div>

              <div className="px-4 py-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  All-Candidate Baseline
                </div>
                <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {fmtPct(analysis.allResolvedWinRatePct)}
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Avg {fmtSigned(analysis.allResolvedAvgNetPnlPct, 3, '%')} ({analysis.resolvedCount.toLocaleString()})
                </div>
              </div>

              <div className="px-4 py-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Gate Selectivity Lift
                </div>
                <div
                  className={`mt-1 text-lg font-semibold font-mono tabular-nums ${
                    (analysis.selectivityLiftWrPct ?? 0) >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {fmtSigned(analysis.selectivityLiftWrPct, 1, ' pts')}
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  PnL Δ {fmtSigned(analysis.selectivityLiftAvgPnlPct, 3, '%')}
                </div>
              </div>

              <div className="px-4 py-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Mean Hold Duration
                </div>
                <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {analysis.avgBarsHeld !== null ? `${analysis.avgBarsHeld.toFixed(2)} bars` : '—'}
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {analysis.openCount} open / unresolved
                </div>
              </div>
            </div>

            {subTab === 'projects' && crForensics && veForensics && (
              <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                {/* 1. All 5 Shadow Projects Matrix */}
                <div>
                  <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      1. Shadow Projects Inventory &amp; Readiness
                    </h3>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      Click Copy AI Brief for chat-ready markdown, or Bundle (.json) for all projects in one file
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          <th scope="col" className="py-2 px-4">Project</th>
                          <th scope="col" className="py-2 px-4">Mode</th>
                          <th scope="col" className="py-2 px-4">Status</th>
                          <th scope="col" className="py-2 px-4 text-right">Samples (Res)</th>
                          <th scope="col" className="py-2 px-4 text-right">Primary Metric</th>
                          <th scope="col" className="py-2 px-4">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                        {shadowProjects.map((p) => (
                          <tr
                            key={p.id}
                            className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            <td className="py-2 px-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {p.name}
                            </td>
                            <td className="py-2 px-4 font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {p.mode}
                            </td>
                            <td
                              className={`py-2 px-4 font-mono text-[11px] font-semibold whitespace-nowrap ${
                                p.status === 'Active'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : p.status === 'Locked'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : p.status === 'Warming'
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {p.status}
                            </td>
                            <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {p.sampleCount.toLocaleString()} ({p.resolvedCount.toLocaleString()})
                            </td>
                            <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              <span className="text-slate-500 dark:text-slate-400 mr-1.5">
                                {p.primaryMetricLabel}:
                              </span>
                              <span className="font-semibold">{p.primaryMetricValue}</span>
                            </td>
                            <td className="py-2 px-4 text-slate-600 dark:text-slate-400">
                              <div className="font-mono text-[11px]">{p.secondaryMetric}</div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {p.readinessNote}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 2. Competing Risks + Meta EOD/Non-EOD Control */}
                <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-slate-200/80 dark:divide-slate-800/80">
                  <div>
                    <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        2. Competing-Risks Barrier Shadow
                      </h3>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {crForensics.totalWithCr} tagged · {crForensics.resolvedWithCr} resolved
                      </span>
                    </div>
                    {crForensics.totalWithCr === 0 ? (
                      <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                        No competing-risks shadow records in this dataset yet. New live or WFO candidate bars populate it passively with zero live interference.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              <th scope="col" className="py-2 px-4">Mode</th>
                              <th scope="col" className="py-2 px-3 text-right">N (Res)</th>
                              <th scope="col" className="py-2 px-3 text-right">Pred P(Win)</th>
                              <th scope="col" className="py-2 px-3 text-right">Actual WR</th>
                              <th scope="col" className="py-2 px-3 text-right">Brier</th>
                              <th scope="col" className="py-2 px-3 text-right">Avg EV</th>
                              <th scope="col" className="py-2 px-3 text-right">TP/SL/TR</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                            {crForensics.byMode.map((m) => (
                              <tr key={m.mode}>
                                <td className="py-1.5 px-4 font-semibold text-slate-800 dark:text-slate-200">
                                  {m.mode}
                                </td>
                                <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                                  {m.totalCount} ({m.resolvedCount})
                                </td>
                                <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                                  {m.meanPWin !== null ? `${(m.meanPWin * 100).toFixed(1)}%` : '—'}
                                </td>
                                <td className="py-1.5 px-3 text-right text-slate-800 dark:text-slate-200">
                                  {fmtPct(m.actualWinRatePct)}
                                </td>
                                <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                                  {m.brierScore !== null ? m.brierScore.toFixed(4) : '—'}
                                </td>
                                <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">
                                  {m.meanCrEvBps !== null ? `${m.meanCrEvBps.toFixed(1)}bp` : '—'}
                                </td>
                                <td className="py-1.5 px-3 text-right text-slate-500 dark:text-slate-400">
                                  {m.tpCount}/{m.slCount}/{m.truncCount}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        3. MetaPassProb Calibration (EOD vs Non-EOD)
                      </h3>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        Q4 − Q1 WR Spread
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            <th scope="col" className="py-2 px-4">Slice</th>
                            <th scope="col" className="py-2 px-3 text-right">N</th>
                            <th scope="col" className="py-2 px-3 text-right">Q1 WR</th>
                            <th scope="col" className="py-2 px-3 text-right">Q4 WR</th>
                            <th scope="col" className="py-2 px-3 text-right">Spread</th>
                            <th scope="col" className="py-2 px-4 text-right">Direction</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                          {metaSplit.map((m) => (
                            <tr key={m.group}>
                              <td className="py-1.5 px-4 font-semibold text-slate-800 dark:text-slate-200">
                                {m.group}
                              </td>
                              <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                                {m.sampleCount}
                              </td>
                              <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                                {fmtPct(m.bottomQuartileWrPct)}
                              </td>
                              <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                                {fmtPct(m.topQuartileWrPct)}
                              </td>
                              <td
                                className={`py-1.5 px-3 text-right font-semibold ${
                                  (m.spreadWrPct ?? 0) > 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : (m.spreadWrPct ?? 0) < 0
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {fmtSigned(m.spreadWrPct, 1, ' pts')}
                              </td>
                              <td
                                className={`py-1.5 px-4 text-right font-semibold ${
                                  m.direction === 'Aligned'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : m.direction === 'Inverted'
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {m.direction}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* 3. Czar 2.1 Viscous-Elastic Phase Space */}
                <div>
                  <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      4. Czar 2.1 Viscous-Elastic Phase-Space Telemetry
                    </h3>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {veForensics.rowsWithPhase > 0
                        ? `Dead-zero P_t: ${fmtPct(veForensics.newPowerDeadZeroPct)} (legacy Y=0: ${fmtPct(veForensics.oldYieldZeroPct)}) · Mean E=${veForensics.meanElasticEnergy?.toFixed(2) ?? '—'}`
                        : `Phase columns pending new bars · Legacy Y=0 rate: ${fmtPct(veForensics.oldYieldZeroPct)}`}
                    </span>
                  </div>
                  {veForensics.rowsWithPhase === 0 ? (
                    <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                      This dataset predates the viscous-elastic phase-space columns (<span className="font-mono">CzarElasticEnergy</span>, <span className="font-mono">CzarFracturePower</span>, <span className="font-mono">CzarLiquidityRegime</span>). New live and WFO runs populate all four regimes automatically.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-slate-200/80 dark:divide-slate-800/80">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              <th scope="col" className="py-2 px-4">Liquidity Regime</th>
                              <th scope="col" className="py-2 px-3 text-right">N</th>
                              <th scope="col" className="py-2 px-3 text-right">WR</th>
                              <th scope="col" className="py-2 px-4 text-right">Avg Net %</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                            {veForensics.byLiquidityRegime.map((r) => (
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
                                <td
                                  className={`py-1.5 px-4 text-right font-mono font-semibold tabular-nums ${
                                    (r.avgNetPnlPct ?? 0) >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {fmtSigned(r.avgNetPnlPct, 3, '%')}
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
                              <th scope="col" className="py-2 px-4">Phase-Space Quadrant</th>
                              <th scope="col" className="py-2 px-3 text-right">N</th>
                              <th scope="col" className="py-2 px-3 text-right">WR</th>
                              <th scope="col" className="py-2 px-4 text-right">Avg Net %</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                            {veForensics.byPowerQuadrant.map((q) => (
                              <tr key={q.key}>
                                <td className="py-1.5 px-4 font-medium text-slate-800 dark:text-slate-200">
                                  {q.label}
                                </td>
                                <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                  {q.count}
                                </td>
                                <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                  {fmtPct(q.winRatePct)}
                                </td>
                                <td
                                  className={`py-1.5 px-4 text-right font-mono font-semibold tabular-nums ${
                                    (q.avgNetPnlPct ?? 0) >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {fmtSigned(q.avgNetPnlPct, 3, '%')}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>

                {/* 4. Live Sleeve Drift & Shadow Health */}
                {liveSleeves && liveSleeves.length > 0 && (
                  <div>
                    <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        5. Live Sleeve Drift &amp; Meta-Shadow Health
                      </h3>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        Drift trips at CUSUM ≥ 0.45 · releases at CUSUM ≤ 0.18 AND EMA Brier &lt; 0.23
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            <th scope="col" className="py-2 px-4">Sleeve</th>
                            <th scope="col" className="py-2 px-3 text-right">Closed</th>
                            <th scope="col" className="py-2 px-3 text-right">Net PnL</th>
                            <th scope="col" className="py-2 px-3 text-right">PF</th>
                            <th scope="col" className="py-2 px-3 text-right">Shadow FN</th>
                            <th scope="col" className="py-2 px-3 text-right">Shadow Brier</th>
                            <th scope="col" className="py-2 px-3 text-right">CUSUM</th>
                            <th scope="col" className="py-2 px-3 text-right">EMA Brier</th>
                            <th scope="col" className="py-2 px-4 text-right">Drift Lock</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                          {liveSleeves.map((s) => (
                            <tr key={s.strategyId}>
                              <td className="py-1.5 px-4 font-sans font-semibold text-slate-900 dark:text-slate-100">
                                {s.strategyName}
                              </td>
                              <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                                {s.closedTrades}
                              </td>
                              <td
                                className={`py-1.5 px-3 text-right font-semibold ${
                                  s.realizedNetPnl >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {s.realizedNetPnl >= 0 ? '+' : ''}${s.realizedNetPnl.toFixed(2)}
                              </td>
                              <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                                {s.profitFactor !== null ? s.profitFactor.toFixed(2) : '—'}
                              </td>
                              <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                                {s.shadowEvaluated > 0
                                  ? `${s.shadowFalseNegatives}/${s.shadowEvaluated} (${((s.shadowFalseNegatives / s.shadowEvaluated) * 100).toFixed(0)}%)`
                                  : '0/0'}
                              </td>
                              <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                                {s.shadowBrier !== null ? s.shadowBrier.toFixed(3) : '—'}
                              </td>
                              <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                                {s.brierCusum.toFixed(3)}
                              </td>
                              <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                                {s.rollingBrierEma.toFixed(3)}
                              </td>
                              <td
                                className={`py-1.5 px-4 text-right font-semibold ${
                                  s.cusumLocked
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                {s.cusumLocked ? 'LOCKED' : 'OPEN'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <ShadowLabsPanel rows={dataset.rows} />
              </div>
            )}

            {subTab === 'funnel' && (
              <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                {/* Automated Diagnostic Findings */}
                {analysis.findings.length > 0 && (
                  <div>
                    <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Empirical Gate Diagnostics
                      </h3>
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {analysis.findings.map((f) => (
                        <div
                          key={f.id}
                          className="px-5 py-3 flex flex-col lg:flex-row lg:items-baseline lg:justify-between gap-2"
                        >
                          <div className="space-y-0.5 max-w-3xl">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span
                                className={`font-mono font-semibold uppercase text-[10px] ${
                                  f.severity === 'critical'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : f.severity === 'warning'
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                {f.severity}
                              </span>
                              <span className="text-slate-400 dark:text-slate-600" aria-hidden="true">
                                ·
                              </span>
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {f.title}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-400">{f.detail}</p>
                          </div>
                          <div className="font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-300 lg:text-right shrink-0">
                            {f.metricSummary}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Gate Funnel Table + Visual SVG Bar Chart */}
                <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-slate-200/80 dark:divide-slate-800/80">
                  <div className="xl:col-span-8">
                    <SliceTable
                      title="1. Candidate Blocking Stage Funnel"
                      subtitle="Virtual Triple-Barrier outcome across all resolved gates"
                      rows={analysis.byBlockedStage}
                      firstColumnLabel="BlockedStage"
                    />
                  </div>
                  <div className="xl:col-span-4 flex flex-col">
                    <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Win Rate vs. Avg Net % by Stage
                      </h3>
                    </div>
                    <div className="p-4 space-y-2.5 flex-1">
                      {analysis.byBlockedStage.map((st) => {
                        const wr = st.winRatePct ?? 0;
                        const pnl = st.avgNetPnlPct ?? 0;
                        return (
                          <div key={st.key} className="space-y-1">
                            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                              <span className="text-slate-700 dark:text-slate-300 truncate pr-2">
                                {st.key}
                              </span>
                              <span className="text-slate-600 dark:text-slate-400 shrink-0">
                                {fmtPct(st.winRatePct)} · {fmtSigned(st.avgNetPnlPct, 3, '%')}
                              </span>
                            </div>
                            <div className="h-2 w-full bg-slate-100 dark:bg-[#070B12] rounded-sm overflow-hidden border border-slate-200/70 dark:border-slate-800">
                              <div
                                className={`h-full ${
                                  pnl >= 0
                                    ? 'bg-emerald-500 dark:bg-emerald-400'
                                    : st.key === 'NONE'
                                      ? 'bg-rose-500 dark:bg-rose-400'
                                      : 'bg-sky-500/75 dark:bg-sky-400/75'
                                }`}
                                style={{ width: `${Math.max(2, Math.min(100, wr))}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Czar & Quant Admission Effect */}
                <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800/80">
                  <SliceTable
                    title="2. Czar 2.1 Score Admission Effect"
                    rows={analysis.byCzarAdmission}
                    firstColumnLabel="AdmissionEffect"
                  />
                  <SliceTable
                    title="3. Live Cross-Sectional Quant Admission Effect"
                    rows={analysis.byQuantAdmission}
                    firstColumnLabel="QuantAdmissionEffect"
                  />
                </div>

                {/* Strategy & Regime */}
                <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800/80">
                  <SliceTable
                    title="4. Strategy Sleeve Breakdown"
                    rows={analysis.byStrategy}
                    firstColumnLabel="Strategy"
                  />
                  <SliceTable
                    title="5. Market Regime Breakdown"
                    rows={analysis.byRegime}
                    firstColumnLabel="Regime"
                  />
                </div>

                {/* Elastic State, Liquidity Regime, Exit Reason, Bars Held */}
                <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800/80">
                  <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                    <SliceTable
                      title="6. Czar Elastic State Attribution"
                      rows={analysis.byElasticState}
                      firstColumnLabel="CzarElasticState"
                    />
                    <div>
                      <SliceTable
                        title="6b. Viscous-Elastic Liquidity Regime"
                        rows={analysis.byLiquidityRegime}
                        firstColumnLabel="CzarLiquidityRegime"
                      />
                      {(() => {
                        const unclass = analysis.byLiquidityRegime.find(
                          (r) => r.key === 'unclassified'
                        );
                        const nonNeutral = analysis.byLiquidityRegime.filter(
                          (r) => r.key !== 'neutral' && r.key !== 'unclassified' && r.totalCount > 0
                        );
                        if (unclass && unclass.totalCount > 0) {
                          return (
                            <p className="px-4 py-2 text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 border-t border-amber-200/70 dark:border-amber-900/50">
                              {unclass.totalCount} of {analysis.totalRows} candidates are missing{' '}
                              <span className="font-mono">CzarLiquidityRegime</span> (pre-2.1 export or blank column) and are labeled{' '}
                              <span className="font-mono">unclassified</span> rather than <span className="font-mono">neutral</span>.
                            </p>
                          );
                        }
                        if (analysis.totalRows > 0 && nonNeutral.length === 0) {
                          return (
                            <p className="px-4 py-2 text-[11px] text-slate-600 dark:text-slate-400 border-t border-slate-200/70 dark:border-slate-800/70">
                              All {analysis.totalRows} candidates were explicitly classified as <span className="font-mono">neutral</span> (no absorption, fragile-vacuum, or participation bars observed in this sample).
                            </p>
                          );
                        }
                        return null;
                      })()}
                    </div>
                  </div>
                  <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                    <SliceTable
                      title="7. Exit Reason Distribution"
                      rows={analysis.byExitReason}
                      firstColumnLabel="ExitReason"
                    />
                    <SliceTable
                      title="8. Hold Duration (BarsHeld) Survival"
                      rows={analysis.byBarsHeldBucket}
                      firstColumnLabel="BarsHeld Bucket"
                    />
                  </div>
                </div>

                {/* 9. Sleeve-Conditioned Gate Attribution (BUY vs HOLD) */}
                <div>
                  <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      9. Sleeve-Conditioned Gate Attribution (Executed BUY vs. Rejected HOLD)
                    </h3>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Isolates whether shared filters improve or invert each strategy sleeve
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          <th scope="col" className="py-2 px-4">
                            Strategy Sleeve
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            BUY (N / WR / Avg%)
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            HOLD (N / WR / Avg%)
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            Selectivity Δ WR
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            Selectivity Δ Avg%
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            Top Blocking Gate (N / WR)
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                        {analysis.byStrategyAndStage.map((s) => {
                          const topBlocker = s.byBlockedStage.find((st) => st.key !== 'NONE');
                          return (
                            <tr
                              key={s.strategy}
                              className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                            >
                              <td className="py-1.5 px-4 font-sans font-semibold text-slate-900 dark:text-slate-100">
                                {s.strategy}
                              </td>
                              <td className="py-1.5 px-4 text-right text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                {s.executed.resolvedCount} / {fmtPct(s.executed.winRatePct)} /{' '}
                                {fmtSigned(s.executed.avgNetPnlPct, 3, '%')}
                              </td>
                              <td className="py-1.5 px-4 text-right text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                {s.rejected.resolvedCount} / {fmtPct(s.rejected.winRatePct)} /{' '}
                                {fmtSigned(s.rejected.avgNetPnlPct, 3, '%')}
                              </td>
                              <td
                                className={`py-1.5 px-4 text-right font-semibold ${
                                  (s.selectivityDeltaWrPct ?? 0) >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {fmtSigned(s.selectivityDeltaWrPct, 1, ' pts')}
                              </td>
                              <td
                                className={`py-1.5 px-4 text-right font-semibold ${
                                  (s.selectivityDeltaAvgPnlPct ?? 0) >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {fmtSigned(s.selectivityDeltaAvgPnlPct, 3, '%')}
                              </td>
                              <td className="py-1.5 px-4 text-right text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                {topBlocker
                                  ? `${topBlocker.key} (${topBlocker.resolvedCount} · ${fmtPct(topBlocker.winRatePct)})`
                                  : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 10. Cumulative Decision-Stage Replay Waterfall */}
                {selectedStageReplay && (
                  <div>
                    <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          10. Cumulative Decision-Stage Replay ({selectedStageReplay.label})
                        </h3>
                        <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          Sequential candidate survival across gates without modifying thresholds · {selectedStageReplay.totalResolved.toLocaleString()} resolved
                        </p>
                      </div>
                      <SegmentedControl<string>
                        ariaLabel="Decision-stage replay sleeve selector"
                        value={selectedStageReplay.strategy}
                        onChange={setReplayStageSleeve}
                        options={analysis.decisionStageReplayByStrategy.map((r) => ({
                          value: r.strategy,
                          label: r.strategy === 'ALL' ? 'All Sleeves' : r.strategy,
                        }))}
                      />
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            <th scope="col" className="py-2 px-4">
                              Pipeline Stage
                            </th>
                            <th scope="col" className="py-2 px-4 text-right">
                              Surviving N
                            </th>
                            <th scope="col" className="py-2 px-4 text-right">
                              Survival %
                            </th>
                            <th scope="col" className="py-2 px-4 text-right">
                              Blocked Here (N / WR / Avg%)
                            </th>
                            <th scope="col" className="py-2 px-4 text-right">
                              Surviving WR
                            </th>
                            <th scope="col" className="py-2 px-4 text-right">
                              Surviving Avg%
                            </th>
                            <th scope="col" className="py-2 px-4 text-right">
                              Stage Δ Avg%
                            </th>
                            <th scope="col" className="py-2 px-4 text-right">
                              TP / SL
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                          {selectedStageReplay.steps.map((st) => (
                            <tr
                              key={st.stageKey}
                              className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                            >
                              <td className="py-1.5 px-4 font-sans font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                {st.stageLabel}
                              </td>
                              <td className="py-1.5 px-4 text-right text-slate-800 dark:text-slate-200">
                                {st.remainingCount.toLocaleString()}
                              </td>
                              <td className="py-1.5 px-4 text-right text-slate-500 dark:text-slate-400">
                                {st.remainingSharePct.toFixed(1)}%
                              </td>
                              <td className="py-1.5 px-4 text-right text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                {st.eliminatedHereCount > 0
                                  ? `${st.eliminatedHereCount} / ${fmtPct(st.eliminatedHereWrPct)} / ${fmtSigned(st.eliminatedHereAvgPnlPct, 3, '%')}`
                                  : '—'}
                              </td>
                              <td className="py-1.5 px-4 text-right font-semibold text-slate-900 dark:text-slate-100">
                                {fmtPct(st.winRatePct)}
                              </td>
                              <td
                                className={`py-1.5 px-4 text-right font-semibold ${
                                  (st.avgNetPnlPct ?? 0) >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {fmtSigned(st.avgNetPnlPct, 3, '%')}
                              </td>
                              <td
                                className={`py-1.5 px-4 text-right ${
                                  st.deltaAvgPnlVsPriorPct === null
                                    ? 'text-slate-400 dark:text-slate-600'
                                    : st.deltaAvgPnlVsPriorPct >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {fmtSigned(st.deltaAvgPnlVsPriorPct, 3, '%')}
                              </td>
                              <td className="py-1.5 px-4 text-right text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                {st.tpCount} / {st.slCount}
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

            {subTab === 'features' && (
              <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                {/* Predictive Feature Separation */}
                <div>
                  <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      1. Predictive Feature Separation (Resolved Wins vs. Losses &amp; Quartile Hit Rates)
                    </h3>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Inverted = Top Q25 underperformed Bottom Q25
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          <th scope="col" className="py-2 px-4">
                            Feature
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            N
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            Mean (Win)
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            Mean (Loss)
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            Δ (W − L)
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            Bottom Q25 (WR / Avg%)
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            Top Q25 (WR / Avg%)
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            Q25→Q75 Spread
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            Signal
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                        {analysis.featureSeparation.map((f) => (
                          <tr
                            key={f.field}
                            className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            <td className="py-1.5 px-4 font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                              {f.label}
                            </td>
                            <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                              {f.sampleCount.toLocaleString()}
                            </td>
                            <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {f.meanWin.toFixed(3)}
                            </td>
                            <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {f.meanLoss.toFixed(3)}
                            </td>
                            <td
                              className={`py-1.5 px-4 text-right font-mono tabular-nums ${
                                f.deltaWinMinusLoss >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {fmtSigned(f.deltaWinMinusLoss, 3, '')}
                            </td>
                            <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {fmtPct(f.bottomQuartileWinRatePct)} /{' '}
                              {fmtSigned(f.bottomQuartileAvgPnlPct, 3, '%')}
                            </td>
                            <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {fmtPct(f.topQuartileWinRatePct)} /{' '}
                              {fmtSigned(f.topQuartileAvgPnlPct, 3, '%')}
                            </td>
                            <td
                              className={`py-1.5 px-4 text-right font-mono font-semibold tabular-nums ${
                                (f.quartileSpreadWrPct ?? 0) >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {fmtSigned(f.quartileSpreadWrPct, 1, ' pts')}
                            </td>
                            <td
                              className={`py-1.5 px-4 text-right font-mono font-semibold whitespace-nowrap ${
                                f.signalDirection === 'Aligned'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : f.signalDirection === 'Inverted'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {f.signalDirection}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Daily Session Breakdown */}
                <div>
                  <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      2. Session Date Attribution (All Candidates vs. Executed NONE vs. EV_GATE Blocked)
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          <th scope="col" className="py-2 px-4">
                            Session Date
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            All Resolved
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            All WR / Avg%
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            Executed (NONE)
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            Exec WR / Avg%
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            Exec Sum %
                          </th>
                          <th scope="col" className="py-2 px-4 text-right">
                            EV_GATE (N / WR / Sum%)
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                        {analysis.bySessionDate.map((d) => (
                          <tr
                            key={d.date}
                            className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            <td className="py-1.5 px-4 font-semibold text-slate-900 dark:text-slate-100">
                              {d.date}
                            </td>
                            <td className="py-1.5 px-4 text-right text-slate-600 dark:text-slate-400">
                              {d.allResolved}
                            </td>
                            <td className="py-1.5 px-4 text-right text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {fmtPct(d.allWinRatePct)} / {fmtSigned(d.allAvgNetPnlPct, 3, '%')}
                            </td>
                            <td className="py-1.5 px-4 text-right text-slate-700 dark:text-slate-300">
                              {d.executedCount}
                            </td>
                            <td
                              className={`py-1.5 px-4 text-right whitespace-nowrap ${
                                (d.executedAvgNetPnlPct ?? 0) >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {d.executedCount > 0
                                ? `${fmtPct(d.executedWinRatePct)} / ${fmtSigned(d.executedAvgNetPnlPct, 3, '%')}`
                                : '—'}
                            </td>
                            <td
                              className={`py-1.5 px-4 text-right font-semibold ${
                                d.executedSumNetPnlPct >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {d.executedCount > 0
                                ? fmtSigned(d.executedSumNetPnlPct, 2, '%')
                                : '—'}
                            </td>
                            <td className="py-1.5 px-4 text-right text-slate-600 dark:text-slate-400 whitespace-nowrap">
                              {d.evGateCount > 0
                                ? `${d.evGateCount} / ${fmtPct(d.evGateWinRatePct)} / ${fmtSigned(d.evGateSumNetPnlPct, 2, '%')}`
                                : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Clock Slot & Top/Bottom Tickers */}
                <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800/80">
                  <div className="lg:col-span-6">
                    <SliceTable
                      title="3. 15-Minute Session Clock Distribution"
                      rows={analysis.byClockSlot}
                      firstColumnLabel="ET Clock Bar"
                    />
                  </div>
                  <div className="lg:col-span-6 divide-y divide-slate-200/80 dark:divide-slate-800/80">
                    <SliceTable
                      title="4. Top Performing Tickers (N ≥ 5)"
                      rows={analysis.topSymbolsByPnl}
                      firstColumnLabel="Symbol"
                    />
                    <SliceTable
                      title="5. Worst Performing Tickers (N ≥ 5)"
                      rows={analysis.bottomSymbolsByPnl}
                      firstColumnLabel="Symbol"
                    />
                  </div>
                </div>
              </div>
            )}

            {subTab === 'replay' && replayOutcome && (
              <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                <div className="px-5 py-3 desk-surface-muted flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Counterfactual Threshold &amp; Gate Replay
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Test rule adjustments across the {dataset.resolvedRows.toLocaleString()} resolved candidates and compare directly against Executed BUYs
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() =>
                        setReplayFilters({
                          ...DEFAULT_SHADOW_REPLAY_FILTERS,
                          scopeMode: 'PASSED_META_OR_EV',
                          excludeMorningWindow: true,
                          maxObsRangeImpactZ: 0.5,
                          minBreadthSupport: 0.5,
                        })
                      }
                    >
                      Preset: Relax EV + Quiet Impact + Post-10:30
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() =>
                        setReplayFilters({
                          ...DEFAULT_SHADOW_REPLAY_FILTERS,
                          scopeMode: 'ALL_RESOLVED',
                          regime: 'Mean Reverting',
                        })
                      }
                    >
                      Preset: Mean Reverting Focus
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setReplayFilters(DEFAULT_SHADOW_REPLAY_FILTERS)}
                    >
                      Reset Filters
                    </Button>
                  </div>
                </div>

                {/* Filter Controls */}
                <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                  <label className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      Candidate Pool Scope
                    </span>
                    <select
                      value={replayFilters.scopeMode}
                      onChange={(e) =>
                        setReplayFilters((f) => ({
                          ...f,
                          scopeMode: e.target.value as ShadowReplayFilters['scopeMode'],
                        }))
                      }
                      className="w-full h-8 px-2.5 rounded-md bg-slate-50 dark:bg-[#070B12] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                    >
                      <option value="EXECUTED_ONLY">Executed Only (NONE)</option>
                      <option value="PASSED_META_OR_EV">Passed Meta (NONE + EV_GATE)</option>
                      <option value="ALL_RESOLVED">All Resolved Candidates</option>
                    </select>
                  </label>

                  <label className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      Strategy Sleeve
                    </span>
                    <select
                      value={replayFilters.strategy}
                      onChange={(e) =>
                        setReplayFilters((f) => ({ ...f, strategy: e.target.value }))
                      }
                      className="w-full h-8 px-2.5 rounded-md bg-slate-50 dark:bg-[#070B12] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                    >
                      <option value="ALL">All Strategies</option>
                      {dataset.strategies.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      Market Regime
                    </span>
                    <select
                      value={replayFilters.regime}
                      onChange={(e) =>
                        setReplayFilters((f) => ({ ...f, regime: e.target.value }))
                      }
                      className="w-full h-8 px-2.5 rounded-md bg-slate-50 dark:bg-[#070B12] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                    >
                      <option value="ALL">All Regimes</option>
                      {dataset.regimes.map((rg) => (
                        <option key={rg} value={rg}>
                          {rg}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      Max ObsRangeImpactZ
                    </span>
                    <select
                      value={
                        replayFilters.maxObsRangeImpactZ === null
                          ? 'OFF'
                          : String(replayFilters.maxObsRangeImpactZ)
                      }
                      onChange={(e) =>
                        setReplayFilters((f) => ({
                          ...f,
                          maxObsRangeImpactZ:
                            e.target.value === 'OFF' ? null : Number(e.target.value),
                        }))
                      }
                      className="w-full h-8 px-2.5 rounded-md font-mono bg-slate-50 dark:bg-[#070B12] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                    >
                      <option value="OFF">No Cap</option>
                      <option value="1.0">≤ +1.0 Z</option>
                      <option value="0.5">≤ +0.5 Z</option>
                      <option value="0.0">≤ 0.0 Z (Quiet)</option>
                      <option value="-0.5">≤ -0.5 Z (Very Quiet)</option>
                    </select>
                  </label>

                  <label className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      Min Breadth Support
                    </span>
                    <select
                      value={
                        replayFilters.minBreadthSupport === null
                          ? 'OFF'
                          : String(replayFilters.minBreadthSupport)
                      }
                      onChange={(e) =>
                        setReplayFilters((f) => ({
                          ...f,
                          minBreadthSupport:
                            e.target.value === 'OFF' ? null : Number(e.target.value),
                        }))
                      }
                      className="w-full h-8 px-2.5 rounded-md font-mono bg-slate-50 dark:bg-[#070B12] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                    >
                      <option value="OFF">No Floor</option>
                      <option value="0.5">≥ 50%</option>
                      <option value="0.55">≥ 55%</option>
                      <option value="0.6">≥ 60%</option>
                    </select>
                  </label>

                  <label className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      RLE_Z Leadership Band
                    </span>
                    <select
                      value={replayFilters.rleZBand}
                      onChange={(e) =>
                        setReplayFilters((f) => ({
                          ...f,
                          rleZBand: e.target.value as ShadowReplayFilters['rleZBand'],
                        }))
                      }
                      className="w-full h-8 px-2.5 rounded-md bg-slate-50 dark:bg-[#070B12] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                    >
                      <option value="ALL">All RLE_Z</option>
                      <option value="POSITIVE">Leaders (RLE_Z &gt; +0.5)</option>
                      <option value="NEUTRAL">Neutral (-0.5 ≤ RLE_Z ≤ +0.5)</option>
                      <option value="NEGATIVE">Laggards (RLE_Z &lt; -0.5)</option>
                    </select>
                  </label>

                  <label className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      Min MetaPassProb
                    </span>
                    <select
                      value={
                        replayFilters.minMetaPassProb === null
                          ? 'OFF'
                          : String(replayFilters.minMetaPassProb)
                      }
                      onChange={(e) =>
                        setReplayFilters((f) => ({
                          ...f,
                          minMetaPassProb:
                            e.target.value === 'OFF' ? null : Number(e.target.value),
                        }))
                      }
                      className="w-full h-8 px-2.5 rounded-md font-mono bg-slate-50 dark:bg-[#070B12] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                    >
                      <option value="OFF">Any / Unscored</option>
                      <option value="0.5">≥ 0.50</option>
                      <option value="0.54">≥ 0.54</option>
                      <option value="0.6">≥ 0.60</option>
                    </select>
                  </label>

                  <div className="flex items-end pb-1">
                    <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={replayFilters.excludeMorningWindow}
                        onChange={(e) =>
                          setReplayFilters((f) => ({
                            ...f,
                            excludeMorningWindow: e.target.checked,
                          }))
                        }
                        className="rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500/40"
                      />
                      <span>Exclude 09:30–10:15 ET</span>
                    </label>
                  </div>
                </div>

                {/* Counterfactual Comparison Output */}
                <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-y sm:divide-y-0 divide-slate-200/80 dark:divide-slate-800/80 desk-surface-muted">
                  <div className="px-5 py-4">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Simulated Trades
                    </div>
                    <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {replayOutcome.matchedCount.toLocaleString()}
                    </div>
                    <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      TP {replayOutcome.tpCount} · SL {replayOutcome.slCount} · VERT{' '}
                      {replayOutcome.verticalCount} · EOD {replayOutcome.eodCount}
                    </div>
                  </div>

                  <div className="px-5 py-4">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Simulated Win Rate
                    </div>
                    <div
                      className={`mt-1 text-xl font-semibold font-mono tabular-nums ${
                        (replayOutcome.winRatePct ?? 0) >= 50
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {fmtPct(replayOutcome.winRatePct)}
                    </div>
                    <div
                      className={`mt-0.5 text-[11px] font-mono tabular-nums ${
                        (replayOutcome.deltaWinRatePct ?? 0) >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {fmtSigned(replayOutcome.deltaWinRatePct, 1, ' pts')} vs Executed Baseline
                    </div>
                  </div>

                  <div className="px-5 py-4">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Simulated Avg Net %
                    </div>
                    <div
                      className={`mt-1 text-xl font-semibold font-mono tabular-nums ${
                        (replayOutcome.avgNetPnlPct ?? 0) >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {fmtSigned(replayOutcome.avgNetPnlPct, 3, '%')}
                    </div>
                    <div
                      className={`mt-0.5 text-[11px] font-mono tabular-nums ${
                        (replayOutcome.deltaAvgPnlPct ?? 0) >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {fmtSigned(replayOutcome.deltaAvgPnlPct, 3, '%')} vs Baseline (
                      {fmtSigned(replayOutcome.baselineExecutedAvgPnlPct, 3, '%')})
                    </div>
                  </div>

                  <div className="px-5 py-4">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Cumulative Virtual Net %
                    </div>
                    <div
                      className={`mt-1 text-xl font-semibold font-mono tabular-nums ${
                        replayOutcome.sumNetPnlPct >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {fmtSigned(replayOutcome.sumNetPnlPct, 2, '%')}
                    </div>
                    <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {replayOutcome.winCount} wins / {replayOutcome.matchedCount} resolved
                    </div>
                  </div>
                </div>
              </div>
            )}

            {subTab === 'explorer' && (
              <div>
                <div className="px-5 py-3 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2 pointer-events-none" />
                      <input
                        type="text"
                        value={explorerQuery}
                        onChange={(e) => {
                          setExplorerQuery(e.target.value);
                          setExplorerPage(0);
                        }}
                        placeholder="Search symbol, regime, time..."
                        aria-label="Search shadow candidate records"
                        className="h-7 pl-8 pr-2.5 w-52 rounded-md text-xs bg-white dark:bg-[#0B111C] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-sky-500/40"
                      />
                    </div>

                    <select
                      value={explorerStage}
                      onChange={(e) => {
                        setExplorerStage(e.target.value);
                        setExplorerPage(0);
                      }}
                      aria-label="Filter by blocked stage"
                      className="h-7 px-2 rounded-md text-xs font-mono bg-white dark:bg-[#0B111C] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                    >
                      <option value="ALL">All Stages</option>
                      {dataset.blockedStages.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>

                    <select
                      value={explorerStrategy}
                      onChange={(e) => {
                        setExplorerStrategy(e.target.value);
                        setExplorerPage(0);
                      }}
                      aria-label="Filter by strategy"
                      className="h-7 px-2 rounded-md text-xs bg-white dark:bg-[#0B111C] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                    >
                      <option value="ALL">All Strategies</option>
                      {dataset.strategies.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>

                    <SegmentedControl<'ALL' | 'WIN' | 'LOSS'>
                      ariaLabel="Filter by outcome"
                      value={explorerOutcome}
                      onChange={(v) => {
                        setExplorerOutcome(v);
                        setExplorerPage(0);
                      }}
                      options={[
                        { value: 'ALL', label: 'All' },
                        { value: 'WIN', label: 'Wins' },
                        { value: 'LOSS', label: 'Losses' },
                      ]}
                    />

                    <select
                      value={`${explorerSortBy}:${explorerSortDir}`}
                      onChange={(e) => {
                        const [k, d] = e.target.value.split(':');
                        setExplorerSortBy(k as ExplorerSortKey);
                        setExplorerSortDir(d as 'asc' | 'desc');
                        setExplorerPage(0);
                      }}
                      aria-label="Sort candidate records"
                      className="h-7 px-2 rounded-md text-xs bg-white dark:bg-[#0B111C] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                    >
                      <option value="rowNumber:asc">Chronological Order</option>
                      <option value="virtualNetPnlPct:desc">Highest Net %</option>
                      <option value="virtualNetPnlPct:asc">Lowest Net %</option>
                      <option value="metaPassProb:desc">Highest MetaProb</option>
                      <option value="czarFracturePower:desc">Highest Fracture Power P</option>
                      <option value="crPWin:desc">Highest CR P(Win)</option>
                      <option value="obsRangeImpactZ:desc">Highest RangeImpactZ</option>
                      <option value="netEvBps:desc">Highest NetEvBps</option>
                      <option value="barsHeld:desc">Longest BarsHeld</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {filteredExplorerRows.length.toLocaleString()} matching rows
                    </span>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={handleExportFilteredRows}
                      disabled={filteredExplorerRows.length === 0}
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export Slice
                    </Button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <th scope="col" className="py-2 px-3">
                          OpenedAt
                        </th>
                        <th scope="col" className="py-2 px-3">
                          Symbol
                        </th>
                        <th scope="col" className="py-2 px-3">
                          Strategy
                        </th>
                        <th scope="col" className="py-2 px-3">
                          BlockedStage
                        </th>
                        <th scope="col" className="py-2 px-3">
                          Regime
                        </th>
                        <th scope="col" className="py-2 px-3 text-right">
                          PostCzar
                        </th>
                        <th scope="col" className="py-2 px-3 text-right">
                          MetaProb
                        </th>
                        <th scope="col" className="py-2 px-3 text-right">
                          NetEV
                        </th>
                        <th scope="col" className="py-2 px-3 text-right">
                          P_t
                        </th>
                        <th scope="col" className="py-2 px-3">
                          LiqRegime
                        </th>
                        <th scope="col" className="py-2 px-3 text-right">
                          CR P(Win)
                        </th>
                        <th scope="col" className="py-2 px-3 text-right">
                          RLE_Z
                        </th>
                        <th scope="col" className="py-2 px-3 text-right">
                          Exit
                        </th>
                        <th scope="col" className="py-2 px-3 text-right">
                          Bars
                        </th>
                        <th scope="col" className="py-2 px-3 text-right">
                          Virtual Net %
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                      {pageRows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={15}
                            className="py-8 text-center font-sans text-slate-500 dark:text-slate-400"
                          >
                            No shadow rows match the active filters.
                          </td>
                        </tr>
                      ) : (
                        pageRows.map((r) => (
                          <tr
                            key={`${r.rowNumber}-${r.symbol}-${r.openedAt}`}
                            className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            <td className="py-1.5 px-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                              {r.openedAt}
                            </td>
                            <td className="py-1.5 px-3 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {r.symbol}
                            </td>
                            <td className="py-1.5 px-3 font-sans text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {r.strategy}
                            </td>
                            <td
                              className={`py-1.5 px-3 whitespace-nowrap ${
                                r.blockedStage === 'NONE'
                                  ? 'text-sky-600 dark:text-sky-400 font-semibold'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {r.blockedStage}
                            </td>
                            <td className="py-1.5 px-3 font-sans text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {r.regime}
                            </td>
                            <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                              {r.postCzarProb !== null ? r.postCzarProb.toFixed(3) : '—'}
                            </td>
                            <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">
                              {r.metaPassProb !== null ? r.metaPassProb.toFixed(3) : '—'}
                            </td>
                            <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">
                              {r.netEvBps !== null ? r.netEvBps.toFixed(1) : '—'}
                            </td>
                            <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">
                              {r.czarFracturePower !== null
                                ? `${r.czarFracturePower >= 0 ? '+' : ''}${r.czarFracturePower.toFixed(2)}`
                                : '—'}
                            </td>
                            <td className="py-1.5 px-3 font-sans text-slate-600 dark:text-slate-400 whitespace-nowrap">
                              {r.czarLiquidityRegime || '—'}
                            </td>
                            <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">
                              {r.crPWin !== null ? `${(r.crPWin * 100).toFixed(1)}%` : '—'}
                            </td>
                            <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">
                              {r.rleZ !== null ? r.rleZ.toFixed(2) : '—'}
                            </td>
                            <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">
                              {r.exitReason}
                            </td>
                            <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-400">
                              {r.barsHeld ?? '—'}
                            </td>
                            <td
                              className={`py-1.5 px-3 text-right font-semibold whitespace-nowrap ${
                                (r.virtualNetPnlPct ?? 0) > 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : (r.virtualNetPnlPct ?? 0) < 0
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {fmtSigned(r.virtualNetPnlPct, 3, '%')}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {totalPages > 1 && (
                  <div className="px-5 py-2.5 border-t border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between text-xs font-mono tabular-nums">
                    <span className="text-slate-500 dark:text-slate-400">
                      Page {safePage + 1} of {totalPages}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={safePage === 0}
                        onClick={() => setExplorerPage((p) => Math.max(0, p - 1))}
                      >
                        Previous
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={safePage >= totalPages - 1}
                        onClick={() => setExplorerPage((p) => Math.min(totalPages - 1, p + 1))}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </Surface>
    </div>
  );
};
