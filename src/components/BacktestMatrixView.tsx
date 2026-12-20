import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, BookmarkPlus, Check, Download, RefreshCw, Upload, X } from 'lucide-react';
import {
  CORE_SYMBOL_IDS,
  generateRawSeries,
  generateSampleScenarioSeries,
  parseHistoricalOhlcvCsv,
  RESEARCH_EQUITY_IDS,
  type SampleScenarioId,
} from '../engine/data/marketData';
import {
  buildModelProvenance,
  formatValidationStatusLabel,
} from '../engine/intelligence/modelProvenance';
import { getSectorBenchmarkCandidates } from '../engine/intelligence/observationalTelemetry';
import { downloadTextFile } from '../lib/download';
import { parseJsonResponse } from '../lib/safeJson';
import {
  isWfoShadowCsvText,
  parseWfoShadowCsv,
  type WfoShadowDataset,
} from '../engine/intelligence/shadowCsvAnalyzer';
import {
  runPortfolioWalkForward,
  runPortfolioWalkForwardWithDiagnostics,
  runWalkForwardMatrix,
  type CustomDatasetMap,
} from '../engine/portfolio';
import type {
  BacktestRow,
  CzarAttributionRecord,
  CzarWalkForwardDiagnostics,
  InformationTheoryDiagnostics,
  PortfolioBacktestSummary,
  RawCandle,
  RiskLimits,
  SpectralControlSummary,
  StrategyConfig,
  StrategyId,
  SymbolId,
  UniverseEligibilitySummary,
} from '../engine/types';
import { Button } from './ui/Button';
import { SegmentedControl } from './ui/SegmentedControl';
import { Surface, SurfaceDescription, SurfaceHeader, SurfaceTitle } from './ui/Surface';

interface BacktestMatrixViewProps {
  initialCapital: number;
  alpacaConfigured: boolean;
  activeSymbols?: SymbolId[];
  researchEligibility?: UniverseEligibilitySummary | null;
  spectralControl?: SpectralControlSummary | null;
  informationTheory?: InformationTheoryDiagnostics | null;
  strategyConfigs: Record<StrategyId, StrategyConfig>;
  riskLimits: RiskLimits;
  onToggleGlobalFilter: (
    key:
      | 'useAtrSizingAndStops'
      | 'useBreadthFilter'
      | 'useTimeOfDayFilter'
      | 'useVwapAnchor'
      | 'useAdxRegimeGate'
      | 'useBetaResidualSpread'
      | 'useMetaLabeling'
      | 'useEvKellyGate'
      | 'useCzarFactor'
      | 'useLiveQuantSignals'
  ) => void;
  onSelectStrategyAndSymbol: (strategyId: StrategyId, symbol: BacktestRow['symbol']) => void;
  onSaveExperiment: (row: BacktestRow) => void;
  onSavePortfolioExperiment: (summary: PortfolioBacktestSummary) => void;
  onOpenShadowCsv?: (dataset?: WfoShadowDataset) => void;
}

type SortKey =
  | 'outOfSampleSharpe'
  | 'outOfSampleReturnPct'
  | 'inSampleReturnPct'
  | 'winRatePct'
  | 'maxDrawdownPct';

