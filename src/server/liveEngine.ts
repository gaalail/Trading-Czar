import {
  getUsMarketCloseScheduleForTimestamp,
} from '../engine/data/marketCalendar';
import {
  generateRawSeries,
  RESEARCH_EQUITY_IDS,
  RESEARCH_UNIVERSE_IDS,
  resolveSymbolProfile,
} from '../engine/data/marketData';
import {
  enrichUniverseWithConsolidatedVolume,
  fetchPublicMacroContext,
} from '../engine/data/publicFeeds';
import {
  computeParityWeights,
  createInitialMetaAllocator,
  stepMetaAllocator,
} from '../engine/intelligence/allocator';
import { computeMarketBreadth } from '../engine/intelligence/breadth';
import {
  enrichMarketIntelligence,
  partitionCompletedRawCandles,
} from '../engine/intelligence/indicators';
import { computeInformationTheoryDiagnostics } from '../engine/intelligence/informationTheory';
import { READ_ONLY_SECTOR_ETFS } from '../engine/intelligence/observationalTelemetry';
import {
  computeCrossSectionalQuantSignals,
  summarizeLiveQuantOutcomes,
} from '../engine/intelligence/quantSignals';
import { computeSpectralControlSummary } from '../engine/intelligence/spectral';
import { evaluateUniverseEligibility } from '../engine/intelligence/universe';
import {
  applyInProgressMarkToCandles,
  computeBarsHeld,
  computePriorMarkedEquity,
  computeTotalEquity,
  createInitialPortfolio,
  executeOrder,
  flattenPortfolioPositions,
  markToMarketAndRecord,
  resolveEodOpenTelemetry,
  stepDeskSleeves,
} from '../engine/portfolio';
import {
  computeAtrScaledRiskGuards,
  evaluateModel,
  STRATEGIES,
  STRATEGY_LIST,
} from '../engine/strategies';
import type {
  Candle,
  CzarAttributionRecord,
  DeskMetaAllocatorState,
  InformationTheoryDiagnostics,
  LiveDeskServerState,
  LiveQuantControlSummary,
  MacroRegimeContext,
  ModelDecision,
  OmsReconciliationSnapshot,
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
} from '../engine/types';
import { adoptOrphanBrokerPositions, syncSleeveDeltasWithAlpaca } from './alpacaOms';
import {
  type AlpacaPaperConfig,
  DATA_BASE_URL,
  getAlpacaPaperConfig,
  getCurrentEtClock,
  INITIAL_CAPITAL,
  mapAlpacaRawBars,
  mapWithConcurrency,
  normalizeSymbolList,
  readUpstreamJson,
} from './config';
import type { SqlitePersistence } from './persistence';

export interface ResearchAnalyticsBundle {
  researchEligibility: UniverseEligibilitySummary | null;
  spectralControl: SpectralControlSummary | null;
  informationTheory: InformationTheoryDiagnostics | null;
  liveQuant: LiveQuantControlSummary | null;
}

export interface LiveDeskEngine {
  getState: () => LiveDeskServerState;
  getVersion: () => number;
  getActiveSymbols: () => SymbolId[];
  fetchSymbolBarsWithLiveMark: (
    symbol: string,
    limit: number,
    cfg: AlpacaPaperConfig
  ) => Promise<{ completed: RawCandle[]; inProgress: RawCandle | null }>;
  fetchSymbolBars: (
    symbol: string,
    limit: number,
    cfg: AlpacaPaperConfig
  ) => Promise<RawCandle[]>;
  fetchMultiSymbolBars: (
    symbolsToFetch: ReadonlyArray<SymbolId>,
    limitPerSymbol: number,
    cfg: AlpacaPaperConfig
  ) => Promise<Record<SymbolId, RawCandle[]>>;
  ensureLiveStateLoaded: () => Promise<void>;
  refreshResearchState: (force?: boolean) => Promise<ResearchAnalyticsBundle>;
  syncAndStepLiveServer: (options?: {
    forceStep?: boolean;
    initializeOnly?: boolean;
    resetSleeves?: boolean;
  }) => Promise<LiveDeskServerState>;
  startLive: (autoExecuteAI?: boolean) => Promise<LiveDeskServerState>;
  pauseLive: () => LiveDeskServerState;
  flattenAllPositions: () => Promise<LiveDeskServerState>;
  executeManualOrder: (
    strategyId: StrategyId,
    symbol: SymbolId,
    side: 'BUY' | 'SELL'
  ) => Promise<LiveDeskServerState>;
  addUniverseSymbol: (
    symbol: SymbolId
  ) => Promise<{ ok: true; state: LiveDeskServerState } | { ok: false; status: number; error: string }>;
  activateEligibleUniverse: () => Promise<LiveDeskServerState>;
  removeUniverseSymbol: (
    symbol: SymbolId
  ) => { ok: true; state: LiveDeskServerState } | { ok: false; status: number; error: string };
  updateConfig: (patch: {
    autoExecuteAI?: boolean;
    riskLimits?: Partial<RiskLimits>;
    strategyConfigs?: Partial<Record<StrategyId, Partial<StrategyConfig>>>;
    resetWeightsStrategyId?: StrategyId;
  }) => LiveDeskServerState;
  setMacroContext: (macro: MacroRegimeContext) => void;
  reconcileBrokerOms: (syncProtectiveStops?: boolean) => Promise<OmsReconciliationSnapshot>;
  adoptOrphanPositions: (options?: {
    placeGtcStops?: boolean;
    catastropheStopPct?: number;
  }) => ReturnType<typeof adoptOrphanBrokerPositions>;
  formatLiveStateResponse: () => LiveDeskServerState;
  formatUnchangedResponse: () => Record<string, unknown>;
  startScheduler: () => void;
  stop: () => void;
}

export function collectNewlyGeneratedFills(
  prevSleeves: Record<StrategyId, PortfolioState> | null | undefined,
  nextSleeves: Record<StrategyId, PortfolioState> | null | undefined
): TradeFill[] {
  if (!nextSleeves) return [];
  const fills: TradeFill[] = [];
  for (const strat of STRATEGY_LIST) {
    const prevIds = new Set((prevSleeves?.[strat.id]?.trades ?? []).map((t) => t.id));
    const nextTrades = nextSleeves[strat.id]?.trades ?? [];
    for (const tr of nextTrades) {
      if (!prevIds.has(tr.id)) {
        fills.push(tr);
      }
    }
  }
  return fills;
}

