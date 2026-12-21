import React from 'react';
import { RotateCcw } from 'lucide-react';
import { STRATEGY_LIST } from '../engine/strategies';
import type { MetaLabelWeights, StrategyConfig, StrategyId, StrategyWeights } from '../engine/types';
import { Button } from './ui/Button';
import {
  Surface,
  SurfaceContent,
  SurfaceDescription,
  SurfaceHeader,
  SurfaceTitle,
} from './ui/Surface';
import { Switch } from './ui/Switch';
import { cn } from '../lib/utils';

interface StrategyConfigViewProps {
  activeStrategyId: StrategyId;
  strategyConfig: StrategyConfig;
  allStrategyConfigs?: Record<StrategyId, StrategyConfig>;
  weights: StrategyWeights;
  weightUpdates: number;
  metaWeights: MetaLabelWeights;
  metaUpdates: number;
  metaTruePositives: number;
  metaTotalEvaluated: number;
  metaBrierSum?: number;
  shadowUpdates?: number;
  shadowEvaluated?: number;
  shadowFalseNegatives?: number;
  shadowBrierSum?: number;
  activeShadowCount?: number;
  brierCusum?: number;
  rollingBrierEma?: number;
  cusumLocked?: boolean;
  cusumLockTrips?: number;
  onSelectStrategy: (id: StrategyId) => void;
  onUpdateConfig: (patch: Partial<StrategyConfig>) => void;
  onResetWeights: () => void;
}

