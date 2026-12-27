import React from 'react';
import { motion } from 'framer-motion';
import { AnimatedNumber } from './ui/AnimatedNumber';

interface TelemetryCoreRingProps {
  equity: number;
  investedPct: number;
  dayOrReturnPct: number;
  dayOrReturnLabel: string;
  isRunning: boolean;
  autoExecuteAI: boolean;
  openPositions: number;
  stopOrdersCount: number | null;
  discrepancyCount: number;
  brokerConnected: boolean;
  paperLocked: boolean;
  macroStance?: string | null;
  effectiveBets?: number | null;
  symbolCount?: number | null;
  strategyName: string;
  onToggleRun: () => void;
  onJumpToRisk: () => void;
}

export const TelemetryCoreRing: React.FC<TelemetryCoreRingProps> = ({
  equity,
  investedPct,
  dayOrReturnPct,
  dayOrReturnLabel,
  isRunning,
  autoExecuteAI,
  openPositions,
  stopOrdersCount,
  discrepancyCount,
  brokerConnected,
  paperLocked,
  macroStance,
  effectiveBets,
  symbolCount,
  strategyName,
  onToggleRun,
  onJumpToRisk,
}) => {
  const clampedInvested = Math.max(0, Math.min(100, investedPct));
  const outerCirc = 2 * Math.PI * 58;
  const investedOffset = outerCirc * (1 - clampedInvested / 100);
  const stopCoverage =
    stopOrdersCount !== null && openPositions > 0
      ? Math.min(1, stopOrdersCount / openPositions)
      : stopOrdersCount !== null
        ? 1
        : null;
  const midCirc = 2 * Math.PI * 46;
  const stopArcOffset = stopCoverage !== null ? midCirc * (1 - stopCoverage) : midCirc * 0.6;

  return (
    <section
      aria-label="Command telemetry core"
      className="relative desk-surface hud-brackets p-4 sm:p-5 overflow-hidden"
    >
      <div className="flex flex-col lg:flex-row lg:items-center gap-5 lg:gap-7">
        {/* Arc-Reactor inspired concentric SVG core bound 100% to live portfolio metrics */}
        <div className="flex items-center gap-5 shrink-0">
          <div className="relative w-32 h-32 shrink-0 flex items-center justify-center">
            <svg viewBox="0 0 140 140" className="w-full h-full" aria-hidden="true">
              {/* Outer calibrated reticle ticks */}
              {Array.from({ length: 24 }).map((_, i) => {
                const angle = (i * 15 * Math.PI) / 180;
                const r1 = i % 3 === 0 ? 64 : 66;
                const r2 = 68.5;
                return (
                  <line
                    key={i}
                    x1={70 + Math.cos(angle) * r1}
                    y1={70 + Math.sin(angle) * r1}
                    x2={70 + Math.cos(angle) * r2}
                    y2={70 + Math.sin(angle) * r2}
                    className={
                      i % 3 === 0
                        ? 'stroke-amber-600/75 dark:stroke-amber-400/70'
                        : 'stroke-amber-500/28'
                    }
                    strokeWidth={i % 3 === 0 ? 1.5 : 1}
                  />
                );
              })}

              {/* Capital exposure track */}
              <circle
                cx="70"
                cy="70"
                r="58"
                fill="none"
                className="stroke-stone-200 dark:stroke-amber-500/15"
                strokeWidth="4.5"
              />
              <motion.circle
                cx="70"
                cy="70"
                r="58"
                fill="none"
                className="stroke-amber-600 dark:stroke-amber-400"
                strokeWidth="4.5"
                strokeDasharray={outerCirc}
                initial={false}
                animate={{ strokeDashoffset: investedOffset }}
                transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
                transform="rotate(-90 70 70)"
              />

              {/* Stop protection ring */}
              <circle
                cx="70"
                cy="70"
                r="46"
                fill="none"
                className="stroke-stone-200/80 dark:stroke-amber-500/12"
                strokeWidth="2.5"
              />
              <motion.circle
                cx="70"
                cy="70"
                r="46"
                fill="none"
                className={
                  discrepancyCount > 0
                    ? 'stroke-amber-500 dark:stroke-amber-300'
                    : 'stroke-emerald-600 dark:stroke-emerald-400'
                }
                strokeWidth="2.5"
                strokeDasharray={midCirc}
                initial={false}
                animate={{ strokeDashoffset: stopArcOffset }}
                transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
                transform="rotate(-90 70 70)"
              />

              {/* Precision inner mechanical ring */}
              <motion.circle
                cx="70"
                cy="70"
                r="36"
                fill="none"
                className="stroke-amber-500/40"
                strokeWidth="1"
                strokeDasharray="4 6"
                animate={isRunning ? { rotate: 360 } : { rotate: 0 }}
                transition={
                  isRunning
                    ? { duration: 16, repeat: Infinity, ease: 'linear' }
                    : { duration: 0.3 }
                }
                style={{ transformOrigin: '70px 70px' }}
              />
            </svg>

            <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
              <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-amber-700 dark:text-amber-400">
                {isRunning ? 'Active' : 'Standby'}
              </span>
              <span className="font-mono text-sm font-semibold tabular-nums text-stone-900 dark:text-amber-50 leading-tight mt-0.5">
                {clampedInvested.toFixed(0)}%
              </span>
              <span className="font-mono text-[9px] text-stone-500 dark:text-stone-400">
                Deployed
              </span>
            </div>
          </div>

          <div className="min-w-0">
            <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-amber-700 dark:text-amber-400">
              {brokerConnected
                ? paperLocked
                  ? 'Live Paper Broker Locked'
                  : 'Broker Connected'
                : 'Local Desk Telemetry'}
            </div>
            <div className="font-display text-2xl sm:text-3xl font-bold font-mono tabular-nums text-stone-900 dark:text-amber-50 tracking-tight mt-0.5">
              <AnimatedNumber
                value={equity}
                format={(v) =>
                  `$${v.toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}`
                }
              />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs font-mono tabular-nums">
              <span
                className={
                  dayOrReturnPct >= 0
                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                    : 'text-rose-700 dark:text-rose-400 font-semibold'
                }
              >
                {dayOrReturnPct >= 0 ? '+' : ''}
                {dayOrReturnPct.toFixed(2)}% {dayOrReturnLabel}
              </span>
              <span aria-hidden="true" className="text-stone-300 dark:text-amber-500/30">
                /
              </span>
              <span className="text-stone-600 dark:text-stone-300">{strategyName}</span>
            </div>
          </div>
        </div>

        {/* Real telemetry readouts separated cleanly by hairlines */}
        <div className="flex-1 grid grid-cols-2 sm:grid-cols-4 gap-3 lg:gap-4 border-t lg:border-t-0 lg:border-l border-stone-200/80 dark:border-amber-500/15 pt-4 lg:pt-0 lg:pl-6">
          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-stone-500 dark:text-stone-400">
              Engine Mode
            </div>
            <button
              type="button"
              onClick={onToggleRun}
              className="mt-1 font-mono text-sm font-semibold text-stone-900 dark:text-amber-200 hover:text-amber-700 dark:hover:text-amber-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50 rounded-xs text-left"
            >
              {isRunning ? 'Running' : 'Paused'} · {autoExecuteAI ? 'Auto' : 'Manual'}
            </button>
          </div>

          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-stone-500 dark:text-stone-400">
              Positions · Stops
            </div>
            <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-stone-900 dark:text-amber-50">
              {openPositions} Open · {stopOrdersCount !== null ? `${stopOrdersCount} Stops` : 'Paper'}
            </div>
          </div>

          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-stone-500 dark:text-stone-400">
              Reconciliation
            </div>
            <button
              type="button"
              onClick={onJumpToRisk}
              className={`mt-1 font-mono text-sm font-semibold tabular-nums cursor-pointer hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50 rounded-xs text-left ${
                discrepancyCount > 0
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {discrepancyCount > 0
                ? `${discrepancyCount} Discrepanc${discrepancyCount === 1 ? 'y' : 'ies'}`
                : 'Aligned'}
            </button>
          </div>

          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-stone-500 dark:text-stone-400">
              Macro · Eff. Bets
            </div>
            <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-stone-900 dark:text-amber-50">
              {macroStance ?? 'Normal'}
              {effectiveBets != null && symbolCount != null
                ? ` · ${effectiveBets.toFixed(1)}/${symbolCount}`
                : ''}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
