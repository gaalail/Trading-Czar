import { isUsRegularSessionMinute } from './marketCalendar';
import { normalizeUsTicker } from './marketData';
import type { MacroRegimeContext, MacroStance, RawCandle, SymbolId } from '../types';

export type AllowedFredSeriesId = 'VIXCLS' | 'DGS10' | 'T10Y2Y' | 'BAMLH0A0HYM2';

const ALLOWED_FRED_SERIES: ReadonlySet<AllowedFredSeriesId> = new Set([
  'VIXCLS',
  'DGS10',
  'T10Y2Y',
  'BAMLH0A0HYM2',
]);

const ALLOWED_YAHOO_MACRO_SYMBOLS: Readonly<Record<string, string>> = {
  '^VIX': '%5EVIX',
  '^TNX': '%5ETNX',
  'DX-Y.NYB': 'DX-Y.NYB',
  HYG: 'HYG',
  TLT: 'TLT',
};

const FRED_HOST = 'https://fred.stlouisfed.org';
const YAHOO_HOST = 'https://query1.finance.yahoo.com';
const REQUEST_TIMEOUT_MS = 5000;
const MACRO_CACHE_TTL_MS = 5 * 60 * 1000;
const BARS_CACHE_TTL_MS = 60 * 1000;

const defaultEtFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export interface FredObservationLatest {
  seriesId: AllowedFredSeriesId;
  date: string;
  value: number;
  prevValue: number | null;
}

export interface ParsedYahooChartResult {
  bars: RawCandle[];
  latestClose: number | null;
  prevClose: number | null;
  regularMarketPrice: number | null;
  chartPreviousClose: number | null;
}

export function buildAllowedFredUrl(seriesId: AllowedFredSeriesId): string {
  if (!ALLOWED_FRED_SERIES.has(seriesId)) {
    throw new Error(`Unsupported FRED series: ${seriesId}`);
  }
  return `${FRED_HOST}/graph/fredgraph.csv?id=${seriesId}`;
}

export function buildAllowedYahooChartUrl(
  symbol: string,
  range: '1d' | '5d' | '1mo' = '5d',
  interval: '15m' | '1d' = '15m'
): string {
  const safeRange = range === '1d' || range === '1mo' ? range : '5d';
  const safeInterval = interval === '1d' ? '1d' : '15m';
  const macroEncoded = ALLOWED_YAHOO_MACRO_SYMBOLS[symbol];
  if (macroEncoded) {
    return `${YAHOO_HOST}/v8/finance/chart/${macroEncoded}?range=${safeRange}&interval=${safeInterval}`;
  }
  const equity = normalizeUsTicker(symbol);
  if (!equity) {
    throw new Error(`Unsupported ticker for public Yahoo chart feed: ${symbol}`);
  }
  return `${YAHOO_HOST}/v8/finance/chart/${encodeURIComponent(equity)}?range=${safeRange}&interval=${safeInterval}`;
}

export function parseFredCsvLatest(
  csvText: string,
  seriesId: AllowedFredSeriesId
): FredObservationLatest | null {
  if (!csvText || typeof csvText !== 'string') return null;
  const lines = csvText.trim().split(/\r?\n/);
  const finiteRows: Array<{ date: string; value: number }> = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const commaIdx = line.indexOf(',');
    if (commaIdx <= 0) continue;
    const date = line.slice(0, commaIdx).trim();
    const rawVal = line.slice(commaIdx + 1).trim();
    if (!rawVal || rawVal === '.') continue;
    const num = Number(rawVal);
    if (Number.isFinite(num)) {
      finiteRows.push({ date, value: num });
    }
  }

  if (finiteRows.length === 0) return null;
  const latest = finiteRows[finiteRows.length - 1];
  const prev = finiteRows.length >= 2 ? finiteRows[finiteRows.length - 2].value : null;
  return {
    seriesId,
    date: latest.date,
    value: latest.value,
    prevValue: prev,
  };
}

