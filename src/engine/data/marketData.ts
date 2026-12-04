import type { RawCandle, SymbolId, SymbolProfile } from '../types';

const CORE_SYMBOL_PROFILES: Record<string, SymbolProfile> = {
  SPY: {
    id: 'SPY',
    name: 'SPDR S&P 500 ETF',
    assetClass: 'Index ETF',
    sector: 'Broad Market',
    initialPrice: 594.2,
    annualDrift: 0.1,
    baseVolatility: 0.006,
    tickDecimals: 2,
  },
  QQQ: {
    id: 'QQQ',
    name: 'Invesco QQQ Trust ETF',
    assetClass: 'Index ETF',
    sector: 'Nasdaq 100',
    initialPrice: 511.2,
    annualDrift: 0.16,
    baseVolatility: 0.0085,
    tickDecimals: 2,
  },
  IWM: {
    id: 'IWM',
    name: 'iShares Russell 2000 ETF',
    assetClass: 'Index ETF',
    sector: 'Small Cap',
    initialPrice: 237.4,
    annualDrift: 0.11,
    baseVolatility: 0.0095,
    tickDecimals: 2,
  },
  NVDA: {
    id: 'NVDA',
    name: 'NVIDIA Corp.',
    assetClass: 'Equity',
    sector: 'Semiconductors',
    initialPrice: 138.4,
    annualDrift: 0.24,
    baseVolatility: 0.014,
    tickDecimals: 2,
  },
  AAPL: {
    id: 'AAPL',
    name: 'Apple Inc.',
    assetClass: 'Equity',
    sector: 'Technology',
    initialPrice: 229.8,
    annualDrift: 0.14,
    baseVolatility: 0.009,
    tickDecimals: 2,
  },
  MSFT: {
    id: 'MSFT',
    name: 'Microsoft Corp.',
    assetClass: 'Equity',
    sector: 'Technology',
    initialPrice: 421.5,
    annualDrift: 0.15,
    baseVolatility: 0.0095,
    tickDecimals: 2,
  },
  AMZN: {
    id: 'AMZN',
    name: 'Amazon.com Inc.',
    assetClass: 'Equity',
    sector: 'Consumer Disc.',
    initialPrice: 207.9,
    annualDrift: 0.16,
    baseVolatility: 0.011,
    tickDecimals: 2,
  },
  GOOGL: {
    id: 'GOOGL',
    name: 'Alphabet Inc.',
    assetClass: 'Equity',
    sector: 'Comm. Services',
    initialPrice: 171.6,
    annualDrift: 0.14,
    baseVolatility: 0.0105,
    tickDecimals: 2,
  },
  META: {
    id: 'META',
    name: 'Meta Platforms Inc.',
    assetClass: 'Equity',
    sector: 'Comm. Services',
    initialPrice: 572.4,
    annualDrift: 0.18,
    baseVolatility: 0.0125,
    tickDecimals: 2,
  },
  TSLA: {
    id: 'TSLA',
    name: 'Tesla Inc.',
    assetClass: 'Equity',
    sector: 'Consumer / EV',
    initialPrice: 318.6,
    annualDrift: 0.18,
    baseVolatility: 0.019,
    tickDecimals: 2,
  },
  AMD: {
    id: 'AMD',
    name: 'Advanced Micro Devices',
    assetClass: 'Equity',
    sector: 'Semiconductors',
    initialPrice: 141.2,
    annualDrift: 0.19,
    baseVolatility: 0.0155,
    tickDecimals: 2,
  },
  AVGO: {
    id: 'AVGO',
    name: 'Broadcom Inc.',
    assetClass: 'Equity',
    sector: 'Semiconductors',
    initialPrice: 168.5,
    annualDrift: 0.2,
    baseVolatility: 0.013,
    tickDecimals: 2,
  },
  JPM: {
    id: 'JPM',
    name: 'JPMorgan Chase & Co.',
    assetClass: 'Equity',
    sector: 'Financials',
    initialPrice: 242.8,
    annualDrift: 0.11,
    baseVolatility: 0.0085,
    tickDecimals: 2,
  },
  GS: {
    id: 'GS',
    name: 'Goldman Sachs Group',
    assetClass: 'Equity',
    sector: 'Financials',
    initialPrice: 586.4,
    annualDrift: 0.12,
    baseVolatility: 0.01,
    tickDecimals: 2,
  },
  LLY: {
    id: 'LLY',
    name: 'Eli Lilly & Co.',
    assetClass: 'Equity',
    sector: 'Healthcare',
    initialPrice: 804.2,
    annualDrift: 0.17,
    baseVolatility: 0.0115,
    tickDecimals: 2,
  },
  XOM: {
    id: 'XOM',
    name: 'Exxon Mobil Corp.',
    assetClass: 'Equity',
    sector: 'Energy',
    initialPrice: 118.4,
    annualDrift: 0.08,
    baseVolatility: 0.009,
    tickDecimals: 2,
  },
  CAT: {
    id: 'CAT',
    name: 'Caterpillar Inc.',
    assetClass: 'Equity',
    sector: 'Industrials',
    initialPrice: 392.5,
    annualDrift: 0.12,
    baseVolatility: 0.01,
    tickDecimals: 2,
  },
  COST: {
    id: 'COST',
    name: 'Costco Wholesale Corp.',
    assetClass: 'Equity',
    sector: 'Consumer Staples',
    initialPrice: 924.1,
    annualDrift: 0.13,
    baseVolatility: 0.008,
    tickDecimals: 2,
  },
  XLF: {
    id: 'XLF',
    name: 'Financial Select Sector SPDR',
    assetClass: 'Sector ETF',
    sector: 'Financials ETF',
    initialPrice: 49.8,
    annualDrift: 0.09,
    baseVolatility: 0.007,
    tickDecimals: 2,
  },
  XLE: {
    id: 'XLE',
    name: 'Energy Select Sector SPDR',
    assetClass: 'Sector ETF',
    sector: 'Energy ETF',
    initialPrice: 94.6,
    annualDrift: 0.07,
    baseVolatility: 0.0085,
    tickDecimals: 2,
  },
};

