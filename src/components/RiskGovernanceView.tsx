import React from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import type {
  LiveDeskServerState,
  MacroRegimeContext,
  OmsReconciliationSnapshot,
  RiskEvent,
  RiskLimits,
  SpectralControlSummary,
} from '../engine/types';
import { Button } from './ui/Button';
import {
  Surface,
  SurfaceContent,
  SurfaceDescription,
  SurfaceHeader,
  SurfaceTitle,
} from './ui/Surface';
import { Switch } from './ui/Switch';
import { SpectralPriorityShadowSection } from './SpectralPriorityShadowSection';

export interface AlpacaBridgeStatus {
  configured: boolean;
  paperOnlyLocked: boolean;
  feed: string;
  accountConnected?: boolean;
  accountStatus?: string;
  equity?: number;
  buyingPower?: number;
  error?: string;
}

export interface LiveServerMeta {
  active?: boolean;
  lastPollAtIso?: string | null;
  lastFlattenDateEt?: string | null;
  serverTimeEt?: string | null;
  heartbeatAlert?: string | null;
  omsStatus?: OmsReconciliationSnapshot | null;
}

interface RiskGovernanceViewProps {
  limits: RiskLimits;
  riskEvents: RiskEvent[];
  alpacaStatus: AlpacaBridgeStatus;
  serverMeta?: LiveServerMeta;
  omsStatus?: OmsReconciliationSnapshot | null;
  reconcilingOms?: boolean;
  onReconcileOms?: () => void;
  macroContext?: MacroRegimeContext | null;
  spectralControl?: SpectralControlSummary | null;
  volumeFeedMode?: LiveDeskServerState['volumeFeedMode'];
  hasAnyOpenPositions?: boolean;
  onEmergencyFlatten?: () => void;
  onUpdateLimits: (patch: Partial<RiskLimits>) => void;
}

