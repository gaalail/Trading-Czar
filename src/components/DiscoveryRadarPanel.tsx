import React, { useMemo, useState } from 'react';
import { HelpCircle, Plus, RefreshCw } from 'lucide-react';
import type { RankedDiscoveryMover } from '../engine/intelligence/discovery';
import { Button } from './ui/Button';
import { SegmentedControl } from './ui/SegmentedControl';
import { Surface, SurfaceDescription, SurfaceHeader, SurfaceTitle } from './ui/Surface';
import { playHudPing } from '../lib/hudAudio';

type RadarFilter = 'passed' | 'momentum' | 'mean-revert' | 'high-rvol' | 'all';

interface DiscoveryRadarPanelProps {
  movers: RankedDiscoveryMover[];
  sourceSummary: string;
  fetchedAt: string | null;
  loading: boolean;
  error: string | null;
  inspectedSymbol: string | null;
  inspectingLoading: boolean;
  universeCount?: number;
  activeSymbols?: string[];
  promotingSymbol?: string | null;
  onRefresh: () => void;
  onInspectTicker: (mover: RankedDiscoveryMover) => void;
  onPromoteTicker?: (symbol: string) => void;
}

function formatCompactVolume(volume: number): string {
  if (volume >= 1_000_000_000) return `${(volume / 1_000_000_000).toFixed(2)}B`;
  if (volume >= 1_000_000) return `${(volume / 1_000_000).toFixed(1)}M`;
  if (volume >= 1_000) return `${(volume / 1_000).toFixed(0)}K`;
  return String(Math.round(volume));
}

