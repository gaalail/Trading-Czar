import type express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import {
  getUsMarketSessionSchedule,
  isUsRegularSessionMinute,
} from '../engine/data/marketCalendar';
import {
  CORE_SYMBOL_IDS,
  normalizeUsTicker,
  RESEARCH_EQUITY_IDS,
  RESEARCH_UNIVERSE_IDS,
} from '../engine/data/marketData';
import { DEFAULT_RISK_LIMITS } from '../engine/risk';
import { STRATEGIES } from '../engine/strategies';
import type {
  LiveDeskServerState,
  RawCandle,
  StrategyConfig,
  StrategyId,
  SymbolId,
} from '../engine/types';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(MODULE_DIR, '..', '..');
export const KNOWLEDGE_ROOT = path.resolve(PROJECT_ROOT, 'knowledge');

export const PORT = Number(process.env.PORT || 3000);
export const HOST = '0.0.0.0';
export const INITIAL_CAPITAL = 100000;

export const PAPER_BASE_URL = 'https://paper-api.alpaca.markets';
export const DATA_BASE_URL = 'https://data.alpaca.markets';

export const REGISTRY_PATH = path.resolve(KNOWLEDGE_ROOT, 'experiments', 'registry.json');
export const LIVE_STATE_PATH = path.resolve(KNOWLEDGE_ROOT, 'live', 'workspace.json');
export const SQLITE_DB_PATH = path.resolve(KNOWLEDGE_ROOT, 'live', 'trading-czar.db');

export const MOVER_SYMBOL_REGEX = /^[A-Z]{1,5}$/;
export const CLIENT_ORDER_ID_REGEX = /^[A-Za-z0-9._-]{4,96}$/;

export const FALLBACK_LIQUID_WATCHPOOL = [
  'PLTR',
  'COIN',
  'ARM',
  'NFLX',
  'ORCL',
  'UBER',
  'MRVL',
  'CRWD',
  'PANW',
  'ANET',
  'MU',
  'UNH',
  'V',
  'XLV',
  'XLK',
];

export interface AlpacaPaperConfig {
  configured: boolean;
  isPaperUrl: boolean;
  apiKey: string;
  apiSecret: string;
  baseUrl: string;
  feed: 'iex' | 'sip';
}

export interface EtClockSnapshot {
  year: number;
  dateKey: string;
  hh: number;
  mm: number;
  mins: number;
  isWeekday: boolean;
  isTradingDay: boolean;
  isEarlyClose: boolean;
  closeMins: number;
  flattenMins: number;
  entryCutoffMins: number;
  formatted: string;
}

export interface StoredExperiment {
  id: string;
  [key: string]: unknown;
}

export function resolveSafeKnowledgePath(targetPath: string): string {
  if (targetPath === ':memory:') {
    return ':memory:';
  }
  const resolved = path.resolve(targetPath);
  if (
    resolved !== KNOWLEDGE_ROOT &&
    !resolved.startsWith(`${KNOWLEDGE_ROOT}${path.sep}`)
  ) {
    throw new Error(`Security violation: storage path escapes knowledge directory (${resolved}).`);
  }
  return resolved;
}

export function getAlpacaPaperConfig(): AlpacaPaperConfig {
  const apiKey = process.env.ALPACA_API_KEY?.trim() || '';
  const apiSecret = process.env.ALPACA_API_SECRET?.trim() || '';
  const baseUrl = (process.env.ALPACA_BASE_URL?.trim() || PAPER_BASE_URL).replace(/\/+$/, '');
  const feed: 'iex' | 'sip' = process.env.ALPACA_DATA_FEED?.trim() === 'sip' ? 'sip' : 'iex';

  // Fail-closed paper-only lock: refuse any non-paper Alpaca URL
  const isPaperUrl = baseUrl === PAPER_BASE_URL;
  const configured = Boolean(apiKey && apiSecret && isPaperUrl);

  return {
    configured,
    isPaperUrl,
    apiKey,
    apiSecret,
    baseUrl,
    feed,
  };
}

export const etFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const etClockFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function getCurrentEtClock(): EtClockSnapshot {
  const parts = Object.fromEntries(
    etClockFormatter.formatToParts(new Date()).map((p) => [p.type, p.value])
  );
  const year = Number(parts.year) || new Date().getUTCFullYear();
  const hh = Number(parts.hour === '24' ? '00' : parts.hour);
  const mm = Number(parts.minute);
  const dateKey = `${parts.month}-${parts.day}`;
  const weekday = parts.weekday ?? '';
  const isWeekday = !['Sat', 'Sun'].includes(weekday);
  const sched = getUsMarketSessionSchedule(dateKey, year);
  return {
    year,
    dateKey,
    hh,
    mm,
    mins: hh * 60 + mm,
    isWeekday,
    isTradingDay: sched.isTradingDay,
    isEarlyClose: sched.isEarlyClose,
    closeMins: sched.closeMins,
    flattenMins: sched.flattenMins,
    entryCutoffMins: sched.entryCutoffMins,
    formatted: `${dateKey} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} ET`,
  };
}