export function parseYahooChartBars(
  payload: unknown,
  etFormatter: Intl.DateTimeFormat = defaultEtFormatter
): ParsedYahooChartResult {
  const empty: ParsedYahooChartResult = {
    bars: [],
    latestClose: null,
    prevClose: null,
    regularMarketPrice: null,
    chartPreviousClose: null,
  };
  if (!payload || typeof payload !== 'object') return empty;

  const chart = (payload as { chart?: { result?: unknown[] } }).chart;
  const result = Array.isArray(chart?.result) ? chart.result[0] : null;
  if (!result || typeof result !== 'object') return empty;

  const typed = result as {
    meta?: {
      regularMarketPrice?: unknown;
      chartPreviousClose?: unknown;
      previousClose?: unknown;
    };
    timestamp?: unknown[];
    indicators?: {
      quote?: Array<{
        open?: unknown[];
        high?: unknown[];
        low?: unknown[];
        close?: unknown[];
        volume?: unknown[];
      }>;
    };
  };

  const timestamps = Array.isArray(typed.timestamp) ? typed.timestamp : [];
  const quote = Array.isArray(typed.indicators?.quote) ? typed.indicators.quote[0] : null;
  if (!quote) {
    const regPx = Number(typed.meta?.regularMarketPrice);
    const chartPrev = Number(typed.meta?.chartPreviousClose ?? typed.meta?.previousClose);
    return {
      bars: [],
      latestClose: Number.isFinite(regPx) && regPx > 0 ? regPx : null,
      prevClose: Number.isFinite(chartPrev) && chartPrev > 0 ? chartPrev : null,
      regularMarketPrice: Number.isFinite(regPx) && regPx > 0 ? regPx : null,
      chartPreviousClose: Number.isFinite(chartPrev) && chartPrev > 0 ? chartPrev : null,
    };
  }

  const opens = Array.isArray(quote.open) ? quote.open : [];
  const highs = Array.isArray(quote.high) ? quote.high : [];
  const lows = Array.isArray(quote.low) ? quote.low : [];
  const closes = Array.isArray(quote.close) ? quote.close : [];
  const volumes = Array.isArray(quote.volume) ? quote.volume : [];

  const bars: RawCandle[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const tsSec = Number(timestamps[i]);
    const o = Number(opens[i]);
    const h = Number(highs[i]);
    const l = Number(lows[i]);
    const c = Number(closes[i]);
    const vRaw = Number(volumes[i] ?? 0);
    if (
      !Number.isFinite(tsSec) ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c) ||
      o <= 0 ||
      c <= 0 ||
      h <= 0 ||
      l <= 0
    ) {
      continue;
    }

    const d = new Date(tsSec * 1000);
    const parts = Object.fromEntries(etFormatter.formatToParts(d).map((p) => [p.type, p.value]));
    const hhNum = Number(parts.hour === '24' ? '00' : parts.hour);
    const minNum = Number(parts.minute);
    const mins = hhNum * 60 + minNum;
    const vol = Number.isFinite(vRaw) && vRaw >= 0 ? Math.round(vRaw) : 0;

    // Skip Yahoo 16:00 ET zero-volume closing-print stub bars on intraday 15m feeds
    if (mins === 16 * 60 && vol === 0) {
      continue;
    }

    const yearNum = Number(parts.year) || d.getUTCFullYear();
    const dateKey = `${parts.month}-${parts.day}`;
    const isRegularHours = isUsRegularSessionMinute(dateKey, mins, yearNum);
    const cleanHigh = Math.max(h, o, c);
    const cleanLow = Math.min(l, o, c);
    const hhStr = String(hhNum).padStart(2, '0');
    const minStr = String(minNum).padStart(2, '0');

    bars.push({
      index: bars.length,
      timestamp: `${parts.month}-${parts.day} ${hhStr}:${minStr}`,
      barEpochMs: tsSec * 1000,
      isRegularHours,
      open: Number(o.toFixed(4)),
      high: Number(cleanHigh.toFixed(4)),
      low: Number(cleanLow.toFixed(4)),
      close: Number(c.toFixed(4)),
      volume: vol,
      volumeSource: 'yahoo-consolidated',
    });
  }

  const regPxRaw = Number(typed.meta?.regularMarketPrice);
  const chartPrevRaw = Number(typed.meta?.chartPreviousClose ?? typed.meta?.previousClose);
  const latestBarClose = bars.length > 0 ? bars[bars.length - 1].close : null;
  const prevBarClose = bars.length >= 2 ? bars[bars.length - 2].close : null;

  return {
    bars,
    latestClose:
      Number.isFinite(regPxRaw) && regPxRaw > 0 ? regPxRaw : latestBarClose,
    prevClose:
      Number.isFinite(chartPrevRaw) && chartPrevRaw > 0 ? chartPrevRaw : prevBarClose,
    regularMarketPrice: Number.isFinite(regPxRaw) && regPxRaw > 0 ? regPxRaw : null,
    chartPreviousClose: Number.isFinite(chartPrevRaw) && chartPrevRaw > 0 ? chartPrevRaw : null,
  };
}