export const DiscoveryRadarPanel: React.FC<DiscoveryRadarPanelProps> = ({
  movers,
  sourceSummary,
  fetchedAt,
  loading,
  error,
  inspectedSymbol,
  inspectingLoading,
  universeCount = 20,
  activeSymbols = [],
  promotingSymbol = null,
  onRefresh,
  onInspectTicker,
  onPromoteTicker,
}) => {
  const [filter, setFilter] = useState<RadarFilter>('passed');
  const [showExplain, setShowExplain] = useState(false);

  const activeSet = useMemo(() => new Set(activeSymbols), [activeSymbols]);

  const filteredMovers = useMemo(() => {
    const externalOnly = movers.filter((m) => !activeSet.has(m.symbol));
    if (filter === 'passed') {
      return externalOnly.filter((m) => m.passedLiquidityGate);
    }
    if (filter === 'momentum') {
      return externalOnly.filter((m) => m.passedLiquidityGate && m.strategyFit === 'Momentum');
    }
    if (filter === 'mean-revert') {
      return externalOnly.filter((m) => m.passedLiquidityGate && m.strategyFit === 'Mean-Revert');
    }
    if (filter === 'high-rvol') {
      return externalOnly.filter((m) => m.passedLiquidityGate && m.rvol >= 1.2);
    }
    return externalOnly;
  }, [movers, filter, activeSet]);

  const externalMoversCount = useMemo(
    () => movers.filter((m) => !activeSet.has(m.symbol)).length,
    [movers, activeSet]
  );

  const passedCount = useMemo(
    () => movers.filter((m) => !activeSet.has(m.symbol) && m.passedLiquidityGate).length,
    [movers, activeSet]
  );

  return (
    <Surface as="section">
      <SurfaceHeader>
        <div>
          <div className="flex items-center gap-2">
            <SurfaceTitle>Market-Wide Movers &amp; Discovery Radar</SurfaceTitle>
            <button
              type="button"
              onClick={() => setShowExplain((v) => !v)}
              aria-label="Explain how market-wide discovery works"
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>
          </div>
          <SurfaceDescription className="flex flex-wrap items-center gap-2">
            <span>
              {sourceSummary ||
                `External US equities & ETFs outside your ${universeCount}-ticker active universe`}
            </span>
            {fetchedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {passedCount}/{externalMoversCount} passed liquidity &amp; spread gate
                </span>
              </>
            )}
          </SurfaceDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl<RadarFilter>
            ariaLabel="Filter market discovery candidates"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'passed', label: 'Liquid Only' },
              { value: 'momentum', label: 'Momentum' },
              { value: 'mean-revert', label: 'Mean-Revert' },
              { value: 'high-rvol', label: 'RVOL >= 1.2x' },
              { value: 'all', label: 'All' },
            ]}
          />

          <Button
            variant="outline"
            size="sm"
            onClick={onRefresh}
            disabled={loading}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Scanning...' : 'Scan Market'}
          </Button>
        </div>
      </SurfaceHeader>

      {showExplain && (
        <div className="px-5 py-3 border-b border-slate-200/80 dark:border-slate-800/80 desk-surface-muted text-xs text-slate-600 dark:text-slate-300 leading-relaxed space-y-1">
          <p>
            <strong className="text-slate-900 dark:text-slate-100">How discovery works:</strong>{' '}
            The scanner queries market-wide <strong>Top Movers</strong> and{' '}
            <strong>Most Actives</strong> outside your {universeCount}-ticker active universe,
            normalizing intraday <strong>RVOL</strong> against the elapsed U-shaped regular session curve so morning breakouts register accurately.
          </p>
          <p>
            <strong className="text-slate-900 dark:text-slate-100">Long-Only &amp; Spread Gate:</strong>{' '}
            Filters out tickers below $10.00, 500K volume, or wide live quote spreads (&gt; 35 bps regular session).{' '}
            <strong>Long Fit</strong> separates upside trend breakouts closing near highs (<strong>Momentum</strong>) from stabilizing pullbacks (<strong>Mean-Revert</strong>), while penalizing weak fades pinned near session lows (<strong>Avoid</strong>).
          </p>
        </div>
      )}

      {error && (
        <div
          role="alert"
          aria-live="polite"
          className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 text-xs text-rose-600 dark:text-rose-400"
        >
          {error}
        </div>
      )}

      {loading && movers.length === 0 ? (
        <div className="p-5 space-y-2.5">
          {[0, 1, 2, 3].map((rowIdx) => (
            <div
              key={rowIdx}
              className="h-9 rounded bg-slate-100/80 dark:bg-slate-800/40 opacity-60"
            />
          ))}
        </div>
      ) : filteredMovers.length === 0 ? (
        <div className="px-5 py-10 text-center">
          <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
            No external movers matched the current filter
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Switch to All or run Scan Market to refresh external snapshots.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setFilter('all')}
            className="mt-3"
          >
            Show All Candidates
          </Button>
        </div>
      ) : (
        <div className="flex flex-col xl:flex-row">
          {/* Interactive tactical radar sweep plotting real filtered discovery candidates */}
          <div className="xl:w-64 shrink-0 border-b xl:border-b-0 xl:border-r border-stone-200/80 dark:border-amber-500/15 p-4 flex flex-col items-center justify-center desk-surface-muted">
            <div className="w-full flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.14em] text-amber-700 dark:text-amber-400 mb-2">
              <span>Live Sweep</span>
              <span className="tabular-nums">{filteredMovers.length} blips</span>
            </div>
            <svg
              viewBox="0 0 200 200"
              role="img"
              aria-label={`Discovery radar plotting ${Math.min(24, filteredMovers.length)} external movers by score and momentum`}
              className="w-44 h-44 shrink-0"
            >
              <defs>
                <radialGradient id="tc-radar-bg" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="rgba(245, 158, 11, 0.14)" />
                  <stop offset="100%" stopColor="rgba(5, 7, 11, 0)" />
                </radialGradient>
                <linearGradient id="tc-radar-cone" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="rgba(251, 191, 36, 0)" />
                  <stop offset="100%" stopColor="rgba(251, 191, 36, 0.34)" />
                </linearGradient>
              </defs>
              <circle cx="100" cy="100" r="88" fill="url(#tc-radar-bg)" className="stroke-amber-500/35" strokeWidth="1" />
              <circle cx="100" cy="100" r="62" fill="none" className="stroke-amber-500/20" strokeWidth="0.8" strokeDasharray="3 3" />
              <circle cx="100" cy="100" r="36" fill="none" className="stroke-amber-500/20" strokeWidth="0.8" strokeDasharray="3 3" />
              <line x1="12" y1="100" x2="188" y2="100" className="stroke-amber-500/18" strokeWidth="0.7" />
              <line x1="100" y1="12" x2="100" y2="188" className="stroke-amber-500/18" strokeWidth="0.7" />

              {/* Animated sweep wedge */}
              <g className="tc-radar-sweep">
                <path
                  d="M100,100 L100,12 A88,88 0 0,1 162.2,37.8 Z"
                  fill="url(#tc-radar-cone)"
                />
                <line x1="100" y1="100" x2="100" y2="12" className="stroke-amber-500 dark:stroke-amber-400" strokeWidth="1.2" />
              </g>

              {/* Real mover blips: radius inversely proportional to discoveryScore (higher score = closer to center) */}
              {filteredMovers.slice(0, 24).map((m, idx) => {
                const hashAngle = ((idx * 137.5) % 360) * (Math.PI / 180);
                const normScore = Math.max(0, Math.min(100, m.discoveryScore));
                const rad = 16 + (1 - normScore / 100) * 66;
                const bx = 100 + Math.cos(hashAngle) * rad;
                const by = 100 + Math.sin(hashAngle) * rad;
                const isSel = inspectedSymbol === m.symbol;
                const colorClass =
                  m.strategyFit === 'Momentum'
                    ? 'fill-emerald-500 dark:fill-emerald-400'
                    : m.strategyFit === 'Mean-Revert'
                      ? 'fill-amber-500 dark:fill-amber-400'
                      : 'fill-stone-400 dark:fill-stone-500';
                return (
                  <g
                    key={`blip-${m.symbol}`}
                    onClick={() => {
                      playHudPing();
                      onInspectTicker(m);
                    }}
                    className="cursor-pointer"
                  >
                    <title>{`${m.symbol}: Score ${m.discoveryScore.toFixed(1)}, ${m.changePct >= 0 ? '+' : ''}${m.changePct.toFixed(2)}%`}</title>
                    {isSel && (
                      <circle
                        cx={bx}
                        cy={by}
                        r={8}
                        fill="none"
                        className="stroke-amber-400"
                        strokeWidth={1.2}
                      />
                    )}
                    <circle cx={bx} cy={by} r={isSel ? 4.5 : 3.2} className={colorClass} />
                  </g>
                );
              })}
            </svg>
            <div className="mt-2 flex items-center gap-3 text-[10px] font-mono text-stone-500 dark:text-stone-400">
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                Mom
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 dark:bg-amber-400" />
                Rev
              </span>
              <span>Inner = Higher Score</span>
            </div>
          </div>

          <div className="overflow-x-auto flex-1 min-w-0">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-stone-200 dark:border-amber-500/15 text-[11px] font-medium text-stone-500 dark:text-stone-400 desk-surface-muted">
                <th scope="col" className="py-2.5 px-4">Ticker</th>
                <th scope="col" className="py-2.5 px-4">Discovery Source</th>
                <th scope="col" className="py-2.5 px-4 text-right">Last Price</th>
                <th scope="col" className="py-2.5 px-4 text-right">Day Change</th>
                <th scope="col" className="py-2.5 px-4 text-right" title="Time-of-day session-normalized Relative Volume">
                  Sess RVOL
                </th>
                <th scope="col" className="py-2.5 px-4 text-right" title="Day range width and close position inside day high-low range">
                  Range · Loc
                </th>
                <th scope="col" className="py-2.5 px-4 text-right" title="Live quote bid-ask spread and share volume">
                  Spread · Vol
                </th>
                <th scope="col" className="py-2.5 px-4">Long Fit</th>
                <th scope="col" className="py-2.5 px-4">Gate</th>
                <th scope="col" className="py-2.5 px-4 text-right">Radar Score</th>
                <th scope="col" className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
              {filteredMovers.map((row) => {
                const isInspected = inspectedSymbol === row.symbol;
                const isPromoting = promotingSymbol === row.symbol;
                const cirPct = Math.round(row.closeInRangePct ?? 50);
                return (
                  <tr
                    key={row.symbol}
                    onClick={() => onInspectTicker(row)}
                    className={`cursor-pointer transition-colors ${
                      isInspected
                        ? 'bg-amber-500/10 dark:bg-amber-400/12'
                        : 'hover:bg-stone-50/80 dark:hover:bg-amber-500/[0.04]'
                    }`}
                  >
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {row.symbol}
                      </div>
                      {row.sector && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {row.sector}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {row.sourceLabel}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      ${row.price.toFixed(2)}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono font-medium tabular-nums whitespace-nowrap ${
                        row.changePct >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {row.changePct >= 0 ? '+' : ''}
                      {row.changePct.toFixed(2)}%
                    </td>
                    <td
                      className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap"
                      title={
                        row.rawRvol !== undefined && row.rawRvol !== row.rvol
                          ? `Session-normalized RVOL ${row.rvol.toFixed(2)}x (unadjusted raw ${row.rawRvol.toFixed(2)}x)`
                          : `Session RVOL ${row.rvol.toFixed(2)}x`
                      }
                    >
                      {row.rvol.toFixed(2)}x
                    </td>
                    <td
                      className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap"
                      title={`Day range ${row.rangePct.toFixed(2)}%; trading at ${cirPct}% of today's high-low span`}
                    >
                      {row.rangePct.toFixed(1)}% · {cirPct}% H
                    </td>
                    <td
                      className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap"
                      title={
                        row.spreadBps !== undefined
                          ? `Bid-Ask Spread ${row.spreadBps.toFixed(1)} bps · Volume ${formatCompactVolume(row.volume)}`
                          : `Volume ${formatCompactVolume(row.volume)}`
                      }
                    >
                      <span
                        className={
                          row.spreadBps !== undefined && row.spreadBps > 35
                            ? 'text-amber-600 dark:text-amber-400'
                            : undefined
                        }
                      >
                        {row.spreadBps !== undefined ? `${row.spreadBps.toFixed(1)}bps` : '--'}
                      </span>{' '}
                      · {formatCompactVolume(row.volume)}
                    </td>
                    <td
                      className={`py-2.5 px-4 whitespace-nowrap font-medium ${
                        row.strategyFit === 'Momentum'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : row.strategyFit === 'Mean-Revert'
                            ? 'text-sky-600 dark:text-sky-400'
                            : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {row.strategyFit}
                    </td>
                    <td
                      className={`py-2.5 px-4 whitespace-nowrap font-mono ${
                        row.passedLiquidityGate
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                      title={row.filterReason}
                    >
                      {row.passedLiquidityGate ? 'Pass' : 'Filtered'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      <div className="inline-flex items-center gap-2 justify-end">
                        <div className="w-12 h-1.5 rounded-[1px] bg-stone-200/80 dark:bg-amber-500/15 overflow-hidden hidden sm:block">
                          <div
                            className="h-full bg-amber-600 dark:bg-amber-400 rounded-[1px]"
                            style={{ width: `${Math.max(4, Math.min(100, row.discoveryScore))}%` }}
                          />
                        </div>
                        <span>{row.discoveryScore.toFixed(1)}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          disabled={inspectingLoading && isInspected}
                          onClick={(e) => {
                            e.stopPropagation();
                            onInspectTicker(row);
                          }}
                          className="font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/45 rounded"
                        >
                          {isInspected
                            ? inspectingLoading
                              ? 'Loading...'
                              : 'Inspecting'
                            : 'Inspect'}
                        </button>
                        {onPromoteTicker && (
                          <button
                            type="button"
                            disabled={isPromoting}
                            onClick={(e) => {
                              e.stopPropagation();
                              onPromoteTicker(row.symbol);
                            }}
                            title={`Promote ${row.symbol} into active trading universe`}
                            className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 rounded"
                          >
                            <Plus className="w-3 h-3" />
                            {isPromoting ? 'Adding...' : 'Add'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
      )}
    </Surface>
  );
};
