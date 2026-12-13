import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import {
  CORE_SYMBOL_IDS,
  generateRawSeries,
  normalizeUsTicker,
  RESEARCH_EQUITY_IDS,
  RESEARCH_UNIVERSE_IDS,
  resolveSymbolProfile,
} from './src/engine/data/marketData';
import {
  enrichUniverseWithConsolidatedVolume,
  fetchPublicMacroContext,
  fetchYahooEquityBars,
} from './src/engine/data/publicFeeds';
import { computeMarketBreadth } from './src/engine/intelligence/breadth';
import { computeSessionNormalizedRvol } from './src/engine/intelligence/discovery';
import {
  createInitialMetaAllocator,
  stepMetaAllocator,
} from './src/engine/intelligence/allocator';
import {
  enrichMarketIntelligence,
  hydrateCandleSeries,
  partitionCompletedRawCandles,
  stripCandleToRaw,
} from './src/engine/intelligence/indicators';
import { computeInformationTheoryDiagnostics } from './src/engine/intelligence/informationTheory';
import { READ_ONLY_SECTOR_ETFS } from './src/engine/intelligence/observationalTelemetry';
import {
  computeCrossSectionalQuantSignals,
  summarizeLiveQuantOutcomes,
} from './src/engine/intelligence/quantSignals';
import { computeSpectralControlSummary } from './src/engine/intelligence/spectral';
import { evaluateUniverseEligibility } from './src/engine/intelligence/universe';
import {
  computeBarsHeld,
  computeTotalEquity,
  createInitialPortfolio,
  executeOrder,
  flattenPortfolioPositions,
  markToMarketAndRecord,
  resolveEodOpenTelemetry,
  stepDeskSleeves,
} from './src/engine/portfolio';
import { DEFAULT_RISK_LIMITS } from './src/engine/risk';
import {
  computeAtrScaledRiskGuards,
  evaluateModel,
  getDefaultMetaWeightsForStrategy,
  getDefaultWeightsForStrategy,
  STRATEGIES,
  STRATEGY_LIST,
} from './src/engine/strategies';
import type {
  Candle,
  CzarAttributionRecord,
  DeskMetaAllocatorState,
  InformationTheoryDiagnostics,
  LiveDeskServerState,
  LiveQuantControlSummary,
  ModelDecision,
  PortfolioState,
  Position,
  QuantSignalSnapshot,
  RawCandle,
  RiskLimits,
  SpectralControlSummary,
  StrategyConfig,
  StrategyId,
  SymbolId,
  TradeFill,
  UniverseEligibilitySummary,
} from './src/engine/types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';