export function normalizeSymbolList(rawList?: unknown[]): SymbolId[] {
  const seen = new Set<SymbolId>();
  const result: SymbolId[] = [];
  const source = Array.isArray(rawList) && rawList.length > 0 ? rawList : CORE_SYMBOL_IDS;
  for (const item of source) {
    const clean = normalizeUsTicker(String(item || ''));
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
  }
  if (!seen.has('SPY')) {
    result.unshift('SPY');
  }
  return result;
}

export function cloneDefaultStrategyConfigs(): Record<StrategyId, StrategyConfig> {
  return {
    'neural-perceptron': { ...STRATEGIES['neural-perceptron'] },
    'mean-reversion': { ...STRATEGIES['mean-reversion'] },
    'regime-ensemble': { ...STRATEGIES['regime-ensemble'] },
  };
}

export function createEmptyLiveState(): LiveDeskServerState {
  return {
    initialized: false,
    active: false,
    autoExecuteAI: true,
    activeSymbols: normalizeSymbolList([...CORE_SYMBOL_IDS, ...RESEARCH_EQUITY_IDS]),
    researchSymbols: [...RESEARCH_UNIVERSE_IDS],
    researchEligibility: null,
    spectralControl: null,
    informationTheory: null,
    liveQuant: null,
    omsStatus: null,
    adoptedBrokerPositions: [],
    strategyConfigs: cloneDefaultStrategyConfigs(),
    riskLimits: { ...DEFAULT_RISK_LIMITS },
    candlesBySymbol: null,
    sleeves: null,
    metaAllocator: null,
    decisionsByStrategy: null,
    lastPollAtIso: null,
    lastNewBarTimestamp: null,
    lastFlattenDateEt: null,
    serverTimeEt: '',
    heartbeatAlert: null,
    macroContext: null,
    volumeFeedMode: 'alpaca-iex',
  };
}

export async function readUpstreamJson<T>(response: Response, label: string): Promise<T> {
  const raw = await response.text();
  const trimmed = raw.trim();
  if (!trimmed) return {} as T;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const snippet = trimmed.slice(0, 120).replace(/\s+/g, ' ');
    throw new Error(`${label} returned non-JSON response (HTTP ${response.status}): ${snippet}`);
  }
}

export function mapAlpacaRawBars(
  rawBars: ReadonlyArray<{ t: string; o: number; h: number; l: number; c: number; v: number }>,
  feed: 'iex' | 'sip' = 'iex'
): RawCandle[] {
  const volumeSource = feed === 'iex' ? ('alpaca-iex' as const) : ('alpaca-sip' as const);
  return rawBars.map((b, idx) => {
    const d = new Date(b.t);
    const parts = Object.fromEntries(
      etFormatter.formatToParts(d).map((p) => [p.type, p.value])
    );
    const yearNum = Number(parts.year) || d.getUTCFullYear();
    const dateKey = `${parts.month}-${parts.day}`;
    const hhNum = Number(parts.hour === '24' ? '00' : parts.hour);
    const minNum = Number(parts.minute);
    const mins = hhNum * 60 + minNum;
    const isRegularHours = isUsRegularSessionMinute(dateKey, mins, yearNum);
    const hhStr = String(hhNum).padStart(2, '0');
    const minStr = String(minNum).padStart(2, '0');
    return {
      index: idx,
      timestamp: `${dateKey} ${hhStr}:${minStr}`,
      barEpochMs: d.getTime(),
      isRegularHours,
      open: b.o,
      high: b.h,
      low: b.l,
      close: b.c,
      volume: b.v,
      volumeSource,
    };
  });
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}

export function sendJsonWithGzip(req: express.Request, res: express.Response, payload: unknown): void {
  const json = JSON.stringify(payload);
  const acceptEnc = String(req.headers['accept-encoding'] ?? '');
  if (json.length > 16384 && acceptEnc.includes('gzip')) {
    const compressed = zlib.gzipSync(json, { level: 4 });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.send(compressed);
    return;
  }
  res.type('application/json').send(json);
}

export function sanitizeClientOrderId(raw: unknown, fallbackPrefix = 'czar'): string {
  const candidate = String(raw || '').trim();
  if (CLIENT_ORDER_ID_REGEX.test(candidate)) {
    return candidate;
  }
  return `${fallbackPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