export function createLiveDeskEngine(persistence: SqlitePersistence): LiveDeskEngine {
  let liveState: LiveDeskServerState = persistence.readLiveState();
  let liveStateVersion = 1;
  let liveSyncInFlight: Promise<LiveDeskServerState> | null = null;
  let omsLockTail: Promise<void> = Promise.resolve();
  let schedulerTimer: ReturnType<typeof setInterval> | null = null;
  let lastStopWatchdogAtMs = 0;
  let stopWatchdogInFlight = false;

  async function runWithOmsLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = omsLockTail;
    let release!: () => void;
    omsLockTail = new Promise<void>((res) => {
      release = res;
    });
    await prev.catch(() => {});
    try {
      return await fn();
    } finally {
      release();
    }
  }

  async function waitForLiveSyncIdle(): Promise<void> {
    while (liveSyncInFlight) {
      await liveSyncInFlight.catch(() => {});
    }
  }

  function syncAllocatorSpectral(
    allocator: DeskMetaAllocatorState | null | undefined,
    spectral: SpectralControlSummary | null
  ): DeskMetaAllocatorState | null | undefined {
    if (!allocator || !spectral) return allocator;
    return { ...allocator, spectralSummary: spectral };
  }

  // Isolated read-only sector benchmark ETFs for passive Week 2 residual telemetry.
  const readOnlyBenchmarkBars: Record<SymbolId, RawCandle[]> = {};
  const researchCandlesCache: Record<SymbolId, Candle[]> = {};
  let lastResearchRefreshBarTs: string | null = null;
  let cachedResearchAnalytics: {
    key: string;
    result: ResearchAnalyticsBundle;
  } | null = null;

  function persistIfReady(state: LiveDeskServerState): void {
    if (state.initialized) {
      persistence.writeLiveState(state);
    }
  }

  function getActiveSymbols(): SymbolId[] {
    return normalizeSymbolList(liveState.activeSymbols);
  }

  async function fetchSymbolBarsWithLiveMark(
    symbol: string,
    limit: number,
    cfg: AlpacaPaperConfig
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
      throw new Error(
        `Alpaca market data error (${response.status}) for ${symbol}: ${text.slice(0, 160)}`
      );
    }
    const payload = await readUpstreamJson<{
      bars?: Array<{ t: string; o: number; h: number; l: number; c: number; v: number }>;
    }>(response, `Alpaca bars (${symbol})`);
    const rawBars = (payload.bars ?? []).slice().reverse();
    const mapped = mapAlpacaRawBars(rawBars, cfg.feed);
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
    cfg: AlpacaPaperConfig
  ): Promise<RawCandle[]> {
    const { completed } = await fetchSymbolBarsWithLiveMark(symbol, limit, cfg);
    return completed;
  }

  async function fetchMultiSymbolBars(
    symbolsToFetch: ReadonlyArray<SymbolId>,
    limitPerSymbol: number,
    cfg: AlpacaPaperConfig
  ): Promise<Record<SymbolId, RawCandle[]>> {
    const out: Record<SymbolId, RawCandle[]> = {};
    if (symbolsToFetch.length === 0 || !cfg.configured) return out;
    const startIso = new Date(Date.now() - 18 * 24 * 60 * 60 * 1000).toISOString();
    const chunkSize = 6;
    for (let i = 0; i < symbolsToFetch.length; i += chunkSize) {
      const chunk = symbolsToFetch.slice(i, i + chunkSize);
      const bucket = new Map<
        string,
        Array<{ t: string; o: number; h: number; l: number; c: number; v: number }>
      >();
      let pageToken: string | null = null;
      let pages = 0;
      do {
        const tokenParam: string = pageToken
          ? `&page_token=${encodeURIComponent(pageToken)}`
          : '';
        const url = `${DATA_BASE_URL}/v2/stocks/bars?symbols=${encodeURIComponent(
          chunk.join(',')
        )}&timeframe=15Min&start=${encodeURIComponent(startIso)}&limit=10000&sort=asc&adjustment=split&feed=${cfg.feed}${tokenParam}`;
        const response: Response = await fetch(url, {
          headers: {
            'APCA-API-KEY-ID': cfg.apiKey,
            'APCA-API-SECRET-KEY': cfg.apiSecret,
          },
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) break;
        const payload = await readUpstreamJson<{
          bars?: Record<
            string,
            Array<{ t: string; o: number; h: number; l: number; c: number; v: number }>
          >;
          next_page_token?: string | null;
        }>(response, 'Alpaca multi-symbol bars');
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
        const mapped = mapAlpacaRawBars(bars, cfg.feed);
        const { completed } = partitionCompletedRawCandles(mapped, nowMs);
        out[sym] =
          completed.length > limitPerSymbol
            ? completed.slice(-limitPerSymbol).map((bar, idx) => ({ ...bar, index: idx }))
            : completed;
      }
    }

    const stillMissing = symbolsToFetch.filter((sym) => !out[sym] || out[sym].length < 60);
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

  function buildPriceMarkedCandles(
    completedBySymbol: Record<SymbolId, Candle[]>,
    inProgressBySymbol: Record<SymbolId, RawCandle>
  ): Record<SymbolId, Candle[]> {
    return applyInProgressMarkToCandles(completedBySymbol, inProgressBySymbol);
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

  async function refreshReadOnlySectorBenchmarks(
    nextCandles: Record<SymbolId, Candle[]>,
    cfg: AlpacaPaperConfig,
    forceRefresh: boolean
  ): Promise<void> {
    const missingFromUniverse = READ_ONLY_SECTOR_ETFS.filter(
      (etf) => !(nextCandles[etf] && nextCandles[etf].length >= 6)
    );
    const toFetch = missingFromUniverse.filter(
      (etf) =>
        forceRefresh || !readOnlyBenchmarkBars[etf] || readOnlyBenchmarkBars[etf].length < 6
    );
    if (toFetch.length === 0) return;

    await mapWithConcurrency(toFetch, 4, async (etf) => {
      try {
        const bars = await fetchSymbolBars(etf, 140, cfg);
        if (bars.length > 0) {
          readOnlyBenchmarkBars[etf] = bars;
        }
      } catch {
        // Strictly non-fatal passive telemetry
      }
    });
  }

  async function refreshResearchUniverseAnalytics(
    activeCandles: Record<SymbolId, Candle[]>,
    cfg: AlpacaPaperConfig,
    barTimestamp: string | null,
    sleeves: Record<StrategyId, PortfolioState> | null,
    forceRefresh = false
  ): Promise<ResearchAnalyticsBundle> {
    const getLatestPanelDay = (map: Record<SymbolId, ReadonlyArray<Candle>>): string | null => {
      let latestDay: string | null = null;
      for (const arr of Object.values(map)) {
        const ts = arr?.[arr.length - 1]?.timestamp;
        const day = ts ? ts.split(' ')[0] : null;
        if (day && (latestDay === null || day > latestDay)) {
          latestDay = day;
        }
      }
      return latestDay;
    };

    const targetLatestDay = getLatestPanelDay(activeCandles);
    const isSymbolStale = (arr: ReadonlyArray<Candle> | undefined, minBars: number): boolean => {
      if (!arr || arr.length < minBars) return true;
      if (!targetLatestDay) return false;
      const day = arr[arr.length - 1]?.timestamp?.split(' ')[0];
      return Boolean(day && day < targetLatestDay);
    };

    const hasMissingOrStaleResearch = RESEARCH_UNIVERSE_IDS.some(
      (sym) =>
        isSymbolStale(researchCandlesCache[sym], 60) &&
        isSymbolStale(activeCandles[sym], 60)
    );
    const needsFetch =
      forceRefresh ||
      hasMissingOrStaleResearch ||
      (barTimestamp !== null && barTimestamp !== lastResearchRefreshBarTs);

    if (needsFetch) {
      for (const [sym, arr] of Object.entries(activeCandles)) {
        if (arr && arr.length > 0) {
          researchCandlesCache[sym] = arr;
        }
      }
      const fetchSyms = RESEARCH_UNIVERSE_IDS.filter((sym) =>
        isSymbolStale(activeCandles[sym], 60)
      );
      if (cfg.configured && fetchSyms.length > 0) {
        const fetchAndCache = async (symsToFetch: SymbolId[]): Promise<void> => {
          if (symsToFetch.length === 0) return;
          const fetchedMulti = await fetchMultiSymbolBars(symsToFetch, 140, cfg);
          let consolidated = fetchedMulti;
          if (cfg.feed === 'iex' && Object.keys(fetchedMulti).length > 0) {
            const overlay = await enrichUniverseWithConsolidatedVolume(fetchedMulti).catch(() => ({
              barsBySymbol: fetchedMulti,
              overlaidSymbols: 0,
            }));
            consolidated = overlay.barsBySymbol ?? fetchedMulti;
          }
          for (const [sym, rawBars] of Object.entries(consolidated)) {
            if (rawBars.length > 0) {
              researchCandlesCache[sym] = enrichMarketIntelligence(rawBars);
            }
          }
        };

        try {
          await fetchAndCache(fetchSyms);
          // If the fetched batch brought in a newer live session (e.g. 12-24 ahead of 12-11),
          // pull all remaining stale symbols (including active non-research tickers like IBIT)
          // in one follow-up pass so cross-sectional panels never split across disjoint days.
          const postFetchLatestDay = getLatestPanelDay(researchCandlesCache);
          if (postFetchLatestDay && targetLatestDay && postFetchLatestDay > targetLatestDay) {
            const allTrackedSyms = Array.from(
              new Set([...RESEARCH_UNIVERSE_IDS, ...Object.keys(activeCandles)])
            );
            const remainingStale = allTrackedSyms.filter((sym) => {
              const arr = researchCandlesCache[sym];
              if (!arr || arr.length < 60) return true;
              const day = arr[arr.length - 1]?.timestamp?.split(' ')[0];
              return Boolean(day && day < postFetchLatestDay);
            });
            if (remainingStale.length > 0) {
              await fetchAndCache(remainingStale);
            }
          }
        } catch {
          // Non-fatal
        }
      } else if (!cfg.configured) {
        for (const sym of fetchSyms) {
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
    // Hash ALL panel symbols (not just the first 6) so lag in SPY or promoted equities invalidates cache.
    const panelSyms = Object.keys(panel).sort();
    const latestTsKey = panelSyms
      .map((s) => {
        const arr = panel[s];
        return `${s}:${arr?.length ?? 0}:${arr?.[arr.length - 1]?.timestamp ?? ''}`;
      })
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

    if (
      !forceRefresh &&
      cachedResearchAnalytics &&
      cachedResearchAnalytics.key === analyticsCacheKey
    ) {
      return cachedResearchAnalytics.result;
    }

    const researchEligibility = evaluateUniverseEligibility(panel);
    const computedSpectral = computeSpectralControlSummary(panel, {
      lookbackBars: 120,
      positions,
      totalEquity,
    });
    const distinctLatestDays = new Set<string>();
    for (const arr of Object.values(panel)) {
      const day = arr?.[arr.length - 1]?.timestamp?.split(' ')[0];
      if (day) distinctLatestDays.add(day);
    }
    const spectralControl =
      computedSpectral ??
      (distinctLatestDays.size > 1 ? liveState.spectralControl ?? null : null);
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

    const result: ResearchAnalyticsBundle = {
      researchEligibility,
      spectralControl,
      informationTheory,
      liveQuant,
    };
    if (computedSpectral !== null || distinctLatestDays.size <= 1) {
      cachedResearchAnalytics = { key: analyticsCacheKey, result };
    }
    return result;
  }

  function hasAnyOpenPositions(
    sleeves: Record<StrategyId, PortfolioState> | null
  ): boolean {
    if (!sleeves) return false;
    return STRATEGY_LIST.some((strat) =>
      Object.values(sleeves[strat.id]?.positions ?? {}).some((pos) => (pos?.quantity ?? 0) > 0)
    );
  }

  function hasAnyOpenEodTelemetry(
    sleeves: Record<StrategyId, PortfolioState> | null
  ): boolean {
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
    const anchor = candlesBySymbol.NVDA?.length ? 'NVDA' : symbols[0] ?? 'SPY';
    const metaAllocator = createInitialMetaAllocator(
      INITIAL_CAPITAL,
      candlesBySymbol,
      sleeves,
      anchor,
      undefined,
      strategyConfigs
    );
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
    let bestSym: SymbolId = symbols.includes('SPY') ? 'SPY' : symbols[0] ?? 'SPY';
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
    while (liveSyncInFlight) {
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
            // Preserve previously cached series if one symbol transiently lags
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
          if (
            item.inProgress &&
            Number.isFinite(item.inProgress.close) &&
            item.inProgress.close > 0
          ) {
            inProgressBySymbol[item.sym] = item.inProgress;
          }
        }
        const loadedSymbols = Object.keys(nextCandles);
        if (loadedSymbols.length === 0) {
          throw new Error(
            'Alpaca returned zero finalized market bars across the active universe.'
          );
        }

        const macroContext = await macroPromise;
        const canonicalSymbol = pickLatestBarSymbol(nextCandles);
        const latestBarTs =
          nextCandles[canonicalSymbol]?.[nextCandles[canonicalSymbol].length - 1]?.timestamp ??
          null;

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
          const omsStatus = await runWithOmsLock(() =>
            syncSleeveDeltasWithAlpaca({
              cfg,
              persistence,
              sleeves,
              adoptedBrokerPositions: liveState.adoptedBrokerPositions ?? [],
              candlesBySymbol: nextCandles,
              strategyConfigs: liveState.strategyConfigs,
              riskLimits: liveState.riskLimits,
              autoRouteNewFills: false,
              syncProtectiveStops: false,
              newlyGeneratedFills: [],
            })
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
            omsStatus,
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
          persistence.writeLiveState(liveState);
          return liveState;
        }

        const prevCandles = liveState.candlesBySymbol;
        const preStepSleevesSnapshot = liveState.sleeves;
        const isNewBar = loadedSymbols.some((sym) => {
          const prevArr = prevCandles[sym];
          if (!prevArr || prevArr.length === 0) return false;
          const prevLast = prevArr[prevArr.length - 1];
          const nextLast = nextCandles[sym]?.[nextCandles[sym].length - 1];
          if (!nextLast) return false;
          if (
            typeof prevLast.barEpochMs === 'number' &&
            Number.isFinite(prevLast.barEpochMs) &&
            typeof nextLast.barEpochMs === 'number' &&
            Number.isFinite(nextLast.barEpochMs)
          ) {
            return nextLast.barEpochMs > prevLast.barEpochMs;
          }
          return nextLast.timestamp > prevLast.timestamp;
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

        await refreshReadOnlySectorBenchmarks(nextCandles, cfg, isNewBar);
        const researchAnalytics = await refreshResearchUniverseAnalytics(
          nextCandles,
          cfg,
          latestBarTs,
          liveState.sleeves,
          isNewBar
        );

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
            researchAnalytics.spectralControl,
            liveState.strategyConfigs
          );
        let nextDecisions = liveState.decisionsByStrategy;
        let nextFlattenDate = liveState.lastFlattenDateEt;

        const preCloseGuardActive =
          liveState.riskLimits.flattenBeforeClose && liveState.riskLimits.enforceMarketHours;
        const inWallClockFlattenWindow =
          etClock.isTradingDay && etClock.mins >= etClock.flattenMins;
        const inWallClockEntryCutoff =
          etClock.isTradingDay && etClock.mins >= etClock.entryCutoffMins;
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
            preFlattenEquities[strat.id] = computePriorMarkedEquity(
              nextSleeves[strat.id],
              flattenMarket
            );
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
            postFlattenEquities[strat.id] = computeTotalEquity(
              flattened[strat.id],
              flattenMarket
            );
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
              strategyConfigs: liveState.strategyConfigs,
            }
          );
          nextFlattenDate = etClock.dateKey;
        } else if (!options?.initializeOnly && (options?.forceStep || isNewBar || hasChanged)) {
          const entriesAllowedByClock = !(preCloseGuardActive && inWallClockEntryCutoff);
          const macroExposureScale =
            liveState.riskLimits.enableMacroRegimeThrottle !== false
              ? macroContext?.exposureScale ?? 1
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
              const cfgStrat = liveState.strategyConfigs[strat.id];
              preExitEquities[strat.id] = computePriorMarkedEquity(pf, exitMarket);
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

                const guards = computeAtrScaledRiskGuards(latestCompleted, cfgStrat);
                const livePnlPct = (liveBar.close - pos.avgEntryPrice) / pos.avgEntryPrice;
                const liveStopPrice = Number(
                  (pos.avgEntryPrice * (1 - guards.stopLossPct)).toFixed(4)
                );
                const validLiveLow =
                  liveBar.low > 0 &&
                  liveBar.low <= liveBar.high &&
                  (liveBar.open <= 0 || liveBar.low <= liveBar.open);
                const liveLowPct = validLiveLow
                  ? (liveBar.low - pos.avgEntryPrice) / pos.avgEntryPrice
                  : livePnlPct;
                const evalSeries = exitMarket[sym] ?? completedSeries;
                const barsHeld = computeBarsHeld(evalSeries, pos);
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
                  cfgStrat.id !== 'mean-reversion' &&
                  nextHighWater > pos.avgEntryPrice &&
                  peakGainPct >= guards.stopLossPct * 0.55 &&
                  drawFromPeakPct >= atrTrailPct * 0.72 &&
                  barsHeld >= 1;
                const hitBreakevenStop =
                  !hitStop &&
                  cfgStrat.id !== 'mean-reversion' &&
                  nextHighWater > pos.avgEntryPrice &&
                  peakGainPct >= guards.stopLossPct * 0.75 &&
                  livePnlPct <= 0.001 &&
                  barsHeld >= 1;
                const hitMrPeakLock =
                  !hitStop &&
                  cfgStrat.id === 'mean-reversion' &&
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
                  reason = `Intrabar ${
                    cfgStrat.useAtrSizingAndStops ? 'ATR-adjusted stop-loss' : 'stop-loss'
                  } triggered at ${(reportedStopPct * 100).toFixed(2)}% (limit -${(
                    guards.stopLossPct * 100
                  ).toFixed(2)}%; live ${liveBar.timestamp} mark).`;
                } else if (hitTarget) {
                  reason = `Intrabar ${
                    cfgStrat.useAtrSizingAndStops ? 'ATR-adjusted target' : 'take-profit target'
                  } reached at +${(livePnlPct * 100).toFixed(2)}% (goal +${(
                    guards.takeProfitPct * 100
                  ).toFixed(2)}%; live ${liveBar.timestamp} mark).`;
                } else if (hitMrPeakLock) {
                  reason = `Intrabar mean-reversion profit protection exited at +${(
                    livePnlPct * 100
                  ).toFixed(2)}% after +${(peakGainPct * 100).toFixed(2)}% peak (live ${
                    liveBar.timestamp
                  } mark).`;
                } else {
                  reason = `Intrabar ${
                    hitBreakevenStop ? 'breakeven step-up' : 'Chandelier trailing stop'
                  } exited at ${(livePnlPct * 100).toFixed(2)}% (pulled back -${(
                    drawFromPeakPct * 100
                  ).toFixed(2)}% from +${(peakGainPct * 100).toFixed(2)}% peak; live ${
                    liveBar.timestamp
                  } mark).`;
                }

                const prevQty = pos.quantity;
                pf = executeOrder(
                  pf,
                  sym,
                  'SELL',
                  exitMarket[sym],
                  exitMarket,
                  cfgStrat,
                  'AI',
                  hitStop ? 0.96 : 0.9,
                  reason,
                  liveState.riskLimits,
                  {
                    benchmarkBarsBySymbol: readOnlyBenchmarkBars,
                    ...(stopFillOverride !== undefined
                      ? { executionPriceOverride: stopFillOverride }
                      : {}),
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
              for (const strat of STRATEGY_LIST) {
                updatedSleeves[strat.id] = markToMarketAndRecord(
                  updatedSleeves[strat.id],
                  exitMarket,
                  canonicalSymbol
                );
                postExitEquities[strat.id] = computeTotalEquity(
                  updatedSleeves[strat.id],
                  exitMarket
                );
              }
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
                canonicalSymbol,
                { strategyConfigs: liveState.strategyConfigs }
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

        const newlyGeneratedFills = options?.initializeOnly
          ? []
          : collectNewlyGeneratedFills(preStepSleevesSnapshot, nextSleeves);

        const omsStatus = await runWithOmsLock(() =>
          syncSleeveDeltasWithAlpaca({
            cfg,
            persistence,
            sleeves: nextSleeves,
            adoptedBrokerPositions: liveState.adoptedBrokerPositions ?? [],
            candlesBySymbol: nextCandles,
            strategyConfigs: liveState.strategyConfigs,
            riskLimits: liveState.riskLimits,
            autoRouteNewFills: Boolean(
              !options?.initializeOnly &&
                liveState.autoExecuteAI &&
                newlyGeneratedFills.length > 0
            ),
            syncProtectiveStops: Boolean(!options?.initializeOnly && (isNewBar || newlyGeneratedFills.length > 0)),
            newlyGeneratedFills,
          })
        );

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
          omsStatus,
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
        persistence.writeLiveState(liveState);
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

  async function ensureLiveStateLoaded(): Promise<void> {
    const cfg = getAlpacaPaperConfig();
    const hasMissingCandles = getActiveSymbols().some(
      (sym) => !(liveState.candlesBySymbol?.[sym]?.length)
    );
    if (cfg.configured && (!liveState.candlesBySymbol || !liveState.sleeves || hasMissingCandles)) {
      await syncAndStepLiveServer({ initializeOnly: true });
    }
    if (liveState.candlesBySymbol && liveState.sleeves) {
      const staleQuant = Boolean(
        liveState.liveQuant &&
          (liveState.liveQuant.liveOutcomeAttribution?.some(
            (b) => b.id === 'leader-aligned' && b.label.startsWith('Confirmed Leaders')
          ) ||
            (liveState.liveQuant.symbols?.SPY &&
              liveState.liveQuant.symbols.SPY.quantScoreDelta !== 0) ||
            (liveState.liveQuant.symbols?.IBIT &&
              liveState.liveQuant.symbols.IBIT.quantScoreDelta !== 0))
      );
      const infoTs = liveState.informationTheory?.asOfTimestamp ?? '';
      const infoTimePart = infoTs.split(' ')[1] ?? '';
      const infoSched = getUsMarketCloseScheduleForTimestamp(infoTs, getCurrentEtClock().year);
      const infoMins =
        infoTimePart.includes(':')
          ? Number(infoTimePart.split(':')[0]) * 60 + Number(infoTimePart.split(':')[1])
          : null;
      const staleInfoTs = Boolean(
        infoMins !== null &&
          Number.isFinite(infoMins) &&
          (infoMins >= infoSched.closeMins || infoMins < 9 * 60 + 30)
      );
      const missingAnalytics =
        !liveState.liveQuant ||
        staleQuant ||
        staleInfoTs ||
        !liveState.spectralControl ||
        liveState.spectralControl.ledoitWolfShadow === undefined ||
        liveState.spectralControl.cfDecomposition === undefined ||
        (liveState.spectralControl.cfDecomposition !== null &&
          liveState.spectralControl.cfDecomposition.coordinateBasis !== 'covariance-centered') ||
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
          metaAllocator: syncAllocatorSpectral(liveState.metaAllocator, analytics.spectralControl),
          decisionsByStrategy: evaluateAllDecisions(
            liveState.sleeves,
            liveState.candlesBySymbol,
            liveState.strategyConfigs,
            analytics.liveQuant?.symbols
          ),
        };
        liveStateVersion += 1;
        persistIfReady(liveState);
      }

      // Prune zero-qty ghost position keys from removed symbols (e.g., PLTR) without touching open holdings
      const currentSleeves = liveState.sleeves;
      if (currentSleeves) {
        const activeSet = new Set(getActiveSymbols());
        const prunedSleeves = { ...currentSleeves };
        let prunedAnyGhost = false;
        for (const strat of STRATEGY_LIST) {
          const pf = prunedSleeves[strat.id];
          if (!pf?.positions) continue;
          let nextPositions: Record<SymbolId, typeof pf.positions[SymbolId]> | null = null;
          for (const [sym, pos] of Object.entries(pf.positions)) {
            if (!activeSet.has(sym) && (pos?.quantity ?? 0) === 0) {
              if (!nextPositions) nextPositions = { ...pf.positions };
              delete nextPositions[sym];
              prunedAnyGhost = true;
            }
          }
          if (nextPositions) {
            prunedSleeves[strat.id] = { ...pf, positions: nextPositions };
          }
        }
        if (prunedAnyGhost) {
          liveState = { ...liveState, sleeves: prunedSleeves };
          liveStateVersion += 1;
          persistIfReady(liveState);
        }
      }
    }
  }

  async function refreshResearchState(force = false): Promise<ResearchAnalyticsBundle> {
    const cfg = getAlpacaPaperConfig();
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
      metaAllocator: syncAllocatorSpectral(liveState.metaAllocator, analytics.spectralControl),
    };
    liveStateVersion += 1;
    persistIfReady(liveState);
    return analytics;
  }

  async function startLive(autoExecuteAI?: boolean): Promise<LiveDeskServerState> {
    if (typeof autoExecuteAI === 'boolean') {
      liveState.autoExecuteAI = autoExecuteAI;
    }
    liveState.active = true;
    liveStateVersion += 1;
    await syncAndStepLiveServer({ forceStep: false });
    return formatLiveStateResponse();
  }

  function pauseLive(): LiveDeskServerState {
    liveState.active = false;
    liveStateVersion += 1;
    persistIfReady(liveState);
    return formatLiveStateResponse();
  }

  async function flattenAllPositions(): Promise<LiveDeskServerState> {
    const cfg = getAlpacaPaperConfig();
    if (cfg.configured && (!liveState.candlesBySymbol || !liveState.sleeves)) {
      await syncAndStepLiveServer({ initializeOnly: true });
    }
    await waitForLiveSyncIdle();
    if (liveState.sleeves && liveState.candlesBySymbol) {
      const etClock = getCurrentEtClock();
      const prevSleeves = liveState.sleeves;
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
      const newlyGeneratedFills = collectNewlyGeneratedFills(prevSleeves, flattened);
      const omsStatus = await runWithOmsLock(() =>
        syncSleeveDeltasWithAlpaca({
          cfg,
          persistence,
          sleeves: flattened,
          adoptedBrokerPositions: liveState.adoptedBrokerPositions ?? [],
          candlesBySymbol: liveState.candlesBySymbol,
          strategyConfigs: liveState.strategyConfigs,
          riskLimits: liveState.riskLimits,
          autoRouteNewFills: newlyGeneratedFills.length > 0 && liveState.autoExecuteAI,
          syncProtectiveStops: true,
          newlyGeneratedFills,
        })
      );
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
        omsStatus,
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
      persistence.writeLiveState(liveState);
    }
    return formatLiveStateResponse();
  }

  async function executeManualOrder(
    strategyId: StrategyId,
    symbol: SymbolId,
    side: 'BUY' | 'SELL'
  ): Promise<LiveDeskServerState> {
    if (!liveState.sleeves || !liveState.candlesBySymbol) {
      await syncAndStepLiveServer({ initializeOnly: true });
    }
    await waitForLiveSyncIdle();
    if (!liveState.sleeves || !liveState.candlesBySymbol) {
      throw new Error('Live market state not initialized yet.');
    }
    const candles = liveState.candlesBySymbol[symbol];
    if (!candles || candles.length === 0) {
      throw new Error(`${symbol} is not loaded in active desk market data yet.`);
    }
    const cfgStrat = liveState.strategyConfigs[strategyId];
    if (side === 'BUY' && cfgStrat.sleeveMode === 'shadow-only') {
      throw new Error(
        `${cfgStrat.name} is parked in shadow-only mode. Switch it to Live Test before placing manual BUY orders.`
      );
    }
    const activeQuantSignal = liveState.liveQuant?.symbols?.[symbol];
    const executed = executeOrder(
      liveState.sleeves[strategyId],
      symbol,
      side,
      candles,
      liveState.candlesBySymbol,
      cfgStrat,
      'MANUAL',
      null,
      `Manual ${side.toLowerCase()} order executed on ${cfgStrat.name} sleeve.`,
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
    persistence.writeLiveState(liveState);
    return formatLiveStateResponse();
  }

  async function addUniverseSymbol(
    symbol: SymbolId
  ): Promise<
    { ok: true; state: LiveDeskServerState } | { ok: false; status: number; error: string }
  > {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return {
        ok: false,
        status: 403,
        error: 'Fail-closed guard: non-paper Alpaca URLs are prohibited.',
      };
    }

    if (cfg.configured && (!liveState.candlesBySymbol || !liveState.sleeves)) {
      await syncAndStepLiveServer({ initializeOnly: true });
    }
    await waitForLiveSyncIdle();

    const nextActive = normalizeSymbolList([...getActiveSymbols(), symbol]);
    if (cfg.configured && liveState.candlesBySymbol && liveState.sleeves) {
      try {
        const rawBars = await fetchSymbolBars(symbol, 140, cfg);
        if (rawBars.length < 30) {
          return {
            ok: false,
            status: 400,
            error: `Alpaca returned fewer than 30 15m bars for ${symbol}; ticker skipped for model stability.`,
          };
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
        persistence.writeLiveState(liveState);
      } catch (err) {
        return {
          ok: false,
          status: 502,
          error: err instanceof Error ? err.message : `Unable to load ${symbol} from Alpaca.`,
        };
      }
    } else {
      liveState = {
        ...liveState,
        activeSymbols: nextActive,
      };
      liveStateVersion += 1;
      persistIfReady(liveState);
    }

    return { ok: true, state: formatLiveStateResponse() };
  }

  async function activateEligibleUniverse(): Promise<LiveDeskServerState> {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      throw new Error('Fail-closed guard: non-paper Alpaca URLs are prohibited.');
    }

    if (cfg.configured && (!liveState.candlesBySymbol || !liveState.sleeves)) {
      await syncAndStepLiveServer({ initializeOnly: true });
    }
    await waitForLiveSyncIdle();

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
      const nextCandles: Record<SymbolId, Candle[]> = { ...liveState.candlesBySymbol };
      let latestKnownDay: string | null = null;
      for (const sym of targetSymbols) {
        const arr = nextCandles[sym] ?? researchCandlesCache[sym];
        const day = arr?.[arr.length - 1]?.timestamp?.split(' ')[0];
        if (day && (latestKnownDay === null || day > latestKnownDay)) {
          latestKnownDay = day;
        }
      }
      const missingOrStaleFetch: SymbolId[] = [];
      for (const sym of targetSymbols) {
        const existing = nextCandles[sym];
        const cached = researchCandlesCache[sym];
        const existingDay = existing?.[existing.length - 1]?.timestamp?.split(' ')[0];
        const cachedDay = cached?.[cached.length - 1]?.timestamp?.split(' ')[0];
        const existingFresh =
          existing && existing.length >= 30 && (!latestKnownDay || !existingDay || existingDay >= latestKnownDay);
        const cachedFresh =
          cached && cached.length >= 30 && (!latestKnownDay || !cachedDay || cachedDay >= latestKnownDay);
        if (existingFresh) continue;
        if (cachedFresh) {
          nextCandles[sym] = cached;
        } else {
          missingOrStaleFetch.push(sym);
        }
      }

      if (missingOrStaleFetch.length > 0) {
        if (cfg.configured) {
          const fetchedMulti = await fetchMultiSymbolBars(missingOrStaleFetch, 140, cfg);
          let consolidated = fetchedMulti;
          if (cfg.feed === 'iex' && Object.keys(fetchedMulti).length > 0) {
            const overlay = await enrichUniverseWithConsolidatedVolume(fetchedMulti).catch(() => ({
              barsBySymbol: fetchedMulti,
              overlaidSymbols: 0,
            }));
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
          for (const sym of missingOrStaleFetch) {
            if (!nextCandles[sym] || nextCandles[sym].length < 30) {
              const enriched = enrichMarketIntelligence(generateRawSeries(sym, 160).rawCandles);
              nextCandles[sym] = enriched;
              researchCandlesCache[sym] = enriched;
            }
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

      const promotedAnchor = pickLatestBarSymbol(nextCandles);
      const promotedBarTs =
        nextCandles[promotedAnchor]?.[nextCandles[promotedAnchor].length - 1]?.timestamp ??
        liveState.lastNewBarTimestamp;

      const analytics = await refreshResearchUniverseAnalytics(
        nextCandles,
        cfg,
        promotedBarTs,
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
        lastNewBarTimestamp: promotedBarTs,
        decisionsByStrategy: evaluateAllDecisions(
          nextSleeves,
          nextCandles,
          liveState.strategyConfigs,
          analytics.liveQuant?.symbols
        ),
      };
      liveStateVersion += 1;
      persistence.writeLiveState(liveState);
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
      persistIfReady(liveState);
    }

    return formatLiveStateResponse();
  }

  function removeUniverseSymbol(
    symbol: SymbolId
  ):
    | { ok: true; state: LiveDeskServerState }
    | { ok: false; status: number; error: string } {
    if (symbol === 'SPY') {
      return {
        ok: false,
        status: 400,
        error:
          'SPY cannot be removed because it anchors market beta, correlation, and residual spreads.',
      };
    }
    if (liveState.sleeves) {
      const hasOpen = STRATEGY_LIST.some(
        (strat) => (liveState.sleeves?.[strat.id]?.positions?.[symbol]?.quantity ?? 0) > 0
      );
      if (hasOpen) {
        return {
          ok: false,
          status: 409,
          error: `Cannot remove ${symbol} while a strategy sleeve holds an open position. Close it first.`,
        };
      }
    }

    const nextActive = normalizeSymbolList(getActiveSymbols().filter((s) => s !== symbol));
    const nextCandles = liveState.candlesBySymbol ? { ...liveState.candlesBySymbol } : null;
    if (nextCandles) {
      delete nextCandles[symbol];
    }
    if (!RESEARCH_UNIVERSE_IDS.includes(symbol)) {
      delete researchCandlesCache[symbol];
      cachedResearchAnalytics = null;
    }
    let nextSleeves = liveState.sleeves;
    if (nextSleeves) {
      const cleanedSleeves = { ...nextSleeves };
      for (const strat of STRATEGY_LIST) {
        const pf = cleanedSleeves[strat.id];
        if (pf?.positions?.[symbol] && (pf.positions[symbol].quantity ?? 0) === 0) {
          const nextPositions = { ...pf.positions };
          delete nextPositions[symbol];
          cleanedSleeves[strat.id] = { ...pf, positions: nextPositions };
        }
      }
      nextSleeves = cleanedSleeves;
    }

    liveState = {
      ...liveState,
      activeSymbols: nextActive,
      candlesBySymbol: nextCandles,
      sleeves: nextSleeves,
      decisionsByStrategy:
        nextSleeves && nextCandles
          ? evaluateAllDecisions(
              nextSleeves,
              nextCandles,
              liveState.strategyConfigs,
              liveState.liveQuant?.symbols
            )
          : liveState.decisionsByStrategy,
    };
    liveStateVersion += 1;
    persistIfReady(liveState);
    return { ok: true, state: formatLiveStateResponse() };
  }

  function updateConfig(patch: {
    autoExecuteAI?: boolean;
    riskLimits?: Partial<RiskLimits>;
    strategyConfigs?: Partial<Record<StrategyId, Partial<StrategyConfig>>>;
    resetWeightsStrategyId?: StrategyId;
  }): LiveDeskServerState {
    if (typeof patch.autoExecuteAI === 'boolean') {
      liveState.autoExecuteAI = patch.autoExecuteAI;
    }
    if (patch.riskLimits && typeof patch.riskLimits === 'object') {
      liveState.riskLimits = {
        ...liveState.riskLimits,
        ...patch.riskLimits,
        executionMode: 'PAPER_ONLY',
        allowShortSelling: false,
        allowMargin: false,
      };
    }
    if (patch.strategyConfigs && typeof patch.strategyConfigs === 'object') {
      const updated = { ...liveState.strategyConfigs };
      for (const strat of STRATEGY_LIST) {
        const subPatch = patch.strategyConfigs[strat.id];
        if (subPatch && typeof subPatch === 'object') {
          updated[strat.id] = {
            ...updated[strat.id],
            ...subPatch,
            id: strat.id,
            version: STRATEGIES[strat.id].version,
          };
        }
      }
      liveState.strategyConfigs = updated;
      if (liveState.metaAllocator) {
        const bucket =
          liveState.metaAllocator.regimeWeights[liveState.metaAllocator.activeRegime];
        liveState.metaAllocator = {
          ...liveState.metaAllocator,
          currentWeights: computeParityWeights(bucket, liveState.sleeves, updated),
        };
      }
    }
    if (
      patch.resetWeightsStrategyId &&
      STRATEGIES[patch.resetWeightsStrategyId] &&
      liveState.sleeves
    ) {
      const sid = patch.resetWeightsStrategyId;
      const base = createInitialPortfolio(
        sid,
        INITIAL_CAPITAL,
        liveState.candlesBySymbol ?? ({} as Record<SymbolId, Candle[]>)
      );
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
    persistIfReady(liveState);
    return formatLiveStateResponse();
  }

  async function reconcileBrokerOms(
    syncProtectiveStops = true
  ): Promise<OmsReconciliationSnapshot> {
    return runWithOmsLock(async () => {
      const cfg = getAlpacaPaperConfig();
      const snapshot = await syncSleeveDeltasWithAlpaca({
        cfg,
        persistence,
        sleeves: liveState.sleeves,
        adoptedBrokerPositions: liveState.adoptedBrokerPositions ?? [],
        candlesBySymbol: liveState.candlesBySymbol,
        strategyConfigs: liveState.strategyConfigs,
        riskLimits: liveState.riskLimits,
        autoRouteNewFills: false,
        syncProtectiveStops,
        newlyGeneratedFills: [],
      });
      liveState = {
        ...liveState,
        omsStatus: snapshot,
      };
      liveStateVersion += 1;
      persistIfReady(liveState);
      return snapshot;
    });
  }

  async function adoptOrphanPositions(options?: {
    placeGtcStops?: boolean;
    catastropheStopPct?: number;
  }) {
    return runWithOmsLock(async () => {
      const cfg = getAlpacaPaperConfig();
      const result = await adoptOrphanBrokerPositions({
        cfg,
        persistence,
        sleeves: liveState.sleeves,
        existingAdopted: liveState.adoptedBrokerPositions ?? [],
        candlesBySymbol: liveState.candlesBySymbol,
        strategyConfigs: liveState.strategyConfigs,
        riskLimits: liveState.riskLimits,
        placeGtcStops: options?.placeGtcStops !== false,
        catastropheStopPct: options?.catastropheStopPct ?? 0.015,
      });
      liveState = {
        ...liveState,
        adoptedBrokerPositions: result.adoptedPositions,
        omsStatus: result.omsStatus,
      };
      liveStateVersion += 1;
      persistIfReady(liveState);
      return result;
    });
  }

  function formatLiveStateResponse(): LiveDeskServerState {
    const etClock = getCurrentEtClock();
    let alert = liveState.heartbeatAlert;
    if (liveState.active && liveState.lastPollAtIso && !alert) {
      const ageMs = Date.now() - Date.parse(liveState.lastPollAtIso);
      if (Number.isFinite(ageMs) && ageMs > 90_000) {
        alert = `Missed heartbeat warning: last live Alpaca sync was ${Math.round(
          ageMs / 1000
        )}s ago.`;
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

  function formatUnchangedResponse(): Record<string, unknown> {
    const etClock = getCurrentEtClock();
    let alert = liveState.heartbeatAlert;
    if (liveState.active && liveState.lastPollAtIso && !alert) {
      const ageMs = Date.now() - Date.parse(liveState.lastPollAtIso);
      if (Number.isFinite(ageMs) && ageMs > 90_000) {
        alert = `Missed heartbeat warning: last live Alpaca sync was ${Math.round(
          ageMs / 1000
        )}s ago.`;
      }
    }
    return {
      unchanged: true,
      stateVersion: liveStateVersion,
      active: liveState.active,
      autoExecuteAI: liveState.autoExecuteAI,
      lastPollAtIso: liveState.lastPollAtIso,
      lastNewBarTimestamp: liveState.lastNewBarTimestamp,
      lastFlattenDateEt: liveState.lastFlattenDateEt,
      serverTimeEt: etClock.formatted,
      heartbeatAlert: alert,
      omsStatus: liveState.omsStatus ?? null,
    };
  }

  function tickScheduler(): void {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.configured) return;
    const etClock = getCurrentEtClock();
    const inFlattenWindow = etClock.isTradingDay && etClock.mins >= etClock.flattenMins;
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
      return;
    }

    // Paused-safe market-hours GTC stop watchdog: never opens new trades,
    // only verifies & repairs missing protective stops (e.g., MCD after open) every 5m.
    const inRegularMarketHours =
      etClock.isTradingDay && etClock.mins >= 9 * 60 + 30 && etClock.mins < etClock.closeMins;
    const adoptedCount = liveState.adoptedBrokerPositions?.length ?? 0;
    const hasTrackedPositions = adoptedCount > 0 || hasAnyOpenPositions(liveState.sleeves);
    const nowMs = Date.now();
    if (
      inRegularMarketHours &&
      hasTrackedPositions &&
      !stopWatchdogInFlight &&
      nowMs - lastStopWatchdogAtMs >= 300_000
    ) {
      lastStopWatchdogAtMs = nowMs;
      stopWatchdogInFlight = true;
      void reconcileBrokerOms(true)
        .catch((err) => {
          console.error('Background stop watchdog error:', err);
        })
        .finally(() => {
          stopWatchdogInFlight = false;
        });
    }
  }

  function startScheduler(): void {
    if (schedulerTimer) return;
    setTimeout(() => {
      tickScheduler();
    }, 500).unref();
    schedulerTimer = setInterval(() => {
      tickScheduler();
    }, 30000);
    schedulerTimer.unref();
  }

  function stop(): void {
    if (schedulerTimer) {
      clearInterval(schedulerTimer);
      schedulerTimer = null;
    }
    persistIfReady(liveState);
  }

  return {
    getState: () => liveState,
    getVersion: () => liveStateVersion,
    getActiveSymbols,
    fetchSymbolBarsWithLiveMark,
    fetchSymbolBars,
    fetchMultiSymbolBars,
    ensureLiveStateLoaded,
    refreshResearchState,
    syncAndStepLiveServer,
    startLive,
    pauseLive,
    flattenAllPositions,
    executeManualOrder,
    addUniverseSymbol,
    activateEligibleUniverse,
    removeUniverseSymbol,
    updateConfig,
    setMacroContext: (macro) => {
      liveState.macroContext = macro;
    },
    reconcileBrokerOms,
    adoptOrphanPositions,
    formatLiveStateResponse,
    formatUnchangedResponse,
    startScheduler,
    stop,
  };
}