export const BacktestMatrixView: React.FC<BacktestMatrixViewProps> = ({
  initialCapital,
  alpacaConfigured,
  activeSymbols,
  researchEligibility,
  spectralControl,
  informationTheory,
  strategyConfigs,
  riskLimits,
  onToggleGlobalFilter,
  onSelectStrategyAndSymbol,
  onSaveExperiment,
  onSavePortfolioExperiment,
  onOpenShadowCsv,
}) => {
  const [universeScope, setUniverseScope] = useState<'core' | 'research-equities'>('core');
  const universeSymbols = useMemo(() => {
    if (universeScope === 'research-equities') {
      const eligible = researchEligibility?.tradableEquitySymbols;
      return eligible && eligible.length >= 10
        ? ['SPY', ...eligible.filter((s) => s !== 'SPY')]
        : ['SPY', ...RESEARCH_EQUITY_IDS];
    }
    return activeSymbols && activeSymbols.length > 0 ? activeSymbols : CORE_SYMBOL_IDS;
  }, [activeSymbols, researchEligibility, universeScope]);

  const [horizonBars, setHorizonBars] = useState<number>(240);
  const [inSamplePct, setInSamplePct] = useState<number>(65);
  const [feeBps, setFeeBps] = useState<number>(1);
  const [sortBy, setSortBy] = useState<SortKey>('outOfSampleSharpe');
  const [symbolFilter, setSymbolFilter] = useState<string>('ALL');
  const [runVersion, setRunVersion] = useState(0);
  const [savedKey, setSavedKey] = useState<string | null>(null);

  const [csvTargetSymbol, setCsvTargetSymbol] = useState<SymbolId>('NVDA');
  const [customDatasets, setCustomDatasets] = useState<CustomDatasetMap>({});
  const [datasetError, setDatasetError] = useState<string | null>(null);
  const [loadingAlpaca, setLoadingAlpaca] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [diagnosticScope, setDiagnosticScope] = useState<'OOS' | 'ALL'>('OOS');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [computingWfo, setComputingWfo] = useState(true);
  const [portfolioRun, setPortfolioRun] = useState<{
    summaries: PortfolioBacktestSummary[];
    diagnostics: CzarWalkForwardDiagnostics | null;
  }>({ summaries: [], diagnostics: null });
  const [rawRows, setRawRows] = useState<BacktestRow[]>([]);
  const workerRef = useRef<Worker | null>(null);
  const latestRequestIdRef = useRef(0);
  const lastMatrixKeyRef = useRef('');
  const diagnosticsPanelRef = useRef<HTMLDivElement>(null);
  const pendingScrollToDiagnosticsRef = useRef(false);

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    const worker = new Worker(new URL('../workers/wfo.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;

    worker.onmessage = (
      event: MessageEvent<{
        requestId: number;
        portfolioRun: {
          summaries: PortfolioBacktestSummary[];
          diagnostics: CzarWalkForwardDiagnostics | null;
        };
        rawRows: BacktestRow[];
        skipMatrix?: boolean;
        error?: string;
      }>
    ) => {
      if (event.data.requestId !== latestRequestIdRef.current) return;
      if (event.data.error) {
        setDatasetError(event.data.error);
      } else {
        setPortfolioRun(event.data.portfolioRun);
        if (!event.data.skipMatrix) {
          setRawRows(event.data.rawRows);
        }
      }
      setComputingWfo(false);
    };

    worker.onerror = (err) => {
      setDatasetError(
        err.message
          ? `WFO diagnostics worker error: ${err.message}`
          : 'WFO diagnostics worker encountered an error. Click Re-run WFO to retry.'
      );
      setComputingWfo(false);
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    setComputingWfo(true);
    setDatasetError(null);
    const requestId = ++latestRequestIdRef.current;
    const matrixKey = JSON.stringify({
      initialCapital,
      horizonBars,
      inSamplePct,
      feeBps,
      runVersion,
      universeSymbols,
      customKeys: Object.keys(customDatasets).sort(),
      customLengths: Object.values(customDatasets).map((d) => d?.fingerprint ?? ''),
      strategyConfigs,
      riskLimits,
    });
    const skipMatrix = matrixKey === lastMatrixKeyRef.current && rawRows.length > 0;
    lastMatrixKeyRef.current = matrixKey;

    if (workerRef.current) {
      workerRef.current.postMessage({
        requestId,
        initialCapital,
        horizonBars,
        inSamplePct,
        feeBps,
        customDatasets,
        strategyConfigs,
        riskLimits,
        universeSymbols,
        showDiagnostics,
        diagnosticScope,
        skipMatrix,
      });
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || requestId !== latestRequestIdRef.current) return;
      try {
        const nextPortfolio = showDiagnostics
          ? runPortfolioWalkForwardWithDiagnostics(
              initialCapital,
              horizonBars,
              inSamplePct,
              feeBps,
              customDatasets,
              strategyConfigs,
              riskLimits,
              universeSymbols,
              diagnosticScope
            )
          : {
              summaries: runPortfolioWalkForward(
                initialCapital,
                horizonBars,
                inSamplePct,
                feeBps,
                customDatasets,
                strategyConfigs,
                riskLimits,
                universeSymbols
              ),
              diagnostics: null,
            };
        if (cancelled || requestId !== latestRequestIdRef.current) return;
        setPortfolioRun(nextPortfolio);
        if (!skipMatrix) {
          const nextRawRows = runWalkForwardMatrix(
            initialCapital,
            horizonBars,
            inSamplePct,
            feeBps,
            customDatasets,
            strategyConfigs,
            riskLimits,
            universeSymbols
          );
          if (cancelled || requestId !== latestRequestIdRef.current) return;
          setRawRows(nextRawRows);
        }
      } catch (err) {
        setDatasetError(
          err instanceof Error ? err.message : 'Unable to compute Walk-Forward diagnostics.'
        );
      } finally {
        if (!cancelled && requestId === latestRequestIdRef.current) {
          setComputingWfo(false);
        }
      }
    }, 16);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // rawRows.length intentionally omitted to avoid re-triggering on matrix write
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    initialCapital,
    horizonBars,
    inSamplePct,
    feeBps,
    runVersion,
    customDatasets,
    strategyConfigs,
    riskLimits,
    universeSymbols,
    showDiagnostics,
    diagnosticScope,
  ]);

  const portfolioSummaries = portfolioRun.summaries;
  const czarDiagnostics = portfolioRun.diagnostics;

  useEffect(() => {
    if (
      pendingScrollToDiagnosticsRef.current &&
      showDiagnostics &&
      !computingWfo &&
      czarDiagnostics &&
      diagnosticsPanelRef.current
    ) {
      pendingScrollToDiagnosticsRef.current = false;
      diagnosticsPanelRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [showDiagnostics, computingWfo, czarDiagnostics]);

  const rows = useMemo(() => {
    return [...rawRows].sort((a, b) => {
      if (sortBy === 'maxDrawdownPct') {
        return a.maxDrawdownPct - b.maxDrawdownPct;
      }
      return b[sortBy] - a[sortBy];
    });
  }, [rawRows, sortBy]);

  const visibleRows = useMemo(
    () => (symbolFilter === 'ALL' ? rows : rows.filter((r) => r.symbol === symbolFilter)),
    [rows, symbolFilter]
  );

  const bestRow = rows[0];
  const customCount = Object.values(customDatasets).filter(Boolean).length;

  const handleLog = (row: BacktestRow) => {
    onSaveExperiment(row);
    const key = `${row.strategyId}-${row.symbol}`;
    setSavedKey(key);
    window.setTimeout(() => {
      setSavedKey((curr) => (curr === key ? null : curr));
    }, 1500);
  };

  const handleLogPortfolio = (summary: PortfolioBacktestSummary) => {
    onSavePortfolioExperiment(summary);
    const key = `port-${summary.strategyId}`;
    setSavedKey(key);
    window.setTimeout(() => {
      setSavedKey((curr) => (curr === key ? null : curr));
    }, 1500);
  };

  const handleCsvFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (isWfoShadowCsvText(text) && onOpenShadowCsv) {
        const shadowDataset = parseWfoShadowCsv(text, file.name);
        setDatasetError(null);
        onOpenShadowCsv(shadowDataset);
        return;
      }
      const parsed = parseHistoricalOhlcvCsv(text, file.name);
      setCustomDatasets((prev) => ({
        ...prev,
        [csvTargetSymbol]: parsed,
      }));
      setDatasetError(null);
    } catch (err) {
      setDatasetError(err instanceof Error ? err.message : 'Unable to parse CSV file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleLoadSampleScenario = (scenario: SampleScenarioId) => {
    const sample = generateSampleScenarioSeries(scenario, csvTargetSymbol, horizonBars);
    setCustomDatasets((prev) => ({
      ...prev,
      [csvTargetSymbol]: sample,
    }));
    setDatasetError(null);
  };

  const timestampMismatchNotice = useMemo(() => {
    const customEntries = Object.entries(customDatasets).filter(([, ds]) => Boolean(ds));
    if (customEntries.length === 0) return null;
    const spyBars =
      customDatasets['SPY']?.rawCandles ?? generateRawSeries('SPY', horizonBars, 409).rawCandles;
    const spyDays = new Set(spyBars.map((b) => b.timestamp.split(' ')[0]));
    const mismatched: string[] = [];
    for (const [sym, ds] of customEntries) {
      if (!ds || sym === 'SPY') continue;
      const days = ds.rawCandles.map((b) => b.timestamp.split(' ')[0]);
      const overlap = days.filter((d) => spyDays.has(d)).length;
      if (days.length > 0 && overlap === 0) {
        const rangeLabel = `${days[0]}..${days[days.length - 1]}`;
        mismatched.push(`${sym} (${rangeLabel})`);
      }
    }
    if (mismatched.length === 0) return null;
    return `Timestamp mismatch with SPY benchmark: ${mismatched.join(', ')} — cross-sectional RLE/beta overlays are muted for unaligned tickers.`;
  }, [customDatasets, horizonBars]);

  const fetchAlpacaDataset = async (sym: SymbolId) => {
    const resp = await fetch(
      `/api/alpaca/bars?symbol=${encodeURIComponent(sym)}&limit=${horizonBars}`
    );
    const data = await parseJsonResponse<{
      bars?: RawCandle[];
      fingerprint?: string;
      error?: string;
    }>(resp, 'Alpaca Bars API');
    if (!resp.ok || !data.bars || data.bars.length < 60) {
      throw new Error(data.error || `Insufficient historical bars returned from Alpaca for ${sym}.`);
    }
    return {
      rawCandles: data.bars,
      fingerprint: data.fingerprint || `alpaca-${sym.toLowerCase()}`,
    };
  };

  const handleLoadAlpacaBars = async () => {
    setLoadingAlpaca(true);
    setDatasetError(null);
    try {
      const sectorBench = getSectorBenchmarkCandidates(csvTargetSymbol).find(
        (id) => id !== 'SPY' && id !== csvTargetSymbol
      );
      const targetsToFetch: SymbolId[] = [csvTargetSymbol];
      if (csvTargetSymbol !== 'SPY') targetsToFetch.push('SPY');
      if (sectorBench) targetsToFetch.push(sectorBench as SymbolId);

      const results = await Promise.allSettled(
        targetsToFetch.map(async (sym) => ({ sym, dataset: await fetchAlpacaDataset(sym) }))
      );

      const primaryResult = results[0];
      if (primaryResult.status !== 'fulfilled') {
        throw primaryResult.reason;
      }

      const updates: CustomDatasetMap = {};
      for (const r of results) {
        if (r.status === 'fulfilled') {
          updates[r.value.sym] = r.value.dataset;
        }
      }
      setCustomDatasets((prev) => ({
        ...prev,
        ...updates,
      }));
    } catch (err) {
      setDatasetError(err instanceof Error ? err.message : 'Failed to fetch Alpaca bars.');
    } finally {
      setLoadingAlpaca(false);
    }
  };

  const handleExportWfoShadowCsv = () => {
    if (!czarDiagnostics || czarDiagnostics.attributionRecords.length === 0) return;
    const prov = czarDiagnostics.modelProvenance ?? buildModelProvenance('1.9.1');
    const header = [
      'Scope',
      'Strategy',
      'StrategyVersion',
      'CzarModel',
      'CzarFactorVersion',
      'YieldFractureVersion',
      'CodeFingerprint',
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
      'ExitReason',
      'BarsHeld',
      'VirtualNetPnlPct',
      'OutcomeLabel',
      'CR_HorizonBars',
      'CR_RemainingMins',
      'CR_TruncMode',
      'CR_P_TP',
      'CR_P_SL',
      'CR_S_H',
      'CR_P_TruncPos',
      'CR_P_Win',
      'CR_NetEvBps',
    ];
    const fmt = (v: number | undefined, d = 4) =>
      typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : '';
    const esc = (v: string | number | undefined) => {
      const s = v === undefined || v === null ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rowsCsv = czarDiagnostics.attributionRecords.map((r: CzarAttributionRecord) =>
      [
        czarDiagnostics.scopeLabel,
        r.strategyId,
        prov.strategyVersion,
        prov.czarModel,
        prov.czarFactorVersion,
        prov.yieldFractureVersion,
        prov.codeFingerprint,
        r.symbol,
        r.openedAtTimestamp,
        r.openedAtIndex,
        r.status,
        r.finalAction,
        r.blockedStage,
        r.admissionEffect,
        fmt(r.preCzarBuyProb, 4),
        fmt(r.postCzarBuyProb, 4),
        fmt(r.czarScoreDelta, 3),
        fmt(r.czarSizeScale, 3),
        fmt(r.metaPassProb, 4),
        fmt(r.netEvBps, 2),
        fmt(r.czarFactor, 3),
        fmt(r.czarYield, 4),
        fmt(r.czarElasticEnergy, 4),
        fmt(r.czarFracturePower, 4),
        fmt(r.czarLiquidityFriction, 4),
        r.czarLiquidityRegime ?? '',
        r.czarElasticState ?? '',
        fmt(r.czarTrendDelta, 3),
        fmt(r.czarVolZ, 3),
        fmt(r.czarRegimeScale, 4),
        r.regime ?? '',
        fmt(r.atrPct20Norm, 3),
        fmt(r.breadthSupport, 4),
        r.volumeSource ?? '',
        fmt(r.obsRangeImpactZ, 3),
        r.obsSectorBench ?? '',
        fmt(r.obsSectorRes4Bps, 2),
        fmt(r.rleRaw, 4),
        fmt(r.rleZ, 3),
        fmt(r.rleRankPct, 1),
        fmt(r.rlePersistence, 3),
        fmt(r.rleInfoRatio, 3),
        fmt(r.laaScore, 3),
        fmt(r.cisScore, 3),
        fmt(r.vtpScore, 3),
        fmt(r.preQuantBuyProb, 4),
        fmt(r.postQuantBuyProb, 4),
        fmt(r.quantScoreDelta, 3),
        fmt(r.quantSizeScale, 3),
        r.quantAdmissionEffect ?? '',
        r.exitReason ?? '',
        r.barsHeld,
        fmt(r.virtualNetPnlPct, 3),
        r.outcomeLabel ?? '',
        r.competingRisksShadow ? r.competingRisksShadow.horizonBars : '',
        r.competingRisksShadow ? r.competingRisksShadow.remainingMinutesToFlatten : '',
        r.competingRisksShadow ? r.competingRisksShadow.truncationMode : '',
        fmt(r.competingRisksShadow?.pTpBeforeSl, 4),
        fmt(r.competingRisksShadow?.pSlBeforeTp, 4),
        fmt(r.competingRisksShadow?.survivalProbH, 4),
        fmt(r.competingRisksShadow?.pTruncPositive, 4),
        fmt(r.competingRisksShadow?.pWin, 4),
        fmt(r.competingRisksShadow?.shadowNetEvBps, 2),
      ]
        .map(esc)
        .join(',')
    );
    downloadTextFile(
      `trading-czar-wfo-shadow-${diagnosticScope.toLowerCase()}.csv`,
      [header.join(','), ...rowsCsv].join('\n'),
      'text/csv;charset=utf-8;'
    );
  };

  return (
    <div className="space-y-6">
      <Surface>
        <SurfaceHeader>
          <div>
            <SurfaceTitle className="text-base">Walk-Forward Out-of-Sample Lab</SurfaceTitle>
            <SurfaceDescription className="font-mono tabular-nums">
              {inSamplePct}/{100 - inSamplePct} IS/OOS split · {feeBps} bps cost stress ·{' '}
              {customCount > 0 ? `${customCount} custom dataset(s) loaded` : 'Simulated series'} · Best OOS Sharpe:{' '}
              {bestRow
                ? `${bestRow.strategyName} on ${bestRow.symbol} (${bestRow.outOfSampleSharpe.toFixed(2)})`
                : '—'}
            </SurfaceDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl<'core' | 'research-equities'>
              ariaLabel="Walk-Forward Universe Scope"
              value={universeScope}
              onChange={(val) => setUniverseScope(val)}
              options={[
                { value: 'core', label: `Core (${activeSymbols?.length ?? CORE_SYMBOL_IDS.length})` },
                {
                  value: 'research-equities',
                  label: `Equities (${researchEligibility?.eligibleEquityCount ?? RESEARCH_EQUITY_IDS.length})`,
                },
              ]}
            />

            <SegmentedControl<number>
              ariaLabel="Horizon bar count"
              value={horizonBars}
              onChange={setHorizonBars}
              mono
              options={[
                { value: 180, label: '180 Bars' },
                { value: 240, label: '240 Bars' },
                { value: 360, label: '360 Bars' },
              ]}
            />

            <SegmentedControl<number>
              ariaLabel="In-sample out-of-sample split"
              value={inSamplePct}
              onChange={setInSamplePct}
              mono
              options={[
                { value: 60, label: '60/40' },
                { value: 65, label: '65/35' },
                { value: 75, label: '75/25' },
              ]}
            />

            <SegmentedControl<number>
              ariaLabel="Fee basis points stress test"
              value={feeBps}
              onChange={setFeeBps}
              mono
              options={[
                { value: 5, label: '5bps' },
                { value: 15, label: '15bps' },
                { value: 30, label: '30bps' },
              ]}
            />

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              aria-label="Sort backtest matrix"
              className="h-8 px-3 text-xs font-medium bg-slate-50 dark:bg-[#070B12] border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
            >
              <option value="outOfSampleSharpe">Sort by OOS Sharpe</option>
              <option value="outOfSampleReturnPct">Sort by OOS Return</option>
              <option value="inSampleReturnPct">Sort by In-Sample Return</option>
              <option value="winRatePct">Sort by Win Rate</option>
              <option value="maxDrawdownPct">Sort by Lowest Drawdown</option>
            </select>

            <select
              value={symbolFilter}
              onChange={(e) => setSymbolFilter(e.target.value)}
              aria-label="Filter backtest matrix by symbol"
              className="h-8 px-3 text-xs font-mono bg-slate-50 dark:bg-[#070B12] border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
            >
              <option value="ALL">All {universeSymbols.length} Tickers</option>
              {universeSymbols.map((sym) => (
                <option key={sym} value={sym}>
                  {sym}
                </option>
              ))}
            </select>

            <Button
              variant="primary"
              size="sm"
              disabled={computingWfo}
              onClick={() => setRunVersion((v) => v + 1)}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${computingWfo ? 'animate-spin' : ''}`} />
              {computingWfo ? 'Computing...' : 'Recompute'}
            </Button>
          </div>
        </SurfaceHeader>

        <div className="border-b border-slate-200/80 dark:border-slate-800/80 desk-surface-muted divide-y divide-slate-200/80 dark:divide-slate-800/80">
          <div className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 mr-1">
                Dataset
              </span>
              <select
                value={csvTargetSymbol}
                onChange={(e) => setCsvTargetSymbol(e.target.value as SymbolId)}
                aria-label="Target symbol for dataset loading"
                className="h-7 px-2.5 text-xs font-mono bg-white dark:bg-[#0B111C] border border-slate-200 dark:border-slate-800 rounded text-slate-900 dark:text-slate-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
              >
                {universeSymbols.map((sym) => (
                  <option key={sym} value={sym}>
                    {sym}
                  </option>
                ))}
              </select>

              <Button variant="outline" size="xs" onClick={() => handleLoadSampleScenario('sideways-chop')}>
                Choppy Range
              </Button>
              <Button variant="outline" size="xs" onClick={() => handleLoadSampleScenario('tech-rally')}>
                Tech Rally
              </Button>
              <Button variant="outline" size="xs" onClick={() => handleLoadSampleScenario('vol-selloff')}>
                Vol Selloff
              </Button>

              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                aria-label="Upload custom OHLCV CSV dataset"
                onChange={handleCsvFileChange}
                className="hidden"
              />
              <Button variant="outline" size="xs" onClick={() => fileInputRef.current?.click()}>
                <Upload className="w-3.5 h-3.5" />
                Upload CSV
              </Button>

              {alpacaConfigured && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={handleLoadAlpacaBars}
                  disabled={loadingAlpaca}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  {loadingAlpaca ? 'Fetching Alpaca...' : 'Fetch Alpaca IEX'}
                </Button>
              )}

              {customCount > 0 && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setCustomDatasets({});
                    setDatasetError(null);
                  }}
                  className="text-rose-600 dark:text-rose-400"
                >
                  <X className="w-3.5 h-3.5" />
                  Reset
                </Button>
              )}
            </div>

            {datasetError && (
              <div role="alert" aria-live="polite" className="text-xs text-rose-600 dark:text-rose-400">
                {datasetError}
              </div>
            )}
            {!datasetError && timestampMismatchNotice && (
              <div role="status" aria-live="polite" className="text-xs text-amber-600 dark:text-amber-400">
                {timestampMismatchNotice}
              </div>
            )}
          </div>

          <div className="px-5 py-2.5 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 mr-1.5">
              Active Gates
            </span>
            {(
              [
                { key: 'useAtrSizingAndStops', label: 'ATR Sizing/Stops' },
                { key: 'useBreadthFilter', label: 'Breadth Gate' },
                { key: 'useTimeOfDayFilter', label: 'Time-of-Day' },
                { key: 'useVwapAnchor', label: 'VWAP Anchor' },
                { key: 'useAdxRegimeGate', label: 'ADX Gate' },
                { key: 'useBetaResidualSpread', label: 'Beta-Residual' },
                { key: 'useMetaLabeling', label: 'Meta-Label' },
                { key: 'useEvKellyGate', label: 'EV/Kelly' },
                { key: 'useCzarFactor', label: 'Czar 2.1' },
                { key: 'useLiveQuantSignals', label: 'Live Quant RLE/LAA/VTP' },
              ] as const
            ).map((item) => {
              const allOn = Object.values(strategyConfigs).every((c) => c[item.key] !== false);
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={allOn}
                  onClick={() => onToggleGlobalFilter(item.key)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] font-mono transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 ${
                    allOn
                      ? 'bg-white text-slate-900 border-slate-300 dark:bg-[#0B111C] dark:text-slate-100 dark:border-slate-700'
                      : 'bg-slate-50/70 text-slate-500 border-slate-200/80 dark:bg-[#070B12] dark:text-slate-400 dark:border-slate-800/80'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      allOn ? 'bg-sky-500 dark:bg-sky-400' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  />
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="border-b border-slate-200/80 dark:border-slate-800/80">
          <div className="px-5 py-3 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Portfolio-Level Multi-Asset Contention (Shared $100,000 Cash Pool)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                All {universeSymbols.length} active symbols compete for capital simultaneously under active Risk Gateway exposure and SPY-correlation limits
              </p>
              {(() => {
                const refProv =
                  portfolioSummaries[0]?.modelProvenance ?? buildModelProvenance('1.9.1');
                const oosSess = portfolioSummaries[0]?.oosSessionCount ?? 0;
                const totalSess = portfolioSummaries[0]?.totalSessionCount ?? 0;
                const oosBars = portfolioSummaries[0]?.oosBars ?? 0;
                return (
                  <p className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Strategy v{refProv.strategyVersion} · Czar {refProv.czarModel} ·{' '}
                    {refProv.czarFactorVersion} · Y/F {refProv.yieldFractureVersion} · Build{' '}
                    {refProv.codeFingerprint} · CR {refProv.competingRisksMode}
                    {oosSess > 0
                      ? ` · OOS ${oosBars}b (${oosSess}/${totalSess} sessions)`
                      : ''}
                  </p>
                );
              })()}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {showDiagnostics && (
                <>
                  <SegmentedControl<'OOS' | 'ALL'>
                    ariaLabel="Diagnostic horizon scope"
                    value={diagnosticScope}
                    onChange={setDiagnosticScope}
                    mono
                    options={[
                      { value: 'OOS', label: 'OOS Only' },
                      { value: 'ALL', label: 'Full Horizon' },
                    ]}
                  />
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={handleExportWfoShadowCsv}
                    disabled={!czarDiagnostics || czarDiagnostics.attributionRecords.length === 0}
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Shadow CSV
                  </Button>
                </>
              )}
              <Button
                variant={showDiagnostics ? 'primary' : 'outline'}
                size="xs"
                onClick={() => {
                  setShowDiagnostics((prev) => {
                    const next = !prev;
                    if (next) {
                      pendingScrollToDiagnosticsRef.current = true;
                    }
                    return next;
                  });
                }}
              >
                <Activity className="w-3.5 h-3.5" />
                {showDiagnostics
                  ? computingWfo
                    ? 'Computing Diagnostics…'
                    : 'Hide Czar Diagnostics'
                  : 'Inspect Czar Diagnostics'}
              </Button>
              {showDiagnostics && !computingWfo && czarDiagnostics && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() =>
                    diagnosticsPanelRef.current?.scrollIntoView({
                      behavior: 'smooth',
                      block: 'start',
                    })
                  }
                >
                  Jump to Panel
                </Button>
              )}
              {onOpenShadowCsv && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => onOpenShadowCsv()}
                >
                  Shadow CSV Forensics
                </Button>
              )}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th scope="col" className="py-2.5 px-4">Strategy Sleeve</th>
                  <th scope="col" className="py-2.5 px-4">Validation Status</th>
                  <th scope="col" className="py-2.5 px-4 text-right">IS Return</th>
                  <th scope="col" className="py-2.5 px-4 text-right">OOS Return</th>
                  <th scope="col" className="py-2.5 px-4 text-right">EW Bench</th>
                  <th scope="col" className="py-2.5 px-4 text-right">Raw 15m / Guarded / Daily SR</th>
                  <th scope="col" className="py-2.5 px-4 text-right">Max DD (OOS)</th>
                  <th scope="col" className="py-2.5 px-4 text-right">OOS Closed / WR / PF</th>
                  <th scope="col" className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {portfolioSummaries.map((s) => {
                  const isClean =
                    s.validationFlags.length === 1 && s.validationFlags[0] === 'Clean Pass';
                  const justSaved = savedKey === `port-${s.strategyId}`;
                  return (
                    <tr
                      key={s.strategyId}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        <div>{s.strategyName} · v{s.strategyVersion}</div>
                        <div className="text-[10px] font-mono font-normal text-slate-500 dark:text-slate-400">
                          {s.modelProvenance?.czarModel ?? '2.2-viscous-elastic'} · {s.oosSessionCount ?? 0} OOS sess
                        </div>
                      </td>
                      <td
                        className={`py-2.5 px-4 font-mono whitespace-nowrap ${
                          isClean
                            ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                            : s.validationStatus === 'SHORT_HORIZON_BEHAVIORAL'
                              ? 'text-sky-600 dark:text-sky-400'
                              : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        <div>{formatValidationStatusLabel(s.validationStatus)}</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          {s.validationFlags.join(' · ')}
                        </div>
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                          s.inSampleReturnPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {s.inSampleReturnPct >= 0 ? '+' : ''}
                        {s.inSampleReturnPct.toFixed(2)}%
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                          s.outOfSampleReturnPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {s.outOfSampleReturnPct >= 0 ? '+' : ''}
                        {s.outOfSampleReturnPct.toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {s.benchmarkOosReturnPct >= 0 ? '+' : ''}
                        {s.benchmarkOosReturnPct.toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        <div>
                          {s.outOfSampleSharpe.toFixed(2)} /{' '}
                          {typeof s.oosGuardedSharpe === 'number'
                            ? s.oosGuardedSharpe.toFixed(2)
                            : 'n/a'}{' '}
                          /{' '}
                          {typeof s.oosDailySharpe === 'number'
                            ? s.oosDailySharpe.toFixed(2)
                            : 'n/a'}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          Sortino {s.outOfSampleSortino.toFixed(2)} · {s.oosActiveBars ?? 0} act/{s.oosBars ?? 0}b
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400">
                        <div>-{(s.oosMaxDrawdownPct ?? s.maxDrawdownPct).toFixed(2)}%</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          All -{s.maxDrawdownPct.toFixed(2)}%
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        <div>
                          {s.oosTradeCount ?? s.tradeCount} tr · {(s.oosWinRatePct ?? s.winRatePct).toFixed(0)}% · {(s.oosProfitFactor ?? s.profitFactor).toFixed(2)} PF
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          IS {s.isTradeCount ?? 0}{(s.oosBoundaryCarryOverCount ?? 0) > 0 ? ` · +${s.oosBoundaryCarryOverCount} carry` : ''} · {s.riskBlockedCount} blk
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleLogPortfolio(s)}
                          className="inline-flex items-center gap-1 rounded-xs text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
                        >
                          {justSaved ? (
                            <>
                              <Check className="w-3 h-3" />
                              Saved
                            </>
                          ) : (
                            <>
                              <BookmarkPlus className="w-3 h-3" />
                              Log Portfolio
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {showDiagnostics && computingWfo && (
            <div className="px-5 py-2.5 border-t border-slate-200/80 dark:border-slate-800/80 desk-surface-muted flex items-center gap-2 text-xs font-mono text-sky-600 dark:text-sky-400">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>
                Computing Czar validation diagnostics ({diagnosticScope}) across{' '}
                {universeSymbols.length} symbols × {horizonBars} bars… (the panel opens automatically below the matrix when ready)
              </span>
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 desk-surface-muted">
                <th scope="col" className="py-2.5 px-4">Strategy</th>
                <th scope="col" className="py-2.5 px-4">Symbol</th>
                <th scope="col" className="py-2.5 px-4">Validation Check</th>
                <th scope="col" className="py-2.5 px-4">Dataset Fingerprint</th>
                <th scope="col" className="py-2.5 px-4 text-right">IS Return</th>
                <th scope="col" className="py-2.5 px-4 text-right">OOS Return</th>
                <th scope="col" className="py-2.5 px-4 text-right">OOS Bench</th>
                <th scope="col" className="py-2.5 px-4 text-right">IS / OOS Sharpe</th>
                <th scope="col" className="py-2.5 px-4 text-right">Max DD</th>
                <th scope="col" className="py-2.5 px-4 text-right">Win Rate</th>
                <th scope="col" className="py-2.5 px-4 text-right">Trades</th>
                <th scope="col" className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
              {visibleRows.map((r) => {
                const rowKey = `${r.strategyId}-${r.symbol}`;
                const justSaved = savedKey === rowKey;
                const isClean =
                  r.validationFlags.length === 1 && r.validationFlags[0] === 'Clean Pass';
                return (
                  <tr
                    key={rowKey}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {r.strategyName} · v{r.strategyVersion}
                    </td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {r.symbol}
                    </td>
                    <td
                      className={`py-2.5 px-4 font-mono text-xs whitespace-nowrap ${
                        isClean
                          ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {r.validationFlags.join(' · ')}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {r.datasetFingerprint}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                        r.inSampleReturnPct >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {r.inSampleReturnPct >= 0 ? '+' : ''}
                      {r.inSampleReturnPct.toFixed(2)}%
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                        r.outOfSampleReturnPct >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {r.outOfSampleReturnPct >= 0 ? '+' : ''}
                      {r.outOfSampleReturnPct.toFixed(2)}%
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {r.benchmarkOosReturnPct >= 0 ? '+' : ''}
                      {r.benchmarkOosReturnPct.toFixed(2)}%
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {r.inSampleSharpe.toFixed(2)} / {r.outOfSampleSharpe.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400">
                      -{r.maxDrawdownPct.toFixed(2)}%
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {r.winRatePct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {r.tradeCount}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => handleLog(r)}
                          className="inline-flex items-center gap-1 rounded-xs text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
                        >
                          {justSaved ? (
                            <>
                              <Check className="w-3 h-3" />
                              Saved
                            </>
                          ) : (
                            <>
                              <BookmarkPlus className="w-3 h-3" />
                              Log Run
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectStrategyAndSymbol(r.strategyId, r.symbol)}
                          className="rounded-xs text-xs font-medium text-slate-900 dark:text-slate-100 underline underline-offset-4 hover:opacity-75 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
                        >
                          Load Desk
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Surface>

      {showDiagnostics && czarDiagnostics && (
        <div ref={diagnosticsPanelRef} className="scroll-mt-4">
        <Surface>
          <SurfaceHeader>
            <div>
              <SurfaceTitle className="text-base">
                Czar {czarDiagnostics.modelProvenance?.czarModel ?? '2.2-viscous-elastic'} Validation Diagnostics ({czarDiagnostics.scopeLabel})
              </SurfaceTitle>
              <SurfaceDescription className="font-mono tabular-nums">
                {czarDiagnostics.modelProvenance
                  ? `Build ${czarDiagnostics.modelProvenance.codeFingerprint} · ${czarDiagnostics.modelProvenance.czarFactorVersion} · Y/F ${czarDiagnostics.modelProvenance.yieldFractureVersion} · `
                  : ''}
                Shadow Candidates: {czarDiagnostics.attributionSummary.totalCandidates} total ·{' '}
                {czarDiagnostics.attributionSummary.resolvedCandidates} resolved · Admitted{' '}
                {czarDiagnostics.attributionSummary.admittedByCzarCount} (
                {czarDiagnostics.attributionSummary.admittedByCzarWinRatePct !== null
                  ? `${czarDiagnostics.attributionSummary.admittedByCzarWinRatePct.toFixed(1)}% WR`
                  : 'n/a'}
                ,{' '}
                {czarDiagnostics.attributionSummary.admittedByCzarAvgPnlPct !== null
                  ? `${czarDiagnostics.attributionSummary.admittedByCzarAvgPnlPct >= 0 ? '+' : ''}${czarDiagnostics.attributionSummary.admittedByCzarAvgPnlPct.toFixed(3)}%`
                  : 'n/a'}
                ) · Rejected {czarDiagnostics.attributionSummary.rejectedByCzarCount} (
                {czarDiagnostics.attributionSummary.rejectedByCzarWinRatePct !== null
                  ? `${czarDiagnostics.attributionSummary.rejectedByCzarWinRatePct.toFixed(1)}% WR`
                  : 'n/a'}
                ,{' '}
                {czarDiagnostics.attributionSummary.rejectedByCzarAvgPnlPct !== null
                  ? `${czarDiagnostics.attributionSummary.rejectedByCzarAvgPnlPct >= 0 ? '+' : ''}${czarDiagnostics.attributionSummary.rejectedByCzarAvgPnlPct.toFixed(3)}%`
                  : 'n/a'}
                ) · Impact Hi/Lo WR:{' '}
                {czarDiagnostics.attributionSummary.highImpactWinRatePct !== null
                  ? `${czarDiagnostics.attributionSummary.highImpactWinRatePct.toFixed(1)}%`
                  : '--'}{' '}
                /{' '}
                {czarDiagnostics.attributionSummary.lowImpactWinRatePct !== null
                  ? `${czarDiagnostics.attributionSummary.lowImpactWinRatePct.toFixed(1)}%`
                  : '--'}
              </SurfaceDescription>
            </div>
          </SurfaceHeader>

          <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
            {/* 1. Stall Exit Counterfactuals */}
            <div>
              <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  1. Stall Exit Counterfactuals (Exit Value Added = R_exit − R_hold)
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      <th scope="col" className="py-2 px-4">Hold Horizon</th>
                      <th scope="col" className="py-2 px-4 text-right">Czar Stall Exits (N)</th>
                      <th scope="col" className="py-2 px-4 text-right">Stall Value Added</th>
                      <th scope="col" className="py-2 px-4 text-right">Stall Beat Hold %</th>
                      <th scope="col" className="py-2 px-4 text-right">In Elastic-Stall State (N / Δ%)</th>
                      <th scope="col" className="py-2 px-4 text-right">Non-Stall Baseline (N / Δ%)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                    {czarDiagnostics.stallExitHorizons.map((row) => (
                      <tr key={row.horizonBars}>
                        <td className="py-2 px-4 text-slate-900 dark:text-slate-100">
                          +{row.horizonBars} {row.horizonBars === 1 ? 'Bar' : 'Bars'}
                        </td>
                        <td className="py-2 px-4 text-right text-slate-600 dark:text-slate-400">
                          {row.stallCount}
                        </td>
                        <td
                          className={`py-2 px-4 text-right ${
                            (row.stallValueAddedPct ?? 0) >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {row.stallValueAddedPct !== null
                            ? `${row.stallValueAddedPct >= 0 ? '+' : ''}${row.stallValueAddedPct.toFixed(3)}%`
                            : '—'}
                        </td>
                        <td className="py-2 px-4 text-right text-slate-700 dark:text-slate-300">
                          {row.stallWinBeatPct !== null ? `${row.stallWinBeatPct.toFixed(1)}%` : '—'}
                        </td>
                        <td className="py-2 px-4 text-right text-slate-700 dark:text-slate-300">
                          {row.elasticStateExitCount} /{' '}
                          {row.elasticStateValueAddedPct !== null
                            ? `${row.elasticStateValueAddedPct >= 0 ? '+' : ''}${row.elasticStateValueAddedPct.toFixed(3)}%`
                            : '—'}
                        </td>
                        <td className="py-2 px-4 text-right text-slate-500 dark:text-slate-400">
                          {row.otherExitCount} /{' '}
                          {row.otherValueAddedPct !== null
                            ? `${row.otherValueAddedPct >= 0 ? '+' : ''}${row.otherValueAddedPct.toFixed(3)}%`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 2. Elastic-Dip Regime Conditioning & Score-Delta Stratification */}
            <div>
              <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  2. Elastic-Dip Regime Conditioning &amp; Score-Delta Stratification
                </h3>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800/80">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <th scope="col" className="py-2 px-4">Elastic-Dip Slice</th>
                        <th scope="col" className="py-2 px-4 text-right">N</th>
                        <th scope="col" className="py-2 px-4 text-right">Win Rate</th>
                        <th scope="col" className="py-2 px-4 text-right">Avg Net %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                      {czarDiagnostics.elasticDipSlices.map((s) => (
                        <tr key={s.id}>
                          <td className="py-1.5 px-4 text-slate-800 dark:text-slate-200">{s.label}</td>
                          <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {s.count}
                          </td>
                          <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {s.winRatePct !== null ? `${s.winRatePct.toFixed(1)}%` : '—'}
                          </td>
                          <td
                            className={`py-1.5 px-4 text-right font-mono tabular-nums ${
                              (s.avgNetPnlPct ?? 0) >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {s.avgNetPnlPct !== null
                              ? `${s.avgNetPnlPct >= 0 ? '+' : ''}${s.avgNetPnlPct.toFixed(3)}%`
                              : '—'}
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
                        <th scope="col" className="py-2 px-4">Regime (Score Δ Stratification)</th>
                        <th scope="col" className="py-2 px-4 text-right">Δ &lt; 0 (N / WR / Avg%)</th>
                        <th scope="col" className="py-2 px-4 text-right">Δ &gt; 0 (N / WR / Avg%)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                      {czarDiagnostics.scoreDeltaByRegime.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="py-4 px-4 text-center text-slate-500 dark:text-slate-400">
                            No score-delta interventions resolved in this window.
                          </td>
                        </tr>
                      ) : (
                        czarDiagnostics.scoreDeltaByRegime.map((r) => (
                          <tr key={r.regime}>
                            <td className="py-1.5 px-4 font-medium text-slate-800 dark:text-slate-200">
                              {r.regime}
                            </td>
                            <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {r.negCount} /{' '}
                              {r.negWinRatePct !== null ? `${r.negWinRatePct.toFixed(0)}%` : '—'} /{' '}
                              {r.negAvgPnlPct !== null
                                ? `${r.negAvgPnlPct >= 0 ? '+' : ''}${r.negAvgPnlPct.toFixed(2)}%`
                                : '—'}
                            </td>
                            <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {r.posCount} /{' '}
                              {r.posWinRatePct !== null ? `${r.posWinRatePct.toFixed(0)}%` : '—'} /{' '}
                              {r.posAvgPnlPct !== null
                                ? `${r.posAvgPnlPct >= 0 ? '+' : ''}${r.posAvgPnlPct.toFixed(2)}%`
                                : '—'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* 3. State-Transition Stability & 4. Thin-Tape / Feed Attribution */}
            <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800/80">
              <div>
                <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    3. Six-State Transition Stability
                  </h3>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {czarDiagnostics.stateStability.totalTransitions} transitions ·{' '}
                    {czarDiagnostics.stateStability.pingPongFlips} 1-bar flips (
                    {czarDiagnostics.stateStability.pingPongRatePct.toFixed(1)}%)
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <th scope="col" className="py-2 px-4">State</th>
                        <th scope="col" className="py-2 px-4 text-right">Bars</th>
                        <th scope="col" className="py-2 px-4 text-right">Share</th>
                        <th scope="col" className="py-2 px-4 text-right">Episodes</th>
                        <th scope="col" className="py-2 px-4 text-right">Mean Dwell</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                      {czarDiagnostics.stateStability.byState.map((st) => (
                        <tr key={st.state}>
                          <td className="py-1.5 px-4 text-slate-800 dark:text-slate-200">{st.state}</td>
                          <td className="py-1.5 px-4 text-right text-slate-600 dark:text-slate-400">
                            {st.barCount}
                          </td>
                          <td className="py-1.5 px-4 text-right text-slate-700 dark:text-slate-300">
                            {st.sharePct.toFixed(1)}%
                          </td>
                          <td className="py-1.5 px-4 text-right text-slate-600 dark:text-slate-400">
                            {st.episodeCount}
                          </td>
                          <td className="py-1.5 px-4 text-right text-slate-800 dark:text-slate-200">
                            {st.avgDwellBars.toFixed(2)}b
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    4. Thin-Tape &amp; Feed Participation Attribution
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <th scope="col" className="py-2 px-4">Liquidity / Feed Bucket</th>
                        <th scope="col" className="py-2 px-4 text-right">N</th>
                        <th scope="col" className="py-2 px-4 text-right">WR</th>
                        <th scope="col" className="py-2 px-4 text-right">Avg Net %</th>
                        <th scope="col" className="py-2 px-4 text-right">Range Impact Z / Exec bps</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                      {czarDiagnostics.thinTapeAttribution.map((row) => (
                        <tr key={row.id}>
                          <td className="py-1.5 px-4 text-slate-800 dark:text-slate-200">{row.label}</td>
                          <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {row.count}
                          </td>
                          <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {row.winRatePct !== null ? `${row.winRatePct.toFixed(1)}%` : '—'}
                          </td>
                          <td
                            className={`py-1.5 px-4 text-right font-mono tabular-nums ${
                              (row.avgNetPnlPct ?? 0) >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {row.avgNetPnlPct !== null
                              ? `${row.avgNetPnlPct >= 0 ? '+' : ''}${row.avgNetPnlPct.toFixed(3)}%`
                              : '—'}
                          </td>
                          <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {row.avgRangeImpactZ !== null ? `${row.avgRangeImpactZ.toFixed(3)}Z` : '—'} /{' '}
                            {row.avgImpactBps !== null ? `${row.avgImpactBps.toFixed(2)}bps` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* 5. Observational Information Theory Quality (Zero Trade Impact) */}
            {(czarDiagnostics.informationTheory || informationTheory) && (
              <div>
                {(() => {
                  const info = czarDiagnostics.informationTheory ?? informationTheory!;
                  return (
                    <>
                      <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          5. Observational Information Theory Quality (Zero Trade Impact)
                        </h3>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {info.symbolCount} symbols · {info.observationCount.toLocaleString()} bar samples ·{' '}
                          Mean H<sub>norm</sub>(4) {info.meanPermutationEntropy4.toFixed(3)}
                          {info.meanPermutationEntropy5 !== null
                            ? ` · H_norm(5) ${info.meanPermutationEntropy5.toFixed(3)}`
                            : ''}
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              <th scope="col" className="py-2 px-4">Conditional Information Test</th>
                              <th scope="col" className="py-2 px-4 text-right">N</th>
                              <th scope="col" className="py-2 px-4 text-right">H(T|X) (bits)</th>
                              <th scope="col" className="py-2 px-4 text-right">H(T|X,Z) (bits)</th>
                              <th scope="col" className="py-2 px-4 text-right">CMI Bias-Adj (bits)</th>
                              <th scope="col" className="py-2 px-4 text-right">Shuffle p95 (bits)</th>
                              <th scope="col" className="py-2 px-4 text-right">ΔH %</th>
                              <th scope="col" className="py-2 px-4 text-right">Incremental</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                            {[...info.metrics, ...(info.metaErrorInfoMetric ? [info.metaErrorInfoMetric] : [])].map(
                              (m) => (
                                <tr key={m.id}>
                                  <td className="py-1.5 px-4 font-sans text-slate-800 dark:text-slate-200">
                                    {m.label}
                                  </td>
                                  <td className="py-1.5 px-4 text-right text-slate-600 dark:text-slate-400">
                                    {m.sampleCount}
                                  </td>
                                  <td className="py-1.5 px-4 text-right text-slate-700 dark:text-slate-300">
                                    {m.baseEntropyBits.toFixed(3)}
                                  </td>
                                  <td className="py-1.5 px-4 text-right text-slate-700 dark:text-slate-300">
                                    {m.fullEntropyBits.toFixed(3)}
                                  </td>
                                  <td className="py-1.5 px-4 text-right font-semibold text-slate-900 dark:text-slate-100">
                                    {m.cmiBiasCorrectedBits.toFixed(4)}
                                  </td>
                                  <td className="py-1.5 px-4 text-right text-slate-500 dark:text-slate-400">
                                    {m.shuffleNullP95Bits.toFixed(4)}
                                  </td>
                                  <td className="py-1.5 px-4 text-right text-sky-600 dark:text-sky-400">
                                    {m.entropyReductionPct.toFixed(2)}%
                                  </td>
                                  <td
                                    className={`py-1.5 px-4 text-right font-semibold ${
                                      m.incrementalSignalDetected
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-slate-500 dark:text-slate-400'
                                    }`}
                                  >
                                    {m.incrementalSignalDetected ? 'Yes (>p95)' : 'Null'}
                                  </td>
                                </tr>
                              )
                            )}
                          </tbody>
                        </table>
                      </div>

                      {(info.lowestEntropySymbols.length > 0 || info.highestEntropySymbols.length > 0) && (
                        <div className="border-t border-slate-200/80 dark:border-slate-800/80 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800/80">
                          <div>
                            <div className="px-4 py-2 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Lowest Permutation Entropy (Most Structured Orderings)
                            </div>
                            <table className="w-full text-left border-collapse">
                              <thead>
                                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                  <th scope="col" className="py-1.5 px-4">Ticker</th>
                                  <th scope="col" className="py-1.5 px-4">Sector</th>
                                  <th scope="col" className="py-1.5 px-4 text-right">H_norm(4)</th>
                                  <th scope="col" className="py-1.5 px-4 text-right">H_norm(5)</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                                {info.lowestEntropySymbols.map((row) => (
                                  <tr key={`low-${row.symbol}`}>
                                    <td className="py-1.5 px-4 font-semibold text-slate-900 dark:text-slate-100">
                                      {row.symbol}
                                    </td>
                                    <td className="py-1.5 px-4 font-sans text-slate-600 dark:text-slate-300">
                                      {row.sector}
                                    </td>
                                    <td className="py-1.5 px-4 text-right text-sky-600 dark:text-sky-400">
                                      {row.hNorm4 !== null ? row.hNorm4.toFixed(3) : '—'}
                                    </td>
                                    <td className="py-1.5 px-4 text-right text-slate-600 dark:text-slate-400">
                                      {row.hNorm5 !== null ? row.hNorm5.toFixed(3) : '—'}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>

                          <div>
                            <div className="px-4 py-2 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Highest Permutation Entropy (Most Random Orderings)
                            </div>
                            <table className="w-full text-left border-collapse">
                              <thead>
                                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                  <th scope="col" className="py-1.5 px-4">Ticker</th>
                                  <th scope="col" className="py-1.5 px-4">Sector</th>
                                  <th scope="col" className="py-1.5 px-4 text-right">H_norm(4)</th>
                                  <th scope="col" className="py-1.5 px-4 text-right">H_norm(5)</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                                {info.highestEntropySymbols.map((row) => (
                                  <tr key={`high-${row.symbol}`}>
                                    <td className="py-1.5 px-4 font-semibold text-slate-900 dark:text-slate-100">
                                      {row.symbol}
                                    </td>
                                    <td className="py-1.5 px-4 font-sans text-slate-600 dark:text-slate-300">
                                      {row.sector}
                                    </td>
                                    <td className="py-1.5 px-4 text-right text-slate-700 dark:text-slate-300">
                                      {row.hNorm4 !== null ? row.hNorm4.toFixed(3) : '—'}
                                    </td>
                                    <td className="py-1.5 px-4 text-right text-slate-600 dark:text-slate-400">
                                      {row.hNorm5 !== null ? row.hNorm5.toFixed(3) : '—'}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            )}

            {/* 6. Spectral Correlation Control Snapshot */}
            {(czarDiagnostics.spectralControl || spectralControl) && (
              <div>
                {(() => {
                  const spec = czarDiagnostics.spectralControl ?? spectralControl!;
                  return (
                    <>
                      <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          6. Spectral Correlation Control Snapshot
                        </h3>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          RMT Sample Regime: {spec.rmtReliability} · {spec.symbolCount} residuals
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-x divide-y lg:divide-y-0 divide-slate-200/80 dark:divide-slate-800/80">
                        <div className="px-4 py-3">
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            RMT Aspect (q)
                          </div>
                          <div className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {spec.qRatio.toFixed(2)}
                          </div>
                          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            T_eff {spec.effectiveObservations.toFixed(0)} · λ+ {spec.mpUpperEdge.toFixed(2)}
                          </div>
                        </div>

                        <div className="px-4 py-3">
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Effective Bets (N_eff)
                          </div>
                          <div className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {spec.effectiveIndependentBets.toFixed(1)} / {spec.symbolCount}
                          </div>
                          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {spec.clusters.length} Laplacian clusters
                          </div>
                        </div>

                        <div className="px-4 py-3">
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Spectral Entropy
                          </div>
                          <div className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {spec.spectralEntropy.toFixed(3)}
                          </div>
                          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            1.00 = isotropic
                          </div>
                        </div>

                        <div className="px-4 py-3">
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Top Mode Share (λ₁)
                          </div>
                          <div className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {(spec.topEigenvalueShare * 100).toFixed(1)}%
                          </div>
                          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {spec.signalEigenvalueCount} modes &gt; λ+
                          </div>
                        </div>

                        <div className="px-4 py-3">
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Mode Stability (v₁)
                          </div>
                          <div className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {spec.eigenvectorStability !== null
                              ? `${(spec.eigenvectorStability * 100).toFixed(0)}%`
                              : '—'}
                          </div>
                          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            Fiedler μ₂ {spec.fiedlerValue.toFixed(3)}
                          </div>
                        </div>

                        <div className="px-4 py-3">
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Hedge Credit / Scale
                          </div>
                          <div className="mt-1 text-base font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                            {spec.signedHedgeReductionPct >= 0 ? '-' : '+'}
                            {Math.abs(spec.signedHedgeReductionPct).toFixed(1)}%
                          </div>
                          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            Scale {spec.diversificationScale.toFixed(2)}×
                          </div>
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>
            )}
          </div>
        </Surface>
        </div>
      )}

      {researchEligibility && (
        <Surface>
          <SurfaceHeader>
            <div>
              <SurfaceTitle className="text-base">
                Phase 1 Equity-Only Research Universe &amp; Eligibility Audit
              </SurfaceTitle>
              <SurfaceDescription>
                Cross-sector research screening before live or WFO symbol admission; ETFs serve strictly as factor benchmarks
              </SurfaceDescription>
            </div>
            <SegmentedControl<'core' | 'research-equities'>
              ariaLabel="Switch Walk-Forward Universe Scope"
              value={universeScope}
              onChange={(val) => setUniverseScope(val)}
              options={[
                { value: 'core', label: `Core (${activeSymbols?.length ?? CORE_SYMBOL_IDS.length})` },
                {
                  value: 'research-equities',
                  label: `Eligible Equities (${researchEligibility.eligibleEquityCount})`,
                },
              ]}
            />
          </SurfaceHeader>

          {(() => {
            const excludedRecords = researchEligibility.records
              .filter((r) => !r.eligibleForTrading)
              .sort((a, b) => {
                if (a.assetClass === 'Equity' && b.assetClass !== 'Equity') return -1;
                if (a.assetClass !== 'Equity' && b.assetClass === 'Equity') return 1;
                return a.symbol.localeCompare(b.symbol);
              });
            const excludedEquityCount = excludedRecords.filter((r) => r.assetClass === 'Equity').length;

            return (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 border-t border-slate-200/80 dark:border-slate-800/80 divide-x divide-y lg:divide-y-0 divide-slate-200/80 dark:divide-slate-800/80">
                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Research Symbols
                    </div>
                    <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {researchEligibility.researchCount}
                    </div>
                    <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {researchEligibility.researchEquityCount} Equities ·{' '}
                      {researchEligibility.researchCount - researchEligibility.researchEquityCount} ETFs
                    </div>
                  </div>

                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Eligible US Equities
                    </div>
                    <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                      {researchEligibility.eligibleEquityCount} / {researchEligibility.researchEquityCount}
                    </div>
                    <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {researchEligibility.researchEquityCount > 0
                        ? `${Math.round((researchEligibility.eligibleEquityCount / researchEligibility.researchEquityCount) * 100)}% admission rate`
                        : '—'}
                    </div>
                  </div>

                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Filtered Equities
                    </div>
                    <div
                      className={`mt-1 text-lg font-semibold font-mono tabular-nums ${
                        excludedEquityCount === 0
                          ? 'text-slate-900 dark:text-slate-100'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {excludedEquityCount}
                    </div>
                    <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {excludedEquityCount === 0 ? 'All equities cleared' : 'Inspect exclusion reasons'}
                    </div>
                  </div>

                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Market Cap Tiers
                    </div>
                    <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {researchEligibility.capTierDistribution.Mega}M /{' '}
                      {researchEligibility.capTierDistribution.Large}L /{' '}
                      {researchEligibility.capTierDistribution.Mid}Mid
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Mega / Large / Mid
                    </div>
                  </div>

                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Volatility Tiers
                    </div>
                    <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {researchEligibility.volatilityTierDistribution.Low}L /{' '}
                      {researchEligibility.volatilityTierDistribution.Moderate}M /{' '}
                      {researchEligibility.volatilityTierDistribution.High}H
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Low / Moderate / High
                    </div>
                  </div>
                </div>

                <div className="border-t border-slate-200/80 dark:border-slate-800/80 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800/80">
                  <div className="lg:col-span-5">
                    <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Sector Eligibility Coverage
                      </h3>
                    </div>
                    <div className="overflow-x-auto max-h-[300px] overflow-y-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            <th scope="col" className="py-2 px-4">Sector</th>
                            <th scope="col" className="py-2 px-4 text-right">Eligible / Total</th>
                            <th scope="col" className="py-2 px-4 text-right">Pass %</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                          {researchEligibility.sectorDistribution.map((sec) => {
                            const pct =
                              sec.researchCount > 0
                                ? Math.round((sec.eligibleCount / sec.researchCount) * 100)
                                : 0;
                            return (
                              <tr key={sec.sector}>
                                <td className="py-1.5 px-4 text-slate-800 dark:text-slate-200">
                                  {sec.sector}
                                </td>
                                <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                  {sec.eligibleCount} / {sec.researchCount}
                                </td>
                                <td
                                  className={`py-1.5 px-4 text-right font-mono tabular-nums font-medium ${
                                    pct === 100
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : pct >= 50
                                        ? 'text-sky-600 dark:text-sky-400'
                                        : 'text-amber-600 dark:text-amber-400'
                                  }`}
                                >
                                  {pct}%
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="lg:col-span-7">
                    <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Excluded Equities &amp; Non-Trading Reference Benchmarks
                      </h3>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {excludedRecords.length} non-admitted
                      </span>
                    </div>
                    <div className="overflow-x-auto max-h-[300px] overflow-y-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            <th scope="col" className="py-2 px-4">Ticker</th>
                            <th scope="col" className="py-2 px-4">Class / Sector</th>
                            <th scope="col" className="py-2 px-4 text-right">Close</th>
                            <th scope="col" className="py-2 px-4 text-right">Med 15m $Vol</th>
                            <th scope="col" className="py-2 px-4 text-right">RTH Bars</th>
                            <th scope="col" className="py-2 px-4">Exclusion Reason</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                          {excludedRecords.map((rec) => (
                            <tr key={rec.symbol}>
                              <td className="py-1.5 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                {rec.symbol}
                              </td>
                              <td className="py-1.5 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                {rec.assetClass === 'Equity' ? rec.sector : `${rec.assetClass}`}
                              </td>
                              <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                {rec.latestClose > 0 ? `$${rec.latestClose.toFixed(2)}` : '—'}
                              </td>
                              <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                {rec.medianBarDollarVol > 0
                                  ? `$${Math.round(rec.medianBarDollarVol).toLocaleString()}`
                                  : '—'}
                              </td>
                              <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                {rec.rthBarCount}
                              </td>
                              <td
                                className={`py-1.5 px-4 text-[11px] ${
                                  rec.assetClass === 'Equity'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {rec.exclusionReasons.join(' · ')}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </>
            );
          })()}
        </Surface>
      )}
    </div>
  );
};