const MOVER_SYMBOL_REGEX = /^[A-Z]{1,5}$/;
const FALLBACK_LIQUID_WATCHPOOL = [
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
const PAPER_BASE_URL = 'https://paper-api.alpaca.markets';
const DATA_BASE_URL = 'https://data.alpaca.markets';
const REGISTRY_PATH = path.join(__dirname, 'knowledge', 'experiments', 'registry.json');
const LIVE_STATE_PATH = path.join(__dirname, 'knowledge', 'live', 'workspace.json');
const INITIAL_CAPITAL = 100000;

interface StoredExperiment {
  id: string;
  [key: string]: unknown;
}

function normalizeSymbolList(rawList?: unknown[]): SymbolId[] {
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

function cloneDefaultStrategyConfigs(): Record<StrategyId, StrategyConfig> {
  return {
    'neural-perceptron': { ...STRATEGIES['neural-perceptron'] },
    'mean-reversion': { ...STRATEGIES['mean-reversion'] },
    'regime-ensemble': { ...STRATEGIES['regime-ensemble'] },
  };
}

function createEmptyLiveState(): LiveDeskServerState {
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

function readLiveStateFromDisk(): LiveDeskServerState {
  try {
    if (!fs.existsSync(LIVE_STATE_PATH)) {
      return createEmptyLiveState();
    }
    const raw = fs.readFileSync(LIVE_STATE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LiveDeskServerState>;
    const defaults = createEmptyLiveState();
    const strategyConfigs = cloneDefaultStrategyConfigs();
    if (parsed.strategyConfigs) {
      for (const strat of STRATEGY_LIST) {
        const savedCfg = parsed.strategyConfigs[strat.id];
        if (savedCfg) {
          const upgradingFromPreCzarActive = savedCfg.version !== STRATEGIES[strat.id].version;
          strategyConfigs[strat.id] = {
            ...strategyConfigs[strat.id],
            ...savedCfg,
            ...(upgradingFromPreCzarActive
              ? {
                  confidenceThreshold: STRATEGIES[strat.id].confidenceThreshold,
                  takeProfitPct: STRATEGIES[strat.id].takeProfitPct,
                  useCzarFactor: STRATEGIES[strat.id].useCzarFactor,
                  useLiveQuantSignals: STRATEGIES[strat.id].useLiveQuantSignals,
                  czarIntegrationMode: STRATEGIES[strat.id].czarIntegrationMode,
                  summary: STRATEGIES[strat.id].summary,
                }
              : {}),
            useLiveQuantSignals:
              savedCfg.useLiveQuantSignals ?? STRATEGIES[strat.id].useLiveQuantSignals,
            version: STRATEGIES[strat.id].version,
          };
        }
      }
    }
    const riskLimits: RiskLimits = {
      ...DEFAULT_RISK_LIMITS,
      ...(parsed.riskLimits ?? {}),
      executionMode: 'PAPER_ONLY',
      allowShortSelling: false,
      allowMargin: false,
    };
    let hydratedCandlesBySymbol: Record<SymbolId, Candle[]> | null = null;
    if (parsed.candlesBySymbol && typeof parsed.candlesBySymbol === 'object') {
      hydratedCandlesBySymbol = {};
      for (const [sym, bars] of Object.entries(parsed.candlesBySymbol)) {
        if (Array.isArray(bars) && bars.length > 0) {
          hydratedCandlesBySymbol[sym] = hydrateCandleSeries(bars);
        } else {
          hydratedCandlesBySymbol[sym] = [];
        }
      }
    }

    let hydratedSleeves = parsed.sleeves;
    if (hydratedSleeves && typeof hydratedSleeves === 'object') {
      const upgradedSleeves = { ...hydratedSleeves } as Record<StrategyId, PortfolioState>;
      for (const strat of STRATEGY_LIST) {
        const savedPf = upgradedSleeves[strat.id];
        if (!savedPf) continue;
        const savedVersion = parsed.strategyConfigs?.[strat.id]?.version;
        const upgradingVersion = savedVersion !== STRATEGIES[strat.id].version;
        const defaultCal = {
          emaWinRate: savedPf.emaWinRate ?? 0.5,
          emaAvgWinPct: savedPf.emaAvgWinPct ?? STRATEGIES[strat.id].takeProfitPct,
          emaAvgLossPct: savedPf.emaAvgLossPct ?? STRATEGIES[strat.id].stopLossPct,
          resolvedOutcomeCount: savedPf.resolvedOutcomeCount ?? 0,
        };
        upgradedSleeves[strat.id] = {
          ...savedPf,
          ...defaultCal,
          cooldownUntilIndexBySymbol: savedPf.cooldownUntilIndexBySymbol ?? {},
          cooldownTriggeredAtTimestampBySymbol: savedPf.cooldownTriggeredAtTimestampBySymbol ?? {},
          ...(upgradingVersion
            ? {
                weights:
                  savedPf.weightUpdates === 0
                    ? getDefaultWeightsForStrategy(strat.id)
                    : savedPf.weights,
                metaWeights: getDefaultMetaWeightsForStrategy(strat.id),
              }
            : {}),
        };
      }
      hydratedSleeves = upgradedSleeves;
    }

    const mergedSymbols = normalizeSymbolList([
      ...CORE_SYMBOL_IDS,
      ...(Array.isArray(parsed.activeSymbols) ? parsed.activeSymbols : []),
      ...(hydratedCandlesBySymbol ? Object.keys(hydratedCandlesBySymbol) : []),
    ]);
    return {
      ...defaults,
      ...parsed,
      sleeves: hydratedSleeves ?? null,
      candlesBySymbol: hydratedCandlesBySymbol,
      activeSymbols: Array.isArray(parsed.activeSymbols) && parsed.activeSymbols.length >= CORE_SYMBOL_IDS.length
        ? normalizeSymbolList(parsed.activeSymbols)
        : mergedSymbols,
      strategyConfigs,
      riskLimits,
      initialized: Boolean(hydratedCandlesBySymbol && hydratedSleeves),
    };
  } catch {
    return createEmptyLiveState();
  }
}

function writeLiveStateToDisk(state: LiveDeskServerState): void {
  const dir = path.dirname(LIVE_STATE_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const compactCandlesBySymbol = state.candlesBySymbol
    ? Object.fromEntries(
        Object.entries(state.candlesBySymbol).map(([sym, bars]) => [
          sym,
          Array.isArray(bars) ? bars.map(stripCandleToRaw) : [],
        ])
      )
    : null;
  const payload = {
    ...state,
    candlesBySymbol: compactCandlesBySymbol,
  };
  const tmpPath = `${LIVE_STATE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload) + '\n', 'utf8');
  fs.renameSync(tmpPath, LIVE_STATE_PATH);
}

function readRegistryFromDisk(): StoredExperiment[] {
  try {
    if (!fs.existsSync(REGISTRY_PATH)) {
      return [];
    }
    const raw = fs.readFileSync(REGISTRY_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredExperiment[]) : [];
  } catch {
    return [];
  }
}

function writeRegistryToDisk(records: StoredExperiment[]): void {
  const dir = path.dirname(REGISTRY_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(REGISTRY_PATH, JSON.stringify(records, null, 2) + '\n', 'utf8');
}

function getAlpacaPaperConfig() {
  const apiKey = process.env.ALPACA_API_KEY?.trim() || '';
  const apiSecret = process.env.ALPACA_API_SECRET?.trim() || '';
  const baseUrl = (process.env.ALPACA_BASE_URL?.trim() || PAPER_BASE_URL).replace(/\/+$/, '');
  const feed = process.env.ALPACA_DATA_FEED?.trim() === 'sip' ? 'sip' : 'iex';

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

async function readUpstreamJson<T>(response: Response, label: string): Promise<T> {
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  const etFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const etClockFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  function getCurrentEtClock() {
    const parts = Object.fromEntries(
      etClockFormatter.formatToParts(new Date()).map((p) => [p.type, p.value])
    );
    const hh = Number(parts.hour === '24' ? '00' : parts.hour);
    const mm = Number(parts.minute);
    const weekday = parts.weekday ?? '';
    const isWeekday = !['Sat', 'Sun'].includes(weekday);
    return {
      dateKey: `${parts.month}-${parts.day}`,
      hh,
      mm,
      mins: hh * 60 + mm,
      isWeekday,
      formatted: `${parts.month}-${parts.day} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} ET`,
    };
  }

  let liveState: LiveDeskServerState = readLiveStateFromDisk();
  let liveStateVersion = 1;
  let liveSyncInFlight: Promise<LiveDeskServerState> | null = null;
  // Isolated read-only sector benchmark ETFs for passive Week 2 residual telemetry.
  // NEVER added to activeSymbols, candlesBySymbol, workspace.json, positions, or breadth.
  const readOnlyBenchmarkBars: Record<SymbolId, RawCandle[]> = {};
  const researchCandlesCache: Record<SymbolId, Candle[]> = {};
  let lastResearchRefreshBarTs: string | null = null;
  let cachedResearchAnalytics: {
    key: string;
    result: {
      researchEligibility: UniverseEligibilitySummary | null;
      spectralControl: SpectralControlSummary | null;
      informationTheory: InformationTheoryDiagnostics | null;
      liveQuant: LiveQuantControlSummary | null;
    };
  } | null = null;

  function sendJsonWithGzip(req: express.Request, res: express.Response, payload: unknown): void {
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

  function mapAlpacaRawBars(
    rawBars: ReadonlyArray<{ t: string; o: number; h: number; l: number; c: number; v: number }>,
    feed: 'iex' | 'sip' = 'iex'
  ): RawCandle[] {
    const volumeSource = feed === 'iex' ? ('alpaca-iex' as const) : ('alpaca-sip' as const);
    return rawBars.map((b, idx) => {
      const d = new Date(b.t);
      const parts = Object.fromEntries(
        etFormatter.formatToParts(d).map((p) => [p.type, p.value])
      );
      const hhNum = Number(parts.hour === '24' ? '00' : parts.hour);
      const minNum = Number(parts.minute);
      const mins = hhNum * 60 + minNum;
      const isRegularHours = mins >= 9 * 60 + 30 && mins < 16 * 60;
      const hhStr = String(hhNum).padStart(2, '0');
      const minStr = String(minNum).padStart(2, '0');
      return {
        index: idx,
        timestamp: `${parts.month}-${parts.day} ${hhStr}:${minStr}`,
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

  async function fetchMultiSymbolBars(
    symbolsToFetch: ReadonlyArray<SymbolId>,
    limitPerSymbol: number,
    cfg: ReturnType<typeof getAlpacaPaperConfig>
  ): Promise<Record<SymbolId, RawCandle[]>> {
    const out: Record<SymbolId, RawCandle[]> = {};
    if (symbolsToFetch.length === 0 || !cfg.configured) return out;
    const startIso = new Date(Date.now() - 18 * 24 * 60 * 60 * 1000).toISOString();
    const chunkSize = 6;
    for (let i = 0; i < symbolsToFetch.length; i += chunkSize) {
      const chunk = symbolsToFetch.slice(i, i + chunkSize);
      const bucket = new Map<string, Array<{ t: string; o: number; h: number; l: number; c: number; v: number }>>();
      let pageToken: string | null = null;
      let pages = 0;
      do {
        const tokenParam: string = pageToken
          ? `&page_token=${encodeURIComponent(pageToken)}`
          : '';
        const url: string = `${DATA_BASE_URL}/v2/stocks/bars?symbols=${encodeURIComponent(chunk.join(','))}&timeframe=15Min&start=${encodeURIComponent(startIso)}&limit=10000&sort=asc&adjustment=split&feed=${cfg.feed}${tokenParam}`;
        const response: Response = await fetch(url, {
          headers: {
            'APCA-API-KEY-ID': cfg.apiKey,
            'APCA-API-SECRET-KEY': cfg.apiSecret,
          },
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) break;
        const payload = (await readUpstreamJson<{
          bars?: Record<string, Array<{ t: string; o: number; h: number; l: number; c: number; v: number }>>;
          next_page_token?: string | null;
        }>(response, 'Alpaca multi-symbol bars'));
        if (payload.bars) {
          for (const [sym, arr] of Object.entries(payload.bars)) {
            if (!Array.isArray(arr) || arr.length === 0) continue;
            const list = bucket.get(sym) ?? [];
            list.push(...arr);
            bucket.set(sym, list);
          }
        }
        pageToken = payload.next_page_token ?? null;
        pages += 1;
      } while (pageToken && pages < 10);

      const nowMs = Date.now();
      for (const [sym, bars] of bucket.entries()) {
        bars.sort((a, b) => a.t.localeCompare(b.t));
        const mapped = mapAlpacaRawBars(
          bars,
          cfg.feed === 'iex' ? 'iex' : cfg.feed === 'sip' ? 'sip' : undefined
        );
        const { completed } = partitionCompletedRawCandles(mapped, nowMs);
        out[sym] =
          completed.length > limitPerSymbol
            ? completed.slice(-limitPerSymbol).map((bar, idx) => ({ ...bar, index: idx }))
            : completed;
      }
    }

    const stillMissing = symbolsToFetch.filter(
      (sym) => !out[sym] || out[sym].length < 60
    );
    if (stillMissing.length > 0) {
      await mapWithConcurrency(stillMissing, 4, async (sym) => {
        try {
          const single = await fetchSymbolBars(sym, limitPerSymbol, cfg);
          if (single.length > (out[sym]?.length ?? 0)) {
            out[sym] = single;
          }
        } catch {
          // Preserve partial data if single-symbol fetch transients
        }
      });
    }
    return out;
  }

  function aggregateDeskHoldings(
    sleeves: Record<StrategyId, PortfolioState> | null | undefined,
    marketBySymbol: Record<SymbolId, Candle[]>
  ): { positions: Record<SymbolId, Position>; totalEquity: number } {
    const agg: Record<SymbolId, Position> = {};
    let totalEquity = 0;
    if (!sleeves) return { positions: agg, totalEquity: 0 };
    for (const strat of STRATEGY_LIST) {
      const pf = sleeves[strat.id];
      if (!pf) continue;
      totalEquity += computeTotalEquity(pf, marketBySymbol);
      for (const [sym, pos] of Object.entries(pf.positions)) {
        if (!pos || pos.quantity <= 0) continue;
        const px =
          marketBySymbol[sym]?.[marketBySymbol[sym].length - 1]?.close ?? pos.marketPrice;
        const existing = agg[sym];
        if (!existing) {
          agg[sym] = { ...pos, marketPrice: px };
        } else {
          const qty = existing.quantity + pos.quantity;
          agg[sym] = {
            ...existing,
            quantity: qty,
            marketPrice: px,
            avgEntryPrice:
              (existing.avgEntryPrice * existing.quantity + pos.avgEntryPrice * pos.quantity) /
              Math.max(1, qty),
          };
        }
      }
    }
    return { positions: agg, totalEquity };
  }

  function collectDeskTradesAndAttr(sleeves: Record<StrategyId, PortfolioState> | null): {
    trades: TradeFill[];
    attrRecords: CzarAttributionRecord[];
  } {
    const trades: TradeFill[] = [];
    const attrRecords: CzarAttributionRecord[] = [];
    if (!sleeves) return { trades, attrRecords };
    for (const strat of STRATEGY_LIST) {
      const pf = sleeves[strat.id];
      if (pf?.trades) trades.push(...pf.trades);
      if (pf?.attributionLog) attrRecords.push(...pf.attributionLog);
    }
    return { trades, attrRecords };
  }

  async function refreshResearchUniverseAnalytics(
    activeCandles: Record<SymbolId, Candle[]>,
    cfg: ReturnType<typeof getAlpacaPaperConfig>,
    barTimestamp: string | null,
    sleeves: Record<StrategyId, PortfolioState> | null,
    forceRefresh = false
  ): Promise<{
    researchEligibility: UniverseEligibilitySummary | null;
    spectralControl: SpectralControlSummary | null;
    informationTheory: InformationTheoryDiagnostics | null;
    liveQuant: LiveQuantControlSummary | null;
  }> {
    const hasMissingResearch = RESEARCH_UNIVERSE_IDS.some(
      (sym) => !researchCandlesCache[sym] || researchCandlesCache[sym].length < 60
    );
    const needsFetch =
      forceRefresh ||
      hasMissingResearch ||
      (barTimestamp !== null && barTimestamp !== lastResearchRefreshBarTs);

    if (needsFetch) {
      for (const [sym, arr] of Object.entries(activeCandles)) {
        if (arr && arr.length > 0) {
          researchCandlesCache[sym] = arr;
        }
      }
      const missingSyms = RESEARCH_UNIVERSE_IDS.filter(
        (sym) => !activeCandles[sym] || activeCandles[sym].length < 60
      );
      if (cfg.configured && missingSyms.length > 0) {
        try {
          const fetchedMulti = await fetchMultiSymbolBars(missingSyms, 140, cfg);
          let consolidated = fetchedMulti;
          if (cfg.feed === 'iex' && Object.keys(fetchedMulti).length > 0) {
            const overlay = await enrichUniverseWithConsolidatedVolume(fetchedMulti).catch(
              () => ({ barsBySymbol: fetchedMulti, overlaidSymbols: 0 })
            );
            consolidated = overlay.barsBySymbol ?? fetchedMulti;
          }
          for (const [sym, rawBars] of Object.entries(consolidated)) {
            if (rawBars.length > 0) {
              researchCandlesCache[sym] = enrichMarketIntelligence(rawBars);
            }
          }
        } catch {
          // Non-fatal: continue with cached / available symbols
        }
      } else if (!cfg.configured) {
        for (const sym of missingSyms) {
          if (!researchCandlesCache[sym] || researchCandlesCache[sym].length === 0) {
            researchCandlesCache[sym] = enrichMarketIntelligence(
              generateRawSeries(sym, 160).rawCandles
            );
          }
        }
      }
      lastResearchRefreshBarTs = barTimestamp;
    } else {
      for (const [sym, arr] of Object.entries(activeCandles)) {
        if (arr && arr.length > 0) {
          researchCandlesCache[sym] = arr;
        }
      }
    }

    const panel =
      Object.keys(researchCandlesCache).length >= 10 ? researchCandlesCache : activeCandles;
    if (Object.keys(panel).length === 0) {
      return {
        researchEligibility: liveState.researchEligibility ?? null,
        spectralControl: liveState.spectralControl ?? null,
        informationTheory: liveState.informationTheory ?? null,
        liveQuant: liveState.liveQuant ?? null,
      };
    }

    const { trades, attrRecords } = collectDeskTradesAndAttr(sleeves);
    const { positions, totalEquity } = aggregateDeskHoldings(sleeves, panel);
    const panelSyms = Object.keys(panel);
    const latestTsKey = panelSyms
      .slice(0, 6)
      .map((s) => `${s}:${panel[s]?.[panel[s].length - 1]?.timestamp ?? ''}`)
      .join(',');
    const analyticsCacheKey = [
      panelSyms.length,
      barTimestamp ?? '',
      latestTsKey,
      trades.length,
      attrRecords.length,
      Object.keys(positions).length,
      totalEquity.toFixed(0),
      Object.keys(readOnlyBenchmarkBars).length,
    ].join('|');

    if (!forceRefresh && cachedResearchAnalytics && cachedResearchAnalytics.key === analyticsCacheKey) {
      return cachedResearchAnalytics.result;
    }

    const researchEligibility = evaluateUniverseEligibility(panel);
    const spectralControl = computeSpectralControlSummary(panel, {
      lookbackBars: 120,
      positions,
      totalEquity,
    });
    const informationTheory = computeInformationTheoryDiagnostics({
      marketBySymbol: panel,
      attributionRecords: attrRecords,
      maxBarsPerSymbol: 160,
    });
    const liveQuant = computeCrossSectionalQuantSignals(panel, {
      benchmarkBarsBySymbol: readOnlyBenchmarkBars,
      trades,
      attributionRecords: attrRecords,
    });

    const result = {
      researchEligibility,
      spectralControl,
      informationTheory,
      liveQuant,
    };
    cachedResearchAnalytics = { key: analyticsCacheKey, result };
    return result;
  }

  async function refreshReadOnlySectorBenchmarks(
    nextCandles: Record<SymbolId, Candle[]>,
    cfg: ReturnType<typeof getAlpacaPaperConfig>,
    forceRefresh: boolean
  ): Promise<void> {
    const missingFromUniverse = READ_ONLY_SECTOR_ETFS.filter(
      (etf) => !(nextCandles[etf] && nextCandles[etf].length >= 6)
    );
    const toFetch = missingFromUniverse.filter(
      (etf) => forceRefresh || !readOnlyBenchmarkBars[etf] || readOnlyBenchmarkBars[etf].length < 6
    );
    if (toFetch.length === 0) return;

    await mapWithConcurrency(toFetch, 4, async (etf) => {
      try {
        const bars = await fetchSymbolBars(etf, 140, cfg);
        if (bars.length > 0) {
          readOnlyBenchmarkBars[etf] = bars;
        }
      } catch {
        // Strictly non-fatal: passive telemetry must never interrupt live sync
      }
    });
  }

  function getActiveSymbols(): SymbolId[] {
    return normalizeSymbolList(liveState.activeSymbols);
  }

  async function mapWithConcurrency<T, R>(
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

  function hasAnyOpenPositions(sleeves: Record<StrategyId, PortfolioState> | null): boolean {
    if (!sleeves) return false;
    return STRATEGY_LIST.some((strat) =>
      Object.values(sleeves[strat.id]?.positions ?? {}).some((pos) => (pos?.quantity ?? 0) > 0)
    );
  }

  function hasAnyOpenEodTelemetry(sleeves: Record<StrategyId, PortfolioState> | null): boolean {
    if (!sleeves) return false;
    return STRATEGY_LIST.some((strat) => {
      const pf = sleeves[strat.id];
      if (!pf) return false;
      const hasOpenAttr = (pf.attributionLog ?? []).some((rec) => rec.status === 'OPEN');
      const hasOpenShadow = (pf.shadowTrades?.length ?? 0) > 0;
      return hasOpenAttr || hasOpenShadow;
    });
  }

  function buildInitialSleevesAndDecisions(
    candlesBySymbol: Record<SymbolId, Candle[]>,
    strategyConfigs: Record<StrategyId, StrategyConfig>,
    quantSignalsBySymbol?: Record<SymbolId, QuantSignalSnapshot>
  ): {
    sleeves: Record<StrategyId, PortfolioState>;
    decisionsByStrategy: Record<StrategyId, Record<SymbolId, ModelDecision>>;
    metaAllocator: DeskMetaAllocatorState;
  } {
    const sleeves = {} as Record<StrategyId, PortfolioState>;
    const decisionsByStrategy = {} as Record<StrategyId, Record<SymbolId, ModelDecision>>;
    const symbols = Object.keys(candlesBySymbol).filter(
      (sym) => (candlesBySymbol[sym]?.length ?? 0) > 0
    );
    const resolvedQuant =
      quantSignalsBySymbol ??
      (symbols.length >= 2
        ? computeCrossSectionalQuantSignals(candlesBySymbol, {
            benchmarkBarsBySymbol: readOnlyBenchmarkBars,
          }).symbols
        : undefined);
    for (const strat of STRATEGY_LIST) {
      sleeves[strat.id] = createInitialPortfolio(strat.id, INITIAL_CAPITAL, candlesBySymbol);
      decisionsByStrategy[strat.id] = {} as Record<SymbolId, ModelDecision>;
      const cfg = strategyConfigs[strat.id];
      for (const sym of symbols) {
        decisionsByStrategy[strat.id][sym] = evaluateModel(
          sym,
          candlesBySymbol[sym],
          cfg,
          sleeves[strat.id].weights,
          false,
          0,
          computeMarketBreadth(candlesBySymbol, sym),
          {
            metaWeights: sleeves[strat.id].metaWeights,
            flattenBeforeClose: liveState.riskLimits.flattenBeforeClose,
            enforceMarketHours: liveState.riskLimits.enforceMarketHours,
            assumedEquity: INITIAL_CAPITAL,
            quantSignal: resolvedQuant?.[sym],
          }
        );
      }
    }
    const anchor = candlesBySymbol.NVDA?.length ? 'NVDA' : (symbols[0] ?? 'SPY');
    const metaAllocator = createInitialMetaAllocator(INITIAL_CAPITAL, candlesBySymbol, sleeves, anchor);
    return { sleeves, decisionsByStrategy, metaAllocator };
  }

  function evaluateAllDecisions(
    sleeves: Record<StrategyId, PortfolioState>,
    candlesBySymbol: Record<SymbolId, Candle[]>,
    strategyConfigs: Record<StrategyId, StrategyConfig>,
    quantSignalsBySymbol?: Record<SymbolId, QuantSignalSnapshot>
  ): Record<StrategyId, Record<SymbolId, ModelDecision>> {
    const decisionsByStrategy = {} as Record<StrategyId, Record<SymbolId, ModelDecision>>;
    const symbols = Object.keys(candlesBySymbol).filter(
      (sym) => (candlesBySymbol[sym]?.length ?? 0) > 0
    );
    const resolvedQuant =
      quantSignalsBySymbol ??
      liveState.liveQuant?.symbols ??
      (symbols.length >= 2
        ? computeCrossSectionalQuantSignals(candlesBySymbol, {
            benchmarkBarsBySymbol: readOnlyBenchmarkBars,
          }).symbols
        : undefined);
    for (const strat of STRATEGY_LIST) {
      decisionsByStrategy[strat.id] = {} as Record<SymbolId, ModelDecision>;
      const pf = sleeves[strat.id];
      const cfg = strategyConfigs[strat.id];
      const eq = computeTotalEquity(pf, candlesBySymbol);
      for (const sym of symbols) {
        const candles = candlesBySymbol[sym];
        const latestClose =
          candles[candles.length - 1]?.close ?? resolveSymbolProfile(sym).initialPrice;
        const pos = pf.positions[sym] ?? {
          symbol: sym,
          quantity: 0,
          avgEntryPrice: 0,
          marketPrice: latestClose,
          openedAtIndex: 0,
          unrealizedPnl: 0,
          unrealizedPnlPct: 0,
        };
        const liveUnrealizedPct =
          pos.quantity > 0 && pos.avgEntryPrice > 0
            ? (latestClose - pos.avgEntryPrice) / pos.avgEntryPrice
            : 0;
        const liveHighWater =
          pos.quantity > 0 && pos.avgEntryPrice > 0
            ? Math.max(
                pos.highWaterPrice && pos.highWaterPrice > 0
                  ? pos.highWaterPrice
                  : pos.avgEntryPrice,
                latestClose
              )
            : pos.avgEntryPrice;
        decisionsByStrategy[strat.id][sym] = evaluateModel(
          sym,
          candles,
          cfg,
          pf.weights,
          pos.quantity > 0,
          liveUnrealizedPct,
          computeMarketBreadth(candlesBySymbol, sym),
          {
            metaWeights: pf.metaWeights,
            barsHeld: computeBarsHeld(candles, pos),
            highWaterPrice: liveHighWater,
            avgEntryPrice: pos.avgEntryPrice,
            cusumLocked: pf.cusumLocked,
            flattenBeforeClose: liveState.riskLimits.flattenBeforeClose,
            enforceMarketHours: liveState.riskLimits.enforceMarketHours,
            assumedEquity: eq,
            quantSignal: resolvedQuant?.[sym],
            calibration: {
              winRate: pf.emaWinRate,
              avgWinPct: pf.emaAvgWinPct,
              avgLossPct: pf.emaAvgLossPct,
              sampleCount: pf.resolvedOutcomeCount,
            },
          }
        );
      }
    }
    return decisionsByStrategy;
  }

  function pickLatestBarSymbol(candlesBySymbol: Record<SymbolId, Candle[]>): SymbolId {
    const symbols = Object.keys(candlesBySymbol);
    let bestSym: SymbolId = symbols.includes('SPY') ? 'SPY' : (symbols[0] ?? 'SPY');
    let bestEpoch = -Infinity;
    for (const sym of symbols) {
      const arr = candlesBySymbol[sym];
      const last = arr?.[arr.length - 1];
      const epoch = last?.barEpochMs ?? 0;
      if (last && epoch > bestEpoch) {
        bestEpoch = epoch;
        bestSym = sym;
      }
    }
    return bestSym;
  }

  async function syncAndStepLiveServer(options?: {
    forceStep?: boolean;
    initializeOnly?: boolean;
    resetSleeves?: boolean;
  }): Promise<LiveDeskServerState> {
    if (liveSyncInFlight) {
      if (!options?.forceStep && !options?.resetSleeves) {
        return liveSyncInFlight;
      }
      await liveSyncInFlight.catch(() => {});
    }
    liveSyncInFlight = (async () => {
      const cfg = getAlpacaPaperConfig();
      const etClock = getCurrentEtClock();
      liveState.serverTimeEt = etClock.formatted;

      if (!cfg.isPaperUrl || !cfg.configured) {
        liveState.heartbeatAlert = cfg.configured
          ? 'Fail-closed guard: non-paper Alpaca URL blocked.'
          : 'Alpaca paper keys not configured.';
        return liveState;
      }

      try {
        const symbols = getActiveSymbols();
        const prevCandlesSnapshot = liveState.candlesBySymbol ?? {};
        const macroPromise = fetchPublicMacroContext().catch(
          () => liveState.macroContext ?? null
        );
        const fetched = await mapWithConcurrency(symbols, 6, async (sym) => {
          try {
            const { completed, inProgress } = await fetchSymbolBarsWithLiveMark(sym, 140, cfg);
            if (completed.length > 0) {
              return { sym, rawCompleted: completed, fallbackCandles: null, inProgress };
            }
          } catch {
            // Preserve previously cached series if one symbol transiently throttles/lags
          }
          const fallback = prevCandlesSnapshot[sym];
          return fallback && fallback.length > 0
            ? { sym, rawCompleted: null, fallbackCandles: fallback, inProgress: null }
            : null;
        });

        const rawCompletedBySymbol: Record<SymbolId, RawCandle[]> = {};
        for (const item of fetched) {
          if (item?.rawCompleted) {
            rawCompletedBySymbol[item.sym] = item.rawCompleted;
          }
        }

        let volumeFeedMode: LiveDeskServerState['volumeFeedMode'] =
          cfg.feed === 'sip' ? 'alpaca-sip' : 'alpaca-iex';
        let enrichedRawBySymbol = rawCompletedBySymbol;
        if (cfg.feed === 'iex' && Object.keys(rawCompletedBySymbol).length > 0) {
          const overlay = await enrichUniverseWithConsolidatedVolume(rawCompletedBySymbol).catch(
            () => ({ barsBySymbol: rawCompletedBySymbol, overlaidSymbols: 0 })
          );
          enrichedRawBySymbol = overlay.barsBySymbol ?? rawCompletedBySymbol;
          if (overlay.overlaidSymbols > 0) {
            volumeFeedMode = 'alpaca-iex+yahoo';
          }
        }

        const nextCandles: Record<SymbolId, Candle[]> = {};
        const inProgressBySymbol: Record<SymbolId, RawCandle> = {};
        for (const item of fetched) {
          if (!item) continue;
          if (item.rawCompleted) {
            const mergedRaw = enrichedRawBySymbol?.[item.sym] ?? item.rawCompleted;
            nextCandles[item.sym] = enrichMarketIntelligence(mergedRaw);
          } else if (item.fallbackCandles) {
            nextCandles[item.sym] = item.fallbackCandles;
          }
          if (item.inProgress && Number.isFinite(item.inProgress.close) && item.inProgress.close > 0) {
            inProgressBySymbol[item.sym] = item.inProgress;
          }
        }
        const loadedSymbols = Object.keys(nextCandles);
        if (loadedSymbols.length === 0) {
          throw new Error('Alpaca returned zero finalized market bars across the active universe.');
        }

        const macroContext = await macroPromise;
        const canonicalSymbol = pickLatestBarSymbol(nextCandles);
        const latestBarTs =
          nextCandles[canonicalSymbol]?.[nextCandles[canonicalSymbol].length - 1]?.timestamp ?? null;

        if (!liveState.sleeves || !liveState.candlesBySymbol || options?.resetSleeves) {
          await refreshReadOnlySectorBenchmarks(nextCandles, cfg, false);
          const researchAnalytics = await refreshResearchUniverseAnalytics(
            nextCandles,
            cfg,
            latestBarTs,
            null,
            true
          );
          const { sleeves, decisionsByStrategy, metaAllocator } = buildInitialSleevesAndDecisions(
            nextCandles,
            liveState.strategyConfigs,
            researchAnalytics.liveQuant?.symbols
          );
          liveState = {
            ...liveState,
            initialized: true,
            activeSymbols: symbols,
            researchSymbols: [...RESEARCH_UNIVERSE_IDS],
            researchEligibility: researchAnalytics.researchEligibility,
            spectralControl: researchAnalytics.spectralControl,
            informationTheory: researchAnalytics.informationTheory,
            liveQuant: researchAnalytics.liveQuant,
            candlesBySymbol: nextCandles,
            sleeves,
            metaAllocator: researchAnalytics.spectralControl
              ? { ...metaAllocator, spectralSummary: researchAnalytics.spectralControl }
              : metaAllocator,
            decisionsByStrategy,
            lastPollAtIso: new Date().toISOString(),
            lastNewBarTimestamp: latestBarTs,
            lastFlattenDateEt: options?.resetSleeves ? null : liveState.lastFlattenDateEt,
            serverTimeEt: etClock.formatted,
            heartbeatAlert: null,
            macroContext,
            volumeFeedMode,
          };
          liveStateVersion += 1;
          writeLiveStateToDisk(liveState);
          return liveState;
        }

        const prevCandles = liveState.candlesBySymbol;
        const isNewBar = loadedSymbols.some((sym) => {
          const prevArr = prevCandles[sym];
          if (!prevArr || prevArr.length === 0) return false;
          const prevLast = prevArr[prevArr.length - 1];
          const nextLast = nextCandles[sym]?.[nextCandles[sym].length - 1];
          return !nextLast || prevLast.timestamp !== nextLast.timestamp;
        });

        const hasChanged =
          isNewBar ||
          loadedSymbols.some((sym) => {
            const prevArr = prevCandles[sym];
            if (!prevArr || prevArr.length === 0) return true;
            const prevLast = prevArr[prevArr.length - 1];
            const nextLast = nextCandles[sym]?.[nextCandles[sym].length - 1];
            return (
              !nextLast ||
              prevLast.close !== nextLast.close ||
              prevLast.volume !== nextLast.volume
            );
          });

        // Refresh missing read-only sector ETF benchmarks & research universe diagnostics on bar close or cache miss
        await refreshReadOnlySectorBenchmarks(nextCandles, cfg, isNewBar);
        const researchAnalytics = await refreshResearchUniverseAnalytics(
          nextCandles,
          cfg,
          latestBarTs,
          liveState.sleeves,
          isNewBar
        );

        // Ensure all loaded symbols have initialized position slots in every sleeve
        let nextSleeves = { ...liveState.sleeves };
        for (const strat of STRATEGY_LIST) {
          const pf = nextSleeves[strat.id];
          if (!pf) continue;
          let pfPositions = pf.positions;
          let addedPosition = false;
          for (const sym of loadedSymbols) {
            if (!pfPositions[sym]) {
              if (!addedPosition) {
                pfPositions = { ...pfPositions };
                addedPosition = true;
              }
              const latestPx = nextCandles[sym][nextCandles[sym].length - 1]?.close ?? 100;
              pfPositions[sym] = {
                symbol: sym,
                quantity: 0,
                avgEntryPrice: 0,
                marketPrice: latestPx,
                openedAtIndex: 0,
                unrealizedPnl: 0,
                unrealizedPnlPct: 0,
              };
            }
          }
          if (addedPosition) {
            nextSleeves[strat.id] = {
              ...pf,
              positions: pfPositions,
            };
          }
        }

        let nextAllocator =
          liveState.metaAllocator ??
          createInitialMetaAllocator(
            INITIAL_CAPITAL,
            nextCandles,
            nextSleeves,
            canonicalSymbol,
            researchAnalytics.spectralControl
          );
        let nextDecisions = liveState.decisionsByStrategy;
        let nextFlattenDate = liveState.lastFlattenDateEt;

        // Independent wall-clock >= 15:45 ET flattener & >= 15:40 ET entry cutoff
        // (protects against finalized 15:30 bar arriving at 15:45:10 ET opening an overnight trade)
        const preCloseGuardActive =
          liveState.riskLimits.flattenBeforeClose && liveState.riskLimits.enforceMarketHours;
        const inWallClockFlattenWindow = etClock.isWeekday && etClock.mins >= 15 * 60 + 45;
        const inWallClockEntryCutoff = etClock.isWeekday && etClock.mins >= 15 * 60 + 40;
        const needsEodPositionFlatten = hasAnyOpenPositions(nextSleeves);
        const needsEodTelemetrySettlement =
          nextFlattenDate !== etClock.dateKey && hasAnyOpenEodTelemetry(nextSleeves);
        if (
          preCloseGuardActive &&
          inWallClockFlattenWindow &&
          (needsEodPositionFlatten || needsEodTelemetrySettlement)
        ) {
          const flattenMarket = buildPriceMarkedCandles(nextCandles, inProgressBySymbol);
          const preFlattenEquities = {} as Record<StrategyId, number>;
          const postFlattenEquities = {} as Record<StrategyId, number>;
          const flattened = {} as Record<StrategyId, PortfolioState>;
          for (const strat of STRATEGY_LIST) {
            preFlattenEquities[strat.id] = computeTotalEquity(nextSleeves[strat.id], flattenMarket);
            const closedPortfolio = flattenPortfolioPositions(
              nextSleeves[strat.id],
              flattenMarket,
              liveState.strategyConfigs[strat.id],
              liveState.riskLimits,
              `Server-side 15:45 ET EOD flatten (${etClock.formatted}; settled on latest regular bar) executed independently of browser session.`,
              readOnlyBenchmarkBars
            );
            const eodResolvedPortfolio = resolveEodOpenTelemetry(
              closedPortfolio,
              flattenMarket,
              liveState.strategyConfigs[strat.id],
              liveState.riskLimits,
              1000
            );
            flattened[strat.id] = markToMarketAndRecord(
              eodResolvedPortfolio,
              flattenMarket,
              canonicalSymbol
            );
            postFlattenEquities[strat.id] = computeTotalEquity(flattened[strat.id], flattenMarket);
          }
          nextSleeves = flattened;
          nextDecisions = evaluateAllDecisions(
            nextSleeves,
            nextCandles,
            liveState.strategyConfigs,
            researchAnalytics.liveQuant?.symbols
          );
          nextAllocator = stepMetaAllocator(
            nextAllocator,
            preFlattenEquities,
            nextSleeves,
            postFlattenEquities,
            nextCandles,
            canonicalSymbol,
            {
              spectralSummary: researchAnalytics.spectralControl ?? undefined,
              enableSpectralControl: liveState.riskLimits.enableSpectralControl !== false,
            }
          );
          nextFlattenDate = etClock.dateKey;
        } else if (!options?.initializeOnly && (options?.forceStep || isNewBar || hasChanged)) {
          const entriesAllowedByClock = !(preCloseGuardActive && inWallClockEntryCutoff);
          const macroExposureScale =
            liveState.riskLimits.enableMacroRegimeThrottle !== false
              ? (macroContext?.exposureScale ?? 1)
              : 1;
          const stepped = stepDeskSleeves(
            nextSleeves,
            nextCandles,
            liveState.strategyConfigs,
            liveState.autoExecuteAI,
            liveState.riskLimits,
            {
              entriesEnabled: Boolean((options?.forceStep || isNewBar) && entriesAllowedByClock),
              activeSymbol: canonicalSymbol,
              metaAllocator: nextAllocator,
              macroExposureScale,
              spectralSummary: researchAnalytics.spectralControl ?? undefined,
              quantSignalsBySymbol: researchAnalytics.liveQuant?.symbols,
              maxResolvedAttributionRecords: 1000,
              benchmarkBarsBySymbol: readOnlyBenchmarkBars,
            }
          );
          nextSleeves = stepped.sleeves;
          nextDecisions = stepped.decisionsByStrategy;
          nextAllocator = stepped.metaAllocator;
        } else {
          // Between finalized 15-minute bar closes, keep open positions protected against hard
          // ATR stop-loss, take-profit, Chandelier trailing stop, breakeven step-up, and MR peak lock
          // using the live tick price while preserving finalized bar volume and observational CF₂ telemetry.
          if (
            !options?.initializeOnly &&
            liveState.autoExecuteAI &&
            !liveState.riskLimits.halted &&
            hasAnyOpenPositions(nextSleeves) &&
            Object.keys(inProgressBySymbol).length > 0
          ) {
            const exitMarket = buildPriceMarkedCandles(nextCandles, inProgressBySymbol);
            const preExitEquities = {} as Record<StrategyId, number>;
            const postExitEquities = {} as Record<StrategyId, number>;
            const updatedSleeves = { ...nextSleeves };
            let anyIntrabarExit = false;
            let anyHighWaterUpdated = false;

            for (const strat of STRATEGY_LIST) {
              let pf = updatedSleeves[strat.id];
              const cfg = liveState.strategyConfigs[strat.id];
              preExitEquities[strat.id] = computeTotalEquity(pf, exitMarket);
              let sleeveExited = false;

              for (const sym of loadedSymbols) {
                const pos = pf.positions[sym];
                if (!pos || pos.quantity <= 0 || pos.avgEntryPrice <= 0) continue;
                const liveBar = inProgressBySymbol[sym];
                if (!liveBar) continue;
                if (liveState.riskLimits.enforceMarketHours && !liveBar.isRegularHours) continue;

                const completedSeries = nextCandles[sym];
                const latestCompleted = completedSeries?.[completedSeries.length - 1];
                if (!latestCompleted) continue;

                const guards = computeAtrScaledRiskGuards(latestCompleted, cfg);
                const livePnlPct = (liveBar.close - pos.avgEntryPrice) / pos.avgEntryPrice;
                const liveStopPrice = Number((pos.avgEntryPrice * (1 - guards.stopLossPct)).toFixed(4));
                const validLiveLow =
                  liveBar.low > 0 &&
                  liveBar.low <= liveBar.high &&
                  (liveBar.open <= 0 || liveBar.low <= liveBar.open);
                const liveLowPct = validLiveLow
                  ? (liveBar.low - pos.avgEntryPrice) / pos.avgEntryPrice
                  : livePnlPct;
                const barsHeld = computeBarsHeld(completedSeries, pos);
                const nextHighWater = Math.max(
                  pos.highWaterPrice && pos.highWaterPrice > 0
                    ? pos.highWaterPrice
                    : pos.avgEntryPrice,
                  liveBar.close
                );
                const peakGainPct = (nextHighWater - pos.avgEntryPrice) / pos.avgEntryPrice;
                const drawFromPeakPct =
                  nextHighWater > 0 ? (nextHighWater - liveBar.close) / nextHighWater : 0;
                const atrTrailPct = Math.max(
                  0.008,
                  Math.min(
                    0.032,
                    Math.max(
                      guards.stopLossPct * 0.85,
                      (latestCompleted.atr14 / Math.max(0.01, liveBar.close)) * 2.2
                    )
                  )
                );

                const hitStop =
                  livePnlPct <= -guards.stopLossPct ||
                  (barsHeld >= 1 && validLiveLow && liveLowPct <= -guards.stopLossPct);
                const hitTarget = !hitStop && livePnlPct >= guards.takeProfitPct;
                const hitChandelier =
                  !hitStop &&
                  cfg.id !== 'mean-reversion' &&
                  nextHighWater > pos.avgEntryPrice &&
                  peakGainPct >= guards.stopLossPct * 0.55 &&
                  drawFromPeakPct >= atrTrailPct * 0.72 &&
                  barsHeld >= 1;
                const hitBreakevenStop =
                  !hitStop &&
                  cfg.id !== 'mean-reversion' &&
                  nextHighWater > pos.avgEntryPrice &&
                  peakGainPct >= guards.stopLossPct * 0.75 &&
                  livePnlPct <= 0.001 &&
                  barsHeld >= 1;
                const hitMrPeakLock =
                  !hitStop &&
                  cfg.id === 'mean-reversion' &&
                  nextHighWater > pos.avgEntryPrice &&
                  peakGainPct >= guards.stopLossPct * 0.7 &&
                  livePnlPct <= Math.max(0.001, peakGainPct * 0.25) &&
                  barsHeld >= 1;

                if (!hitStop && !hitTarget && !hitChandelier && !hitBreakevenStop && !hitMrPeakLock) {
                  if (nextHighWater > (pos.highWaterPrice ?? 0)) {
                    pf = {
                      ...pf,
                      positions: {
                        ...pf.positions,
                        [sym]: {
                          ...pos,
                          highWaterPrice: nextHighWater,
                          marketPrice: liveBar.close,
                          unrealizedPnl: (liveBar.close - pos.avgEntryPrice) * pos.quantity,
                          unrealizedPnlPct: livePnlPct,
                        },
                      },
                    };
                    anyHighWaterUpdated = true;
                  }
                  continue;
                }

                const stopFillOverride =
                  hitStop && validLiveLow
                    ? liveBar.open > 0 && liveBar.open < liveStopPrice
                      ? Number(liveBar.open.toFixed(4))
                      : liveStopPrice
                    : undefined;
                const reportedStopPct =
                  stopFillOverride !== undefined
                    ? (stopFillOverride - pos.avgEntryPrice) / pos.avgEntryPrice
                    : livePnlPct;

                let reason: string;
                if (hitStop) {
                  reason = `Intrabar ${cfg.useAtrSizingAndStops ? 'ATR-adjusted stop-loss' : 'stop-loss'} triggered at ${(reportedStopPct * 100).toFixed(2)}% (limit -${(guards.stopLossPct * 100).toFixed(2)}%; live ${liveBar.timestamp} mark).`;
                } else if (hitTarget) {
                  reason = `Intrabar ${cfg.useAtrSizingAndStops ? 'ATR-adjusted target' : 'take-profit target'} reached at +${(livePnlPct * 100).toFixed(2)}% (goal +${(guards.takeProfitPct * 100).toFixed(2)}%; live ${liveBar.timestamp} mark).`;
                } else if (hitMrPeakLock) {
                  reason = `Intrabar mean-reversion profit protection exited at +${(livePnlPct * 100).toFixed(2)}% after +${(peakGainPct * 100).toFixed(2)}% peak (live ${liveBar.timestamp} mark).`;
                } else {
                  reason = `Intrabar ${hitBreakevenStop ? 'breakeven step-up' : 'Chandelier trailing stop'} exited at ${(livePnlPct * 100).toFixed(2)}% (pulled back -${(drawFromPeakPct * 100).toFixed(2)}% from +${(peakGainPct * 100).toFixed(2)}% peak; live ${liveBar.timestamp} mark).`;
                }

                const prevQty = pos.quantity;
                pf = executeOrder(
                  pf,
                  sym,
                  'SELL',
                  exitMarket[sym],
                  exitMarket,
                  cfg,
                  'AI',
                  hitStop ? 0.96 : 0.9,
                  reason,
                  liveState.riskLimits,
                  {
                    benchmarkBarsBySymbol: readOnlyBenchmarkBars,
                    ...(stopFillOverride !== undefined ? { executionPriceOverride: stopFillOverride } : {}),
                  }
                );
                if ((pf.positions[sym]?.quantity ?? 0) < prevQty) {
                  sleeveExited = true;
                  anyIntrabarExit = true;
                }
              }

              if (sleeveExited) {
                pf = markToMarketAndRecord(pf, exitMarket, canonicalSymbol);
              }
              updatedSleeves[strat.id] = pf;
              postExitEquities[strat.id] = computeTotalEquity(pf, exitMarket);
            }

            if (anyIntrabarExit) {
              nextSleeves = updatedSleeves;
              nextDecisions = evaluateAllDecisions(
                nextSleeves,
                nextCandles,
                liveState.strategyConfigs,
                researchAnalytics.liveQuant?.symbols
              );
              nextAllocator = stepMetaAllocator(
                nextAllocator,
                preExitEquities,
                nextSleeves,
                postExitEquities,
                nextCandles,
                canonicalSymbol
              );
            } else if (anyHighWaterUpdated) {
              nextSleeves = updatedSleeves;
            }
          }

          const missingDecision =
            !nextDecisions ||
            STRATEGY_LIST.some((s) =>
              loadedSymbols.some((sym) => !nextDecisions?.[s.id]?.[sym])
            );
          if (missingDecision) {
            nextDecisions = evaluateAllDecisions(
              nextSleeves,
              nextCandles,
              liveState.strategyConfigs,
              researchAnalytics.liveQuant?.symbols
            );
          }
        }

        const updatedTradeAttr = collectDeskTradesAndAttr(nextSleeves);
        const refreshedLiveQuant = researchAnalytics.liveQuant
          ? {
              ...researchAnalytics.liveQuant,
              liveOutcomeAttribution: summarizeLiveQuantOutcomes(
                updatedTradeAttr.trades,
                updatedTradeAttr.attrRecords
              ),
            }
          : null;

        liveState = {
          ...liveState,
          initialized: true,
          activeSymbols: symbols,
          researchSymbols: [...RESEARCH_UNIVERSE_IDS],
          researchEligibility: researchAnalytics.researchEligibility,
          spectralControl: researchAnalytics.spectralControl,
          informationTheory: researchAnalytics.informationTheory,
          liveQuant: refreshedLiveQuant,
          candlesBySymbol: nextCandles,
          sleeves: nextSleeves,
          metaAllocator: nextAllocator,
          decisionsByStrategy: nextDecisions,
          lastPollAtIso: new Date().toISOString(),
          lastNewBarTimestamp: isNewBar ? latestBarTs : liveState.lastNewBarTimestamp,
          lastFlattenDateEt: nextFlattenDate,
          serverTimeEt: etClock.formatted,
          heartbeatAlert: null,
          macroContext,
          volumeFeedMode,
        };
        liveStateVersion += 1;
        writeLiveStateToDisk(liveState);
        return liveState;
      } catch (err) {
        liveState = {
          ...liveState,
          serverTimeEt: etClock.formatted,
          heartbeatAlert:
            err instanceof Error ? err.message : 'Server-side Alpaca sync failed.',
        };
        return liveState;
      }
    })();

    try {
      return await liveSyncInFlight;
    } finally {
      liveSyncInFlight = null;
    }
  }

  function formatLiveStateResponse(): LiveDeskServerState {
    const etClock = getCurrentEtClock();
    let alert = liveState.heartbeatAlert;
    if (liveState.active && liveState.lastPollAtIso && !alert) {
      const ageMs = Date.now() - Date.parse(liveState.lastPollAtIso);
      if (Number.isFinite(ageMs) && ageMs > 90_000) {
        alert = `Missed heartbeat warning: last live Alpaca sync was ${Math.round(ageMs / 1000)}s ago.`;
      }
    }
    return {
      ...liveState,
      serverTimeEt: etClock.formatted,
      heartbeatAlert: alert,
      stateVersion: liveStateVersion,
      unchanged: false,
    };
  }

  const rawSymbolCheck = (reqSymbol: string): SymbolId | null => {
    return normalizeUsTicker(reqSymbol);
  };

  app.get('/api/alpaca/status', (_req, res) => {
    const cfg = getAlpacaPaperConfig();
    res.json({
      configured: cfg.configured,
      paperOnlyLocked: cfg.isPaperUrl,
      feed: cfg.feed,
      allowedSymbols: getActiveSymbols(),
    });
  });

  app.get('/api/alpaca/account', async (_req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        connected: false,
        paperOnlyLocked: false,
        error: 'Fail-closed guard: non-paper Alpaca URLs are blocked.',
      });
    }
    if (!cfg.configured) {
      return res.json({
        connected: false,
        paperOnlyLocked: true,
        error: 'Alpaca paper API keys are not configured.',
      });
    }

    try {
      const response = await fetch(`${PAPER_BASE_URL}/v2/account`, {
        headers: {
          'APCA-API-KEY-ID': cfg.apiKey,
          'APCA-API-SECRET-KEY': cfg.apiSecret,
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) {
        const text = await response.text();
        return res.status(response.status).json({
          connected: false,
          paperOnlyLocked: true,
          error: `Alpaca account check failed (${response.status}): ${text.slice(0, 160)}`,
        });
      }
      const account = await readUpstreamJson<{
        status?: string;
        equity?: string;
        buying_power?: string;
        cash?: string;
      }>(response, 'Alpaca account API');
      return res.json({
        connected: true,
        paperOnlyLocked: true,
        status: account.status ?? 'UNKNOWN',
        equity: Number(account.equity ?? 0),
        buyingPower: Number(account.buying_power ?? 0),
        cash: Number(account.cash ?? 0),
      });
    } catch (err) {
      return res.status(502).json({
        connected: false,
        paperOnlyLocked: true,
        error: err instanceof Error ? err.message : 'Unable to reach Alpaca paper account API.',
      });
    }
  });

  /**
   * Builds a transient shallow copy of completed candles whose tail prices reflect
   * live in-progress marks while preserving full finalized bar volume and indicators.
   * Used solely for live exit fills (intrabar hard stop/TP and 15:45 ET EOD flatten).
   */
  function buildPriceMarkedCandles(
    completedBySymbol: Record<SymbolId, Candle[]>,
    inProgressBySymbol: Record<SymbolId, RawCandle>
  ): Record<SymbolId, Candle[]> {
    const marked: Record<SymbolId, Candle[]> = { ...completedBySymbol };
    for (const [sym, liveBar] of Object.entries(inProgressBySymbol)) {
      const series = completedBySymbol[sym];
      if (!series || series.length === 0) continue;
      if (!Number.isFinite(liveBar.close) || liveBar.close <= 0) continue;
      const tail = series[series.length - 1];
      const patchedTail: Candle = {
        ...tail,
        timestamp: liveBar.timestamp,
        barEpochMs: liveBar.barEpochMs ?? tail.barEpochMs,
        isRegularHours: liveBar.isRegularHours,
        close: liveBar.close,
        high: Math.max(tail.high, liveBar.close),
        low: Math.min(tail.low, liveBar.close),
      };
      marked[sym] = [...series.slice(0, -1), patchedTail];
    }
    return marked;
  }

  async function fetchSymbolBarsWithLiveMark(
    symbol: string,
    limit: number,
    cfg: ReturnType<typeof getAlpacaPaperConfig>
  ): Promise<{ completed: RawCandle[]; inProgress: RawCandle | null }> {
    const startIso = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
    const requestLimit = Math.min(10000, limit + 2);
    const url = `${DATA_BASE_URL}/v2/stocks/${encodeURIComponent(symbol)}/bars?timeframe=15Min&start=${encodeURIComponent(startIso)}&limit=${requestLimit}&sort=desc&adjustment=split&feed=${cfg.feed}`;
    const response = await fetch(url, {
      headers: {
        'APCA-API-KEY-ID': cfg.apiKey,
        'APCA-API-SECRET-KEY': cfg.apiSecret,
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Alpaca market data error (${response.status}) for ${symbol}: ${text.slice(0, 160)}`);
    }
    const payload = await readUpstreamJson<{
      bars?: Array<{ t: string; o: number; h: number; l: number; c: number; v: number }>;
    }>(response, `Alpaca bars (${symbol})`);
    const rawBars = (payload.bars ?? []).slice().reverse();
    const mapped: RawCandle[] = rawBars.map((b, idx) => {
      const d = new Date(b.t);
      const parts = Object.fromEntries(
        etFormatter.formatToParts(d).map((p) => [p.type, p.value])
      );
      const hhNum = Number(parts.hour === '24' ? '00' : parts.hour);
      const minNum = Number(parts.minute);
      const mins = hhNum * 60 + minNum;
      const isRegularHours = mins >= 9 * 60 + 30 && mins < 16 * 60;
      const hhStr = String(hhNum).padStart(2, '0');
      const minStr = String(minNum).padStart(2, '0');
      return {
        index: idx,
        timestamp: `${parts.month}-${parts.day} ${hhStr}:${minStr}`,
        barEpochMs: d.getTime(),
        isRegularHours,
        open: b.o,
        high: b.h,
        low: b.l,
        close: b.c,
        volume: b.v,
        volumeSource: cfg.feed === 'iex' ? ('alpaca-iex' as const) : ('alpaca-sip' as const),
      };
    });
    const { completed, inProgress } = partitionCompletedRawCandles(mapped, Date.now());
    const trimmedCompleted =
      completed.length > limit
        ? completed.slice(-limit).map((bar, idx) => ({ ...bar, index: idx }))
        : completed;
    return { completed: trimmedCompleted, inProgress };
  }

  async function fetchSymbolBars(
    symbol: string,
    limit: number,
    cfg: ReturnType<typeof getAlpacaPaperConfig>
  ): Promise<RawCandle[]> {
    const { completed } = await fetchSymbolBarsWithLiveMark(symbol, limit, cfg);
    return completed;
  }

  app.get('/api/alpaca/bars', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        error: 'Fail-closed guard: ALPACA_BASE_URL must be https://paper-api.alpaca.markets.',
      });
    }
    if (!cfg.configured) {
      return res.status(503).json({
        configured: false,
        error: 'Alpaca paper API keys are not configured in server environment.',
      });
    }

    const rawSymbol = rawSymbolCheck(String(req.query.symbol || 'NVDA'));
    if (!rawSymbol) {
      return res.status(400).json({ error: `Unsupported symbol ${String(req.query.symbol || '')}. US equities/ETFs only.` });
    }

    const limit = Math.min(500, Math.max(60, Number(req.query.limit || 240)));

    try {
      const bars = await fetchSymbolBars(rawSymbol, limit, cfg);
      return res.json({
        symbol: rawSymbol,
        feed: cfg.feed,
        fingerprint: `alpaca-${cfg.feed}-${rawSymbol.toLowerCase()}-${bars.length}b`,
        bars,
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch Alpaca market data.',
      });
    }
  });

  app.get('/api/alpaca/discover-bars', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        error: 'Fail-closed guard: ALPACA_BASE_URL must be https://paper-api.alpaca.markets.',
      });
    }
    if (!cfg.configured) {
      return res.status(503).json({
        configured: false,
        error: 'Alpaca paper API keys are not configured in server environment.',
      });
    }

    const rawSymbol = String(req.query.symbol || '').trim().toUpperCase();
    if (!MOVER_SYMBOL_REGEX.test(rawSymbol)) {
      return res.status(400).json({
        error: 'Invalid ticker format. Only 1-5 letter US equity/ETF tickers are permitted.',
      });
    }

    const limit = Math.min(240, Math.max(60, Number(req.query.limit || 140)));

    try {
      const bars = await fetchSymbolBars(rawSymbol, limit, cfg);
      return res.json({
        symbol: rawSymbol,
        feed: cfg.feed,
        readOnly: true,
        fingerprint: `alpaca-discover-${cfg.feed}-${rawSymbol.toLowerCase()}-${bars.length}b`,
        bars,
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch discovered ticker bars.',
      });
    }
  });

  app.get('/api/alpaca/universe-bars', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        error: 'Fail-closed guard: ALPACA_BASE_URL must be https://paper-api.alpaca.markets.',
      });
    }
    if (!cfg.configured) {
      return res.status(503).json({
        configured: false,
        error: 'Alpaca paper API keys are not configured in server environment.',
      });
    }

    const limit = Math.min(240, Math.max(60, Number(req.query.limit || 140)));

    try {
      const symbols = getActiveSymbols();
      const entries = await mapWithConcurrency(
        symbols,
        6,
        async (sym) => [sym, await fetchSymbolBars(sym, limit, cfg)] as const
      );
      const barsBySymbol = Object.fromEntries(entries);
      return res.json({
        feed: cfg.feed,
        fetchedAt: new Date().toISOString(),
        barsBySymbol,
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch Alpaca universe bars.',
      });
    }
  });

  app.get('/api/alpaca/movers', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        error: 'Fail-closed guard: ALPACA_BASE_URL must be https://paper-api.alpaca.markets.',
      });
    }
    if (!cfg.configured) {
      return res.status(503).json({
        configured: false,
        error: 'Alpaca paper API keys are not configured in server environment.',
      });
    }

    const headers = {
      'APCA-API-KEY-ID': cfg.apiKey,
      'APCA-API-SECRET-KEY': cfg.apiSecret,
    };

    try {
      const [moversRes, activesRes] = await Promise.all([
        fetch(`${DATA_BASE_URL}/v1beta1/screener/stocks/movers?top=25`, {
          headers,
          signal: AbortSignal.timeout(12000),
        }),
        fetch(`${DATA_BASE_URL}/v1beta1/screener/stocks/most-actives?by=volume&top=25`, {
          headers,
          signal: AbortSignal.timeout(12000),
        }),
      ]);

      const activeExcluded = new Set<string>(getActiveSymbols());
      const queryExclude = String(req.query.exclude || '')
        .split(',')
        .map((s) => normalizeUsTicker(s))
        .filter((s): s is string => Boolean(s));
      for (const s of queryExclude) {
        activeExcluded.add(s);
      }

      const sourceTags = new Map<string, Set<string>>();
      const addSource = (sym: string, tag: string) => {
        const clean = String(sym || '').trim().toUpperCase();
        const isWarrantOrUnit = clean.length === 5 && /[WRU]$/.test(clean);
        if (!MOVER_SYMBOL_REGEX.test(clean) || isWarrantOrUnit || activeExcluded.has(clean)) return;
        const set = sourceTags.get(clean) ?? new Set<string>();
        set.add(tag);
        sourceTags.set(clean, set);
      };

      let screenerLiveCount = 0;

      if (activesRes.ok) {
        const activesData = await readUpstreamJson<{
          most_actives?: Array<{ symbol?: string }>;
        }>(activesRes, 'Alpaca most-actives API');
        for (const item of (activesData.most_actives ?? []).slice(0, 15)) {
          if (item.symbol) {
            addSource(item.symbol, 'Most Active');
            screenerLiveCount++;
          }
        }
      }

      if (moversRes.ok) {
        const moversData = await readUpstreamJson<{
          gainers?: Array<{ symbol?: string }>;
          losers?: Array<{ symbol?: string }>;
        }>(moversRes, 'Alpaca movers API');
        for (const item of (moversData.gainers ?? []).slice(0, 12)) {
          if (item.symbol) {
            addSource(item.symbol, 'Top Gainer');
            screenerLiveCount++;
          }
        }
        for (const item of (moversData.losers ?? []).slice(0, 6)) {
          if (item.symbol) {
            addSource(item.symbol, 'Top Mover');
            screenerLiveCount++;
          }
        }
      }

      // Always merge liquid external watchpool so penny-stock screener noise never crowds out liquid setups
      for (const sym of FALLBACK_LIQUID_WATCHPOOL) {
        if (!sourceTags.has(sym)) {
          addSource(sym, 'Watchpool Snapshot');
        }
      }

      const candidateSymbols = Array.from(sourceTags.keys()).slice(0, 42);
      if (candidateSymbols.length === 0) {
        return res.json({
          feed: cfg.feed,
          sourceSummary: 'No external candidates returned',
          fetchedAt: new Date().toISOString(),
          movers: [],
        });
      }

      const snapUrl = `${DATA_BASE_URL}/v2/stocks/snapshots?symbols=${encodeURIComponent(
        candidateSymbols.join(',')
      )}&feed=${cfg.feed}`;
      const snapRes = await fetch(snapUrl, { headers, signal: AbortSignal.timeout(12000) });
      if (!snapRes.ok) {
        const text = await snapRes.text();
        throw new Error(`Alpaca snapshots error (${snapRes.status}): ${text.slice(0, 160)}`);
      }

      const snapshots = await readUpstreamJson<
        Record<
          string,
          {
            latestTrade?: { p?: number };
            latestQuote?: { bp?: number; ap?: number };
            dailyBar?: { t?: string; o?: number; h?: number; l?: number; c?: number; v?: number };
            prevDailyBar?: { c?: number; v?: number };
          }
        >
      >(snapRes, 'Alpaca snapshots API');

      const etClock = getCurrentEtClock();
      const isRegularNow = etClock.isWeekday && etClock.mins >= 570 && etClock.mins < 960;
      const maxSpreadBps = 35;

      const movers = candidateSymbols
        .map((symbol) => {
          const snap = snapshots[symbol];
          if (!snap) return null;
          const price = Number(snap.latestTrade?.p ?? snap.dailyBar?.c ?? 0);
          const prevClose = Number(snap.prevDailyBar?.c ?? snap.dailyBar?.o ?? price);
          const dailyHigh = Number(snap.dailyBar?.h ?? price);
          const dailyLow = Number(snap.dailyBar?.l ?? price);
          const volume = Number(snap.dailyBar?.v ?? 0);
          const prevVolume = Number(snap.prevDailyBar?.v ?? 0);
          if (!Number.isFinite(price) || price <= 0) return null;

          let dailyBarDateKey: string | undefined;
          if (snap.dailyBar?.t) {
            const parsedBarDate = new Date(snap.dailyBar.t);
            if (Number.isFinite(parsedBarDate.getTime())) {
              const barParts = Object.fromEntries(
                etFormatter.formatToParts(parsedBarDate).map((p) => [p.type, p.value])
              );
              if (barParts.month && barParts.day) {
                dailyBarDateKey = `${barParts.month}-${barParts.day}`;
              }
            }
          }

          const changePct = prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0;
          const rangePct = price > 0 ? ((dailyHigh - dailyLow) / price) * 100 : 0;
          const closeInRangePct =
            dailyHigh > dailyLow
              ? Number(
                  Math.max(0, Math.min(100, ((price - dailyLow) / (dailyHigh - dailyLow)) * 100)).toFixed(1)
                )
              : 50;

          const rawRvol =
            prevVolume > 0 ? Number(Math.max(0, volume / prevVolume).toFixed(2)) : 1;
          const rvol = computeSessionNormalizedRvol(
            volume,
            prevVolume,
            etClock.mins,
            etClock.isWeekday,
            dailyBarDateKey,
            etClock.dateKey
          );
          const dollarVolume = price * volume;

          // Only measure live IEX quote spreads during regular session; off-hours resting stub quotes are unreliable
          let spreadBps: number | undefined;
          if (isRegularNow) {
            const bidPx = Number(snap.latestQuote?.bp ?? 0);
            const askPx = Number(snap.latestQuote?.ap ?? 0);
            if (Number.isFinite(bidPx) && Number.isFinite(askPx) && bidPx > 0 && askPx >= bidPx) {
              const mid = (bidPx + askPx) / 2;
              if (mid > 0) {
                spreadBps = Number((((askPx - bidPx) / mid) * 10000).toFixed(1));
              }
            }
          }

          const tags = Array.from(sourceTags.get(symbol) ?? ['Snapshot']);
          const sourceLabel = tags.join(' + ');
          const sector = resolveSymbolProfile(symbol).sector;

          let passedLiquidityGate = true;
          let filterReason =
            spreadBps !== undefined
              ? `Meets price, volume & ${spreadBps.toFixed(1)} bps spread limits`
              : 'Meets price & volume liquidity standards';
          if (price < 10) {
            passedLiquidityGate = false;
            filterReason = `Filtered: price $${price.toFixed(2)} below $10.00 minimum`;
          } else if (volume < 500000 && dollarVolume < 10000000) {
            passedLiquidityGate = false;
            filterReason = `Filtered: daily volume ${(volume / 1000).toFixed(0)}k below 500k liquidity floor`;
          } else if (isRegularNow && spreadBps !== undefined && spreadBps > maxSpreadBps) {
            passedLiquidityGate = false;
            filterReason = `Filtered: bid-ask spread ${spreadBps.toFixed(1)} bps exceeds ${maxSpreadBps} bps max`;
          }

          return {
            symbol,
            price,
            prevClose,
            changePct,
            volume,
            prevVolume,
            rvol,
            rawRvol,
            rangePct,
            closeInRangePct,
            spreadBps,
            dollarVolume,
            sector,
            sourceLabel,
            passedLiquidityGate,
            filterReason,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      return res.json({
        feed: cfg.feed,
        sourceSummary:
          screenerLiveCount > 0
            ? 'Alpaca Screener Movers + Most Actives + Snapshots'
            : 'Alpaca Liquid Watchpool Snapshots (Market Closed / Holiday)',
        fetchedAt: new Date().toISOString(),
        movers,
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to scan market-wide movers.',
      });
    }
  });

  app.post('/api/alpaca/paper-order', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        error: 'Fail-closed guard: non-paper Alpaca endpoints are prohibited.',
      });
    }
    if (!cfg.configured) {
      return res.status(503).json({
        configured: false,
        error: 'Alpaca paper API keys are not configured in server environment.',
      });
    }

    const { symbol, side, qty, clientOrderId } = req.body as {
      symbol?: string;
      side?: string;
      qty?: number;
      clientOrderId?: string;
    };

    const sym = normalizeUsTicker(String(symbol || ''));
    const orderSide = String(side || '').toLowerCase();
    const orderQty = Math.floor(Number(qty));

    if (!sym) {
      return res.status(400).json({ error: `Unsupported symbol: ${String(symbol || '')}. US equities/ETFs only.` });
    }
    if (orderSide !== 'buy' && orderSide !== 'sell') {
      return res.status(400).json({ error: 'Order side must be buy or sell.' });
    }
    if (!Number.isFinite(orderQty) || orderQty <= 0 || orderQty > 5000) {
      return res.status(400).json({ error: 'Order quantity must be between 1 and 5000 shares.' });
    }

    try {
      const response = await fetch(`${PAPER_BASE_URL}/v2/orders`, {
        method: 'POST',
        headers: {
          'APCA-API-KEY-ID': cfg.apiKey,
          'APCA-API-SECRET-KEY': cfg.apiSecret,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          symbol: sym,
          qty: String(orderQty),
          side: orderSide,
          type: 'market',
          time_in_force: 'day',
          client_order_id: clientOrderId || `czar-${sym}-${Date.now()}`,
        }),
        signal: AbortSignal.timeout(12000),
      });

      const data = await readUpstreamJson<Record<string, unknown>>(response, 'Alpaca paper order API');
      if (!response.ok) {
        return res.status(response.status).json({ error: data });
      }
      return res.json(data);
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to submit paper order to Alpaca.',
      });
    }
  });

  app.get('/api/experiments', (_req, res) => {
    const records = readRegistryFromDisk();
    res.json({ experiments: records });
  });

  app.post('/api/experiments', (req, res) => {
    const record = req.body as StoredExperiment | undefined;
    if (!record || typeof record.id !== 'string' || typeof record.title !== 'string') {
      return res.status(400).json({ error: 'Invalid experiment payload: id and title are required.' });
    }
    const current = readRegistryFromDisk().filter((item) => item.id !== record.id);
    const updated = [record, ...current].slice(0, 200);
    writeRegistryToDisk(updated);
    return res.status(201).json({ experiment: record });
  });

  app.patch('/api/experiments/:id', (req, res) => {
    const id = req.params.id;
    const patch = req.body as Record<string, unknown> | undefined;
    if (!patch || typeof patch !== 'object') {
      return res.status(400).json({ error: 'Invalid patch body.' });
    }
    const allowedKeys = new Set(['verdict', 'hypothesis', 'limitations']);
    const safePatch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) {
      if (allowedKeys.has(k) && typeof v === 'string') {
        safePatch[k] = v;
      }
    }
    const current = readRegistryFromDisk();
    let found: StoredExperiment | null = null;
    const updated = current.map((item) => {
      if (item.id === id) {
        found = { ...item, ...safePatch };
        return found;
      }
      return item;
    });
    if (!found) {
      return res.status(404).json({ error: 'Experiment record not found.' });
    }
    writeRegistryToDisk(updated);
    return res.json({ experiment: found });
  });

  app.delete('/api/experiments/:id', (req, res) => {
    const id = req.params.id;
    const current = readRegistryFromDisk();
    const updated = current.filter((item) => item.id !== id);
    writeRegistryToDisk(updated);
    return res.json({ deleted: id });
  });

  app.get('/api/live/state', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    const hasMissingCandles = getActiveSymbols().some(
      (sym) => !(liveState.candlesBySymbol?.[sym]?.length)
    );
    if (cfg.configured && (!liveState.candlesBySymbol || !liveState.sleeves || hasMissingCandles)) {
      await syncAndStepLiveServer({ initializeOnly: true });
    }
    if (liveState.candlesBySymbol && liveState.sleeves) {
      const missingAnalytics =
        !liveState.liveQuant ||
        !liveState.spectralControl ||
        !liveState.informationTheory ||
        !liveState.researchEligibility;
      const missingDecisionQuant =
        !liveState.decisionsByStrategy ||
        STRATEGY_LIST.some((strat) =>
          Object.values(liveState.decisionsByStrategy?.[strat.id] ?? {}).some(
            (dec) => dec && dec.quantSignal === undefined
          )
        );
      if (missingAnalytics || missingDecisionQuant) {
        if (cfg.configured) {
          await refreshReadOnlySectorBenchmarks(liveState.candlesBySymbol, cfg, false);
        }
        const analytics = await refreshResearchUniverseAnalytics(
          liveState.candlesBySymbol,
          cfg,
          liveState.lastNewBarTimestamp,
          liveState.sleeves,
          false
        );
        liveState = {
          ...liveState,
          researchSymbols: [...RESEARCH_UNIVERSE_IDS],
          researchEligibility: analytics.researchEligibility,
          spectralControl: analytics.spectralControl,
          informationTheory: analytics.informationTheory,
          liveQuant: analytics.liveQuant,
          decisionsByStrategy: evaluateAllDecisions(
            liveState.sleeves,
            liveState.candlesBySymbol,
            liveState.strategyConfigs,
            analytics.liveQuant?.symbols
          ),
        };
        liveStateVersion += 1;
        if (liveState.initialized) {
          writeLiveStateToDisk(liveState);
        }
      }
    }
    const sinceVersion = Number(req.query.sinceVersion);
    if (Number.isFinite(sinceVersion) && sinceVersion === liveStateVersion) {
      const etClock = getCurrentEtClock();
      let alert = liveState.heartbeatAlert;
      if (liveState.active && liveState.lastPollAtIso && !alert) {
        const ageMs = Date.now() - Date.parse(liveState.lastPollAtIso);
        if (Number.isFinite(ageMs) && ageMs > 90_000) {
          alert = `Missed heartbeat warning: last live Alpaca sync was ${Math.round(ageMs / 1000)}s ago.`;
        }
      }
      res.json({
        unchanged: true,
        stateVersion: liveStateVersion,
        active: liveState.active,
        autoExecuteAI: liveState.autoExecuteAI,
        lastPollAtIso: liveState.lastPollAtIso,
        lastNewBarTimestamp: liveState.lastNewBarTimestamp,
        lastFlattenDateEt: liveState.lastFlattenDateEt,
        serverTimeEt: etClock.formatted,
        heartbeatAlert: alert,
      });
      return;
    }
    sendJsonWithGzip(req, res, formatLiveStateResponse());
  });

  app.get('/api/research/state', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    const force = req.query.refresh === '1' || req.query.refresh === 'true';
    const analytics = await refreshResearchUniverseAnalytics(
      liveState.candlesBySymbol ?? {},
      cfg,
      liveState.lastNewBarTimestamp,
      liveState.sleeves,
      force
    );
    liveState = {
      ...liveState,
      researchSymbols: [...RESEARCH_UNIVERSE_IDS],
      researchEligibility: analytics.researchEligibility,
      spectralControl: analytics.spectralControl,
      informationTheory: analytics.informationTheory,
      liveQuant: analytics.liveQuant,
    };
    sendJsonWithGzip(req, res, {
      researchSymbols: liveState.researchSymbols,
      researchEligibility: analytics.researchEligibility,
      spectralControl: analytics.spectralControl,
      informationTheory: analytics.informationTheory,
      liveQuant: analytics.liveQuant,
      asOfTimestamp:
        analytics.spectralControl?.asOfTimestamp ??
        analytics.researchEligibility?.evaluatedAtTimestamp ??
        liveState.lastNewBarTimestamp,
    });
  });

  app.post('/api/live/start', async (req, res) => {
    const body = req.body as { autoExecuteAI?: boolean } | undefined;
    if (typeof body?.autoExecuteAI === 'boolean') {
      liveState.autoExecuteAI = body.autoExecuteAI;
    }
    liveState.active = true;
    liveStateVersion += 1;
    await syncAndStepLiveServer({ forceStep: false });
    sendJsonWithGzip(req, res, formatLiveStateResponse());
  });

  app.post('/api/live/pause', (req, res) => {
    liveState.active = false;
    liveStateVersion += 1;
    if (liveState.initialized) {
      writeLiveStateToDisk(liveState);
    }
    sendJsonWithGzip(req, res, formatLiveStateResponse());
  });

  app.post('/api/live/step', async (req, res) => {
    await syncAndStepLiveServer({ forceStep: true });
    sendJsonWithGzip(req, res, formatLiveStateResponse());
  });

  app.post('/api/live/reset', async (req, res) => {
    liveState.active = false;
    liveStateVersion += 1;
    await syncAndStepLiveServer({ resetSleeves: true });
    sendJsonWithGzip(req, res, formatLiveStateResponse());
  });

  app.post('/api/live/flatten', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (cfg.configured && (!liveState.candlesBySymbol || !liveState.sleeves)) {
      await syncAndStepLiveServer({ initializeOnly: true });
    }
    if (liveState.sleeves && liveState.candlesBySymbol) {
      const etClock = getCurrentEtClock();
      const flattened = {} as Record<StrategyId, PortfolioState>;
      for (const strat of STRATEGY_LIST) {
        const closed = flattenPortfolioPositions(
          liveState.sleeves[strat.id],
          liveState.candlesBySymbol,
          liveState.strategyConfigs[strat.id],
          liveState.riskLimits,
          `Manual emergency position reduction triggered at ${etClock.formatted}.`,
          readOnlyBenchmarkBars
        );
        flattened[strat.id] = markToMarketAndRecord(closed, liveState.candlesBySymbol, 'NVDA');
      }
      const refreshedLiveQuant = liveState.liveQuant
        ? (() => {
            const { trades, attrRecords } = collectDeskTradesAndAttr(flattened);
            return {
              ...liveState.liveQuant,
              liveOutcomeAttribution: summarizeLiveQuantOutcomes(trades, attrRecords),
            };
          })()
        : liveState.liveQuant;
      liveState = {
        ...liveState,
        sleeves: flattened,
        liveQuant: refreshedLiveQuant,
        decisionsByStrategy: evaluateAllDecisions(
          flattened,
          liveState.candlesBySymbol,
          liveState.strategyConfigs,
          refreshedLiveQuant?.symbols
        ),
        lastFlattenDateEt: etClock.dateKey,
        serverTimeEt: etClock.formatted,
      };
      liveStateVersion += 1;
      writeLiveStateToDisk(liveState);
    }
    sendJsonWithGzip(req, res, formatLiveStateResponse());
  });

  app.post('/api/live/order', async (req, res) => {
    const body = req.body as { strategyId?: string; symbol?: string; side?: string } | undefined;
    const strategyId = body?.strategyId as StrategyId | undefined;
    const symbol = rawSymbolCheck(String(body?.symbol || ''));
    const side = body?.side === 'BUY' || body?.side === 'SELL' ? body.side : null;

    if (!strategyId || !STRATEGIES[strategyId] || !symbol || !side) {
      return res.status(400).json({ error: 'Invalid manual order payload.' });
    }
    if (!liveState.sleeves || !liveState.candlesBySymbol) {
      await syncAndStepLiveServer({ initializeOnly: true });
    }
    if (!liveState.sleeves || !liveState.candlesBySymbol) {
      return res.status(503).json({ error: 'Live market state not initialized yet.' });
    }

    const candles = liveState.candlesBySymbol[symbol];
    if (!candles || candles.length === 0) {
      return res.status(400).json({ error: `${symbol} is not loaded in active desk market data yet.` });
    }
    const cfg = liveState.strategyConfigs[strategyId];
    const activeQuantSignal = liveState.liveQuant?.symbols?.[symbol];
    const executed = executeOrder(
      liveState.sleeves[strategyId],
      symbol,
      side,
      candles,
      liveState.candlesBySymbol,
      cfg,
      'MANUAL',
      null,
      `Manual ${side.toLowerCase()} order executed on ${cfg.name} sleeve.`,
      liveState.riskLimits,
      {
        forceExit: side === 'SELL',
        benchmarkBarsBySymbol: readOnlyBenchmarkBars,
        quantSignal: activeQuantSignal,
      }
    );
    const marked = markToMarketAndRecord(executed, liveState.candlesBySymbol, symbol);
    const nextSleeves = {
      ...liveState.sleeves,
      [strategyId]: marked,
    };
    const refreshedLiveQuant = liveState.liveQuant
      ? (() => {
          const { trades, attrRecords } = collectDeskTradesAndAttr(nextSleeves);
          return {
            ...liveState.liveQuant,
            liveOutcomeAttribution: summarizeLiveQuantOutcomes(trades, attrRecords),
          };
        })()
      : liveState.liveQuant;
    liveState = {
      ...liveState,
      sleeves: nextSleeves,
      liveQuant: refreshedLiveQuant,
      decisionsByStrategy: evaluateAllDecisions(
        nextSleeves,
        liveState.candlesBySymbol,
        liveState.strategyConfigs,
        refreshedLiveQuant?.symbols
      ),
    };
    liveStateVersion += 1;
    writeLiveStateToDisk(liveState);
    sendJsonWithGzip(req, res, formatLiveStateResponse());
  });

  app.post('/api/live/universe/add', async (req, res) => {
    const body = req.body as { symbol?: string } | undefined;
    const symbol = normalizeUsTicker(String(body?.symbol || ''));
    if (!symbol) {
      return res.status(400).json({
        error: 'Invalid ticker format. Only 1-5 letter US equity/ETF tickers are permitted.',
      });
    }

    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        error: 'Fail-closed guard: non-paper Alpaca URLs are prohibited.',
      });
    }

    if (cfg.configured && (!liveState.candlesBySymbol || !liveState.sleeves)) {
      await syncAndStepLiveServer({ initializeOnly: true });
    }

    const nextActive = normalizeSymbolList([...getActiveSymbols(), symbol]);
    if (cfg.configured && liveState.candlesBySymbol && liveState.sleeves) {
      try {
        const rawBars = await fetchSymbolBars(symbol, 140, cfg);
        if (rawBars.length < 30) {
          return res.status(400).json({
            error: `Alpaca returned fewer than 30 15m bars for ${symbol}; ticker skipped for model stability.`,
          });
        }
        const mergedBars =
          cfg.feed === 'iex'
            ? (
                await enrichUniverseWithConsolidatedVolume({ [symbol]: rawBars }).catch(() => ({
                  barsBySymbol: { [symbol]: rawBars },
                  overlaidSymbols: 0,
                }))
              ).barsBySymbol?.[symbol] ?? rawBars
            : rawBars;
        const enriched = enrichMarketIntelligence(mergedBars);
        const nextCandles = {
          ...liveState.candlesBySymbol,
          [symbol]: enriched,
        };
        const latestPx = enriched[enriched.length - 1].close;
        const nextSleeves = { ...liveState.sleeves };
        for (const strat of STRATEGY_LIST) {
          const pf = nextSleeves[strat.id];
          if (!pf.positions[symbol]) {
            nextSleeves[strat.id] = {
              ...pf,
              positions: {
                ...pf.positions,
                [symbol]: {
                  symbol,
                  quantity: 0,
                  avgEntryPrice: 0,
                  marketPrice: latestPx,
                  openedAtIndex: 0,
                  unrealizedPnl: 0,
                  unrealizedPnlPct: 0,
                },
              },
            };
          }
        }
        researchCandlesCache[symbol] = enriched;
        const analytics = await refreshResearchUniverseAnalytics(
          nextCandles,
          cfg,
          liveState.lastNewBarTimestamp,
          nextSleeves,
          false
        );
        liveState = {
          ...liveState,
          activeSymbols: nextActive,
          researchEligibility: analytics.researchEligibility,
          spectralControl: analytics.spectralControl,
          informationTheory: analytics.informationTheory,
          liveQuant: analytics.liveQuant,
          candlesBySymbol: nextCandles,
          sleeves: nextSleeves,
          decisionsByStrategy: evaluateAllDecisions(
            nextSleeves,
            nextCandles,
            liveState.strategyConfigs,
            analytics.liveQuant?.symbols
          ),
        };
        liveStateVersion += 1;
        writeLiveStateToDisk(liveState);
      } catch (err) {
        return res.status(502).json({
          error: err instanceof Error ? err.message : `Unable to load ${symbol} from Alpaca.`,
        });
      }
    } else {
      liveState = {
        ...liveState,
        activeSymbols: nextActive,
      };
      liveStateVersion += 1;
      if (liveState.initialized) {
        writeLiveStateToDisk(liveState);
      }
    }

    sendJsonWithGzip(req, res, formatLiveStateResponse());
  });

  app.post('/api/live/universe/activate-eligible', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        error: 'Fail-closed guard: non-paper Alpaca URLs are prohibited.',
      });
    }

    if (cfg.configured && (!liveState.candlesBySymbol || !liveState.sleeves)) {
      await syncAndStepLiveServer({ initializeOnly: true });
    }

    const baseCandles = liveState.candlesBySymbol ?? {};
    const preAnalytics =
      liveState.researchEligibility && Object.keys(researchCandlesCache).length >= 10
        ? {
            researchEligibility: liveState.researchEligibility,
            spectralControl: liveState.spectralControl,
            informationTheory: liveState.informationTheory,
            liveQuant: liveState.liveQuant,
          }
        : await refreshResearchUniverseAnalytics(
            baseCandles,
            cfg,
            liveState.lastNewBarTimestamp,
            liveState.sleeves,
            false
          );

    const eligibleEquities =
      preAnalytics.researchEligibility?.tradableEquitySymbols &&
      preAnalytics.researchEligibility.tradableEquitySymbols.length > 0
        ? preAnalytics.researchEligibility.tradableEquitySymbols
        : RESEARCH_EQUITY_IDS;

    const targetSymbols = normalizeSymbolList([...getActiveSymbols(), ...eligibleEquities]);

    if (liveState.candlesBySymbol && liveState.sleeves) {
      try {
        const nextCandles: Record<SymbolId, Candle[]> = { ...liveState.candlesBySymbol };
        const missingFetch: SymbolId[] = [];
        for (const sym of targetSymbols) {
          if (nextCandles[sym]?.length >= 30) continue;
          const cached = researchCandlesCache[sym];
          if (cached && cached.length >= 30) {
            nextCandles[sym] = cached;
          } else {
            missingFetch.push(sym);
          }
        }

        if (missingFetch.length > 0) {
          if (cfg.configured) {
            const fetchedMulti = await fetchMultiSymbolBars(missingFetch, 140, cfg);
            let consolidated = fetchedMulti;
            if (cfg.feed === 'iex' && Object.keys(fetchedMulti).length > 0) {
              const overlay = await enrichUniverseWithConsolidatedVolume(fetchedMulti).catch(
                () => ({ barsBySymbol: fetchedMulti, overlaidSymbols: 0 })
              );
              consolidated = overlay.barsBySymbol ?? fetchedMulti;
            }
            for (const [sym, rawBars] of Object.entries(consolidated)) {
              if (rawBars.length >= 30) {
                const enriched = enrichMarketIntelligence(rawBars);
                nextCandles[sym] = enriched;
                researchCandlesCache[sym] = enriched;
              }
            }
          } else {
            for (const sym of missingFetch) {
              const enriched = enrichMarketIntelligence(generateRawSeries(sym, 160).rawCandles);
              nextCandles[sym] = enriched;
              researchCandlesCache[sym] = enriched;
            }
          }
        }

        const loadedActive = normalizeSymbolList(
          targetSymbols.filter((sym) => (nextCandles[sym]?.length ?? 0) >= 30)
        );
        const nextSleeves = { ...liveState.sleeves };
        for (const strat of STRATEGY_LIST) {
          const pf = nextSleeves[strat.id];
          if (!pf) continue;
          let pfPositions = pf.positions;
          let added = false;
          for (const sym of loadedActive) {
            if (!pfPositions[sym] && nextCandles[sym]?.length) {
              if (!added) {
                pfPositions = { ...pfPositions };
                added = true;
              }
              const latestPx = nextCandles[sym][nextCandles[sym].length - 1].close;
              pfPositions[sym] = {
                symbol: sym,
                quantity: 0,
                avgEntryPrice: 0,
                marketPrice: latestPx,
                openedAtIndex: 0,
                unrealizedPnl: 0,
                unrealizedPnlPct: 0,
              };
            }
          }
          if (added) {
            nextSleeves[strat.id] = { ...pf, positions: pfPositions };
          }
        }

        const analytics = await refreshResearchUniverseAnalytics(
          nextCandles,
          cfg,
          liveState.lastNewBarTimestamp,
          nextSleeves,
          false
        );

        liveState = {
          ...liveState,
          activeSymbols: loadedActive,
          researchSymbols: [...RESEARCH_UNIVERSE_IDS],
          researchEligibility: analytics.researchEligibility,
          spectralControl: analytics.spectralControl,
          informationTheory: analytics.informationTheory,
          liveQuant: analytics.liveQuant,
          candlesBySymbol: nextCandles,
          sleeves: nextSleeves,
          decisionsByStrategy: evaluateAllDecisions(
            nextSleeves,
            nextCandles,
            liveState.strategyConfigs,
            analytics.liveQuant?.symbols
          ),
        };
        liveStateVersion += 1;
        writeLiveStateToDisk(liveState);
      } catch (err) {
        return res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Unable to activate eligible research equities.',
        });
      }
    } else {
      liveState = {
        ...liveState,
        activeSymbols: targetSymbols,
        researchEligibility: preAnalytics.researchEligibility,
        spectralControl: preAnalytics.spectralControl,
        informationTheory: preAnalytics.informationTheory,
        liveQuant: preAnalytics.liveQuant,
      };
      liveStateVersion += 1;
      if (liveState.initialized) {
        writeLiveStateToDisk(liveState);
      }
    }

    sendJsonWithGzip(req, res, formatLiveStateResponse());
  });

  app.post('/api/live/universe/remove', async (req, res) => {
    const body = req.body as { symbol?: string } | undefined;
    const symbol = normalizeUsTicker(String(body?.symbol || ''));
    if (!symbol) {
      return res.status(400).json({ error: 'Invalid symbol.' });
    }
    if (symbol === 'SPY') {
      return res.status(400).json({
        error: 'SPY cannot be removed because it anchors market beta, correlation, and residual spreads.',
      });
    }
    if (liveState.sleeves) {
      const hasOpen = STRATEGY_LIST.some(
        (strat) => (liveState.sleeves?.[strat.id]?.positions?.[symbol]?.quantity ?? 0) > 0
      );
      if (hasOpen) {
        return res.status(409).json({
          error: `Cannot remove ${symbol} while a strategy sleeve holds an open position. Close it first.`,
        });
      }
    }

    const nextActive = normalizeSymbolList(getActiveSymbols().filter((s) => s !== symbol));
    const nextCandles = liveState.candlesBySymbol ? { ...liveState.candlesBySymbol } : null;
    if (nextCandles) {
      delete nextCandles[symbol];
    }

    liveState = {
      ...liveState,
      activeSymbols: nextActive,
      candlesBySymbol: nextCandles,
      decisionsByStrategy:
        liveState.sleeves && nextCandles
          ? evaluateAllDecisions(
              liveState.sleeves,
              nextCandles,
              liveState.strategyConfigs,
              liveState.liveQuant?.symbols
            )
          : liveState.decisionsByStrategy,
    };
    liveStateVersion += 1;
    if (liveState.initialized) {
      writeLiveStateToDisk(liveState);
    }
    sendJsonWithGzip(req, res, formatLiveStateResponse());
  });

  app.post('/api/live/config', (req, res) => {
    const body = req.body as {
      autoExecuteAI?: boolean;
      riskLimits?: Partial<RiskLimits>;
      strategyConfigs?: Partial<Record<StrategyId, Partial<StrategyConfig>>>;
      resetWeightsStrategyId?: StrategyId;
    } | undefined;

    if (typeof body?.autoExecuteAI === 'boolean') {
      liveState.autoExecuteAI = body.autoExecuteAI;
    }
    if (body?.riskLimits && typeof body.riskLimits === 'object') {
      liveState.riskLimits = {
        ...liveState.riskLimits,
        ...body.riskLimits,
        executionMode: 'PAPER_ONLY',
        allowShortSelling: false,
        allowMargin: false,
      };
    }
    if (body?.strategyConfigs && typeof body.strategyConfigs === 'object') {
      const updated = { ...liveState.strategyConfigs };
      for (const strat of STRATEGY_LIST) {
        const patch = body.strategyConfigs[strat.id];
        if (patch && typeof patch === 'object') {
          updated[strat.id] = {
            ...updated[strat.id],
            ...patch,
            id: strat.id,
            version: STRATEGIES[strat.id].version,
          };
        }
      }
      liveState.strategyConfigs = updated;
    }
    if (body?.resetWeightsStrategyId && STRATEGIES[body.resetWeightsStrategyId] && liveState.sleeves) {
      const sid = body.resetWeightsStrategyId;
      const base = createInitialPortfolio(sid, INITIAL_CAPITAL, liveState.candlesBySymbol ?? ({} as Record<SymbolId, Candle[]>));
      liveState.sleeves = {
        ...liveState.sleeves,
        [sid]: {
          ...liveState.sleeves[sid],
          weights: base.weights,
          weightUpdates: 0,
          metaWeights: base.metaWeights,
          metaUpdates: 0,
          metaTruePositives: 0,
          metaTotalEvaluated: 0,
          metaBrierSum: 0,
          brierCusum: 0,
          rollingBrierEma: 0.22,
          cusumLocked: false,
          cusumLockTrips: 0,
          shadowTrades: [],
          shadowUpdates: 0,
          shadowEvaluated: 0,
          shadowFalseNegatives: 0,
          shadowBrierSum: 0,
          emaWinRate: base.emaWinRate,
          emaAvgWinPct: base.emaAvgWinPct,
          emaAvgLossPct: base.emaAvgLossPct,
          resolvedOutcomeCount: 0,
        },
      };
    }
    if (liveState.sleeves && liveState.candlesBySymbol) {
      liveState.decisionsByStrategy = evaluateAllDecisions(
        liveState.sleeves,
        liveState.candlesBySymbol,
        liveState.strategyConfigs,
        liveState.liveQuant?.symbols
      );
    }
    liveStateVersion += 1;
    if (liveState.initialized) {
      writeLiveStateToDisk(liveState);
    }
    sendJsonWithGzip(req, res, formatLiveStateResponse());
  });

  app.get('/api/public/macro', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      const macro = await fetchPublicMacroContext(forceRefresh);
      liveState.macroContext = macro;
      res.json(macro);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch public macro regime feeds.',
      });
    }
  });

  app.get('/api/public/bars', async (req, res) => {
    const cleanSymbol = normalizeUsTicker(String(req.query.symbol || ''));
    if (!cleanSymbol) {
      return res.status(400).json({ error: 'Invalid US equity ticker symbol.' });
    }
    const rawRange = String(req.query.range || '5d');
    const safeRange: '1d' | '5d' | '1mo' =
      rawRange === '1d' || rawRange === '5d' || rawRange === '1mo' ? rawRange : '5d';
    try {
      const bars = await fetchYahooEquityBars(cleanSymbol, safeRange);
      return res.json({
        symbol: cleanSymbol,
        range: safeRange,
        source: 'yahoo-consolidated',
        bars,
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : `Unable to fetch consolidated bars for ${cleanSymbol}.`,
      });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith('/api')) {
        const msg = err instanceof Error ? err.message : 'Unexpected server error.';
        return res.status(500).json({ error: msg });
      }
      return next(err);
    }
  );

  let viteServer: { close: () => Promise<void> } | null = null;
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: {
          ignored: ['**/knowledge/**'],
        },
      },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  // Durable server-side scheduler: polls every 30s when active or in EOD flatten window (>= 15:45 ET)
  const timer = setInterval(() => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.configured) return;
    const etClock = getCurrentEtClock();
    const inFlattenWindow = etClock.isWeekday && etClock.mins >= 15 * 60 + 45;
    const needsEodFlatten =
      liveState.riskLimits.flattenBeforeClose &&
      liveState.riskLimits.enforceMarketHours &&
      inFlattenWindow &&
      liveState.lastFlattenDateEt !== etClock.dateKey &&
      (hasAnyOpenPositions(liveState.sleeves) || hasAnyOpenEodTelemetry(liveState.sleeves));

    if (liveState.active || needsEodFlatten) {
      void syncAndStepLiveServer({ forceStep: false }).catch((err) => {
        console.error('Background live sync error:', err);
      });
    }
  }, 30000);
  timer.unref();

  const httpServer = app.listen(PORT, HOST, () => {
    console.log(`Trading-Czar server listening on http://${HOST}:${PORT}`);
  });

  const shutdown = (signal: string) => {
    clearInterval(timer);
    console.log(`Trading-Czar server shutting down on ${signal}`);
    void Promise.resolve(viteServer?.close())
      .catch(() => {})
      .finally(() => {
        httpServer.close(() => {
          process.exit(0);
        });
        setTimeout(() => process.exit(0), 1500).unref();
      });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection in Trading-Czar server:', reason);
});

startServer().catch((err) => {
  console.error('Failed to start Trading-Czar server:', err);
  process.exit(1);
});