const EXTENDED_KNOWN_PROFILES: Record<string, SymbolProfile> = {
  PLTR: {
    id: 'PLTR',
    name: 'Palantir Technologies',
    assetClass: 'Equity',
    sector: 'AI Software',
    initialPrice: 64.8,
    annualDrift: 0.22,
    baseVolatility: 0.0175,
    tickDecimals: 2,
  },
  COIN: {
    id: 'COIN',
    name: 'Coinbase Global Inc.',
    assetClass: 'Equity',
    sector: 'Fintech / Crypto',
    initialPrice: 298.4,
    annualDrift: 0.2,
    baseVolatility: 0.022,
    tickDecimals: 2,
  },
  ARM: {
    id: 'ARM',
    name: 'Arm Holdings plc',
    assetClass: 'Equity',
    sector: 'Semiconductors',
    initialPrice: 139.8,
    annualDrift: 0.18,
    baseVolatility: 0.0165,
    tickDecimals: 2,
  },
  NFLX: {
    id: 'NFLX',
    name: 'Netflix Inc.',
    assetClass: 'Equity',
    sector: 'Comm. Services',
    initialPrice: 878.5,
    annualDrift: 0.16,
    baseVolatility: 0.012,
    tickDecimals: 2,
  },
  ORCL: {
    id: 'ORCL',
    name: 'Oracle Corp.',
    assetClass: 'Equity',
    sector: 'Enterprise Cloud',
    initialPrice: 184.2,
    annualDrift: 0.14,
    baseVolatility: 0.0105,
    tickDecimals: 2,
  },
  UBER: {
    id: 'UBER',
    name: 'Uber Technologies Inc.',
    assetClass: 'Equity',
    sector: 'Mobility / Tech',
    initialPrice: 72.4,
    annualDrift: 0.15,
    baseVolatility: 0.013,
    tickDecimals: 2,
  },
  MRVL: {
    id: 'MRVL',
    name: 'Marvell Technology Inc.',
    assetClass: 'Equity',
    sector: 'Semiconductors',
    initialPrice: 95.3,
    annualDrift: 0.17,
    baseVolatility: 0.015,
    tickDecimals: 2,
  },
  CRWD: {
    id: 'CRWD',
    name: 'CrowdStrike Holdings',
    assetClass: 'Equity',
    sector: 'Cybersecurity',
    initialPrice: 356.2,
    annualDrift: 0.17,
    baseVolatility: 0.0135,
    tickDecimals: 2,
  },
  PANW: {
    id: 'PANW',
    name: 'Palo Alto Networks',
    assetClass: 'Equity',
    sector: 'Cybersecurity',
    initialPrice: 382.6,
    annualDrift: 0.15,
    baseVolatility: 0.012,
    tickDecimals: 2,
  },
  ANET: {
    id: 'ANET',
    name: 'Arista Networks Inc.',
    assetClass: 'Equity',
    sector: 'AI Networking',
    initialPrice: 406.9,
    annualDrift: 0.18,
    baseVolatility: 0.014,
    tickDecimals: 2,
  },
  MU: {
    id: 'MU',
    name: 'Micron Technology Inc.',
    assetClass: 'Equity',
    sector: 'Memory / Semis',
    initialPrice: 102.7,
    annualDrift: 0.14,
    baseVolatility: 0.0155,
    tickDecimals: 2,
  },
  UNH: {
    id: 'UNH',
    name: 'UnitedHealth Group',
    assetClass: 'Equity',
    sector: 'Healthcare',
    initialPrice: 604.5,
    annualDrift: 0.1,
    baseVolatility: 0.0085,
    tickDecimals: 2,
  },
  V: {
    id: 'V',
    name: 'Visa Inc.',
    assetClass: 'Equity',
    sector: 'Payments',
    initialPrice: 312.4,
    annualDrift: 0.11,
    baseVolatility: 0.0075,
    tickDecimals: 2,
  },
  XLV: {
    id: 'XLV',
    name: 'Health Care Select Sector SPDR',
    assetClass: 'Sector ETF',
    sector: 'Healthcare ETF',
    initialPrice: 147.8,
    annualDrift: 0.08,
    baseVolatility: 0.0065,
    tickDecimals: 2,
  },
  XLK: {
    id: 'XLK',
    name: 'Technology Select Sector SPDR',
    assetClass: 'Sector ETF',
    sector: 'Technology ETF',
    initialPrice: 234.6,
    annualDrift: 0.15,
    baseVolatility: 0.009,
    tickDecimals: 2,
  },
};