/**
 * Overlays consolidated RTH tape volume from Yahoo Finance onto matching Alpaca IEX bars
 * only when timestamps align within +/- 120s, closes agree within 1.5%, and Yahoo reports
 * strictly higher volume than the single-venue IEX feed.
 */
export function mergeConsolidatedVolumeBars(
  alpacaBars: RawCandle[],
  yahooBars: RawCandle[]
): { bars: RawCandle[]; overlaidCount: number } {
  if (!alpacaBars || alpacaBars.length === 0 || !yahooBars || yahooBars.length === 0) {
    return { bars: alpacaBars, overlaidCount: 0 };
  }

  const byTimestamp = new Map<string, RawCandle>();
  const rthYahoo: RawCandle[] = [];
  for (const yb of yahooBars) {
    if (!yb.isRegularHours || yb.volume <= 0) continue;
    byTimestamp.set(yb.timestamp, yb);
    rthYahoo.push(yb);
  }
  if (rthYahoo.length === 0) {
    return { bars: alpacaBars, overlaidCount: 0 };
  }

  let overlaidCount = 0;
  const merged = alpacaBars.map((ab) => {
    if (!ab.isRegularHours) return ab;
    let match = byTimestamp.get(ab.timestamp);
    if (!match && typeof ab.barEpochMs === 'number') {
      let bestDiff = 120_001;
      for (const yb of rthYahoo) {
        if (typeof yb.barEpochMs !== 'number') continue;
        const diff = Math.abs(ab.barEpochMs - yb.barEpochMs);
        if (diff < bestDiff) {
          bestDiff = diff;
          match = yb;
        }
      }
    }
    if (!match || match.volume <= ab.volume) return ab;
    const priceDiffPct = Math.abs(ab.close - match.close) / Math.max(0.01, ab.close);
    if (priceDiffPct > 0.015) return ab;

    overlaidCount++;
    return {
      ...ab,
      volume: Math.round(match.volume),
      volumeSource: 'yahoo-consolidated' as const,
    };
  });

  return { bars: merged, overlaidCount };
}