export const StrategyConfigView: React.FC<StrategyConfigViewProps> = ({
  activeStrategyId,
  strategyConfig,
  allStrategyConfigs,
  weights,
  weightUpdates,
  metaWeights,
  metaUpdates,
  metaTruePositives,
  metaTotalEvaluated,
  metaBrierSum = 0,
  shadowUpdates = 0,
  shadowEvaluated = 0,
  shadowFalseNegatives = 0,
  shadowBrierSum = 0,
  activeShadowCount = 0,
  brierCusum = 0,
  rollingBrierEma = 0.22,
  cusumLocked = false,
  cusumLockTrips = 0,
  onSelectStrategy,
  onUpdateConfig,
  onResetWeights,
}) => {
  const weightEntries: { key: keyof StrategyWeights; label: string; value: number }[] = [
    { key: 'emaCross', label: 'EMA 9/21 Crossover Weight', value: weights.emaCross },
    { key: 'rsi', label: 'RSI(14) Momentum Weight', value: weights.rsi },
    { key: 'macd', label: 'MACD Histogram Weight', value: weights.macd },
    { key: 'zScore', label: 'Bollinger Z-Score Weight', value: weights.zScore },
    { key: 'volume', label: 'Volume Impulse Weight', value: weights.volume },
    { key: 'bias', label: 'Logistic Intercept Bias', value: weights.bias },
  ];

  const metaEntries: { label: string; value: number }[] = [
    { label: 'Primary Conviction', value: metaWeights.primaryConviction },
    { label: 'ADX Regime Fit', value: metaWeights.trendRegimeFit },
    { label: 'VWAP Fairness', value: metaWeights.vwapFairness },
    { label: 'Breadth Alignment', value: metaWeights.breadthAlignment },
    { label: 'SPY Residual Spread', value: metaWeights.residualSpread },
    { label: 'ER×ATR Chop Penalty', value: metaWeights.volatilityPenalty },
    { label: 'Overlay Alignment', value: metaWeights.overlayAlignment ?? 0 },
    { label: 'Session Censoring', value: metaWeights.sessionCensoringPenalty ?? -1.45 },
  ];

  const metaPrecisionPct =
    metaTotalEvaluated > 0 ? (metaTruePositives / metaTotalEvaluated) * 100 : 0;
  const metaBrier = metaTotalEvaluated > 0 ? metaBrierSum / metaTotalEvaluated : null;
  const shadowFnRatePct =
    shadowEvaluated > 0 ? (shadowFalseNegatives / shadowEvaluated) * 100 : 0;
  const shadowBrier = shadowEvaluated > 0 ? shadowBrierSum / shadowEvaluated : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <Surface className="lg:col-span-7">
        <SurfaceHeader>
          <div>
            <SurfaceTitle className="text-base">Decision Engine &amp; Risk Parameters</SurfaceTitle>
            <SurfaceDescription>
              Select the active AI model and tune execution conviction, sizing, and risk guards.
            </SurfaceDescription>
          </div>
        </SurfaceHeader>

        <SurfaceContent className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {STRATEGY_LIST.map((strat) => {
              const selected = strat.id === activeStrategyId;
              const laneMode = allStrategyConfigs?.[strat.id]?.sleeveMode ?? strat.sleeveMode ?? 'live';
              const isShadowOnly = laneMode === 'shadow-only';
              return (
                <button
                  key={strat.id}
                  type="button"
                  onClick={() => onSelectStrategy(strat.id)}
                  className={cn(
                    'text-left p-4 rounded-lg border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40',
                    selected
                      ? 'border-slate-900 bg-slate-50/95 dark:border-sky-400/60 dark:bg-sky-500/[0.08]'
                      : 'border-slate-200/80 dark:border-slate-800/80 desk-surface-muted hover:border-slate-300 dark:hover:border-slate-700'
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {strat.name}
                    </div>
                    <span
                      className={cn(
                        'font-mono text-[10px] font-semibold tracking-wide shrink-0 mt-0.5',
                        isShadowOnly
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      )}
                    >
                      {isShadowOnly ? 'SHADOW' : 'LIVE'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                    {strat.summary}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="border-t border-slate-200/80 dark:border-slate-800/80 pt-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Execution Lane (Live Test vs. Shadow-Only)
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Shadow-only keeps counterfactual trades, competing risks, and Czar attribution running without live BUY orders, allocator weight, or Alpaca OMS targets.
                </div>
              </div>
              <Switch
                ariaLabel="Toggle sleeve execution lane between Live Test and Shadow-Only"
                checked={(strategyConfig.sleeveMode ?? 'live') === 'live'}
                onCheckedChange={(checked) =>
                  onUpdateConfig({ sleeveMode: checked ? 'live' : 'shadow-only' })
                }
                statusLabel={(strategyConfig.sleeveMode ?? 'live') === 'live' ? 'Live Test' : 'Shadow-Only'}
              />
            </div>
          </div>

          <div className="border-t border-slate-200/80 dark:border-slate-800/80 pt-5 grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <label htmlFor="conf-slider" className="font-medium text-slate-700 dark:text-slate-300">
                  Confidence Threshold
                </label>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {(strategyConfig.confidenceThreshold * 100).toFixed(0)}%
                </span>
              </div>
              <input
                id="conf-slider"
                type="range"
                min={52}
                max={85}
                step={1}
                value={Math.round(strategyConfig.confidenceThreshold * 100)}
                onChange={(e) =>
                  onUpdateConfig({ confidenceThreshold: Number(e.target.value) / 100 })
                }
                className="tc-range"
              />
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                Minimum sigmoid probability required to open or close a position.
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <label htmlFor="size-slider" className="font-medium text-slate-700 dark:text-slate-300">
                  Max Position Allocation
                </label>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {(strategyConfig.maxPositionPct * 100).toFixed(0)}%
                </span>
              </div>
              <input
                id="size-slider"
                type="range"
                min={10}
                max={50}
                step={5}
                value={Math.round(strategyConfig.maxPositionPct * 100)}
                onChange={(e) =>
                  onUpdateConfig({ maxPositionPct: Number(e.target.value) / 100 })
                }
                className="tc-range"
              />
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                Maximum percentage of total portfolio equity allocated per symbol.
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <label htmlFor="sl-slider" className="font-medium text-slate-700 dark:text-slate-300">
                  Stop-Loss Guard
                </label>
                <span className="font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                  -{(strategyConfig.stopLossPct * 100).toFixed(1)}%
                </span>
              </div>
              <input
                id="sl-slider"
                type="range"
                min={10}
                max={80}
                step={2}
                value={Math.round(strategyConfig.stopLossPct * 1000)}
                onChange={(e) =>
                  onUpdateConfig({ stopLossPct: Number(e.target.value) / 1000 })
                }
                className="tc-range"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <label htmlFor="tp-slider" className="font-medium text-slate-700 dark:text-slate-300">
                  Take-Profit Target
                </label>
                <span className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                  +{(strategyConfig.takeProfitPct * 100).toFixed(1)}%
                </span>
              </div>
              <input
                id="tp-slider"
                type="range"
                min={20}
                max={120}
                step={2}
                value={Math.round(strategyConfig.takeProfitPct * 1000)}
                onChange={(e) =>
                  onUpdateConfig({ takeProfitPct: Number(e.target.value) / 1000 })
                }
                className="tc-range"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <label htmlFor="lr-slider" className="font-medium text-slate-700 dark:text-slate-300">
                  Perceptron Learning Rate
                </label>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {strategyConfig.learningRate.toFixed(2)}
                </span>
              </div>
              <input
                id="lr-slider"
                type="range"
                min={1}
                max={20}
                step={1}
                value={Math.round(strategyConfig.learningRate * 100)}
                onChange={(e) =>
                  onUpdateConfig({ learningRate: Number(e.target.value) / 100 })
                }
                className="tc-range"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <label htmlFor="fee-slider" className="font-medium text-slate-700 dark:text-slate-300">
                  Commission &amp; Slippage
                </label>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {strategyConfig.feeBps} bps
                </span>
              </div>
              <input
                id="fee-slider"
                type="range"
                min={0}
                max={25}
                step={1}
                value={strategyConfig.feeBps}
                onChange={(e) => onUpdateConfig({ feeBps: Number(e.target.value) })}
                className="tc-range"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <label htmlFor="meta-slider" className="font-medium text-slate-700 dark:text-slate-300">
                  Meta-Label Precision Gate
                </label>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {(strategyConfig.metaThreshold * 100).toFixed(0)}%
                </span>
              </div>
              <input
                id="meta-slider"
                type="range"
                min={45}
                max={75}
                step={1}
                value={Math.round(strategyConfig.metaThreshold * 100)}
                onChange={(e) => onUpdateConfig({ metaThreshold: Number(e.target.value) / 100 })}
                className="tc-range"
              />
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                Minimum secondary Triple-Barrier pass probability required to allow a BUY entry.
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <label htmlFor="horizon-slider" className="font-medium text-slate-700 dark:text-slate-300">
                  Vertical Time Barrier
                </label>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {strategyConfig.maxHoldingBars} Bars
                </span>
              </div>
              <input
                id="horizon-slider"
                type="range"
                min={6}
                max={32}
                step={2}
                value={strategyConfig.maxHoldingBars}
                onChange={(e) => onUpdateConfig({ maxHoldingBars: Number(e.target.value) })}
                className="tc-range"
              />
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                Max holding bars before vertical barrier exit resolves and labels trade outcome.
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <label htmlFor="ev-floor-slider" className="font-medium text-slate-700 dark:text-slate-300">
                  EV Minimum Floor
                </label>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {(strategyConfig.minEvFloorBps ?? 5).toFixed(0)} bps
                </span>
              </div>
              <input
                id="ev-floor-slider"
                type="range"
                min={0}
                max={30}
                step={1}
                value={Math.round(strategyConfig.minEvFloorBps ?? 5)}
                onChange={(e) => onUpdateConfig({ minEvFloorBps: Number(e.target.value) })}
                className="tc-range"
              />
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                Minimum cost-cleared net EV required to admit a new BUY (damps marginal churn).
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <label htmlFor="ev-mult-slider" className="font-medium text-slate-700 dark:text-slate-300">
                  EV Cost-Buffer Multiplier
                </label>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {(strategyConfig.evBufferMultiplier ?? 0.35).toFixed(2)}×
                </span>
              </div>
              <input
                id="ev-mult-slider"
                type="range"
                min={25}
                max={150}
                step={5}
                value={Math.round((strategyConfig.evBufferMultiplier ?? 0.35) * 100)}
                onChange={(e) =>
                  onUpdateConfig({ evBufferMultiplier: Number(e.target.value) / 100 })
                }
                className="tc-range"
              />
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                Scales the EV admission floor as a multiple of estimated round-trip friction.
              </p>
            </div>
          </div>

          <div className="border-t border-slate-200/80 dark:border-slate-800/80 pt-5 space-y-3.5">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Synergistic Entry &amp; Sizing Filters
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
              <div className="flex items-center justify-between gap-4 py-2.5">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    ATR Volatility-Adjusted Sizing &amp; Stops
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Scales position size down and widens stops/targets on high-ATR movers like TSLA &amp; NVDA.
                  </div>
                </div>
                <Switch
                  ariaLabel="Toggle ATR Volatility-Adjusted Sizing and Stops"
                  checked={strategyConfig.useAtrSizingAndStops}
                  onCheckedChange={(checked) => onUpdateConfig({ useAtrSizingAndStops: checked })}
                  statusLabel={strategyConfig.useAtrSizingAndStops ? 'Enabled' : 'Fixed %'}
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-2.5">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Cross-Asset Market Breadth &amp; SPY Beta Gate
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Dampens trend scaling and raises entry hurdles during weak breadth (&lt;35% above EMA 21) and high SPY correlation.
                  </div>
                </div>
                <Switch
                  ariaLabel="Toggle Cross-Asset Market Breadth and SPY Beta Gate"
                  checked={strategyConfig.useBreadthFilter}
                  onCheckedChange={(checked) => onUpdateConfig({ useBreadthFilter: checked })}
                  statusLabel={strategyConfig.useBreadthFilter ? 'Enabled' : 'Off'}
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-2.5">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Time-of-Day Regime Interaction
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Boosts trend breakout weight during Open Drive/Power Hour and pivots toward Z-Score reversion with tighter hurdles during Midday Chop.
                  </div>
                </div>
                <Switch
                  ariaLabel="Toggle Time-of-Day Regime Interaction"
                  checked={strategyConfig.useTimeOfDayFilter}
                  onCheckedChange={(checked) => onUpdateConfig({ useTimeOfDayFilter: checked })}
                  statusLabel={strategyConfig.useTimeOfDayFilter ? 'Enabled' : 'Off'}
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-2.5">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Session VWAP Institutional Anchor
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Rewards entries near intraday volume-weighted fair value (VWAP) and penalizes chasing stretched spikes (&gt;2.2% above VWAP).
                  </div>
                </div>
                <Switch
                  ariaLabel="Toggle Session VWAP Institutional Anchor"
                  checked={strategyConfig.useVwapAnchor}
                  onCheckedChange={(checked) => onUpdateConfig({ useVwapAnchor: checked })}
                  statusLabel={strategyConfig.useVwapAnchor ? 'Enabled' : 'Off'}
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-2.5">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    ADX(14) Trend vs. Chop Gate
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Amplifies trend momentum when ADX &ge; 25 and suppresses false breakouts in sideways chop when ADX &lt; 18.
                  </div>
                </div>
                <Switch
                  ariaLabel="Toggle ADX(14) Trend vs Chop Gate"
                  checked={strategyConfig.useAdxRegimeGate}
                  onCheckedChange={(checked) => onUpdateConfig({ useAdxRegimeGate: checked })}
                  statusLabel={strategyConfig.useAdxRegimeGate ? 'Enabled' : 'Off'}
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-2.5">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Cross-Asset SPY Beta-Residual Alpha
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Trades rolling beta-neutral residual Z-score dislocations relative to SPY instead of chasing market-wide moves.
                  </div>
                </div>
                <Switch
                  ariaLabel="Toggle Cross-Asset SPY Beta-Residual Alpha"
                  checked={strategyConfig.useBetaResidualSpread}
                  onCheckedChange={(checked) => onUpdateConfig({ useBetaResidualSpread: checked })}
                  statusLabel={strategyConfig.useBetaResidualSpread ? 'Enabled' : 'Off'}
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-2.5">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Causal Triple-Barrier Meta-Label Gate
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Secondary precision classifier trained strictly on resolved TP/SL/Time-Barrier exits to veto low-quality BUY setups.
                  </div>
                </div>
                <Switch
                  ariaLabel="Toggle Causal Triple-Barrier Meta-Label Gate"
                  checked={strategyConfig.useMetaLabeling}
                  onCheckedChange={(checked) => onUpdateConfig({ useMetaLabeling: checked })}
                  statusLabel={strategyConfig.useMetaLabeling ? 'Enabled' : 'Off'}
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-2.5">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Cost-Cleared EV &amp; Fractional Kelly Gate
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Blocks late-session or thin-IEX flips unless horizon-adjusted EV clears 2× fee + impact, and scales sizing via half-Kelly.
                  </div>
                </div>
                <Switch
                  ariaLabel="Toggle Cost-Cleared EV and Fractional Kelly Gate"
                  checked={strategyConfig.useEvKellyGate !== false}
                  onCheckedChange={(checked) => onUpdateConfig({ useEvKellyGate: checked })}
                  statusLabel={strategyConfig.useEvKellyGate !== false ? 'Enabled' : 'Off'}
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-2.5">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Live RLE / LAA / CIS / VTP Alpha Overlay
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Applies causal 2-factor Residual Leadership Efficiency, Liquidity Absorption Asymmetry, Information Surprise, and Volatility Transition Pressure on live BUY admission and sizing.
                  </div>
                </div>
                <Switch
                  ariaLabel="Toggle Live RLE, LAA, CIS, and VTP Alpha Overlay"
                  checked={strategyConfig.useLiveQuantSignals !== false}
                  onCheckedChange={(checked) => onUpdateConfig({ useLiveQuantSignals: checked })}
                  statusLabel={strategyConfig.useLiveQuantSignals !== false ? 'Live Active' : 'Off'}
                />
              </div>
            </div>
          </div>
        </SurfaceContent>
      </Surface>

      <Surface className="lg:col-span-5 flex flex-col justify-between">
        <div>
          <SurfaceHeader>
            <div>
              <SurfaceTitle className="text-base">Online Neural Feature Weights</SurfaceTitle>
              <SurfaceDescription>
                {weightUpdates} online gradient updates applied from closed trades
              </SurfaceDescription>
            </div>
            <Button variant="outline" size="sm" onClick={onResetWeights}>
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Weights
            </Button>
          </SurfaceHeader>

          <SurfaceContent className="space-y-4">
            {weightEntries.map((item) => {
              const normPct = Math.min(100, (Math.abs(item.value) / 2.5) * 100);
              const positive = item.value >= 0;
              return (
                <div key={item.key} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-700 dark:text-slate-300 font-medium">
                      {item.label}
                    </span>
                    <span
                      className={`font-mono font-semibold tabular-nums ${
                        positive
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {positive ? '+' : ''}
                      {item.value.toFixed(3)}
                    </span>
                  </div>
                  <div className="h-1.5 bg-slate-100 dark:bg-[#070B12] border border-slate-200/60 dark:border-slate-800/80 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-150 ${
                        positive
                          ? 'bg-emerald-600 dark:bg-emerald-400'
                          : 'bg-rose-600 dark:bg-rose-400'
                      }`}
                      style={{ width: `${normPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </SurfaceContent>

          <div className="px-5 py-4 border-t border-slate-200/80 dark:border-slate-800/80 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Triple-Barrier Meta-Labeler
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {metaUpdates} barrier updates · {metaTruePositives}/{metaTotalEvaluated} TP wins (
                  {metaPrecisionPct.toFixed(0)}%)
                </div>
              </div>
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                Bias {metaWeights.bias >= 0 ? '+' : ''}
                {metaWeights.bias.toFixed(2)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-[11px]">
              {metaEntries.map((m) => (
                <div key={m.label} className="flex items-center justify-between">
                  <span className="text-slate-600 dark:text-slate-400 truncate pr-2">
                    {m.label}
                  </span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      m.value >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {m.value >= 0 ? '+' : ''}
                    {m.value.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Counterfactual Shadow Labeling
                </span>
                <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {activeShadowCount} open · 0.25/overlap lr
                </span>
              </div>
              <div className="flex items-center justify-between font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                <span>
                  {shadowUpdates} updates · {shadowFalseNegatives}/{shadowEvaluated} FN (
                  {shadowFnRatePct.toFixed(0)}%)
                </span>
                <span>
                  Brier {metaBrier !== null ? metaBrier.toFixed(3) : '—'} live ·{' '}
                  {shadowBrier !== null ? shadowBrier.toFixed(3) : '—'} shadow
                </span>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-1 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Brier CUSUM Calibration Lock
                </span>
                <span
                  className={`font-mono font-semibold ${
                    cusumLocked
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {cusumLocked ? 'DRIFT LOCKED' : 'CALIBRATED'}
                </span>
              </div>
              <div className="flex items-center justify-between font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                <span>
                  CUSUM S={brierCusum.toFixed(3)} · EMA Brier {rollingBrierEma.toFixed(3)}
                </span>
                <span>{cusumLockTrips} lock trip(s)</span>
              </div>
            </div>
          </div>
        </div>

        <div className="px-5 py-4 border-t border-slate-200/80 dark:border-slate-800/80 text-xs text-slate-500 dark:text-slate-400 leading-relaxed desk-surface-muted">
          Primary &amp; Meta-Labeler weights adapt causally from resolved trades and deduplicated counterfactual shadow episodes, and remain frozen during Walk-Forward Out-of-Sample evaluation.
        </div>
      </Surface>
    </div>
  );
};
