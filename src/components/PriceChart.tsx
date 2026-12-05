import React, { useMemo, useState } from 'react';
import type { Candle, TradeFill } from '../engine/types';
import { cn } from '../lib/utils';

interface PriceChartProps {
  candles: Candle[];
  trades: TradeFill[];
  symbol: string;
}

function resolveCzarFactor(c: Candle): number {
  if (typeof c.czarFactor === 'number' && Number.isFinite(c.czarFactor)) {
    return c.czarFactor;
  }
  const hl = c.high - c.low;
  const clv = hl > 1e-6 ? ((c.close - c.low) - (c.high - c.close)) / hl : 0;
  const emaSpread = ((c.ema9 - c.ema21) / Math.max(0.01, c.ema21)) * 100;
  const raw = Math.tanh(emaSpread / 0.9) * 0.45 + clv * 0.35 + Math.tanh(c.vwapDistancePct / 1.5) * 0.2;
  return Number((Math.tanh(raw * 1.35) * 100).toFixed(1));
}

function resolveCzarAnchor(c: Candle): number {
  if (typeof c.czarAnchor === 'number' && Number.isFinite(c.czarAnchor)) {
    return c.czarAnchor;
  }
  return Number((c.vwap * 0.55 + c.ema21 * 0.45).toFixed(4));
}

function describeCzarRegime(score: number, atrNorm = 1): { label: string; tone: string } {
  if (score >= 30) {
    return { label: 'Accum', tone: 'text-emerald-600 dark:text-emerald-400' };
  }
  if (score <= -30) {
    return { label: 'Dist', tone: 'text-rose-600 dark:text-rose-400' };
  }
  if (atrNorm < 0.85) {
    return { label: 'Coiled', tone: 'text-amber-600 dark:text-amber-400' };
  }
  return { label: 'Neutral', tone: 'text-slate-600 dark:text-slate-300' };
}

