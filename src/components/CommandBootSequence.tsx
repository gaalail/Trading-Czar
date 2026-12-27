import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { playHudBoot } from '../lib/hudAudio';

const SESSION_KEY = 'tc_command_boot_seen';

interface CommandBootSequenceProps {
  universeCount: number;
  sleeveCount: number;
  feedLabel: string;
  brokerConnected: boolean;
  paperLocked: boolean;
  replayToken: number;
}

export const CommandBootSequence: React.FC<CommandBootSequenceProps> = ({
  universeCount,
  sleeveCount,
  feedLabel,
  brokerConnected,
  paperLocked,
  replayToken,
}) => {
  const [visible, setVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.sessionStorage.getItem(SESSION_KEY) !== 'true';
    } catch {
      return false;
    }
  });
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (replayToken > 0) {
      setProgress(0);
      setVisible(true);
    }
  }, [replayToken]);

  useEffect(() => {
    if (!visible) return;
    try {
      window.sessionStorage.setItem(SESSION_KEY, 'true');
    } catch {
      // Ignore storage errors
    }

    playHudBoot();

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      setProgress(100);
      const t = window.setTimeout(() => setVisible(false), 450);
      return () => window.clearTimeout(t);
    }

    const start = performance.now();
    const duration = 1200;
    let rafId = 0;
    let hideTimer = 0;

    const tick = (now: number) => {
      const pct = Math.min(100, Math.round(((now - start) / duration) * 100));
      setProgress(pct);
      if (pct < 100) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        hideTimer = window.setTimeout(() => setVisible(false), 240);
      }
    };
    rafId = window.requestAnimationFrame(tick);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setVisible(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(hideTimer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [visible, replayToken]);

  const milestones = [
    {
      label: 'Tracked Market Universe',
      detail: `${universeCount} active symbols`,
      ready: progress >= 22,
    },
    {
      label: 'Strategy Sleeves',
      detail: `${sleeveCount} isolated books`,
      ready: progress >= 48,
    },
    {
      label: 'Market Data Feed',
      detail: feedLabel,
      ready: progress >= 74,
    },
    {
      label: 'Broker Safety Lock',
      detail: brokerConnected
        ? paperLocked
          ? 'Connected · Paper Locked'
          : 'Connected'
        : 'Offline / Local Paper',
      ready: progress >= 95,
    },
  ];

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Trading-Czar command center initialization"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-[#F5F4F0]/95 dark:bg-[#05070B]/96 p-6"
        >
          <div className="relative w-full max-w-md desk-surface hud-brackets hud-chamfer p-6 sm:p-7 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="font-mono text-[10px] tracking-[0.22em] uppercase text-amber-700 dark:text-amber-400">
                  Command Center Initialization
                </div>
                <h2 className="font-display text-xl font-bold tracking-tight text-stone-900 dark:text-amber-50 mt-1">
                  Trading-Czar
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setVisible(false)}
                className="px-2.5 py-1 text-[11px] font-mono uppercase tracking-wider border border-stone-300 dark:border-amber-500/30 text-stone-700 dark:text-amber-300 hover:bg-amber-500/10 rounded-[2px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50"
              >
                Skip
              </button>
            </div>

            <div className="flex justify-center py-2">
              <div className="relative w-28 h-28 flex items-center justify-center">
                <svg viewBox="0 0 120 120" className="w-full h-full" aria-hidden="true">
                  <circle
                    cx="60"
                    cy="60"
                    r="52"
                    fill="none"
                    className="stroke-amber-500/20"
                    strokeWidth="2"
                  />
                  <motion.circle
                    cx="60"
                    cy="60"
                    r="52"
                    fill="none"
                    className="stroke-amber-600 dark:stroke-amber-400"
                    strokeWidth="2.5"
                    strokeDasharray="326.7"
                    strokeDashoffset={326.7 * (1 - progress / 100)}
                    strokeLinecap="butt"
                    transform="rotate(-90 60 60)"
                  />
                  <motion.circle
                    cx="60"
                    cy="60"
                    r="40"
                    fill="none"
                    className="stroke-amber-500/45"
                    strokeWidth="1"
                    strokeDasharray="6 6"
                    animate={{ rotate: 360 }}
                    transition={{ duration: 8, repeat: Infinity, ease: 'linear' }}
                    style={{ transformOrigin: '60px 60px' }}
                  />
                  <circle
                    cx="60"
                    cy="60"
                    r="24"
                    fill="none"
                    className="stroke-amber-500/35"
                    strokeWidth="1.5"
                  />
                </svg>
                <span className="absolute font-mono text-lg font-semibold tabular-nums text-stone-900 dark:text-amber-300">
                  {progress}%
                </span>
              </div>
            </div>

            <div className="space-y-2 border-t border-stone-200 dark:border-amber-500/15 pt-4">
              {milestones.map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-3 text-xs font-mono"
                >
                  <span
                    className={
                      item.ready
                        ? 'text-stone-900 dark:text-amber-100'
                        : 'text-stone-400 dark:text-stone-500'
                    }
                  >
                    {item.ready ? '✓' : '·'} {item.label}
                  </span>
                  <span
                    className={
                      item.ready
                        ? 'text-amber-700 dark:text-amber-400 text-[11px]'
                        : 'text-stone-400 dark:text-stone-600 text-[11px]'
                    }
                  >
                    {item.detail}
                  </span>
                </div>
              ))}
            </div>

            <div className="text-[11px] font-mono text-stone-500 dark:text-stone-400 flex items-center justify-between">
              <span>Press Esc to enter immediately</span>
              <span className="text-amber-700 dark:text-amber-400">
                {progress >= 100 ? 'Ready' : 'Loading workspace'}
              </span>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
