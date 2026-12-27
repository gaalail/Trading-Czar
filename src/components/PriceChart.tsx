import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type { Candle, TradeFill } from '../engine/types';
import {
  buildCzarBarsCsv,
  computeCzarFactor,
  computeCzarLegacy,
  computeCzarVolumeMultiplier,
  evaluateCzarAblation,
  type CzarAblationDirection,
} from '../engine/intelligence/indicators';
import { downloadTextFile } from '../lib/download';
import { cn } from '../lib/utils';

interface PriceChartProps {
  candles: Candle[];
  trades: TradeFill[];
  symbol: string;
}

type CzarVariant = 'stretch' | 'trend' | 'impulse' | 'legacy';

const CZAR_VARIANT_META: Record<
  CzarVariant,
  { short: string; title: string; gate: number; baseline: number }
> = {
  stretch: {
    short: 'B · Stretch',
    title: 'CF₂ Stretch (Prior-20 Z × Log-MAD Vol / R)',
    gate: 1.75,
    baseline: 0,
  },
  trend: {
    short: 'C · Trend',
    title: 'CF₂ Trend ((EMA9−EMA21)/ATR × Log-MAD Vol / R)',
    gate: 1.75,
    baseline: 0,
  },
  impulse: {
    short: 'Impulse',
    title: 'CF₂ Bar Impulse (Body/ATR + CLV × Log-MAD Vol / R)',
    gate: 1.75,
    baseline: 0,
  },
  legacy: {
    short: 'A · Legacy',
    title: 'Legacy v1 ((1+Z)(1+VolZ) / Regime)',
    gate: 2.0,
    baseline: 1,
  },
};

function resolveCzarValue(c: Candle, variant: CzarVariant): number {
  const volZ = typeof c.czarVolZ === 'number' && Number.isFinite(c.czarVolZ) ? c.czarVolZ : c.volumeZ;
  const scale =
    typeof c.czarRegimeScale === 'number' && Number.isFinite(c.czarRegimeScale)
      ? c.czarRegimeScale
      : 1.0;

  if (variant === 'stretch') {
    if (typeof c.czarFactor === 'number' && Number.isFinite(c.czarFactor)) return c.czarFactor;
    return computeCzarFactor(c.czarPriceZ ?? c.zScore20, volZ, scale);
  }
  if (variant === 'trend') {
    if (typeof c.czarTrend === 'number' && Number.isFinite(c.czarTrend)) return c.czarTrend;
    const safeAtr = Math.max(c.atr14, c.close * 0.001, 1e-4);
    return computeCzarFactor(c.czarEmaAtr ?? (c.ema9 - c.ema21) / safeAtr, volZ, scale);
  }
  if (variant === 'impulse') {
    if (typeof c.czarImpulse === 'number' && Number.isFinite(c.czarImpulse)) return c.czarImpulse;
    const safeAtr = Math.max(c.atr14, c.close * 0.001, 1e-4);
    const raw = 0.65 * ((c.close - c.open) / safeAtr) + 0.35 * (c.clv ?? 0);
    return computeCzarFactor(raw, volZ, scale);
  }
  if (typeof c.czarLegacy === 'number' && Number.isFinite(c.czarLegacy)) return c.czarLegacy;
  return computeCzarLegacy(c.zScore20, c.volumeZ, c.regime);
}

function describeCzarState(
  score: number,
  variant: CzarVariant,
  trendScore: number
): { label: string; tone: string } {
  const gate = CZAR_VARIANT_META[variant].gate;
  if (variant === 'stretch') {
    if (trendScore >= 0.5 && score <= -1.0) {
      return { label: 'Pullback', tone: 'text-sky-600 dark:text-sky-400' };
    }
    if (trendScore <= -0.5 && score >= 1.0) {
      return { label: 'Bounce', tone: 'text-amber-600 dark:text-amber-400' };
    }
  }
  if (score >= gate) {
    return { label: 'Bull Inflection', tone: 'text-emerald-600 dark:text-emerald-400' };
  }
  if (score <= -gate) {
    return { label: 'Bear Inflection', tone: 'text-rose-600 dark:text-rose-400' };
  }
  if (score >= 0.75) {
    return { label: 'Bull Pressure', tone: 'text-emerald-600/85 dark:text-emerald-400/85' };
  }
  if (score <= -0.75) {
    return { label: 'Bear Pressure', tone: 'text-rose-600/85 dark:text-rose-400/85' };
  }
  return { label: 'Neutral', tone: 'text-slate-600 dark:text-slate-300' };
}

