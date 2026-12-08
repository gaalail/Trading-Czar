import React, { useMemo, useRef, useState } from 'react';
import { BookmarkPlus, Check, RefreshCw, Upload, X } from 'lucide-react';
import {
  CORE_SYMBOL_IDS,
  generateSampleScenarioSeries,
  parseHistoricalOhlcvCsv,
  type SampleScenarioId,
} from '../engine/data/marketData';
import { parseJsonResponse } from '../lib/safeJson';
import {
  runPortfolioWalkForward,
  runWalkForwardMatrix,
  type CustomDatasetMap,
} from '../engine/portfolio';
import type {
  BacktestRow,
  PortfolioBacktestSummary,
  RawCandle,
  RiskLimits,
  StrategyConfig,
  StrategyId,
  SymbolId,
} from '../engine/types';
import { Button } from './ui/Button';
import { SegmentedControl } from './ui/SegmentedControl';
import { Surface, SurfaceDescription, SurfaceHeader, SurfaceTitle } from './ui/Surface';

interface BacktestMatrixViewProps {
  initialCapital: number;
  alpacaConfigured: boolean;
  activeSymbols?: SymbolId[];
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
  ) => void;
  onSelectStrategyAndSymbol: (strategyId: StrategyId, symbol: BacktestRow['symbol']) => void;
  onSaveExperiment: (row: BacktestRow) => void;
  onSavePortfolioExperiment: (summary: PortfolioBacktestSummary) => void;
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
  strategyConfigs,
  riskLimits,
  onToggleGlobalFilter,
  onSelectStrategyAndSymbol,
  onSaveExperiment,
  onSavePortfolioExperiment,
}) => {
  const universeSymbols = useMemo(
    () => (activeSymbols && activeSymbols.length > 0 ? activeSymbols : CORE_SYMBOL_IDS),
    [activeSymbols]
  );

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
  const fileInputRef = useRef<HTMLInputElement>(null);

  const portfolioSummaries = useMemo(() => {
    void runVersion;
    return runPortfolioWalkForward(
      initialCapital,
      horizonBars,
      inSamplePct,
      feeBps,
      customDatasets,
      strategyConfigs,
      riskLimits,
      universeSymbols
    );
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
  ]);

  const rows = useMemo(() => {
    void runVersion;
    const raw = runWalkForwardMatrix(
      initialCapital,
      horizonBars,
      inSamplePct,
      feeBps,
      customDatasets,
      strategyConfigs,
      riskLimits,
      universeSymbols
    );
    return [...raw].sort((a, b) => {
      if (sortBy === 'maxDrawdownPct') {
        return a.maxDrawdownPct - b.maxDrawdownPct;
      }
      return b[sortBy] - a[sortBy];
    });
  }, [
    initialCapital,
    horizonBars,
    inSamplePct,
    feeBps,
    sortBy,
    runVersion,
    customDatasets,
    strategyConfigs,
    riskLimits,
    universeSymbols,
  ]);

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

  const handleLoadAlpacaBars = async () => {
    setLoadingAlpaca(true);
    setDatasetError(null);
    try {
      const resp = await fetch(
        `/api/alpaca/bars?symbol=${encodeURIComponent(csvTargetSymbol)}&limit=${horizonBars}`
      );
      const data = await parseJsonResponse<{
        bars?: RawCandle[];
        fingerprint?: string;
        error?: string;
      }>(resp, 'Alpaca Bars API');
      if (!resp.ok || !data.bars || data.bars.length < 60) {
        throw new Error(data.error || 'Insufficient historical bars returned from Alpaca.');
      }
      setCustomDatasets((prev) => ({
        ...prev,
        [csvTargetSymbol]: {
          rawCandles: data.bars!,
          fingerprint: data.fingerprint || `alpaca-${csvTargetSymbol.toLowerCase()}`,
        },
      }));
    } catch (err) {
      setDatasetError(err instanceof Error ? err.message : 'Failed to fetch Alpaca bars.');
    } finally {
      setLoadingAlpaca(false);
    }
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

            <Button variant="primary" size="sm" onClick={() => setRunVersion((v) => v + 1)}>
              <RefreshCw className="w-3.5 h-3.5" />
              Recompute
            </Button>
          </div>
        </SurfaceHeader>

        <div className="px-5 py-3 border-b border-slate-200/80 dark:border-slate-800/80 desk-surface-muted flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Dataset Target:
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
              Sample: Choppy Range
            </Button>
            <Button variant="outline" size="xs" onClick={() => handleLoadSampleScenario('tech-rally')}>
              Sample: Tech Rally
            </Button>
            <Button variant="outline" size="xs" onClick={() => handleLoadSampleScenario('vol-selloff')}>
              Sample: Vol Selloff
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
                className="border-emerald-500/35 bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/20 dark:bg-emerald-400/15 dark:text-emerald-300 dark:border-emerald-400/35"
              >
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

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-slate-500 dark:text-slate-400 mr-1">Filters:</span>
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
              ] as const
            ).map((item) => {
              const allOn = Object.values(strategyConfigs).every((c) => c[item.key] !== false);
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={allOn}
                  onClick={() => onToggleGlobalFilter(item.key)}
                  className={`px-2 py-1 rounded border text-[11px] font-mono transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 ${
                    allOn
                      ? 'bg-sky-500/12 text-sky-700 border-sky-500/35 dark:bg-sky-400/15 dark:text-sky-300 dark:border-sky-400/35'
                      : 'bg-white text-slate-600 border-slate-200 dark:bg-[#070B12] dark:text-slate-400 dark:border-slate-800'
                  }`}
                >
                  {item.label}: {allOn ? 'ON' : 'OFF'}
                </button>
              );
            })}
          </div>

          {datasetError && (
            <div role="alert" aria-live="polite" className="text-xs text-rose-500 w-full">
              {datasetError}
            </div>
          )}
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
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th scope="col" className="py-2.5 px-4">Strategy Sleeve</th>
                  <th scope="col" className="py-2.5 px-4">Validation</th>
                  <th scope="col" className="py-2.5 px-4 text-right">IS Return</th>
                  <th scope="col" className="py-2.5 px-4 text-right">OOS Return</th>
                  <th scope="col" className="py-2.5 px-4 text-right">EW Bench</th>
                  <th scope="col" className="py-2.5 px-4 text-right">OOS Sharpe / Sortino</th>
                  <th scope="col" className="py-2.5 px-4 text-right">Max DD</th>
                  <th scope="col" className="py-2.5 px-4 text-right">Closed / Blocks</th>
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
                        {s.strategyName} · v{s.strategyVersion}
                      </td>
                      <td
                        className={`py-2.5 px-4 font-mono whitespace-nowrap ${
                          isClean
                            ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {s.validationFlags.join(' · ')}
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
                        {s.outOfSampleSharpe.toFixed(2)} / {s.outOfSampleSortino.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400">
                        -{s.maxDrawdownPct.toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {s.tradeCount} / {s.riskBlockedCount} blk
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
    </div>
  );
};