export const RiskGovernanceView: React.FC<RiskGovernanceViewProps> = ({
  limits,
  riskEvents,
  alpacaStatus,
  serverMeta,
  omsStatus,
  reconcilingOms = false,
  onReconcileOms,
  macroContext,
  spectralControl,
  volumeFeedMode,
  hasAnyOpenPositions = false,
  onEmergencyFlatten,
  onUpdateLimits,
}) => {
  const blockedCount = riskEvents.filter((e) => e.status === 'BLOCKED').length;
  const activeOms = omsStatus ?? serverMeta?.omsStatus ?? null;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Surface className="lg:col-span-5">
          <SurfaceHeader>
            <div>
              <SurfaceTitle className="text-base">Fail-Closed Risk Gateway</SurfaceTitle>
              <SurfaceDescription>
                Position-reduction exits bypass BUY-only session &amp; liquidity gates
              </SurfaceDescription>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onEmergencyFlatten && (
                <Button
                  variant="amber"
                  size="sm"
                  onClick={onEmergencyFlatten}
                  disabled={!hasAnyOpenPositions}
                >
                  Flatten All
                </Button>
              )}
              <Button
                variant={limits.halted ? 'positive' : 'destructive'}
                size="sm"
                onClick={() => onUpdateLimits({ halted: !limits.halted })}
              >
                {limits.halted ? (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Resume Gateway
                  </>
                ) : (
                  <>
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Emergency Halt
                  </>
                )}
              </Button>
            </div>
          </SurfaceHeader>

          <SurfaceContent className="space-y-5">
            <div className="grid grid-cols-2 gap-3 text-xs border-b border-slate-200/80 dark:border-slate-800/80 pb-4">
              <div>
                <div className="text-slate-500 dark:text-slate-400">Execution Mode</div>
                <div className="mt-1 font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                  PAPER_ONLY (Locked)
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Gateway Status</div>
                <div
                  className={`mt-1 font-mono font-semibold ${
                    limits.halted
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {limits.halted ? 'HALTED (Buys Blocked · Force Exits Allowed)' : 'ACTIVE (Enforcing)'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Short Selling &amp; Margin</div>
                <div className="mt-1 font-mono font-medium text-slate-900 dark:text-slate-100">
                  Prohibited
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Asset Universe</div>
                <div className="mt-1 font-mono font-medium text-slate-900 dark:text-slate-100">
                  US Equities &amp; ETFs
                </div>
              </div>
              <div className="col-span-2 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                <div className="text-slate-500 dark:text-slate-400">Alpaca Paper Bridge</div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2 font-mono">
                  <span
                    className={
                      alpacaStatus.accountConnected
                        ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                        : alpacaStatus.configured
                          ? 'font-semibold text-amber-600 dark:text-amber-400'
                          : 'text-slate-600 dark:text-slate-300'
                    }
                  >
                    {alpacaStatus.accountConnected
                      ? `Verified Paper Account (${alpacaStatus.accountStatus ?? 'ACTIVE'})`
                      : alpacaStatus.configured
                        ? alpacaStatus.error || 'Keys Present — Checking Paper Account'
                        : 'Not Configured — Using Local Simulator'}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    {alpacaStatus.paperOnlyLocked ? 'PAPER_ONLY URL' : 'URL Blocked'} · Feed{' '}
                    {alpacaStatus.feed.toUpperCase()}
                  </span>
                </div>
                {alpacaStatus.accountConnected && typeof alpacaStatus.equity === 'number' && (
                  <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    Paper Equity ${alpacaStatus.equity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    {typeof alpacaStatus.buyingPower === 'number' &&
                      ` · Buying Power $${alpacaStatus.buyingPower.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </div>
                )}
                {serverMeta?.serverTimeEt && (
                  <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    Durable Server Clock: {serverMeta.serverTimeEt}
                    {serverMeta.lastFlattenDateEt ? ` · Last EOD Flatten ${serverMeta.lastFlattenDateEt}` : ''}
                    {serverMeta.active ? ' · Auto-Scheduler Running' : ' · Scheduler Paused'}
                  </div>
                )}
              </div>

              {(activeOms || onReconcileOms) && (
                <div className="col-span-2 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">
                      Two-Way OMS Reconciliation
                    </span>
                    {onReconcileOms && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={onReconcileOms}
                        disabled={reconcilingOms}
                      >
                        {reconcilingOms ? 'Reconciling…' : 'Reconcile & Sync Stops'}
                      </Button>
                    )}
                  </div>
                  {activeOms ? (
                    <>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                        <span
                          className={
                            activeOms.discrepancyCount > 0 || activeOms.lastSyncError
                              ? 'font-semibold text-amber-600 dark:text-amber-400'
                              : activeOms.brokerConnected
                                ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
                          }
                        >
                          {activeOms.lastSyncError
                            ? activeOms.lastSyncError
                            : activeOms.discrepancyCount === 0
                              ? 'MATCHED (Desk & Broker Aligned)'
                              : `${activeOms.discrepancyCount} Position Mismatch${activeOms.discrepancyCount > 1 ? 'es' : ''}`}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          Stops {activeOms.openStopCount} · Open Orders {activeOms.openOrderCount}
                        </span>
                      </div>
                      {activeOms.positionDiffs.length > 0 && (
                        <div className="mt-1.5 max-h-56 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono text-[11px] tabular-nums pr-0.5">
                          {activeOms.positionDiffs.map((diff) => (
                            <div
                              key={diff.symbol}
                              className="flex items-center justify-between border border-slate-200/80 dark:border-slate-800/80 px-2 py-1"
                            >
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                {diff.symbol}
                              </span>
                              <span
                                className={
                                  diff.status === 'MATCHED'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }
                              >
                                {diff.deskQty}/{diff.brokerQty} · {diff.status}
                                {diff.protectiveStopPrice ? ` · SL $${diff.protectiveStopPrice}` : ''}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      Awaiting first broker order/position reconciliation cycle.
                    </div>
                  )}
                </div>
              )}

              <div className="col-span-2 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">
                    Public Macro &amp; Consolidated Volume Feeds
                  </span>
                  <span
                    className={`font-mono font-semibold ${
                      macroContext?.macroStance === 'Stress'
                        ? 'text-rose-600 dark:text-rose-400'
                        : macroContext?.macroStance === 'Elevated'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {macroContext
                      ? `${macroContext.macroStance} (${Math.round(macroContext.exposureScale * 100)}% Sizing)`
                      : 'Awaiting Public Macro Feed'}
                  </span>
                </div>
                {macroContext && (
                  <div className="mt-1.5 grid grid-cols-5 gap-2 font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-300">
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">VIX</span>
                      {macroContext.vixLevel !== null ? macroContext.vixLevel.toFixed(2) : '--'}
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">US 10Y</span>
                      {macroContext.yield10yPct !== null
                        ? `${macroContext.yield10yPct.toFixed(2)}%`
                        : '--'}
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">2s10s</span>
                      {macroContext.yieldCurve10y2yPct !== null
                        ? `${macroContext.yieldCurve10y2yPct >= 0 ? '+' : ''}${macroContext.yieldCurve10y2yPct.toFixed(2)}%`
                        : '--'}
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">HY OAS</span>
                      {macroContext.hyCreditSpreadPct !== null
                        ? `${macroContext.hyCreditSpreadPct.toFixed(2)}%`
                        : '--'}
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">DXY</span>
                      {macroContext.dxyLevel !== null ? macroContext.dxyLevel.toFixed(1) : '--'}
                    </div>
                  </div>
                )}
                <div className="mt-1.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Volume Source:{' '}
                  {volumeFeedMode === 'alpaca-iex+yahoo'
                    ? 'Alpaca IEX Prices + Yahoo 15m Consolidated Volume'
                    : volumeFeedMode === 'alpaca-sip'
                      ? 'Alpaca SIP Consolidated'
                      : 'Alpaca IEX Single-Venue'}
                  {macroContext && macroContext.sources.length > 0
                    ? ` · Macro: ${macroContext.sources.join(' + ')}`
                    : ''}
                </div>
              </div>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
              <div className="flex items-center justify-between gap-4 py-2.5">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Enforce Regular US Market Hours
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Reject orders outside 09:30–16:00 ET session
                  </div>
                </div>
                <Switch
                  ariaLabel="Toggle Enforce Regular US Market Hours"
                  checked={limits.enforceMarketHours}
                  onCheckedChange={(checked) => onUpdateLimits({ enforceMarketHours: checked })}
                  statusLabel={limits.enforceMarketHours ? 'Enforced' : 'Bypassed'}
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-2.5">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Pre-Close EOD Flatten Guard
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Blocks new buys after 15:40 ET and flattens open longs at 15:45 ET to prevent overnight gap risk
                  </div>
                </div>
                <Switch
                  ariaLabel="Toggle Pre-Close EOD Flatten Guard"
                  checked={limits.flattenBeforeClose}
                  onCheckedChange={(checked) => onUpdateLimits({ flattenBeforeClose: checked })}
                  statusLabel={limits.flattenBeforeClose ? 'Enabled' : 'Off'}
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-2.5">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Macro VIX &amp; Credit Exposure Throttle
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Automatically trims new BUY position sizing under Elevated (85%) or Stress (62%) public macro regimes
                  </div>
                </div>
                <Switch
                  ariaLabel="Toggle Macro VIX and Credit Exposure Throttle"
                  checked={limits.enableMacroRegimeThrottle !== false}
                  onCheckedChange={(checked) =>
                    onUpdateLimits({ enableMacroRegimeThrottle: checked })
                  }
                  statusLabel={limits.enableMacroRegimeThrottle !== false ? 'Active' : 'Off'}
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-2.5">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Spectral Correlation Control
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Scales sizing by residual eigenspectrum bets (N_eff / H_spec) and enforces spectral cluster caps
                  </div>
                </div>
                <Switch
                  ariaLabel="Toggle Spectral Correlation Control"
                  checked={limits.enableSpectralControl !== false}
                  onCheckedChange={(checked) =>
                    onUpdateLimits({ enableSpectralControl: checked })
                  }
                  statusLabel={limits.enableSpectralControl !== false ? 'Active' : 'Off'}
                />
              </div>
            </div>

            <div className="space-y-5 pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
              <div className="space-y-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Intraday Session &amp; Feed Limits
                </div>
                <div>
                  <div className="flex items-center justify-between text-xs mb-2">
                    <label htmlFor="stale-cap" className="font-medium text-slate-700 dark:text-slate-300">
                      Live Feed Stale-Bar Guard
                    </label>
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {limits.maxBarAgeMinutes} min
                    </span>
                  </div>
                  <input
                    id="stale-cap"
                    type="range"
                    min={15}
                    max={120}
                    step={5}
                    value={limits.maxBarAgeMinutes}
                    onChange={(e) =>
                      onUpdateLimits({ maxBarAgeMinutes: Number(e.target.value) })
                    }
                    className="tc-range"
                  />
                  <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Blocks new live buys if Alpaca&apos;s newest bar timestamp lags behind wall clock beyond limit
                  </div>
                </div>
              </div>

              <div className="space-y-3.5 pt-4 border-t border-slate-200/80 dark:border-slate-800/80">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Portfolio &amp; Liquidity Caps
                </div>

                <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <label htmlFor="exp-cap" className="font-medium text-slate-700 dark:text-slate-300">
                    Max Gross Portfolio Exposure
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {(limits.maxPortfolioExposurePct * 100).toFixed(0)}%
                  </span>
                </div>
                <input
                  id="exp-cap"
                  type="range"
                  min={25}
                  max={95}
                  step={5}
                  value={Math.round(limits.maxPortfolioExposurePct * 100)}
                  onChange={(e) =>
                    onUpdateLimits({ maxPortfolioExposurePct: Number(e.target.value) / 100 })
                  }
                  className="tc-range"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <label htmlFor="pos-cap" className="font-medium text-slate-700 dark:text-slate-300">
                    Max Single-Symbol Concentration
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {(limits.maxSinglePositionPct * 100).toFixed(0)}%
                  </span>
                </div>
                <input
                  id="pos-cap"
                  type="range"
                  min={10}
                  max={60}
                  step={5}
                  value={Math.round(limits.maxSinglePositionPct * 100)}
                  onChange={(e) =>
                    onUpdateLimits({ maxSinglePositionPct: Number(e.target.value) / 100 })
                  }
                  className="tc-range"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <label htmlFor="corr-cap" className="font-medium text-slate-700 dark:text-slate-300">
                    Max Correlated SPY-Beta Cluster
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {(limits.maxCorrelatedExposurePct * 100).toFixed(0)}%
                  </span>
                </div>
                <input
                  id="corr-cap"
                  type="range"
                  min={25}
                  max={85}
                  step={5}
                  value={Math.round(limits.maxCorrelatedExposurePct * 100)}
                  onChange={(e) =>
                    onUpdateLimits({ maxCorrelatedExposurePct: Number(e.target.value) / 100 })
                  }
                  className="tc-range"
                />
                <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Caps combined exposure across stocks with &ge; 0.65 rolling correlation to SPY
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <label htmlFor="ord-cap" className="font-medium text-slate-700 dark:text-slate-300">
                    Max Single Order Notional
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    ${limits.maxOrderNotional.toLocaleString()}
                  </span>
                </div>
                <input
                  id="ord-cap"
                  type="range"
                  min={5000}
                  max={60000}
                  step={2500}
                  value={limits.maxOrderNotional}
                  onChange={(e) =>
                    onUpdateLimits({ maxOrderNotional: Number(e.target.value) })
                  }
                  className="tc-range"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <label htmlFor="vol-cap" className="font-medium text-slate-700 dark:text-slate-300">
                    Max Bar Liquidity Participation (Entries)
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {(limits.maxBarVolumePct * 100).toFixed(1)}%
                  </span>
                </div>
                <input
                  id="vol-cap"
                  type="range"
                  min={5}
                  max={100}
                  step={5}
                  value={Math.round(limits.maxBarVolumePct * 1000)}
                  onChange={(e) =>
                    onUpdateLimits({ maxBarVolumePct: Number(e.target.value) / 1000 })
                  }
                  className="tc-range"
                />
              </div>
              </div>

              <div className="space-y-3.5 pt-4 border-t border-slate-200/80 dark:border-slate-800/80">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Cross-Sleeve, Spectral &amp; Drawdown Limits
                </div>

                <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <label htmlFor="desk-exp-cap" className="font-medium text-slate-700 dark:text-slate-300">
                    Max Desk Aggregate Exposure (3 Sleeves)
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {((limits.maxDeskAggregateExposurePct ?? 2.1) * 100).toFixed(0)}%
                  </span>
                </div>
                <input
                  id="desk-exp-cap"
                  type="range"
                  min={100}
                  max={300}
                  step={10}
                  value={Math.round((limits.maxDeskAggregateExposurePct ?? 2.1) * 100)}
                  onChange={(e) =>
                    onUpdateLimits({ maxDeskAggregateExposurePct: Number(e.target.value) / 100 })
                  }
                  className="tc-range"
                />
                <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Prevents all 3 sleeves from simultaneously reaching full 100% risk-on exposure
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <label htmlFor="desk-stack-cap" className="font-medium text-slate-700 dark:text-slate-300">
                    Max Cross-Sleeve Symbol Stack
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {((limits.maxDeskSymbolStackPct ?? 0.75) * 100).toFixed(0)}%
                  </span>
                </div>
                <input
                  id="desk-stack-cap"
                  type="range"
                  min={30}
                  max={150}
                  step={5}
                  value={Math.round((limits.maxDeskSymbolStackPct ?? 0.75) * 100)}
                  onChange={(e) =>
                    onUpdateLimits({ maxDeskSymbolStackPct: Number(e.target.value) / 100 })
                  }
                  className="tc-range"
                />
                <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Caps combined weight of the same symbol summed across Momentum, Z-Score &amp; Ensemble sleeves
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <label htmlFor="sector-cap" className="font-medium text-slate-700 dark:text-slate-300">
                    Max Single-Sector Concentration
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {((limits.maxSectorExposurePct ?? 0.45) * 100).toFixed(0)}%
                  </span>
                </div>
                <input
                  id="sector-cap"
                  type="range"
                  min={25}
                  max={75}
                  step={5}
                  value={Math.round((limits.maxSectorExposurePct ?? 0.45) * 100)}
                  onChange={(e) =>
                    onUpdateLimits({ maxSectorExposurePct: Number(e.target.value) / 100 })
                  }
                  className="tc-range"
                />
                <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Prevents sleeve crowding in a single equity sector (e.g. Semiconductors)
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <label htmlFor="spectral-cluster-cap" className="font-medium text-slate-700 dark:text-slate-300">
                    Max Spectral Cluster Exposure
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {((limits.maxSpectralClusterExposurePct ?? 0.5) * 100).toFixed(0)}%
                  </span>
                </div>
                <input
                  id="spectral-cluster-cap"
                  type="range"
                  min={25}
                  max={80}
                  step={5}
                  value={Math.round((limits.maxSpectralClusterExposurePct ?? 0.5) * 100)}
                  onChange={(e) =>
                    onUpdateLimits({ maxSpectralClusterExposurePct: Number(e.target.value) / 100 })
                  }
                  className="tc-range"
                />
                <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Caps combined exposure inside any empirical co-movement cluster from Graph Laplacian L = D - W
                </div>
              </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-2">
                    <label htmlFor="daily-dd-cap" className="font-medium text-slate-700 dark:text-slate-300">
                      Intraday Daily Drawdown Breaker
                    </label>
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {((limits.maxDailyLossPct ?? 0.025) * 100).toFixed(1)}%
                    </span>
                  </div>
                  <input
                    id="daily-dd-cap"
                    type="range"
                    min={10}
                    max={60}
                    step={5}
                    value={Math.round((limits.maxDailyLossPct ?? 0.025) * 1000)}
                    onChange={(e) =>
                      onUpdateLimits({ maxDailyLossPct: Number(e.target.value) / 1000 })
                    }
                    className="tc-range"
                  />
                  <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Locks new AI BUY entries for the rest of the session if sleeve equity drops past this daily threshold
                  </div>
                </div>
              </div>
            </div>
          </SurfaceContent>
        </Surface>

        <Surface className="lg:col-span-7 flex flex-col">
          <SurfaceHeader>
            <div>
              <SurfaceTitle className="text-base">Risk &amp; Audit Event Log</SurfaceTitle>
              <SurfaceDescription>
                {riskEvents.length} gateway evaluations · {blockedCount} orders blocked
              </SurfaceDescription>
            </div>
          </SurfaceHeader>

          {riskEvents.length === 0 ? (
            <div className="py-16 px-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No order checks recorded yet. Step the market or place a manual order to audit Risk Gateway decisions.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[760px] overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#090E18]">
                    <th scope="col" className="py-2.5 px-4">Time</th>
                    <th scope="col" className="py-2.5 px-4">Symbol</th>
                    <th scope="col" className="py-2.5 px-4">Status</th>
                    <th scope="col" className="py-2.5 px-4">Rule</th>
                    <th scope="col" className="py-2.5 px-4">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                  {riskEvents.map((ev) => (
                    <tr key={ev.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {ev.timestamp}
                      </td>
                      <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {ev.symbol} · {ev.side}
                      </td>
                      <td
                        className={`py-2.5 px-4 font-mono font-semibold whitespace-nowrap ${
                          ev.status === 'APPROVED'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {ev.status}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {ev.rule}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                        {ev.detail}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Surface>
      </div>

      {spectralControl && (() => {
        const symbolMetricsList = Object.values(spectralControl.symbolMetrics ?? {});
        const topHubs = [...symbolMetricsList]
          .sort((a, b) => b.eigenvectorCentrality - a.eigenvectorCentrality)
          .slice(0, 6);
        const topDiversifiers = [...symbolMetricsList]
          .filter((m) => m.mostDiversifyingPeer)
          .sort((a, b) => a.minSignedCorr - b.minSignedCorr)
          .slice(0, 6);

        return (
          <Surface>
            <SurfaceHeader>
              <div>
                <SurfaceTitle className="text-base">
                  Spectral Correlation Control &amp; Residual Risk Attribution
                </SurfaceTitle>
                <SurfaceDescription className="font-mono tabular-nums">
                  {spectralControl.symbolCount} equities · {spectralControl.sampleObservations} observed /{' '}
                  {spectralControl.effectiveObservations.toFixed(1)} effective bars (φ₁ {spectralControl.meanLag1Autocorr.toFixed(2)}, q ={' '}
                  {spectralControl.qRatio.toFixed(2)}) · RMT {spectralControl.rmtReliability} · Marchenko–Pastur λ₊ ={' '}
                  {spectralControl.mpUpperEdge.toFixed(2)} ({spectralControl.signalEigenvalueCount} signal mode
                  {spectralControl.signalEigenvalueCount === 1 ? '' : 's'})
                </SurfaceDescription>
              </div>
              <div className="flex items-center gap-3 shrink-0 font-mono text-xs tabular-nums">
                <span
                  className={
                    spectralControl.rmtReliability === 'Reliable'
                      ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                      : spectralControl.rmtReliability === 'Cautionary'
                        ? 'text-amber-600 dark:text-amber-400 font-medium'
                        : 'text-rose-600 dark:text-rose-400 font-medium'
                  }
                >
                  RMT: {spectralControl.rmtReliability}
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  ·
                </span>
                <span
                  className={`font-semibold ${
                    spectralControl.diversificationScale >= 0.98
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : spectralControl.diversificationScale >= 0.85
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  Sizing Scale {spectralControl.diversificationScale.toFixed(2)}×
                </span>
              </div>
            </SurfaceHeader>

            <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80 dark:divide-slate-800/80 text-xs">
                <div className="px-5 py-3.5">
                  <div className="text-slate-500 dark:text-slate-400">Effective Independent Bets</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {spectralControl.effectiveIndependentBets.toFixed(1)} / {spectralControl.symbolCount}
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    PR {spectralControl.participationRatioBets.toFixed(1)} · {(spectralControl.diversificationRatio * 100).toFixed(0)}% breadth
                  </div>
                </div>
                <div className="px-5 py-3.5">
                  <div className="text-slate-500 dark:text-slate-400">Spectral Entropy</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {spectralControl.spectralEntropy.toFixed(3)}
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    λ₁ {(spectralControl.topEigenvalueShare * 100).toFixed(1)}% · Top 3 {(spectralControl.top3EigenvalueShare * 100).toFixed(1)}%
                  </div>
                </div>
                <div className="px-5 py-3.5">
                  <div className="text-slate-500 dark:text-slate-400">Mode Stability (v₁)</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {spectralControl.eigenvectorStability !== null
                      ? `${(spectralControl.eigenvectorStability * 100).toFixed(1)}%`
                      : 'Warming'}
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Top-2 Subspace{' '}
                    {spectralControl.subspaceOverlapTop2 !== null
                      ? `${(spectralControl.subspaceOverlapTop2 * 100).toFixed(1)}%`
                      : '--'}
                  </div>
                </div>
                <div className="px-5 py-3.5">
                  <div className="text-slate-500 dark:text-slate-400">Signed vs. Pos-Only Vol</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {spectralControl.portfolioVolBps.toFixed(1)} / {spectralControl.positiveOnlyVolBps.toFixed(1)} bps
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    Signed Hedge Credit {spectralControl.signedHedgeReductionPct >= 0 ? '-' : '+'}
                    {Math.abs(spectralControl.signedHedgeReductionPct).toFixed(1)}%
                  </div>
                </div>
                <div className="px-5 py-3.5">
                  <div className="text-slate-500 dark:text-slate-400">Laplacian Fiedler (μ₂)</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {spectralControl.fiedlerValue.toFixed(3)}
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    L = D − W graph coupling
                  </div>
                </div>
                <div className="px-5 py-3.5">
                  <div className="text-slate-500 dark:text-slate-400">Window Stationarity</div>
                  <div
                    className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                      spectralControl.stationarityWarning
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {spectralControl.stationarityRatio.toFixed(2)}×{' '}
                    {spectralControl.stationarityWarning ? 'Shift' : 'Stable'}
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Half-window σ ratio
                  </div>
                </div>
              </div>

              <SpectralPriorityShadowSection spectralControl={spectralControl} />

              <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800/80">
                <div>
                  <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Laplacian Spectral Clusters (W = max(0, ρ))
                    </h3>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {spectralControl.clusters.length} empirical clusters
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          <th scope="col" className="py-2 px-4">Cluster &amp; Members</th>
                          <th scope="col" className="py-2 px-4 text-right">Stocks</th>
                          <th scope="col" className="py-2 px-4 text-right">Internal ρ</th>
                          <th scope="col" className="py-2 px-4 text-right">Exposure</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                        {spectralControl.clusters.map((cl) => (
                          <tr key={cl.clusterId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/35">
                            <td className="py-2 px-4 font-sans font-medium text-slate-800 dark:text-slate-200">
                              {cl.label}
                              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                                {cl.members.slice(0, 7).join(', ')}
                                {cl.members.length > 7 ? ` +${cl.members.length - 7}` : ''}
                              </div>
                            </td>
                            <td className="py-2 px-4 text-right text-slate-600 dark:text-slate-400">
                              {cl.members.length}
                            </td>
                            <td className="py-2 px-4 text-right text-slate-700 dark:text-slate-300">
                              {cl.meanInternalCorr >= 0 ? '+' : ''}
                              {cl.meanInternalCorr.toFixed(2)}
                            </td>
                            <td className="py-2 px-4 text-right font-semibold text-slate-900 dark:text-slate-100">
                              {cl.portfolioExposurePct.toFixed(1)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div>
                  <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Marginal &amp; Component Risk Contribution (Signed Σ)
                    </h3>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      Top {Math.min(10, spectralControl.contributions.length)} contributors
                    </span>
                  </div>
                  <div className="overflow-x-auto max-h-[290px] overflow-y-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          <th scope="col" className="py-2 px-4">Symbol</th>
                          <th scope="col" className="py-2 px-4 text-right">Weight</th>
                          <th scope="col" className="py-2 px-4 text-right">Standalone σ</th>
                          <th scope="col" className="py-2 px-4 text-right">Marginal Risk</th>
                          <th scope="col" className="py-2 px-4 text-right">Risk Share</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                        {spectralControl.contributions.slice(0, 10).map((c) => (
                          <tr key={c.symbol} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/35">
                            <td className="py-2 px-4 font-semibold text-slate-900 dark:text-slate-100">
                              {c.symbol}
                            </td>
                            <td className="py-2 px-4 text-right text-slate-600 dark:text-slate-400">
                              {c.weightPct.toFixed(1)}%
                            </td>
                            <td className="py-2 px-4 text-right text-slate-600 dark:text-slate-400">
                              {c.standaloneVolBps.toFixed(1)} bps
                            </td>
                            <td
                              className={`py-2 px-4 text-right ${
                                c.marginalRiskBps < 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {c.marginalRiskBps >= 0 ? '+' : ''}
                              {c.marginalRiskBps.toFixed(1)} bps
                            </td>
                            <td
                              className={`py-2 px-4 text-right font-semibold ${
                                c.riskContributionPct < 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {c.riskContributionPct.toFixed(1)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {symbolMetricsList.length > 0 && (
                <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800/80">
                  <div>
                    <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Network Centrality Hubs (Shared Factor Exposure)
                      </h3>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        Eigenvector centrality
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            <th scope="col" className="py-2 px-4">Symbol</th>
                            <th scope="col" className="py-2 px-4">Cluster</th>
                            <th scope="col" className="py-2 px-4 text-right">Centrality</th>
                            <th scope="col" className="py-2 px-4 text-right">PC1 Load</th>
                            <th scope="col" className="py-2 px-4 text-right">Mean Signed ρ</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                          {topHubs.map((m) => (
                            <tr key={m.symbol} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/35">
                              <td className="py-2 px-4 font-semibold text-slate-900 dark:text-slate-100">
                                {m.symbol}
                              </td>
                              <td className="py-2 px-4 font-sans text-slate-600 dark:text-slate-300 truncate max-w-[180px]">
                                {m.clusterLabel}
                              </td>
                              <td className="py-2 px-4 text-right font-semibold text-slate-900 dark:text-slate-100">
                                {m.eigenvectorCentrality.toFixed(3)}
                              </td>
                              <td className="py-2 px-4 text-right text-slate-600 dark:text-slate-400">
                                {m.pc1Loading >= 0 ? '+' : ''}
                                {m.pc1Loading.toFixed(2)}
                              </td>
                              <td className="py-2 px-4 text-right text-slate-700 dark:text-slate-300">
                                {m.avgSignedCorr >= 0 ? '+' : ''}
                                {m.avgSignedCorr.toFixed(2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div>
                    <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Top Residual Diversifiers (Signed Hedge Peers)
                      </h3>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        Negative / lowest pair ρ
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            <th scope="col" className="py-2 px-4">Symbol</th>
                            <th scope="col" className="py-2 px-4">Best Diversifying Peer</th>
                            <th scope="col" className="py-2 px-4 text-right">Pair Residual ρ</th>
                            <th scope="col" className="py-2 px-4 text-right">Mean Signed ρ</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                          {topDiversifiers.map((m) => (
                            <tr key={m.symbol} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/35">
                              <td className="py-2 px-4 font-semibold text-slate-900 dark:text-slate-100">
                                {m.symbol}
                              </td>
                              <td className="py-2 px-4 font-semibold text-sky-600 dark:text-sky-400">
                                {m.mostDiversifyingPeer}
                              </td>
                              <td
                                className={`py-2 px-4 text-right font-semibold ${
                                  m.minSignedCorr < 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {m.minSignedCorr >= 0 ? '+' : ''}
                                {m.minSignedCorr.toFixed(2)}
                              </td>
                              <td className="py-2 px-4 text-right text-slate-600 dark:text-slate-400">
                                {m.avgSignedCorr >= 0 ? '+' : ''}
                                {m.avgSignedCorr.toFixed(2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </Surface>
        );
      })()}
    </div>
  );
};