export const PriceChart: React.FC<PriceChartProps> = ({ candles, trades, symbol }) => {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [showEma, setShowEma] = useState(true);
  const [showBands, setShowBands] = useState(true);
  const [showVwap, setShowVwap] = useState(true);
  const [showCzar, setShowCzar] = useState(true);
  const [czarVariant, setCzarVariant] = useState<CzarVariant>('stretch');
  const [showAblation, setShowAblation] = useState(false);
  const [ablationDirection, setAblationDirection] = useState<CzarAblationDirection>('momentum');

  const visibleCandles = useMemo(() => candles.slice(-64), [candles]);

  const { tradesByTimestamp, tradesByCandleIndex } = useMemo(() => {
    const byTs = new Map<string, TradeFill[]>();
    const byIdx = new Map<number, TradeFill[]>();
    for (const t of trades) {
      if (t.symbol !== symbol) continue;
      if (t.timestamp) {
        const list = byTs.get(t.timestamp) ?? [];
        list.push(t);
        byTs.set(t.timestamp, list);
      } else {
        const list = byIdx.get(t.candleIndex) ?? [];
        list.push(t);
        byIdx.set(t.candleIndex, list);
      }
    }
    return { tradesByTimestamp: byTs, tradesByCandleIndex: byIdx };
  }, [trades, symbol]);

  const { minPrice, maxPrice, maxVol } = useMemo(() => {
    let min = Infinity;
    let max = -Infinity;
    let mVol = 1;
    for (const c of visibleCandles) {
      if (c.low < min) min = c.low;
      if (c.high > max) max = c.high;
      if (showEma) {
        if (c.ema9 < min) min = c.ema9;
        if (c.ema9 > max) max = c.ema9;
        if (c.ema21 < min) min = c.ema21;
        if (c.ema21 > max) max = c.ema21;
      }
      if (showBands) {
        if (c.bbLower20 < min) min = c.bbLower20;
        if (c.bbUpper20 > max) max = c.bbUpper20;
      }
      if (showVwap && Number.isFinite(c.vwap)) {
        if (c.vwap < min) min = c.vwap;
        if (c.vwap > max) max = c.vwap;
      }
      if (c.volume > mVol) mVol = c.volume;
    }
    const pad = (max - min) * 0.08 || 1;
    return { minPrice: min - pad, maxPrice: max + pad, maxVol: mVol };
  }, [visibleCandles, showEma, showBands, showVwap]);

  const czarMeta = CZAR_VARIANT_META[czarVariant];
  const czarGate = czarMeta.gate;

  const { czarScores, czarTrendOverlay, czarMin, czarMax } = useMemo(() => {
    const scores = visibleCandles.map((c) => resolveCzarValue(c, czarVariant));
    const trend = visibleCandles.map((c) => resolveCzarValue(c, 'trend'));
    let min = -2.4;
    let max = czarVariant === 'legacy' ? 3.5 : 2.4;
    for (let i = 0; i < scores.length; i++) {
      const s = scores[i];
      if (s < min) min = s;
      if (s > max) max = s;
      if (czarVariant === 'stretch') {
        const t = trend[i];
        if (t < min) min = t;
        if (t > max) max = t;
      }
    }
    const span = Math.max(2, max - min);
    const pad = span * 0.12;
    return {
      czarScores: scores,
      czarTrendOverlay: trend,
      czarMin: min - pad,
      czarMax: max + pad,
    };
  }, [visibleCandles, czarVariant]);

  const ablationRows = useMemo(
    () => (showCzar && showAblation ? evaluateCzarAblation(candles, 4, ablationDirection) : []),
    [showCzar, showAblation, candles, ablationDirection]
  );

  const width = 920;
  const height = showCzar ? 424 : 344;
  const padLeft = 16;
  const padRight = 72;
  const padTop = 18;
  const padBottom = 26;
  const czarStripH = showCzar ? 74 : 0;
  const czarGap = showCzar ? 14 : 0;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom - czarStripH - czarGap;
  const volHeight = 44;
  const czarTop = padTop + chartH + czarGap;
  const czarBottom = czarTop + czarStripH;

  const yForPrice = (price: number) => {
    const ratio = (price - minPrice) / Math.max(0.0001, maxPrice - minPrice);
    return padTop + chartH - ratio * chartH;
  };

  const yForCzar = (score: number) => {
    const ratio = (score - czarMin) / Math.max(0.001, czarMax - czarMin);
    const clamped = Math.max(0, Math.min(1, ratio));
    return czarBottom - clamped * czarStripH;
  };

  const stepX = chartW / Math.max(1, visibleCandles.length);
  const candleW = Math.max(3, Math.min(10, stepX * 0.62));

  const buildLinePath = (accessor: (c: Candle) => number) =>
    visibleCandles
      .map((c, idx) => {
        const x = padLeft + idx * stepX + stepX / 2;
        const y = yForPrice(accessor(c));
        return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  const ema9Path = useMemo(
    () => buildLinePath((c) => c.ema9),
    [visibleCandles, stepX, minPrice, maxPrice, chartH]
  );
  const ema21Path = useMemo(
    () => buildLinePath((c) => c.ema21),
    [visibleCandles, stepX, minPrice, maxPrice, chartH]
  );
  const vwapPath = useMemo(
    () => buildLinePath((c) => c.vwap),
    [visibleCandles, stepX, minPrice, maxPrice, chartH]
  );
  const bbUpperPath = useMemo(
    () => buildLinePath((c) => c.bbUpper20),
    [visibleCandles, stepX, minPrice, maxPrice, chartH]
  );
  const bbLowerPath = useMemo(
    () => buildLinePath((c) => c.bbLower20),
    [visibleCandles, stepX, minPrice, maxPrice, chartH]
  );

  const bbFillPath = useMemo(() => {
    if (visibleCandles.length < 2) return '';
    const topPts = visibleCandles.map((c, idx) => {
      const x = padLeft + idx * stepX + stepX / 2;
      const y = yForPrice(c.bbUpper20);
      return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const botPts = [...visibleCandles].reverse().map((c, rIdx) => {
      const idx = visibleCandles.length - 1 - rIdx;
      const x = padLeft + idx * stepX + stepX / 2;
      const y = yForPrice(c.bbLower20);
      return `L${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return `${topPts.join(' ')} ${botPts.join(' ')} Z`;
  }, [visibleCandles, stepX, minPrice, maxPrice, chartH]);

  const { czarLinePath, czarAreaPath, czarTrendPath, inflectionMarkers } = useMemo(() => {
    if (!showCzar || visibleCandles.length === 0) {
      return {
        czarLinePath: '',
        czarAreaPath: '',
        czarTrendPath: '',
        inflectionMarkers: [] as Array<{ x: number; y: number; kind: 'bull' | 'bear' }>,
      };
    }
    const zeroY = yForCzar(0);
    const pts = czarScores.map((score, idx) => ({
      x: padLeft + idx * stepX + stepX / 2,
      y: yForCzar(score),
      score,
    }));

    const line = pts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(' ');
    const area =
      pts.length >= 2
        ? `${line} L${pts[pts.length - 1].x.toFixed(1)},${zeroY.toFixed(1)} L${pts[0].x.toFixed(1)},${zeroY.toFixed(1)} Z`
        : '';
    const trendPath =
      czarVariant === 'stretch'
        ? czarTrendOverlay
            .map((t, idx) => {
              const x = padLeft + idx * stepX + stepX / 2;
              const y = yForCzar(t);
              return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
            })
            .join(' ')
        : '';

    const markers: Array<{ x: number; y: number; kind: 'bull' | 'bear' }> = [];
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1].score;
      const curr = pts[i].score;
      const next = i + 1 < pts.length ? pts[i + 1].score : curr;
      const bullCross = curr >= czarGate && prev < czarGate;
      const bearCross = curr <= -czarGate && prev > -czarGate;
      const bullPeak = curr >= czarGate && curr > prev && curr >= next;
      const bearTrough = curr <= -czarGate && curr < prev && curr <= next;
      if (bullCross || bullPeak) {
        markers.push({ x: pts[i].x, y: pts[i].y, kind: 'bull' });
      } else if (bearCross || bearTrough) {
        markers.push({ x: pts[i].x, y: pts[i].y, kind: 'bear' });
      }
    }

    return {
      czarLinePath: line,
      czarAreaPath: area,
      czarTrendPath: trendPath,
      inflectionMarkers: markers,
    };
  }, [
    showCzar,
    visibleCandles.length,
    czarScores,
    czarTrendOverlay,
    czarVariant,
    czarGate,
    czarMin,
    czarMax,
    stepX,
    czarTop,
    czarStripH,
  ]);

  const latestCandle = visibleCandles[visibleCandles.length - 1];
  const activeIndex =
    hoverIndex !== null && visibleCandles[hoverIndex]
      ? hoverIndex
      : Math.max(0, visibleCandles.length - 1);
  const activeCandle = visibleCandles[activeIndex];

  const hoverCx =
    hoverIndex !== null && visibleCandles[hoverIndex]
      ? padLeft + hoverIndex * stepX + stepX / 2
      : null;
  const hoverCy =
    hoverIndex !== null && visibleCandles[hoverIndex]
      ? yForPrice(visibleCandles[hoverIndex].close)
      : null;

  const latestCloseY = latestCandle ? yForPrice(latestCandle.close) : null;
  const latestIsUp = latestCandle ? latestCandle.close >= latestCandle.open : true;

  const yTicks = useMemo(() => {
    const count = 5;
    const ticks: number[] = [];
    for (let i = 0; i < count; i++) {
      ticks.push(minPrice + ((maxPrice - minPrice) * i) / (count - 1));
    }
    return ticks;
  }, [minPrice, maxPrice]);

  if (!activeCandle) {
    return (
      <div className="px-5 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
        No price bars available for {symbol}.
      </div>
    );
  }

  const activeCzarScore = czarScores[activeIndex] ?? resolveCzarValue(activeCandle, czarVariant);
  const activeCzarTrend =
    czarTrendOverlay[activeIndex] ?? resolveCzarValue(activeCandle, 'trend');
  const activeCzarState = describeCzarState(activeCzarScore, czarVariant, activeCzarTrend);
  const activePriceZ = activeCandle.czarPriceZ ?? activeCandle.zScore20;
  const activeLogVolZ = activeCandle.czarVolZ ?? activeCandle.volumeZ;
  const activeVolTier = activeCandle.czarVolNormTier;
  const activeVolMult = computeCzarVolumeMultiplier(activeLogVolZ);
  const activeRegimeScale = activeCandle.czarRegimeScale ?? 1.0;
  const activeTrendDelta = activeCandle.czarTrendDelta ?? 0;
  const activeCzarRaw = activeCandle.czarFactorRaw;
  const activeEmaAtr =
    activeCandle.czarEmaAtr ??
    (activeCandle.ema9 - activeCandle.ema21) /
      Math.max(activeCandle.atr14, activeCandle.close * 0.001, 1e-4);

  const handleExportBarsCsv = () => {
    if (candles.length === 0) return;
    const csv = buildCzarBarsCsv(symbol, candles);
    downloadTextFile(`trading-czar-${symbol.toLowerCase()}-bars.csv`, csv, 'text/csv;charset=utf-8;');
  };

  const handleChartKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (visibleCandles.length === 0) return;
    const lastIdx = visibleCandles.length - 1;
    const current = hoverIndex ?? lastIdx;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setHoverIndex(Math.max(0, current - 1));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setHoverIndex(Math.min(lastIdx, current + 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setHoverIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setHoverIndex(lastIdx);
    } else if (e.key === 'Escape') {
      setHoverIndex(null);
    }
  };

  const chartAriaLabel = `${symbol} price chart (${visibleCandles.length} visible bars). Active bar ${activeCandle.timestamp}: open $${activeCandle.open.toFixed(2)}, high $${activeCandle.high.toFixed(2)}, low $${activeCandle.low.toFixed(2)}, close $${activeCandle.close.toFixed(2)}, regime ${activeCandle.regime}, ${czarVariant === 'legacy' ? 'Czar v1' : 'CF₂'} ${activeCzarScore >= 0 ? '+' : ''}${activeCzarScore.toFixed(2)} (${activeCzarState.label}). Use Left and Right arrow keys to scrub bars.`;

  const hoverCzarY =
    hoverIndex !== null && czarScores[hoverIndex] !== undefined
      ? yForCzar(czarScores[hoverIndex])
      : null;
  const czarZeroY = yForCzar(0);
  const czarLegacyBaseY = czarVariant === 'legacy' ? yForCzar(1) : null;
  const czarUpperGateY = yForCzar(czarGate);
  const czarLowerGateY = yForCzar(-czarGate);

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 dark:border-slate-800/80 px-5 py-2.5 desk-surface-muted">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            {activeCandle.timestamp}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
            ·
          </span>
          <span>O {activeCandle.open.toFixed(2)}</span>
          <span>H {activeCandle.high.toFixed(2)}</span>
          <span>L {activeCandle.low.toFixed(2)}</span>
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            C {activeCandle.close.toFixed(2)}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
            ·
          </span>
          <span>RSI {activeCandle.rsi14.toFixed(1)}</span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
            ·
          </span>
          <span className="text-teal-700 dark:text-teal-400">
            VWAP {activeCandle.vwap.toFixed(2)}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
            ·
          </span>
          <span>ADX {activeCandle.adx14.toFixed(1)}</span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
            ·
          </span>
          <span className="font-sans text-slate-700 dark:text-slate-300">
            {activeCandle.regime}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
            ·
          </span>
          <span className={cn('font-semibold', activeCzarState.tone)}>
            {czarVariant === 'legacy' ? 'Czar v1' : 'CF₂'}{' '}
            {activeCzarScore >= 0 ? '+' : ''}
            {activeCzarScore.toFixed(2)} ({activeCzarState.label})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={showVwap}
            onClick={() => setShowVwap((v) => !v)}
            className={cn(
              'px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40',
              showVwap
                ? 'bg-teal-500/12 text-teal-800 border-teal-500/35 dark:bg-teal-400/15 dark:text-teal-300 dark:border-teal-400/35'
                : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900 dark:bg-[#070B12] dark:text-slate-400 dark:border-slate-800 dark:hover:text-slate-100'
            )}
          >
            {showVwap ? 'VWAP On' : 'VWAP Off'}
          </button>

          <button
            type="button"
            aria-pressed={showBands}
            onClick={() => setShowBands((v) => !v)}
            className={cn(
              'px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40',
              showBands
                ? 'bg-violet-500/12 text-violet-800 border-violet-500/35 dark:bg-violet-400/15 dark:text-violet-300 dark:border-violet-400/35'
                : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900 dark:bg-[#070B12] dark:text-slate-400 dark:border-slate-800 dark:hover:text-slate-100'
            )}
          >
            {showBands ? 'Bollinger (20,2σ) On' : 'Bollinger Off'}
          </button>

          <button
            type="button"
            aria-pressed={showEma}
            onClick={() => setShowEma((v) => !v)}
            className={cn(
              'px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40',
              showEma
                ? 'bg-sky-500/12 text-sky-800 border-sky-500/35 dark:bg-sky-400/15 dark:text-sky-300 dark:border-sky-400/35'
                : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900 dark:bg-[#070B12] dark:text-slate-400 dark:border-slate-800 dark:hover:text-slate-100'
            )}
          >
            {showEma ? 'EMA 9/21 On' : 'EMA 9/21 Off'}
          </button>

          <button
            type="button"
            aria-pressed={showCzar}
            onClick={() => setShowCzar((v) => !v)}
            title="Czar Factor 2.0: directional pressure × nonnegative session-bucketed log-MAD volume confirmation, normalized by smooth independent ATR/ER/ADX regime scale"
            className={cn(
              'px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40',
              showCzar
                ? 'bg-amber-500/12 text-amber-800 border-amber-500/35 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/35'
                : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900 dark:bg-[#070B12] dark:text-slate-400 dark:border-slate-800 dark:hover:text-slate-100'
            )}
          >
            {showCzar ? 'Czar Factor On' : 'Czar Factor Off'}
          </button>
        </div>
      </div>

      <div className="relative w-full overflow-hidden px-2 pt-2 pb-1">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={chartAriaLabel}
          tabIndex={0}
          onKeyDown={handleChartKeyDown}
          onBlur={() => setHoverIndex(null)}
          className={cn(
            'w-full select-none rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/45',
            showCzar ? 'h-[362px] sm:h-[424px]' : 'h-[300px] sm:h-[344px]'
          )}
          onMouseLeave={() => setHoverIndex(null)}
        >
          <defs>
            <linearGradient id="tc-vol-up" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.30" />
              <stop offset="100%" stopColor="#10b981" stopOpacity="0.03" />
            </linearGradient>
            <linearGradient id="tc-vol-down" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.30" />
              <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.03" />
            </linearGradient>
            {showCzar && (
              <>
                <clipPath id="tc-czar-pos">
                  <rect
                    x={padLeft}
                    y={czarTop}
                    width={chartW}
                    height={Math.max(0, czarZeroY - czarTop)}
                  />
                </clipPath>
                <clipPath id="tc-czar-neg">
                  <rect
                    x={padLeft}
                    y={czarZeroY}
                    width={chartW}
                    height={Math.max(0, czarBottom - czarZeroY)}
                  />
                </clipPath>
              </>
            )}
          </defs>

          {yTicks.map((tick, i) => {
            const y = yForPrice(tick);
            return (
              <g key={i}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  className="stroke-slate-200/75 dark:stroke-slate-800/75"
                  strokeWidth={1}
                />
                <text
                  x={width - padRight + 8}
                  y={y + 4}
                  className="fill-slate-500 dark:fill-slate-400 font-mono text-[11px]"
                >
                  {tick >= 1000 ? tick.toFixed(0) : tick.toFixed(2)}
                </text>
              </g>
            );
          })}

          {latestCandle && latestCloseY !== null && (
            <g>
              <line
                x1={padLeft}
                y1={latestCloseY}
                x2={width - padRight}
                y2={latestCloseY}
                className={
                  latestIsUp
                    ? 'stroke-emerald-500/45 dark:stroke-emerald-400/40'
                    : 'stroke-rose-500/45 dark:stroke-rose-400/40'
                }
                strokeDasharray="2 3"
                strokeWidth={1}
              />
              <rect
                x={width - padRight + 3}
                y={latestCloseY - 9}
                width={padRight - 7}
                height={18}
                rx={3}
                className={
                  latestIsUp
                    ? 'fill-emerald-600 dark:fill-emerald-500'
                    : 'fill-rose-600 dark:fill-rose-500'
                }
              />
              <text
                x={width - padRight + 8}
                y={latestCloseY + 3.5}
                className="fill-white font-mono text-[10px] font-semibold"
              >
                {latestCandle.close >= 1000
                  ? latestCandle.close.toFixed(0)
                  : latestCandle.close.toFixed(2)}
              </text>
            </g>
          )}

          {showBands && bbFillPath && (
            <>
              <path d={bbFillPath} className="fill-violet-500/7 dark:fill-violet-400/9" />
              <path
                d={bbUpperPath}
                fill="none"
                className="stroke-violet-500/45 dark:stroke-violet-400/45"
                strokeDasharray="3 3"
                strokeWidth={1.1}
              />
              <path
                d={bbLowerPath}
                fill="none"
                className="stroke-violet-500/45 dark:stroke-violet-400/45"
                strokeDasharray="3 3"
                strokeWidth={1.1}
              />
            </>
          )}

          {visibleCandles.map((c, idx) => {
            const cx = padLeft + idx * stepX + stepX / 2;
            const volH = (c.volume / maxVol) * volHeight;
            const volY = padTop + chartH - volH;
            const isUp = c.close >= c.open;
            return (
              <rect
                key={`vol-${c.timestamp}-${c.index}`}
                x={cx - candleW / 2}
                y={volY}
                width={candleW}
                height={volH}
                rx={0.5}
                fill={isUp ? 'url(#tc-vol-up)' : 'url(#tc-vol-down)'}
              />
            );
          })}

          {showEma && (
            <>
              <path
                d={ema21Path}
                fill="none"
                className="stroke-amber-500/85"
                strokeWidth={1.35}
              />
              <path
                d={ema9Path}
                fill="none"
                className="stroke-sky-600 dark:stroke-sky-400"
                strokeWidth={1.5}
              />
            </>
          )}

          {showVwap && vwapPath && (
            <path
              d={vwapPath}
              fill="none"
              className="stroke-teal-600 dark:stroke-teal-400"
              strokeDasharray="5 3"
              strokeWidth={1.45}
            />
          )}

          {hoverCx !== null && hoverCy !== null && (
            <g className="pointer-events-none">
              <line
                x1={hoverCx}
                y1={padTop}
                x2={hoverCx}
                y2={showCzar ? czarBottom : padTop + chartH}
                className="stroke-amber-500/50 dark:stroke-amber-400/50"
                strokeDasharray="3 3"
                strokeWidth={1}
              />
              <line
                x1={padLeft}
                y1={hoverCy}
                x2={width - padRight}
                y2={hoverCy}
                className="stroke-amber-500/40 dark:stroke-amber-400/40"
                strokeDasharray="3 3"
                strokeWidth={1}
              />
            </g>
          )}

          {visibleCandles.map((c, idx) => {
            const cx = padLeft + idx * stepX + stepX / 2;
            const yHigh = yForPrice(c.high);
            const yLow = yForPrice(c.low);
            const yOpen = yForPrice(c.open);
            const yClose = yForPrice(c.close);
            const isUp = c.close >= c.open;
            const bodyTop = Math.min(yOpen, yClose);
            const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
            const candleTrades =
              tradesByTimestamp.get(c.timestamp) ?? tradesByCandleIndex.get(c.index);

            return (
              <g key={`${c.timestamp}-${c.index}`}>
                <line
                  x1={cx}
                  y1={yHigh}
                  x2={cx}
                  y2={yLow}
                  className={
                    isUp
                      ? 'stroke-emerald-600 dark:stroke-emerald-400'
                      : 'stroke-rose-600 dark:stroke-rose-400'
                  }
                  strokeWidth={1.2}
                />
                <rect
                  x={cx - candleW / 2}
                  y={bodyTop}
                  width={candleW}
                  height={bodyH}
                  rx={1}
                  className={
                    isUp
                      ? 'fill-emerald-600 dark:fill-emerald-400'
                      : 'fill-rose-600 dark:fill-rose-400'
                  }
                />

                {candleTrades?.map((tr, tIdx) => {
                  const isBuy = tr.side === 'BUY';
                  const markerY = isBuy ? yLow + 15 + tIdx * 10 : yHigh - 12 - tIdx * 10;
                  const points = isBuy
                    ? `${cx},${markerY - 6} ${cx - 5},${markerY + 3} ${cx + 5},${markerY + 3}`
                    : `${cx},${markerY + 6} ${cx - 5},${markerY - 3} ${cx + 5},${markerY - 3}`;
                  return (
                    <polygon
                      key={tr.id}
                      points={points}
                      className={
                        isBuy
                          ? 'fill-emerald-600 dark:fill-emerald-400'
                          : 'fill-rose-600 dark:fill-rose-400'
                      }
                    />
                  );
                })}

                <rect
                  x={padLeft + idx * stepX}
                  y={padTop}
                  width={stepX}
                  height={showCzar ? czarBottom - padTop : chartH}
                  fill="transparent"
                  onMouseEnter={() => setHoverIndex(idx)}
                />
              </g>
            );
          })}

          {showCzar && (
            <g className="pointer-events-none">
              <line
                x1={padLeft}
                y1={czarTop}
                x2={width - padRight}
                y2={czarTop}
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeWidth={1}
              />
              <line
                x1={padLeft}
                y1={czarUpperGateY}
                x2={width - padRight}
                y2={czarUpperGateY}
                className="stroke-emerald-500/25 dark:stroke-emerald-400/20"
                strokeDasharray="2 4"
                strokeWidth={1}
              />
              <line
                x1={padLeft}
                y1={czarZeroY}
                x2={width - padRight}
                y2={czarZeroY}
                className="stroke-slate-300/80 dark:stroke-slate-700/80"
                strokeWidth={1}
              />
              <line
                x1={padLeft}
                y1={czarLowerGateY}
                x2={width - padRight}
                y2={czarLowerGateY}
                className="stroke-rose-500/25 dark:stroke-rose-400/20"
                strokeDasharray="2 4"
                strokeWidth={1}
              />

              {czarAreaPath && (
                <>
                  <path
                    d={czarAreaPath}
                    clipPath="url(#tc-czar-pos)"
                    className="fill-emerald-500/20 dark:fill-emerald-400/20"
                  />
                  <path
                    d={czarAreaPath}
                    clipPath="url(#tc-czar-neg)"
                    className="fill-rose-500/20 dark:fill-rose-400/20"
                  />
                </>
              )}

              {czarLinePath && (
                <>
                  <path
                    d={czarLinePath}
                    fill="none"
                    clipPath="url(#tc-czar-pos)"
                    className="stroke-emerald-600 dark:stroke-emerald-400"
                    strokeWidth={1.6}
                  />
                  <path
                    d={czarLinePath}
                    fill="none"
                    clipPath="url(#tc-czar-neg)"
                    className="stroke-rose-600 dark:stroke-rose-400"
                    strokeWidth={1.6}
                  />
                </>
              )}

              {czarLegacyBaseY !== null && (
                <line
                  x1={padLeft}
                  y1={czarLegacyBaseY}
                  x2={width - padRight}
                  y2={czarLegacyBaseY}
                  className="stroke-amber-500/35 dark:stroke-amber-400/35"
                  strokeDasharray="1 3"
                  strokeWidth={1}
                />
              )}

              {czarTrendPath && (
                <path
                  d={czarTrendPath}
                  fill="none"
                  className="stroke-sky-500/65 dark:stroke-sky-400/65"
                  strokeDasharray="3 2.5"
                  strokeWidth={1.15}
                />
              )}

              {inflectionMarkers.map((m, mIdx) => (
                <circle
                  key={`czar-inf-${mIdx}`}
                  cx={m.x}
                  cy={m.y}
                  r={2.8}
                  className={
                    m.kind === 'bull'
                      ? 'fill-emerald-500 dark:fill-emerald-400 stroke-white dark:stroke-[#0B111C]'
                      : 'fill-rose-500 dark:fill-rose-400 stroke-white dark:stroke-[#0B111C]'
                  }
                  strokeWidth={1}
                />
              ))}

              <text
                x={padLeft + 4}
                y={czarTop + 11}
                className="fill-slate-400 dark:fill-slate-500 font-mono text-[9.5px] uppercase tracking-wider"
              >
                {czarVariant === 'stretch'
                  ? `CF₂ Stretch · Dashed: Trend (${activeCzarTrend >= 0 ? '+' : ''}${activeCzarTrend.toFixed(2)}) · ±${czarGate.toFixed(2)} gate`
                  : `${czarMeta.title} · ±${czarGate.toFixed(2)} gate`}
              </text>
              <text
                x={width - padRight + 8}
                y={czarTop + 10}
                className="fill-slate-400 dark:fill-slate-500 font-mono text-[9.5px]"
              >
                +{czarMax.toFixed(1)}
              </text>
              <text
                x={width - padRight + 8}
                y={czarZeroY + 3}
                className={cn(
                  'font-mono text-[10px] font-semibold',
                  activeCzarScore >= czarGate
                    ? 'fill-emerald-600 dark:fill-emerald-400'
                    : activeCzarScore <= -czarGate
                      ? 'fill-rose-600 dark:fill-rose-400'
                      : 'fill-amber-600 dark:fill-amber-400'
                )}
              >
                {activeCzarScore >= 0 ? '+' : ''}
                {activeCzarScore.toFixed(2)}
              </text>
              <text
                x={width - padRight + 8}
                y={czarBottom - 2}
                className="fill-slate-400 dark:fill-slate-500 font-mono text-[9.5px]"
              >
                {czarMin.toFixed(1)}
              </text>

              {hoverCx !== null && hoverCzarY !== null && (
                <circle
                  cx={hoverCx}
                  cy={hoverCzarY}
                  r={3}
                  className={cn(
                    'fill-white dark:fill-[#0B111C]',
                    activeCzarScore >= 0
                      ? 'stroke-emerald-500 dark:stroke-emerald-400'
                      : 'stroke-rose-500 dark:stroke-rose-400'
                  )}
                  strokeWidth={1.6}
                />
              )}
            </g>
          )}

          {hoverCx !== null && hoverCy !== null && hoverIndex !== null && visibleCandles[hoverIndex] && (
            <g className="pointer-events-none">
              <circle
                cx={hoverCx}
                cy={hoverCy}
                r={3.5}
                className="fill-white dark:fill-[#05070B] stroke-amber-600 dark:stroke-amber-400"
                strokeWidth={1.8}
              />
              <rect
                x={width - padRight + 3}
                y={hoverCy - 9}
                width={padRight - 7}
                height={18}
                rx={2}
                className="fill-amber-600 dark:fill-amber-500"
              />
              <text
                x={width - padRight + 8}
                y={hoverCy + 3.5}
                className="fill-white dark:fill-slate-950 font-mono text-[10px] font-semibold"
              >
                {visibleCandles[hoverIndex].close >= 1000
                  ? visibleCandles[hoverIndex].close.toFixed(0)
                  : visibleCandles[hoverIndex].close.toFixed(2)}
              </text>
            </g>
          )}

          {visibleCandles
            .map((c, idx) => ({ c, idx }))
            .filter(({ idx }) => idx % 10 === 0 || idx === visibleCandles.length - 1)
            .map(({ c, idx }) => {
              const cx = padLeft + idx * stepX + stepX / 2;
              return (
                <text
                  key={`x-${c.timestamp}-${c.index}`}
                  x={cx}
                  y={height - 8}
                  textAnchor="middle"
                  className="fill-slate-400 dark:fill-slate-500 font-mono text-[10px]"
                >
                  {c.timestamp.split(' ')[1] ?? c.timestamp}
                </text>
              );
            })}
        </svg>
      </div>

      {showCzar && (
        <div className="border-t border-slate-200/80 dark:border-slate-800/80 desk-surface-muted px-5 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Czar Factor variant">
              {(['stretch', 'trend', 'impulse', 'legacy'] as CzarVariant[]).map((variantKey) => {
                const active = czarVariant === variantKey;
                return (
                  <button
                    key={variantKey}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCzarVariant(variantKey)}
                    title={CZAR_VARIANT_META[variantKey].title}
                    className={cn(
                      'px-2 py-0.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40',
                      active
                        ? 'bg-sky-500/12 text-sky-800 border-sky-500/40 dark:bg-sky-400/15 dark:text-sky-300 dark:border-sky-400/40'
                        : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900 dark:bg-[#070B12] dark:text-slate-400 dark:border-slate-800 dark:hover:text-slate-100'
                    )}
                  >
                    {CZAR_VARIANT_META[variantKey].short}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
              {czarVariant === 'stretch' && typeof activeCzarRaw === 'number' && Math.abs(activeCzarRaw - activeCzarScore) >= 0.05 && (
                <>
                  <span title="Unclipped CzarFactorRaw before soft-clip display compression">
                    Raw {activeCzarRaw >= 0 ? '+' : ''}
                    {activeCzarRaw.toFixed(2)}
                  </span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                </>
              )}
              <span>
                Z<sub>p20</sub> {activePriceZ >= 0 ? '+' : ''}
                {activePriceZ.toFixed(2)}
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span title={`Raw bar volume: ${Math.round(activeCandle.volume).toLocaleString()}${activeVolTier ? ` · baseline tier: ${activeVolTier}` : ''}`}>
                logV {activeLogVolZ >= 0 ? '+' : ''}
                {activeLogVolZ.toFixed(2)} ({activeVolMult.toFixed(2)}×
                {activeVolTier ? ` · ${activeVolTier}` : ''})
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span title="EMA/ATR trend state and denominator-safe 1-bar trend change">
                T {activeEmaAtr >= 0 ? '+' : ''}
                {activeEmaAtr.toFixed(2)} (Δ {activeTrendDelta >= 0 ? '+' : ''}
                {activeTrendDelta.toFixed(2)})
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span>R {activeRegimeScale.toFixed(2)}</span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <button
                type="button"
                aria-expanded={showAblation}
                onClick={() => setShowAblation((v) => !v)}
                className={cn(
                  'font-sans px-2 py-0.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40',
                  showAblation
                    ? 'bg-amber-500/12 text-amber-800 border-amber-500/40 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/40'
                    : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900 dark:bg-[#070B12] dark:text-slate-300 dark:border-slate-800 dark:hover:text-slate-100'
                )}
              >
                {showAblation ? 'Hide A/B/C Study' : 'A/B/C Study'}
              </button>
            </div>
          </div>

          {showAblation && (
            <div className="mt-2.5 pt-2.5 border-t border-slate-200/80 dark:border-slate-800/80 overflow-x-auto">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  Observational Forward-Return Ablation · {symbol} ({ablationRows[0]?.sampleSize ?? 0} bars · 4bps est. cost)
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    role="group"
                    aria-label="Ablation trade direction"
                    className="inline-flex items-center rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#070B12] p-0.5"
                  >
                    {(
                      [
                        { id: 'momentum', label: 'Momentum', title: 'Simulate trading in the direction of the signal (+signal = long)' },
                        { id: 'fade', label: 'Fade', title: 'Simulate mean-reversion fade against the signal (+signal = short/fade)' },
                      ] as const
                    ).map((opt) => {
                      const active = ablationDirection === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          title={opt.title}
                          onClick={() => setAblationDirection(opt.id)}
                          className={cn(
                            'font-sans px-1.5 py-0.5 text-[10px] font-medium rounded-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40',
                            active
                              ? 'bg-sky-500/15 text-sky-800 dark:bg-sky-400/20 dark:text-sky-200'
                              : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                          )}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  <span className="font-mono tabular-nums">
                    IC = raw corr(signal, fwd) · {ablationDirection === 'fade' ? 'Hit/Net/MFE inverted' : 'unclipped in CSV'}
                  </span>
                  <button
                    type="button"
                    onClick={handleExportBarsCsv}
                    disabled={candles.length === 0}
                    className="inline-flex items-center gap-1 font-sans px-2 py-0.5 text-[11px] font-medium rounded border bg-white text-slate-700 border-slate-200 hover:text-slate-900 dark:bg-[#070B12] dark:text-slate-200 dark:border-slate-800 dark:hover:text-white transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
                  >
                    <Download className="w-3 h-3" />
                    Export Bars CSV
                  </button>
                </div>
              </div>
              <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-sans">
                    <th scope="col" className="py-1.5 pr-3 font-medium">Variant</th>
                    <th scope="col" className="py-1.5 px-2 text-right font-medium">IC 1b</th>
                    <th scope="col" className="py-1.5 px-2 text-right font-medium">IC 2b</th>
                    <th scope="col" className="py-1.5 px-2 text-right font-medium">IC 4b</th>
                    <th scope="col" className="py-1.5 px-2 text-right font-medium">IC 8b</th>
                    <th scope="col" className="py-1.5 px-2 text-right font-medium">Hit 4b (n)</th>
                    <th scope="col" className="py-1.5 px-2 text-right font-medium">Net 4b</th>
                    <th scope="col" className="py-1.5 px-2 text-right font-medium">MFE/MAE</th>
                    <th scope="col" className="py-1.5 pl-2 text-right font-medium">r(Raw Z)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/60">
                  {ablationRows.map((row) => {
                    const fmtIc = (v: number | null) =>
                      v === null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
                    const toneIc = (v: number | null) => {
                      if (v === null) return 'text-slate-400';
                      const aligned = ablationDirection === 'fade' ? -v : v;
                      return aligned >= 0.08
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : aligned <= -0.08
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-600 dark:text-slate-300';
                    };
                    return (
                      <tr key={row.id} className="text-slate-700 dark:text-slate-200">
                        <td className="py-1.5 pr-3 font-sans font-medium whitespace-nowrap">
                          {row.label}
                        </td>
                        <td className={cn('py-1.5 px-2 text-right', toneIc(row.ic1))}>
                          {fmtIc(row.ic1)}
                        </td>
                        <td className={cn('py-1.5 px-2 text-right', toneIc(row.ic2))}>
                          {fmtIc(row.ic2)}
                        </td>
                        <td className={cn('py-1.5 px-2 text-right', toneIc(row.ic4))}>
                          {fmtIc(row.ic4)}
                        </td>
                        <td className={cn('py-1.5 px-2 text-right', toneIc(row.ic8))}>
                          {fmtIc(row.ic8)}
                        </td>
                        <td className="py-1.5 px-2 text-right whitespace-nowrap text-slate-600 dark:text-slate-300">
                          {row.hitRate4Pct === null
                            ? '—'
                            : `${row.hitRate4Pct.toFixed(0)}% (${row.signalCount4})`}
                        </td>
                        <td
                          className={cn(
                            'py-1.5 px-2 text-right whitespace-nowrap',
                            row.avgNetRet4Bps === null
                              ? 'text-slate-400'
                              : row.avgNetRet4Bps >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                          )}
                        >
                          {row.avgNetRet4Bps === null
                            ? '—'
                            : `${row.avgNetRet4Bps >= 0 ? '+' : ''}${row.avgNetRet4Bps.toFixed(1)}bp`}
                        </td>
                        <td className="py-1.5 px-2 text-right text-slate-600 dark:text-slate-300">
                          {row.mfeMaeRatio4 === null ? '—' : `${row.mfeMaeRatio4.toFixed(2)}×`}
                        </td>
                        <td className="py-1.5 pl-2 text-right text-slate-500 dark:text-slate-400">
                          {row.corrWithRawZ === null ? '—' : row.corrWithRawZ.toFixed(2)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