export const PriceChart: React.FC<PriceChartProps> = ({ candles, trades, symbol }) => {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [showEma, setShowEma] = useState(true);
  const [showBands, setShowBands] = useState(true);
  const [showVwap, setShowVwap] = useState(true);
  const [showCzar, setShowCzar] = useState(true);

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
      if (showCzar) {
        const anchor = resolveCzarAnchor(c);
        if (anchor < min) min = anchor;
        if (anchor > max) max = anchor;
      }
      if (c.volume > mVol) mVol = c.volume;
    }
    const pad = (max - min) * 0.08 || 1;
    return { minPrice: min - pad, maxPrice: max + pad, maxVol: mVol };
  }, [visibleCandles, showEma, showBands, showVwap, showCzar]);

  const width = 920;
  const height = showCzar ? 412 : 344;
  const padLeft = 16;
  const padRight = 72;
  const padTop = 18;
  const padBottom = 26;
  const czarStripH = showCzar ? 62 : 0;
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
    const clamped = Math.max(-100, Math.min(100, score));
    const ratio = (clamped + 100) / 200;
    return czarBottom - ratio * czarStripH;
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

  const { czarLinePath, czarAreaPath, czarSegments } = useMemo(() => {
    if (!showCzar || visibleCandles.length === 0) {
      return { czarLinePath: '', czarAreaPath: '', czarSegments: [] as Array<{ d: string; score: number }> };
    }
    const zeroY = yForCzar(0);
    const pts = visibleCandles.map((c, idx) => {
      const score = resolveCzarFactor(c);
      const anchor = resolveCzarAnchor(c);
      return {
        x: padLeft + idx * stepX + stepX / 2,
        yCzar: yForCzar(score),
        yAnchor: yForPrice(anchor),
        score,
      };
    });

    const line = pts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.yCzar.toFixed(1)}`)
      .join(' ');
    const area =
      pts.length >= 2
        ? `${line} L${pts[pts.length - 1].x.toFixed(1)},${zeroY.toFixed(1)} L${pts[0].x.toFixed(1)},${zeroY.toFixed(1)} Z`
        : '';

    const segs: Array<{ d: string; score: number }> = [];
    for (let i = 1; i < pts.length; i++) {
      segs.push({
        d: `M${pts[i - 1].x.toFixed(1)},${pts[i - 1].yAnchor.toFixed(1)} L${pts[i].x.toFixed(1)},${pts[i].yAnchor.toFixed(1)}`,
        score: pts[i].score,
      });
    }

    return { czarLinePath: line, czarAreaPath: area, czarSegments: segs };
  }, [showCzar, visibleCandles, stepX, minPrice, maxPrice, chartH, czarTop, czarStripH]);

  const latestCandle = visibleCandles[visibleCandles.length - 1];
  const activeCandle =
    hoverIndex !== null && visibleCandles[hoverIndex]
      ? visibleCandles[hoverIndex]
      : latestCandle;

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

  const activeCzarScore = resolveCzarFactor(activeCandle);
  const activeCzarState = describeCzarRegime(activeCzarScore, activeCandle.atrPct20Norm ?? 1);
  const hoverCzarY =
    hoverIndex !== null && visibleCandles[hoverIndex]
      ? yForCzar(resolveCzarFactor(visibleCandles[hoverIndex]))
      : null;
  const czarZeroY = yForCzar(0);
  const czarUpperGateY = yForCzar(30);
  const czarLowerGateY = yForCzar(-30);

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
            Czar {activeCzarScore >= 0 ? '+' : ''}
            {activeCzarScore.toFixed(0)} ({activeCzarState.label})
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
            title="Czar Factor: causal composite of ER efficiency, RVOL-weighted CLV bar absorption, sweep/VWAP reclaims, volatility compression, and adaptive fair-value spine"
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
          className={cn(
            'w-full select-none',
            showCzar ? 'h-[350px] sm:h-[412px]' : 'h-[300px] sm:h-[344px]'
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

          {showCzar &&
            czarSegments.map((seg, idx) => (
              <path
                key={`czar-seg-${idx}`}
                d={seg.d}
                fill="none"
                strokeWidth={2.0}
                strokeLinecap="round"
                className={
                  seg.score >= 30
                    ? 'stroke-emerald-500/80 dark:stroke-emerald-400/85'
                    : seg.score <= -30
                      ? 'stroke-rose-500/80 dark:stroke-rose-400/85'
                      : 'stroke-amber-500/75 dark:stroke-amber-400/75'
                }
              />
            ))}

          {hoverCx !== null && hoverCy !== null && (
            <g className="pointer-events-none">
              <line
                x1={hoverCx}
                y1={padTop}
                x2={hoverCx}
                y2={showCzar ? czarBottom : padTop + chartH}
                className="stroke-sky-500/45 dark:stroke-sky-400/45"
                strokeDasharray="3 3"
                strokeWidth={1}
              />
              <line
                x1={padLeft}
                y1={hoverCy}
                x2={width - padRight}
                y2={hoverCy}
                className="stroke-sky-500/35 dark:stroke-sky-400/35"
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
            const showSweepDiamond = showCzar && c.liquiditySweepReclaim;
            const showVwapDiamond = showCzar && !c.liquiditySweepReclaim && c.vwapReclaim;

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

                {showSweepDiamond && (
                  <polygon
                    points={`${cx},${yLow + 4} ${cx - 3.5},${yLow + 7.5} ${cx},${yLow + 11} ${cx + 3.5},${yLow + 7.5}`}
                    className="fill-emerald-500 dark:fill-emerald-400"
                  />
                )}
                {showVwapDiamond && (
                  <polygon
                    points={`${cx},${yLow + 4} ${cx - 3},${yLow + 7} ${cx},${yLow + 10} ${cx + 3},${yLow + 7}`}
                    className="fill-amber-500 dark:fill-amber-400"
                  />
                )}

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

              <text
                x={padLeft + 4}
                y={czarTop + 11}
                className="fill-slate-400 dark:fill-slate-500 font-mono text-[9.5px] uppercase tracking-wider"
              >
                Czar Factor (-100..+100)
              </text>
              <text
                x={width - padRight + 8}
                y={czarTop + 10}
                className="fill-slate-400 dark:fill-slate-500 font-mono text-[9.5px]"
              >
                +100
              </text>
              <text
                x={width - padRight + 8}
                y={czarZeroY + 3}
                className={cn(
                  'font-mono text-[10px] font-semibold',
                  activeCzarScore >= 30
                    ? 'fill-emerald-600 dark:fill-emerald-400'
                    : activeCzarScore <= -30
                      ? 'fill-rose-600 dark:fill-rose-400'
                      : 'fill-amber-600 dark:fill-amber-400'
                )}
              >
                {activeCzarScore >= 0 ? '+' : ''}
                {activeCzarScore.toFixed(0)}
              </text>
              <text
                x={width - padRight + 8}
                y={czarBottom - 2}
                className="fill-slate-400 dark:fill-slate-500 font-mono text-[9.5px]"
              >
                -100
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
                className="fill-white dark:fill-[#0B111C] stroke-sky-500 dark:stroke-sky-400"
                strokeWidth={1.8}
              />
              <rect
                x={width - padRight + 3}
                y={hoverCy - 9}
                width={padRight - 7}
                height={18}
                rx={3}
                className="fill-slate-800 dark:fill-sky-500"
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
    </div>
  );
};