export const SYMBOL_PROFILES: Record<SymbolId, SymbolProfile> = CORE_SYMBOL_PROFILES;

export const SYMBOL_LIST: SymbolProfile[] = Object.values(CORE_SYMBOL_PROFILES);

export const CORE_SYMBOL_IDS: SymbolId[] = SYMBOL_LIST.map((p) => p.id);

const TICKER_FORMAT_REGEX = /^[A-Z]{1,5}$/;

export function normalizeUsTicker(raw: string): SymbolId | null {
  const clean = String(raw || '').trim().replace(/^\$+/, '').toUpperCase();
  if (!TICKER_FORMAT_REGEX.test(clean)) return null;
  if (clean.length === 5 && /[WRU]$/.test(clean)) return null;
  return clean;
}

export function isValidUsTicker(raw: string): boolean {
  return normalizeUsTicker(raw) !== null;
}

export function resolveSymbolProfile(symbol: SymbolId): SymbolProfile {
  const clean = String(symbol || '').trim().toUpperCase() || 'SPY';
  if (CORE_SYMBOL_PROFILES[clean]) return CORE_SYMBOL_PROFILES[clean];
  if (EXTENDED_KNOWN_PROFILES[clean]) return EXTENDED_KNOWN_PROFILES[clean];

  const hash = clean.split('').reduce((acc, ch) => acc * 33 + ch.charCodeAt(0), 17);
  const initialPrice = Number((45 + (hash % 280) + ((hash % 95) / 100)).toFixed(2));
  const baseVolatility = Number((0.009 + ((hash % 9) * 0.0011)).toFixed(4));
  const annualDrift = Number((0.08 + ((hash % 12) * 0.01)).toFixed(2));

  return {
    id: clean,
    name: `${clean} US Equity`,
    assetClass: clean.startsWith('XL') || ['SPY', 'QQQ', 'IWM', 'DIA', 'SMH'].includes(clean)
      ? 'Sector ETF'
      : 'Equity',
    sector: 'Custom / Discovery',
    initialPrice,
    annualDrift,
    baseVolatility,
    tickDecimals: 2,
  };
}