export function computeMacroRegimeContext(inputs: {
  vixLevel: number | null;
  vixChangePct: number | null;
  yield10yPct: number | null;
  yieldCurve10y2yPct: number | null;
  hyCreditSpreadPct: number | null;
  dxyLevel: number | null;
  hygTltRatioDeltaPct: number | null;
  sources: string[];
  fetchedAtIso?: string;
}): MacroRegimeContext {
  const {
    vixLevel,
    vixChangePct,
    yield10yPct,
    yieldCurve10y2yPct,
    hyCreditSpreadPct,
    dxyLevel,
    hygTltRatioDeltaPct,
    sources,
    fetchedAtIso = new Date().toISOString(),
  } = inputs;

  let macroStance: MacroStance = 'Calm';
  if (
    (vixLevel !== null && vixLevel >= 28) ||
    (hyCreditSpreadPct !== null && hyCreditSpreadPct >= 5.0) ||
    (vixChangePct !== null && vixChangePct >= 18) ||
    (hygTltRatioDeltaPct !== null && hygTltRatioDeltaPct <= -1.2)
  ) {
    macroStance = 'Stress';
  } else if (
    (vixLevel !== null && vixLevel >= 21) ||
    (hyCreditSpreadPct !== null && hyCreditSpreadPct >= 4.0) ||
    (yieldCurve10y2yPct !== null && yieldCurve10y2yPct < -0.2) ||
    (vixChangePct !== null && vixChangePct >= 8)
  ) {
    macroStance = 'Elevated';
  }

  let exposureScale = 1.0;
  if (macroStance === 'Stress') {
    exposureScale = 0.62;
  } else if (macroStance === 'Elevated') {
    exposureScale = 0.85;
  } else if (
    vixLevel !== null &&
    vixLevel < 15 &&
    (hygTltRatioDeltaPct === null || hygTltRatioDeltaPct > 0.15)
  ) {
    exposureScale = 1.05;
  }

  return {
    fetchedAtIso,
    vixLevel: vixLevel !== null ? Number(vixLevel.toFixed(2)) : null,
    vixChangePct: vixChangePct !== null ? Number(vixChangePct.toFixed(2)) : null,
    yield10yPct: yield10yPct !== null ? Number(yield10yPct.toFixed(2)) : null,
    yieldCurve10y2yPct:
      yieldCurve10y2yPct !== null ? Number(yieldCurve10y2yPct.toFixed(2)) : null,
    hyCreditSpreadPct:
      hyCreditSpreadPct !== null ? Number(hyCreditSpreadPct.toFixed(2)) : null,
    dxyLevel: dxyLevel !== null ? Number(dxyLevel.toFixed(2)) : null,
    hygTltRatioDeltaPct:
      hygTltRatioDeltaPct !== null ? Number(hygTltRatioDeltaPct.toFixed(2)) : null,
    macroStance,
    exposureScale,
    sources,
  };
}

let cachedMacro: { expiresAt: number; data: MacroRegimeContext } | null = null;
const yahooBarsCache = new Map<string, { expiresAt: number; bars: RawCandle[] }>();

async function safeFetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; QuantitativePaperDesk/1.8)',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function safeFetchJson(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; QuantitativePaperDesk/1.8)',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

async function fetchFredSeries(
  seriesId: AllowedFredSeriesId
): Promise<FredObservationLatest | null> {
  const url = buildAllowedFredUrl(seriesId);
  const text = await safeFetchText(url);
  if (!text) return null;
  return parseFredCsvLatest(text, seriesId);
}

async function fetchYahooChart(
  symbol: string,
  range: '1d' | '5d' | '1mo' = '5d',
  interval: '15m' | '1d' = '15m'
): Promise<ParsedYahooChartResult | null> {
  const url = buildAllowedYahooChartUrl(symbol, range, interval);
  const json = await safeFetchJson(url);
  if (!json) return null;
  return parseYahooChartBars(json);
}