function seededNormal(seed: number): [number, number] {
  const s1 = (seed * 1664525 + 1013904223) >>> 0;
  const s2 = (s1 * 1664525 + 1013904223) >>> 0;
  const u1 = Math.max(1e-7, s1 / 4294967296);
  const u2 = s2 / 4294967296;
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return [z, s2];
}

// 26 regular-session 15m bars (09:30-15:45 ET) + 2 extended-session bars per trading day
function formatBarTimestamp(index: number): {
  timestamp: string;
  isRegularHours: boolean;
  intradayVolScale: number;
  intradayVolumeScale: number;
} {
  const barsPerDay = 28;
  const dayOffset = Math.floor(index / barsPerDay);
  const slotInDay = index % barsPerDay;

  const baseDate = new Date(Date.UTC(2026, 10, 16, 0, 0, 0));
  let tradingDaysAdded = 0;
  while (tradingDaysAdded < dayOffset) {
    baseDate.setUTCDate(baseDate.getUTCDate() + 1);
    const dow = baseDate.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      tradingDaysAdded++;
    }
  }

  const totalMinutes = 9 * 60 + 15 + slotInDay * 15;
  const hh = Math.floor(totalMinutes / 60);
  const mm = totalMinutes % 60;
  const isRegularHours = totalMinutes >= 9 * 60 + 30 && totalMinutes < 16 * 60;

  let intradayVolScale = 0.7;
  let intradayVolumeScale = 0.18;
  if (isRegularHours) {
    if (totalMinutes < 10 * 60 + 30) {
      intradayVolScale = 1.25;
      intradayVolumeScale = 1.45;
    } else if (totalMinutes >= 14 * 60 + 30) {
      intradayVolScale = 1.15;
      intradayVolumeScale = 1.3;
    } else {
      intradayVolScale = 0.85;
      intradayVolumeScale = 0.78;
    }
  }

  const month = String(baseDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(baseDate.getUTCDate()).padStart(2, '0');
  return {
    timestamp: `${month}-${day} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
    isRegularHours,
    intradayVolScale,
    intradayVolumeScale,
  };
}

function latentDriverPhase(index: number, seed: number): 'trend' | 'revert' | 'volatile' | 'quiet' {
  const phase = (index + (seed % 37)) % 48;
  if (phase < 16) return 'trend';
  if (phase < 28) return 'revert';
  if (phase < 38) return 'volatile';
  return 'quiet';
}

export function generateRawSeries(
  symbol: SymbolId,
  length = 80,
  seedOffset = 101
): { rawCandles: RawCandle[]; nextSeed: number } {
  const profile = resolveSymbolProfile(symbol);
  let seed =
    profile.id.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 17) + seedOffset;
  let price = profile.initialPrice;

  const rawCandles: RawCandle[] = [];

  for (let i = 0; i < length; i++) {
    const [z1, s1] = seededNormal(seed);
    const [z2, s2] = seededNormal(s1);
    seed = s2;

    const driver = latentDriverPhase(i, seedOffset);
    let drift = profile.annualDrift / 252;
    let vol = profile.baseVolatility;

    if (driver === 'trend') {
      drift += 0.0018;
      vol *= 0.85;
    } else if (driver === 'revert') {
      const anchor = profile.initialPrice * (1 + 0.04 * Math.sin(i / 12));
      drift = ((anchor - price) / price) * 0.12;
      vol *= 0.9;
    } else if (driver === 'volatile') {
      vol *= 1.65;
    } else {
      drift *= 0.2;
      vol *= 0.6;
    }

    const { timestamp, isRegularHours, intradayVolScale, intradayVolumeScale } =
      formatBarTimestamp(i);
    vol *= intradayVolScale;
    const open = price;
    const ret = drift + vol * z1;
    const close = Math.max(profile.initialPrice * 0.25, open * Math.exp(ret));
    const wickScale = vol * (0.45 + Math.abs(z2) * 0.45);
    const high = Math.max(open, close) * (1 + wickScale);
    const low = Math.max(0.01, Math.min(open, close) * (1 - wickScale));

    const baseVol = profile.assetClass !== 'Equity' ? 540000 : 1200000;
    const volume = Math.round(
      baseVol *
        intradayVolumeScale *
        (0.75 + Math.abs(z1) * 0.75 + (driver === 'volatile' ? 0.5 : 0))
    );

    rawCandles.push({
      index: i,
      timestamp,
      isRegularHours,
      open: Number(open.toFixed(profile.tickDecimals)),
      high: Number(high.toFixed(profile.tickDecimals)),
      low: Number(low.toFixed(profile.tickDecimals)),
      close: Number(close.toFixed(profile.tickDecimals)),
      volume,
    });

    price = close;
  }

  return { rawCandles, nextSeed: seed };
}

export function appendRawCandle(
  symbol: SymbolId,
  existing: RawCandle[],
  seed: number
): { rawCandles: RawCandle[]; nextSeed: number } {
  const profile = resolveSymbolProfile(symbol);
  if (!existing || existing.length === 0) {
    return generateRawSeries(profile.id, 64, seed || 101);
  }
  const last = existing[existing.length - 1];
  const nextIndex = last.index + 1;

  const [z1, s1] = seededNormal(seed);
  const [z2, s2] = seededNormal(s1);
  const driver = latentDriverPhase(nextIndex, seed % 97);

  let drift = profile.annualDrift / 252;
  let vol = profile.baseVolatility;

  if (driver === 'trend') {
    drift += 0.0019;
    vol *= 0.85;
  } else if (driver === 'revert') {
    const recentMean =
      existing.slice(-20).reduce((sum, c) => sum + c.close, 0) / Math.min(20, existing.length);
    drift = ((recentMean - last.close) / last.close) * 0.14;
    vol *= 0.9;
  } else if (driver === 'volatile') {
    vol *= 1.65;
  } else {
    drift *= 0.15;
    vol *= 0.65;
  }

  const { timestamp, isRegularHours, intradayVolScale, intradayVolumeScale } =
    formatBarTimestamp(nextIndex);
  vol *= intradayVolScale;
  const open = last.close;
  const ret = drift + vol * z1;
  const close = Math.max(profile.initialPrice * 0.25, open * Math.exp(ret));
  const wickScale = vol * (0.45 + Math.abs(z2) * 0.45);
  const high = Math.max(open, close) * (1 + wickScale);
  const low = Math.max(0.01, Math.min(open, close) * (1 - wickScale));

  const baseVol = profile.assetClass !== 'Equity' ? 540000 : 1200000;
  const volume = Math.round(
    baseVol *
      intradayVolumeScale *
      (0.75 + Math.abs(z1) * 0.75 + (driver === 'volatile' ? 0.5 : 0))
  );

  const nextBar: RawCandle = {
    index: nextIndex,
    timestamp,
    isRegularHours,
    open: Number(open.toFixed(profile.tickDecimals)),
    high: Number(high.toFixed(profile.tickDecimals)),
    low: Number(low.toFixed(profile.tickDecimals)),
    close: Number(close.toFixed(profile.tickDecimals)),
    volume,
  };

  return {
    rawCandles: [...existing, nextBar],
    nextSeed: s2,
  };
}

export interface ParsedCsvDataset {
  rawCandles: RawCandle[];
  fingerprint: string;
}

export function parseHistoricalOhlcvCsv(
  csvText: string,
  sourceName: string
): ParsedCsvDataset {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 60) {
    throw new Error('CSV must include a header row and at least 60 OHLCV bars for walk-forward testing.');
  }

  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const findCol = (aliases: string[]) =>
    headers.findIndex((h) => aliases.some((a) => h === a || h.includes(a)));

  const dateCol = findCol(['date', 'time', 'timestamp']);
  const openCol = findCol(['open']);
  const highCol = findCol(['high']);
  const lowCol = findCol(['low']);
  const closeCol = findCol(['adj close', 'close']);
  const volCol = findCol(['volume', 'vol']);

  if (dateCol === -1 || openCol === -1 || highCol === -1 || lowCol === -1 || closeCol === -1) {
    throw new Error('CSV header must contain Date/Timestamp, Open, High, Low, and Close columns.');
  }

  const rawCandles: RawCandle[] = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(',').map((p) => p.trim());
    const open = Number(parts[openCol]);
    const high = Number(parts[highCol]);
    const low = Number(parts[lowCol]);
    const close = Number(parts[closeCol]);
    const volume = volCol >= 0 ? Math.max(1000, Math.round(Number(parts[volCol]) || 500000)) : 500000;
    const rawDate = parts[dateCol] || `bar-${i}`;

    if (
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      open <= 0 ||
      close <= 0
    ) {
      continue;
    }

    const hhmmMatch = rawDate.match(/(\d{2}):(\d{2})/);
    let isRegularHours = true;
    if (hhmmMatch) {
      const mins = Number(hhmmMatch[1]) * 60 + Number(hhmmMatch[2]);
      isRegularHours = mins >= 9 * 60 + 30 && mins < 16 * 60;
    }

    rawCandles.push({
      index: rawCandles.length,
      timestamp: rawDate.slice(0, 16),
      isRegularHours,
      open,
      high: Math.max(high, open, close),
      low: Math.min(low, open, close),
      close,
      volume,
    });
  }

  if (rawCandles.length < 60) {
    throw new Error('Fewer than 60 valid numeric OHLCV rows were parsed from CSV.');
  }

  const cleanName = sourceName.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18) || 'custom';
  const fingerprint = `csv-${cleanName}-${rawCandles.length}b-${rawCandles[0].close.toFixed(0)}-${rawCandles[rawCandles.length - 1].close.toFixed(0)}`;

  return { rawCandles, fingerprint };
}

export type SampleScenarioId = 'sideways-chop' | 'tech-rally' | 'vol-selloff';

export function generateSampleScenarioSeries(
  scenario: SampleScenarioId,
  symbol: SymbolId,
  bars = 240
): ParsedCsvDataset {
  const profile = resolveSymbolProfile(symbol);
  let seed =
    profile.id.split('').reduce((acc, ch) => acc * 37 + ch.charCodeAt(0), 29) +
    scenario.length * 131;
  let price = profile.initialPrice;
  const rawCandles: RawCandle[] = [];

  for (let i = 0; i < bars; i++) {
    const [z1, s1] = seededNormal(seed);
    const [z2, s2] = seededNormal(s1);
    seed = s2;

    let drift = 0;
    let vol = profile.baseVolatility;

    if (scenario === 'sideways-chop') {
      const anchor = profile.initialPrice * (1 + 0.025 * Math.sin(i / 8));
      drift = ((anchor - price) / price) * 0.16;
      vol *= 0.85;
    } else if (scenario === 'tech-rally') {
      drift = 0.0014 + 0.0005 * Math.sin(i / 18);
      vol *= 0.95;
    } else {
      // Volatility selloff followed by partial recovery
      if (i < bars * 0.45) {
        drift = -0.0018;
        vol *= 1.85;
      } else {
        drift = 0.0012;
        vol *= 1.3;
      }
    }

    const { timestamp, isRegularHours, intradayVolScale, intradayVolumeScale } =
      formatBarTimestamp(i);
    vol *= intradayVolScale;
    const open = price;
    const close = Math.max(profile.initialPrice * 0.3, open * Math.exp(drift + vol * z1));
    const wick = vol * (0.45 + Math.abs(z2) * 0.45);
    const high = Math.max(open, close) * (1 + wick);
    const low = Math.max(0.01, Math.min(open, close) * (1 - wick));
    const baseVol = profile.assetClass !== 'Equity' ? 560000 : 1250000;
    const volume = Math.round(
      baseVol * intradayVolumeScale * (0.8 + Math.abs(z1) * 0.7)
    );

    rawCandles.push({
      index: i,
      timestamp,
      isRegularHours,
      open: Number(open.toFixed(profile.tickDecimals)),
      high: Number(high.toFixed(profile.tickDecimals)),
      low: Number(low.toFixed(profile.tickDecimals)),
      close: Number(close.toFixed(profile.tickDecimals)),
      volume,
    });
    price = close;
  }

  return {
    rawCandles,
    fingerprint: `sample-${scenario}-${symbol.toLowerCase()}-${bars}b`,
  };
}