export async function fetchPublicMacroContext(forceRefresh = false): Promise<MacroRegimeContext> {
  const now = Date.now();
  if (!forceRefresh && cachedMacro && cachedMacro.expiresAt > now) {
    return cachedMacro.data;
  }

  const [
    fredVix,
    fred10y,
    fred10y2y,
    fredHyOas,
    yVix,
    yTnx,
    yDxy,
    yHyg,
    yTlt,
  ] = await Promise.all([
    fetchFredSeries('VIXCLS'),
    fetchFredSeries('DGS10'),
    fetchFredSeries('T10Y2Y'),
    fetchFredSeries('BAMLH0A0HYM2'),
    fetchYahooChart('^VIX', '5d', '1d'),
    fetchYahooChart('^TNX', '5d', '1d'),
    fetchYahooChart('DX-Y.NYB', '5d', '1d'),
    fetchYahooChart('HYG', '5d', '1d'),
    fetchYahooChart('TLT', '5d', '1d'),
  ]);

  const sources: string[] = [];
  if (fredVix || fred10y || fred10y2y || fredHyOas) {
    sources.push('FRED (St. Louis Fed)');
  }
  if (yVix?.latestClose || yTnx?.latestClose || yDxy?.latestClose || yHyg?.latestClose) {
    sources.push('Yahoo Finance Public Market Feed');
  }

  const vixLevel = yVix?.latestClose ?? fredVix?.value ?? null;
  const vixPrev = yVix?.prevClose ?? fredVix?.prevValue ?? null;
  const vixChangePct =
    vixLevel !== null && vixPrev !== null && vixPrev > 0
      ? ((vixLevel - vixPrev) / vixPrev) * 100
      : null;

  // Yahoo ^TNX trades in tenths of a percent (e.g., 42.5 => 4.25%)
  const tnxYield =
    yTnx?.latestClose !== null && yTnx?.latestClose !== undefined
      ? yTnx.latestClose > 20
        ? yTnx.latestClose / 10
        : yTnx.latestClose
      : null;
  const yield10yPct = tnxYield ?? fred10y?.value ?? null;
  const yieldCurve10y2yPct = fred10y2y?.value ?? null;
  const hyCreditSpreadPct = fredHyOas?.value ?? null;
  const dxyLevel = yDxy?.latestClose ?? null;

  let hygTltRatioDeltaPct: number | null = null;
  if (
    yHyg?.latestClose &&
    yHyg?.prevClose &&
    yTlt?.latestClose &&
    yTlt?.prevClose &&
    yHyg.prevClose > 0 &&
    yTlt.prevClose > 0
  ) {
    const hygRet = (yHyg.latestClose - yHyg.prevClose) / yHyg.prevClose;
    const tltRet = (yTlt.latestClose - yTlt.prevClose) / yTlt.prevClose;
    hygTltRatioDeltaPct = (hygRet - tltRet) * 100;
  }

  const ctx = computeMacroRegimeContext({
    vixLevel,
    vixChangePct,
    yield10yPct,
    yieldCurve10y2yPct,
    hyCreditSpreadPct,
    dxyLevel,
    hygTltRatioDeltaPct,
    sources,
  });

  if (sources.length > 0 || !cachedMacro) {
    cachedMacro = {
      expiresAt: now + MACRO_CACHE_TTL_MS,
      data: ctx,
    };
  }
  return ctx;
}

export async function fetchYahooEquityBars(
  symbol: SymbolId,
  range: '1d' | '5d' | '1mo' = '5d',
  interval: '15m' | '1d' = '15m'
): Promise<RawCandle[]> {
  const clean = normalizeUsTicker(symbol);
  if (!clean) return [];
  const cacheKey = `${clean}:${range}:${interval}`;
  const now = Date.now();
  const cached = yahooBarsCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.bars;
  }

  const parsed = await fetchYahooChart(clean, range, interval);
  const bars = parsed?.bars ?? [];
  if (bars.length > 0) {
    yahooBarsCache.set(cacheKey, {
      expiresAt: now + BARS_CACHE_TTL_MS,
      bars,
    });
  }
  return bars;
}

export async function enrichUniverseWithConsolidatedVolume(
  rawBarsBySymbol: Record<SymbolId, RawCandle[]>,
  concurrency = 4
): Promise<{ barsBySymbol: Record<SymbolId, RawCandle[]>; overlaidSymbols: number }> {
  const symbols = Object.keys(rawBarsBySymbol).filter(
    (sym) => (rawBarsBySymbol[sym]?.length ?? 0) > 0 && normalizeUsTicker(sym) !== null
  );
  if (symbols.length === 0) {
    return { barsBySymbol: rawBarsBySymbol, overlaidSymbols: 0 };
  }

  const nextBars: Record<SymbolId, RawCandle[]> = { ...rawBarsBySymbol };
  let overlaidSymbols = 0;
  let cursor = 0;

  const workers = Array.from({ length: Math.min(concurrency, symbols.length) }, async () => {
    while (cursor < symbols.length) {
      const sym = symbols[cursor++];
      try {
        const yBars = await fetchYahooEquityBars(sym, '5d', '15m');
        if (yBars.length > 0) {
          const { bars, overlaidCount } = mergeConsolidatedVolumeBars(nextBars[sym], yBars);
          if (overlaidCount > 0) {
            nextBars[sym] = bars;
            overlaidSymbols++;
          }
        }
      } catch {
        // Non-fatal: keep original IEX/raw bars
      }
    }
  });

  await Promise.all(workers);
  return { barsBySymbol: nextBars, overlaidSymbols };
}
