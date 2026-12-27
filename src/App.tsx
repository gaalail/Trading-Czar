import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  FileSpreadsheet,
  FlaskConical,
  HelpCircle,
  Menu,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Shield,
  Sliders,
  StepForward,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { MotionConfig } from 'framer-motion';
import { BacktestMatrixView } from './components/BacktestMatrixView';
import { CommandBootSequence } from './components/CommandBootSequence';
import { DiscoveryRadarPanel } from './components/DiscoveryRadarPanel';
import { EquityChart } from './components/EquityChart';
import { ExperimentRegistryView } from './components/ExperimentRegistryView';
import { PriceChart } from './components/PriceChart';
import { SpectralConstellation3D } from './components/SpectralConstellation3D';
import { TelemetryCoreRing } from './components/TelemetryCoreRing';
import {
  isHudSoundEnabled,
  playHudClick,
  setHudSoundEnabled,
} from './lib/hudAudio';
import {
  RiskGovernanceView,
  type AlpacaBridgeStatus,
  type LiveServerMeta,
} from './components/RiskGovernanceView';
import { ShadowCsvAnalyzer } from './components/ShadowCsvAnalyzer';
import { StrategyConfigView } from './components/StrategyConfigView';
import { TradeLedgerView } from './components/TradeLedgerView';
import { AnimatedNumber } from './components/ui/AnimatedNumber';
import { BorderBeam } from './components/ui/BorderBeam';
import { Button } from './components/ui/Button';
import { SegmentedControl } from './components/ui/SegmentedControl';
import { Surface, SurfaceHeader, SurfaceTitle } from './components/ui/Surface';
import { Switch } from './components/ui/Switch';
import { parseJsonResponse } from './lib/safeJson';
import {
  appendRawCandle,
  CORE_SYMBOL_IDS,
  generateRawSeries,
  normalizeUsTicker,
  RESEARCH_EQUITY_IDS,
  RESEARCH_UNIVERSE_IDS,
  resolveSymbolProfile,
} from './engine/data/marketData';
import { computeMarketBreadth } from './engine/intelligence/breadth';
import {
  buildSimulatedDiscoveredBars,
  buildSimulatedDiscoverySnapshots,
  rankDiscoveryMovers,
  type ExternalMoverSnapshot,
  type RankedDiscoveryMover,
} from './engine/intelligence/discovery';
import {
  computeAllocatorStats,
  computeParityWeights,
  createInitialMetaAllocator,
} from './engine/intelligence/allocator';
import { enrichMarketIntelligence, stripCandleToRaw } from './engine/intelligence/indicators';
import { computeInformationTheoryDiagnostics } from './engine/intelligence/informationTheory';
import { computeCrossSectionalQuantSignals } from './engine/intelligence/quantSignals';
import { rankMarketOpportunities } from './engine/intelligence/scanner';
import { computeSpectralControlSummary } from './engine/intelligence/spectral';
import { evaluateUniverseEligibility } from './engine/intelligence/universe';
import {
  computeBarsHeld,
  computePortfolioStats,
  computeTotalEquity,
  createInitialPortfolio,
  executeOrder,
  flattenPortfolioPositions,
  markToMarketAndRecord,
  runDiscoveredSymbolWalkForward,
  stepDeskSleeves,
} from './engine/portfolio';
import { DEFAULT_RISK_LIMITS } from './engine/risk';
import {
  evaluateModel,
  getDefaultMetaWeightsForStrategy,
  getDefaultWeightsForStrategy,
  STRATEGIES,
  STRATEGY_LIST,
} from './engine/strategies';
import type { WfoShadowDataset } from './engine/intelligence/shadowCsvAnalyzer';
import type {
  BacktestRow,
  Candle,
  DeskMetaAllocatorState,
  ExperimentRecord,
  InformationTheoryDiagnostics,
  LiveDeskServerState,
  LiveQuantControlSummary,
  MacroRegimeContext,
  ModelDecision,
  PortfolioBacktestSummary,
  PortfolioState,
  RawCandle,
  RiskLimits,
  SpectralControlSummary,
  StrategyConfig,
  StrategyId,
  SymbolId,
  UniverseEligibilitySummary,
} from './engine/types';

type NavTab = 'desk' | 'strategy' | 'ledger' | 'risk' | 'backtest' | 'shadow' | 'experiments';

interface MarketWorkspace {
  candlesBySymbol: Record<SymbolId, Candle[]>;
  seedsBySymbol: Record<SymbolId, number>;
  sleeves: Record<StrategyId, PortfolioState>;
  decisionsByStrategy: Record<StrategyId, Record<SymbolId, ModelDecision>>;
  metaAllocator: DeskMetaAllocatorState;
}

const INITIAL_CAPITAL = 100000;
const EXPERIMENTS_STORAGE_KEY = 'trading-czar-experiments-v1';
const WORKSPACE_STORAGE_KEY = 'trading-czar-workspace-v1';

interface StoredClientSession {
  version: number;
  savedAtIso: string;
  activeSymbol?: SymbolId;
  activeStrategyId?: StrategyId;
  autoExecuteAI?: boolean;
  feedMode?: 'simulated' | 'alpaca';
  strategyConfigs?: Record<StrategyId, StrategyConfig>;
  riskLimits?: RiskLimits;
  seedsBySymbol?: Record<SymbolId, number>;
  candlesBySymbol?: Record<SymbolId, RawCandle[]>;
  sleeves?: Record<StrategyId, PortfolioState>;
  metaAllocator?: DeskMetaAllocatorState;
}

function loadStoredExperiments(): ExperimentRecord[] {
  try {
    const raw = window.localStorage.getItem(EXPERIMENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function hydrateClientSession(): {
  strategyConfigs: Record<StrategyId, StrategyConfig>;
  riskLimits: RiskLimits;
  workspace: MarketWorkspace;
  activeSymbol: SymbolId;
  activeStrategyId: StrategyId;
  autoExecuteAI: boolean;
  feedMode: 'simulated' | 'alpaca';
} {
  const defaultConfigs = { ...STRATEGIES };
  const defaultLimits = { ...DEFAULT_RISK_LIMITS };

  try {
    const raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredClientSession;
      if (parsed && parsed.candlesBySymbol && parsed.sleeves) {
        const strategyConfigs = { ...defaultConfigs };
        if (parsed.strategyConfigs) {
          for (const strat of STRATEGY_LIST) {
            const savedCfg = parsed.strategyConfigs[strat.id];
            if (savedCfg) {
              const upgradingVersion = savedCfg.version !== STRATEGIES[strat.id].version;
              strategyConfigs[strat.id] = {
                ...strategyConfigs[strat.id],
                ...savedCfg,
                ...(upgradingVersion
                  ? {
                      confidenceThreshold: STRATEGIES[strat.id].confidenceThreshold,
                      metaThreshold: STRATEGIES[strat.id].metaThreshold,
                      stopLossPct: STRATEGIES[strat.id].stopLossPct,
                      takeProfitPct: STRATEGIES[strat.id].takeProfitPct,
                      useCzarFactor: STRATEGIES[strat.id].useCzarFactor,
                      useLiveQuantSignals: STRATEGIES[strat.id].useLiveQuantSignals,
                      czarIntegrationMode: STRATEGIES[strat.id].czarIntegrationMode,
                      summary: STRATEGIES[strat.id].summary,
                    }
                  : {}),
                useLiveQuantSignals: upgradingVersion
                  ? STRATEGIES[strat.id].useLiveQuantSignals
                  : (savedCfg.useLiveQuantSignals ?? STRATEGIES[strat.id].useLiveQuantSignals),
                version: STRATEGIES[strat.id].version,
              };
            }
          }
        }

        const riskLimits: RiskLimits = {
          ...defaultLimits,
          ...(parsed.riskLimits ?? {}),
          executionMode: 'PAPER_ONLY',
          allowShortSelling: false,
          allowMargin: false,
        };

        const candlesBySymbol = {} as Record<SymbolId, Candle[]>;
        for (const [sym, bars] of Object.entries(parsed.candlesBySymbol)) {
          if (Array.isArray(bars) && bars.length > 0) {
            candlesBySymbol[sym] = enrichMarketIntelligence(bars);
          }
        }

        const symbolKeys = Object.keys(candlesBySymbol);
        const allSleevesPresent = STRATEGY_LIST.every((s) => Boolean(parsed.sleeves?.[s.id]));
        if (symbolKeys.length > 0 && allSleevesPresent) {
          const sleeves = {} as Record<StrategyId, PortfolioState>;
          const decisionsByStrategy = {} as Record<StrategyId, Record<SymbolId, ModelDecision>>;

          for (const strat of STRATEGY_LIST) {
            const savedPf = parsed.sleeves![strat.id];
            const savedVersion = parsed.strategyConfigs?.[strat.id]?.version;
            const upgradingVersion = savedVersion !== STRATEGIES[strat.id].version;
            sleeves[strat.id] = {
              ...savedPf,
              emaWinRate: savedPf.emaWinRate ?? 0.5,
              emaAvgWinPct: savedPf.emaAvgWinPct ?? STRATEGIES[strat.id].takeProfitPct,
              emaAvgLossPct: savedPf.emaAvgLossPct ?? STRATEGIES[strat.id].stopLossPct,
              resolvedOutcomeCount: savedPf.resolvedOutcomeCount ?? 0,
              cooldownUntilIndexBySymbol: savedPf.cooldownUntilIndexBySymbol ?? {},
              cooldownTriggeredAtTimestampBySymbol:
                savedPf.cooldownTriggeredAtTimestampBySymbol ?? {},
              trades: Array.isArray(savedPf.trades) ? savedPf.trades : [],
              attributionLog: Array.isArray(savedPf.attributionLog) ? savedPf.attributionLog : [],
              equityCurve: Array.isArray(savedPf.equityCurve) ? savedPf.equityCurve : [],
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
            decisionsByStrategy[strat.id] = {} as Record<SymbolId, ModelDecision>;
            const eq = computeTotalEquity(sleeves[strat.id], candlesBySymbol);
            for (const symbol of symbolKeys) {
              const candles = candlesBySymbol[symbol];
              const pos = sleeves[strat.id].positions?.[symbol];
              const qty = pos?.quantity ?? 0;
              decisionsByStrategy[strat.id][symbol] = evaluateModel(
                symbol,
                candles,
                strategyConfigs[strat.id],
                sleeves[strat.id].weights,
                qty > 0,
                pos?.unrealizedPnlPct ?? 0,
                computeMarketBreadth(candlesBySymbol, symbol),
                {
                  metaWeights: sleeves[strat.id].metaWeights,
                  barsHeld: pos ? computeBarsHeld(candles, pos) : 0,
                  highWaterPrice: pos?.highWaterPrice ?? pos?.avgEntryPrice ?? 0,
                  avgEntryPrice: pos?.avgEntryPrice ?? 0,
                  cusumLocked: sleeves[strat.id].cusumLocked,
                  flattenBeforeClose: riskLimits.flattenBeforeClose,
                  enforceMarketHours: riskLimits.enforceMarketHours,
                  assumedEquity: eq,
                }
              );
            }
          }

          const anchorSymbol =
            parsed.activeSymbol && candlesBySymbol[parsed.activeSymbol]
              ? parsed.activeSymbol
              : candlesBySymbol.NVDA
                ? 'NVDA'
                : symbolKeys[0];

          const seedsBySymbol = { ...(parsed.seedsBySymbol ?? {}) };
          for (const sym of symbolKeys) {
            if (typeof seedsBySymbol[sym] !== 'number') {
              seedsBySymbol[sym] = 101;
            }
          }

          return {
            strategyConfigs,
            riskLimits,
            workspace: {
              candlesBySymbol,
              seedsBySymbol,
              sleeves,
              decisionsByStrategy,
              metaAllocator:
                parsed.metaAllocator ??
                createInitialMetaAllocator(
                  INITIAL_CAPITAL,
                  candlesBySymbol,
                  sleeves,
                  anchorSymbol,
                  undefined,
                  strategyConfigs
                ),
            },
            activeSymbol: anchorSymbol,
            activeStrategyId:
              parsed.activeStrategyId && STRATEGIES[parsed.activeStrategyId]
                ? parsed.activeStrategyId
                : 'neural-perceptron',
            autoExecuteAI: parsed.autoExecuteAI ?? true,
            feedMode: parsed.feedMode === 'alpaca' ? 'alpaca' : 'simulated',
          };
        }
      }
    }
  } catch {
    // Fall back safely to default simulated workspace if localStorage is corrupt or unavailable
  }

  return {
    strategyConfigs: defaultConfigs,
    riskLimits: defaultLimits,
    workspace: createWorkspace(defaultConfigs, defaultLimits, 18, 101),
    activeSymbol: 'NVDA',
    activeStrategyId: 'neural-perceptron',
    autoExecuteAI: true,
    feedMode: 'simulated',
  };
}

function persistClientSessionToStorage(session: {
  workspace: MarketWorkspace;
  strategyConfigs: Record<StrategyId, StrategyConfig>;
  riskLimits: RiskLimits;
  activeSymbol: SymbolId;
  activeStrategyId: StrategyId;
  autoExecuteAI: boolean;
  feedMode: 'simulated' | 'alpaca';
}): void {
  const buildPayload = (maxBarsPerSymbol: number, maxEquityCurve: number): string => {
    const compactCandles: Record<SymbolId, RawCandle[]> = {};
    for (const [sym, bars] of Object.entries(session.workspace.candlesBySymbol)) {
      if (!Array.isArray(bars)) continue;
      compactCandles[sym] = bars.slice(-maxBarsPerSymbol).map((b) => stripCandleToRaw(b));
    }
    const compactSleeves = {} as Record<StrategyId, PortfolioState>;
    for (const strat of STRATEGY_LIST) {
      const pf = session.workspace.sleeves[strat.id];
      compactSleeves[strat.id] = {
        ...pf,
        equityCurve:
          pf.equityCurve.length > maxEquityCurve
            ? pf.equityCurve.slice(-maxEquityCurve)
            : pf.equityCurve,
      };
    }
    const payload: StoredClientSession = {
      version: 1,
      savedAtIso: new Date().toISOString(),
      activeSymbol: session.activeSymbol,
      activeStrategyId: session.activeStrategyId,
      autoExecuteAI: session.autoExecuteAI,
      feedMode: session.feedMode,
      strategyConfigs: session.strategyConfigs,
      riskLimits: session.riskLimits,
      seedsBySymbol: session.workspace.seedsBySymbol,
      candlesBySymbol: compactCandles,
      sleeves: compactSleeves,
      metaAllocator: session.workspace.metaAllocator,
    };
    return JSON.stringify(payload);
  };

  try {
    window.localStorage.setItem(WORKSPACE_STORAGE_KEY, buildPayload(140, 240));
  } catch {
    try {
      window.localStorage.setItem(WORKSPACE_STORAGE_KEY, buildPayload(64, 90));
    } catch {
      // Ignore storage quota errors in restricted browser frames
    }
  }
}

function createWorkspace(
  strategyConfigs: Record<StrategyId, StrategyConfig>,
  limits: RiskLimits,
  warmupSteps = 18,
  seedSalt = 101,
  symbols: SymbolId[] = CORE_SYMBOL_IDS
): MarketWorkspace {
  const activeSymbols = symbols.length > 0 ? symbols : CORE_SYMBOL_IDS;
  const candlesBySymbol = {} as Record<SymbolId, Candle[]>;
  const seedsBySymbol = {} as Record<SymbolId, number>;

  for (const symbol of activeSymbols) {
    const { rawCandles, nextSeed } = generateRawSeries(symbol, 64, seedSalt);
    candlesBySymbol[symbol] = enrichMarketIntelligence(rawCandles);
    seedsBySymbol[symbol] = nextSeed;
  }

  const sleeves = {} as Record<StrategyId, PortfolioState>;
  const decisionsByStrategy = {} as Record<StrategyId, Record<SymbolId, ModelDecision>>;

  for (const strat of STRATEGY_LIST) {
    sleeves[strat.id] = createInitialPortfolio(strat.id, INITIAL_CAPITAL, candlesBySymbol);
    decisionsByStrategy[strat.id] = {} as Record<SymbolId, ModelDecision>;
  }

  const anchorSymbol = candlesBySymbol.NVDA ? 'NVDA' : activeSymbols[0];
  let metaAllocator = createInitialMetaAllocator(
    INITIAL_CAPITAL,
    candlesBySymbol,
    sleeves,
    anchorSymbol,
    undefined,
    strategyConfigs
  );

  for (let step = 0; step < warmupSteps; step++) {
    for (const symbol of activeSymbols) {
      const next = appendRawCandle(
        symbol,
        candlesBySymbol[symbol],
        seedsBySymbol[symbol]
      );
      candlesBySymbol[symbol] = enrichMarketIntelligence(next.rawCandles);
      seedsBySymbol[symbol] = next.nextSeed;
    }

    const deskStep = stepDeskSleeves(sleeves, candlesBySymbol, strategyConfigs, true, limits, {
      entriesEnabled: true,
      activeSymbol: anchorSymbol,
      metaAllocator,
    });
    for (const strat of STRATEGY_LIST) {
      sleeves[strat.id] = deskStep.sleeves[strat.id];
      decisionsByStrategy[strat.id] = deskStep.decisionsByStrategy[strat.id];
    }
    metaAllocator = deskStep.metaAllocator;
  }

  if (warmupSteps === 0) {
    for (const strat of STRATEGY_LIST) {
      const cfg = strategyConfigs[strat.id];
      for (const symbol of activeSymbols) {
        const breadthSnapshot = computeMarketBreadth(candlesBySymbol, symbol);
        decisionsByStrategy[strat.id][symbol] = evaluateModel(
          symbol,
          candlesBySymbol[symbol],
          cfg,
          sleeves[strat.id].weights,
          false,
          0,
          breadthSnapshot,
          {
            metaWeights: sleeves[strat.id].metaWeights,
            cusumLocked: sleeves[strat.id].cusumLocked,
            flattenBeforeClose: limits.flattenBeforeClose,
            enforceMarketHours: limits.enforceMarketHours,
            assumedEquity: INITIAL_CAPITAL,
          }
        );
      }
    }
  }

  return {
    candlesBySymbol,
    seedsBySymbol,
    sleeves,
    decisionsByStrategy,
    metaAllocator,
  };
}

export function App() {
  const initialSessionRef = useRef<ReturnType<typeof hydrateClientSession> | null>(null);
  if (!initialSessionRef.current) {
    initialSessionRef.current = hydrateClientSession();
  }
  const initialSession = initialSessionRef.current;

  const [darkMode, setDarkMode] = useState(true);
  const [hudSoundOn, setHudSoundOn] = useState<boolean>(() => isHudSoundEnabled());
  const [bootReplayToken, setBootReplayToken] = useState<number>(0);
  const [activeTab, setActiveTab] = useState<NavTab>('desk');
  const [activeSymbol, setActiveSymbol] = useState<SymbolId>(initialSession.activeSymbol);
  const [activeStrategyId, setActiveStrategyId] = useState<StrategyId>(
    initialSession.activeStrategyId
  );
  const [strategyConfigs, setStrategyConfigs] = useState<Record<StrategyId, StrategyConfig>>(
    () => initialSession.strategyConfigs
  );
  const [riskLimits, setRiskLimits] = useState<RiskLimits>(() => initialSession.riskLimits);
  const [workspace, setWorkspace] = useState<MarketWorkspace>(() => initialSession.workspace);
  const [experiments, setExperiments] = useState<ExperimentRecord[]>(() => loadStoredExperiments());
  const [isRunning, setIsRunning] = useState(false);
  const [speedMs, setSpeedMs] = useState<number>(900);
  const [autoExecuteAI, setAutoExecuteAI] = useState(initialSession.autoExecuteAI);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [uploadedShadowDataset, setUploadedShadowDataset] = useState<WfoShadowDataset | null>(null);
  const [resetSalt, setResetSalt] = useState(101);
  const [alpacaStatus, setAlpacaStatus] = useState<AlpacaBridgeStatus>({
    configured: false,
    paperOnlyLocked: true,
    feed: 'iex',
  });
  const [openMetricHelp, setOpenMetricHelp] = useState<
    'return' | 'risk' | 'accuracy' | null
  >(null);
  const [feedMode, setFeedMode] = useState<'simulated' | 'alpaca'>(initialSession.feedMode);
  const [alpacaSyncing, setAlpacaSyncing] = useState(false);
  const [alpacaFeedError, setAlpacaFeedError] = useState<string | null>(null);
  const [liveServerMeta, setLiveServerMeta] = useState<LiveServerMeta>({
    active: false,
    lastPollAtIso: null,
    lastFlattenDateEt: null,
    serverTimeEt: null,
    heartbeatAlert: null,
    omsStatus: null,
  });
  const [reconcilingOms, setReconcilingOms] = useState(false);
  const liveStateVersionRef = useRef<number | null>(null);
  const liveRequestsInFlightRef = useRef(0);
  const [macroContext, setMacroContext] = useState<MacroRegimeContext | null>(null);
  const [liveResearchState, setLiveResearchState] = useState<{
    researchEligibility: UniverseEligibilitySummary | null;
    spectralControl: SpectralControlSummary | null;
    informationTheory: InformationTheoryDiagnostics | null;
    liveQuant: LiveQuantControlSummary | null;
  }>({
    researchEligibility: null,
    spectralControl: null,
    informationTheory: null,
    liveQuant: null,
  });
  const [volumeFeedMode, setVolumeFeedMode] =
    useState<LiveDeskServerState['volumeFeedMode']>('alpaca-iex');
  const [discoveryMovers, setDiscoveryMovers] = useState<RankedDiscoveryMover[]>(() =>
    rankDiscoveryMovers(buildSimulatedDiscoverySnapshots(101, CORE_SYMBOL_IDS))
  );
  const [discoverySourceSummary, setDiscoverySourceSummary] = useState(
    'Simulated Liquid Watchpool (External US Equities & ETFs)'
  );
  const [discoveryFetchedAt, setDiscoveryFetchedAt] = useState<string | null>(null);
  const [discoveryLoading, setDiscoveryLoading] = useState(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [inspectedTicker, setInspectedTicker] = useState<{
    symbol: string;
    sourceLabel: string;
    candles: Candle[];
  } | null>(null);
  const [inspectingLoading, setInspectingLoading] = useState(false);
  const [tickerInput, setTickerInput] = useState('');
  const [watchlistQuery, setWatchlistQuery] = useState('');
  const [promotingSymbol, setPromotingSymbol] = useState<string | null>(null);
  const [activatingEligible, setActivatingEligible] = useState(false);
  const [universeNotice, setUniverseNotice] = useState<string | null>(null);
  const [scannerFilter, setScannerFilter] = useState<'all' | 'actionable'>('all');

  const universeSymbols = useMemo(
    () => Object.keys(workspace.candlesBySymbol),
    [workspace.candlesBySymbol]
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const scanMarketMovers = useCallback(
    async (
      modeOverride?: 'simulated' | 'alpaca',
      alpacaConfiguredOverride?: boolean,
      excludeOverride?: SymbolId[]
    ) => {
      const targetMode = modeOverride ?? feedMode;
      const canUseAlpaca = alpacaConfiguredOverride ?? alpacaStatus.configured;
      const activeExclusions = excludeOverride ?? universeSymbols;
      setDiscoveryLoading(true);
      setDiscoveryError(null);

      if (targetMode !== 'alpaca' || !canUseAlpaca) {
        const simMovers = rankDiscoveryMovers(
          buildSimulatedDiscoverySnapshots(
            resetSalt + Math.floor(Date.now() / 10000),
            activeExclusions
          )
        );
        setDiscoveryMovers(simMovers);
        setDiscoverySourceSummary('Simulated Liquid Watchpool (External US Equities & ETFs)');
        setDiscoveryFetchedAt(new Date().toISOString());
        setDiscoveryLoading(false);
        return;
      }

      try {
        const res = await fetch(
          `/api/alpaca/movers?exclude=${encodeURIComponent(activeExclusions.join(','))}`
        );
        const payload = await parseJsonResponse<{
          movers?: ExternalMoverSnapshot[];
          sourceSummary?: string;
          fetchedAt?: string;
          error?: string;
        }>(res, 'Market Movers API');
        if (!res.ok || !Array.isArray(payload.movers)) {
          throw new Error(payload.error || 'Failed to scan Alpaca market movers.');
        }
        setDiscoveryMovers(rankDiscoveryMovers(payload.movers));
        setDiscoverySourceSummary(
          payload.sourceSummary || 'Alpaca Screener Movers + Most Actives + Snapshots'
        );
        setDiscoveryFetchedAt(payload.fetchedAt || new Date().toISOString());
      } catch (err) {
        setDiscoveryError(err instanceof Error ? err.message : 'Unable to scan market movers.');
      } finally {
        setDiscoveryLoading(false);
      }
    },
    [feedMode, alpacaStatus.configured, resetSalt, universeSymbols]
  );

  const handleInspectDiscoveredTicker = useCallback(
    async (mover: RankedDiscoveryMover) => {
      setInspectingLoading(true);
      setDiscoveryError(null);
      try {
        if (feedMode === 'alpaca' && alpacaStatus.configured) {
          const res = await fetch(
            `/api/alpaca/discover-bars?symbol=${encodeURIComponent(mover.symbol)}&limit=140`
          );
          const payload = await parseJsonResponse<{
            bars?: RawCandle[];
            error?: string;
          }>(res, 'Discovery Bars API');
          if (!res.ok || !Array.isArray(payload.bars) || payload.bars.length < 30) {
            throw new Error(
              payload.error ||
                `Not enough 15m bars available (need at least 30) to chart ${mover.symbol}.`
            );
          }
          setInspectedTicker({
            symbol: mover.symbol,
            sourceLabel: mover.sourceLabel,
            candles: enrichMarketIntelligence(payload.bars),
          });
        } else {
          const raw = buildSimulatedDiscoveredBars(mover.symbol, 120);
          setInspectedTicker({
            symbol: mover.symbol,
            sourceLabel: mover.sourceLabel,
            candles: enrichMarketIntelligence(raw),
          });
        }
        setActiveTab('desk');
      } catch (err) {
        setDiscoveryError(
          err instanceof Error ? err.message : `Unable to load chart bars for ${mover.symbol}.`
        );
      } finally {
        setInspectingLoading(false);
      }
    },
    [feedMode, alpacaStatus.configured]
  );

  const applyServerLiveState = useCallback((data: LiveDeskServerState) => {
    if (typeof data.stateVersion === 'number' && Number.isFinite(data.stateVersion)) {
      if (
        liveStateVersionRef.current !== null &&
        data.stateVersion < liveStateVersionRef.current
      ) {
        return;
      }
      liveStateVersionRef.current = data.stateVersion;
    }
    setLiveServerMeta((prev) => ({
      active: data.active,
      lastPollAtIso: data.lastPollAtIso,
      lastFlattenDateEt: data.lastFlattenDateEt,
      serverTimeEt: data.serverTimeEt,
      heartbeatAlert: data.heartbeatAlert,
      omsStatus: data.omsStatus !== undefined ? data.omsStatus : prev.omsStatus ?? null,
    }));
    setIsRunning(Boolean(data.active));
    setAutoExecuteAI(Boolean(data.autoExecuteAI));
    if (data.unchanged) {
      return;
    }
    if (data.macroContext !== undefined) {
      setMacroContext(data.macroContext);
    }
    if (
      data.researchEligibility !== undefined ||
      data.spectralControl !== undefined ||
      data.informationTheory !== undefined ||
      data.liveQuant !== undefined
    ) {
      setLiveResearchState((prev) => ({
        researchEligibility:
          data.researchEligibility !== undefined
            ? data.researchEligibility
            : prev.researchEligibility,
        spectralControl:
          data.spectralControl !== undefined ? data.spectralControl : prev.spectralControl,
        informationTheory:
          data.informationTheory !== undefined ? data.informationTheory : prev.informationTheory,
        liveQuant: data.liveQuant !== undefined ? data.liveQuant : prev.liveQuant,
      }));
    }
    if (data.volumeFeedMode) {
      setVolumeFeedMode(data.volumeFeedMode);
    }
    if (data.strategyConfigs) {
      setStrategyConfigs(data.strategyConfigs);
    }
    if (data.riskLimits) {
      setRiskLimits({ ...DEFAULT_RISK_LIMITS, ...data.riskLimits });
    }
    if (data.candlesBySymbol && data.sleeves && data.decisionsByStrategy) {
      const candles = data.candlesBySymbol;
      const sleeves = data.sleeves;
      const decisions = data.decisionsByStrategy;
      const availableKeys = Object.keys(candles);
      const fallbackSym = candles.NVDA ? 'NVDA' : availableKeys[0] ?? 'SPY';
      setActiveSymbol((curr) => (candles[curr] ? curr : fallbackSym));
      setWorkspace((prev) => ({
        candlesBySymbol: candles,
        seedsBySymbol: prev.seedsBySymbol,
        sleeves,
        decisionsByStrategy: decisions,
        metaAllocator:
          data.metaAllocator ??
          createInitialMetaAllocator(
            INITIAL_CAPITAL,
            candles,
            sleeves,
            fallbackSym,
            undefined,
            data.strategyConfigs
          ),
      }));
    }
  }, []);

  const callLiveEndpoint = useCallback(
    async (
      endpoint: string,
      method: 'GET' | 'POST' = 'GET',
      body?: unknown,
      onError?: (message: string) => void
    ): Promise<boolean> => {
      liveRequestsInFlightRef.current += 1;
      setAlpacaSyncing(true);
      try {
        const res = await fetch(endpoint, {
          method,
          headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        const payload = await parseJsonResponse<LiveDeskServerState & { error?: string }>(
          res,
          `Live Desk API (${endpoint})`
        );
        if (!res.ok) {
          throw new Error(payload.error || `Live server request failed (${res.status}).`);
        }
        applyServerLiveState(payload);
        setAlpacaFeedError(payload.heartbeatAlert ?? null);
        return Boolean(payload.unchanged || (payload.candlesBySymbol && payload.sleeves));
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to sync durable live server.';
        setAlpacaFeedError(msg);
        onError?.(msg);
        return false;
      } finally {
        liveRequestsInFlightRef.current = Math.max(0, liveRequestsInFlightRef.current - 1);
        if (liveRequestsInFlightRef.current === 0) {
          setAlpacaSyncing(false);
        }
      }
    },
    [applyServerLiveState]
  );

  const syncAlpacaLiveWorkspace = useCallback(
    async (resetSleeves: boolean, forceStep: boolean): Promise<boolean> => {
      if (resetSleeves) {
        liveStateVersionRef.current = null;
        return callLiveEndpoint('/api/live/reset', 'POST');
      }
      if (forceStep) {
        return callLiveEndpoint('/api/live/step', 'POST');
      }
      const query =
        liveStateVersionRef.current !== null
          ? `?sinceVersion=${liveStateVersionRef.current}`
          : '';
      return callLiveEndpoint(`/api/live/state${query}`, 'GET');
    },
    [callLiveEndpoint]
  );

  useEffect(() => {
    let active = true;
    const savedFeedMode = initialSessionRef.current?.feedMode ?? 'simulated';

    fetch('/api/alpaca/status')
      .then((res) => (res.ok ? parseJsonResponse<Partial<AlpacaBridgeStatus>>(res, 'Alpaca Status API') : null))
      .then(async (data: Partial<AlpacaBridgeStatus> | null) => {
        if (!active || !data) return;
        const baseStatus: AlpacaBridgeStatus = {
          configured: Boolean(data.configured),
          paperOnlyLocked: data.paperOnlyLocked !== false,
          feed: typeof data.feed === 'string' ? data.feed : 'iex',
        };
        if (baseStatus.configured) {
          let accConnected = false;
          try {
            const accRes = await fetch('/api/alpaca/account');
            const acc = await parseJsonResponse<{
              connected?: boolean;
              status?: string;
              equity?: number;
              buyingPower?: number;
              error?: string;
            }>(accRes, 'Alpaca Account API');
            if (!active) return;
            accConnected = Boolean(acc.connected);
            setAlpacaStatus({
              ...baseStatus,
              accountConnected: accConnected,
              accountStatus: acc.status,
              equity: acc.equity,
              buyingPower: acc.buyingPower,
              error: acc.error,
            });
          } catch (err) {
            if (!active) return;
            setAlpacaStatus({
              ...baseStatus,
              accountConnected: false,
              error:
                err instanceof Error
                  ? err.message
                  : 'Unable to reach Alpaca paper account API.',
            });
          }

          if (accConnected || savedFeedMode === 'alpaca') {
            // Hydrate persisted durable server state on boot even if account endpoint had a transient blip
            const ok = await syncAlpacaLiveWorkspace(false, false);
            if (active && ok) {
              setFeedMode('alpaca');
              if (accConnected) {
                void scanMarketMovers('alpaca', true);
              }
            }
          }
          return;
        }
        setAlpacaStatus(baseStatus);
      })
      .catch(() => {
        // Keep hydrated localStorage workspace when backend status is unavailable
      });

    fetch('/api/experiments')
      .then((res) =>
        res.ok
          ? parseJsonResponse<{ experiments?: ExperimentRecord[] }>(res, 'Experiments API')
          : null
      )
      .then((data: { experiments?: ExperimentRecord[] } | null) => {
        if (!active || !data || !Array.isArray(data.experiments)) return;
        if (data.experiments.length > 0) {
          setExperiments((prev) => {
            const byId = new Map<string, ExperimentRecord>();
            for (const item of data.experiments!) byId.set(item.id, item);
            for (const item of prev) {
              if (!byId.has(item.id)) byId.set(item.id, item);
            }
            return Array.from(byId.values());
          });
        }
      })
      .catch(() => {
        // Keep localStorage cache if API is unavailable
      });

    return () => {
      active = false;
    };
    // Initial boot synchronization only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(EXPERIMENTS_STORAGE_KEY, JSON.stringify(experiments));
    } catch {
      // Ignore storage quota errors in restricted frames
    }
  }, [experiments]);

  const latestSessionSnapshotRef = useRef({
    workspace,
    strategyConfigs,
    riskLimits,
    activeSymbol,
    activeStrategyId,
    autoExecuteAI,
    feedMode,
  });
  latestSessionSnapshotRef.current = {
    workspace,
    strategyConfigs,
    riskLimits,
    activeSymbol,
    activeStrategyId,
    autoExecuteAI,
    feedMode,
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      persistClientSessionToStorage(latestSessionSnapshotRef.current);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [
    workspace,
    strategyConfigs,
    riskLimits,
    activeSymbol,
    activeStrategyId,
    autoExecuteAI,
    feedMode,
  ]);

  useEffect(() => {
    const flushSession = () => {
      persistClientSessionToStorage(latestSessionSnapshotRef.current);
    };
    window.addEventListener('pagehide', flushSession);
    window.addEventListener('beforeunload', flushSession);
    return () => {
      window.removeEventListener('pagehide', flushSession);
      window.removeEventListener('beforeunload', flushSession);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const pullPublicMacro = () => {
      fetch('/api/public/macro')
        .then((res) =>
          res.ok ? parseJsonResponse<MacroRegimeContext>(res, 'Public Macro API') : null
        )
        .then((data) => {
          if (active && data) {
            setMacroContext(data);
          }
        })
        .catch(() => {
          // Non-fatal fallback when public feeds are unreachable
        });
    };
    pullPublicMacro();
    const timer = window.setInterval(pullPublicMacro, 5 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const currentStrategyConfig = strategyConfigs[activeStrategyId];
  const activePortfolio = workspace.sleeves[activeStrategyId];

  const advanceMarketBar = useCallback(() => {
    if (feedMode === 'alpaca') {
      void syncAlpacaLiveWorkspace(false, true);
      return;
    }
    const macroExposureScale =
      riskLimits.enableMacroRegimeThrottle !== false ? (macroContext?.exposureScale ?? 1) : 1;
    setWorkspace((prev) => {
      const nextCandles = { ...prev.candlesBySymbol };
      const nextSeeds = { ...prev.seedsBySymbol };

      for (const symbol of Object.keys(prev.candlesBySymbol)) {
        const appended = appendRawCandle(
          symbol,
          prev.candlesBySymbol[symbol],
          prev.seedsBySymbol[symbol]
        );
        nextCandles[symbol] = enrichMarketIntelligence(appended.rawCandles.slice(-140));
        nextSeeds[symbol] = appended.nextSeed;
      }

      const stepped = stepDeskSleeves(
        prev.sleeves,
        nextCandles,
        strategyConfigs,
        autoExecuteAI,
        riskLimits,
        {
          entriesEnabled: true,
          activeSymbol,
          metaAllocator: prev.metaAllocator,
          macroExposureScale,
        }
      );

      return {
        candlesBySymbol: nextCandles,
        seedsBySymbol: nextSeeds,
        sleeves: stepped.sleeves,
        decisionsByStrategy: stepped.decisionsByStrategy,
        metaAllocator: stepped.metaAllocator,
      };
    });
  }, [
    feedMode,
    syncAlpacaLiveWorkspace,
    strategyConfigs,
    autoExecuteAI,
    activeSymbol,
    riskLimits,
    macroContext,
  ]);

  useEffect(() => {
    if (feedMode === 'alpaca') {
      const timer = window.setInterval(() => {
        void syncAlpacaLiveWorkspace(false, false);
      }, 15000);
      return () => window.clearInterval(timer);
    }
    if (!isRunning) return;
    let cancelled = false;
    let timer = 0;
    const scheduleNext = () => {
      if (cancelled) return;
      timer = window.setTimeout(() => {
        if (cancelled) return;
        advanceMarketBar();
        scheduleNext();
      }, Math.max(80, speedMs));
    };
    scheduleNext();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isRunning, feedMode, speedMs, advanceMarketBar, syncAlpacaLiveWorkspace]);

  const handleToggleStartPause = useCallback(() => {
    if (feedMode === 'alpaca') {
      if (isRunning) {
        void callLiveEndpoint('/api/live/pause', 'POST');
      } else {
        void callLiveEndpoint('/api/live/start', 'POST', { autoExecuteAI });
      }
      return;
    }
    setIsRunning((r) => !r);
  }, [feedMode, isRunning, callLiveEndpoint, autoExecuteAI]);

  const handleReset = useCallback(() => {
    setIsRunning(false);
    if (feedMode === 'alpaca') {
      void syncAlpacaLiveWorkspace(true, false);
      return;
    }
    const nextSalt = resetSalt + 37;
    setResetSalt(nextSalt);
    setWorkspace((prev) =>
      createWorkspace(
        strategyConfigs,
        riskLimits,
        0,
        nextSalt,
        Object.keys(prev.candlesBySymbol)
      )
    );
  }, [feedMode, syncAlpacaLiveWorkspace, resetSalt, strategyConfigs, riskLimits]);

  const handleReconcileOms = useCallback(async () => {
    if (feedMode !== 'alpaca') return;
    setReconcilingOms(true);
    try {
      const res = await fetch('/api/alpaca/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncProtectiveStops: true }),
      });
      const payload = await parseJsonResponse<{
        omsStatus?: LiveDeskServerState['omsStatus'];
        error?: string;
      }>(res, 'Alpaca OMS Reconcile API');
      if (!res.ok) {
        throw new Error(payload.error || `OMS reconciliation failed (${res.status}).`);
      }
      setLiveServerMeta((prev) => ({
        ...prev,
        omsStatus: payload.omsStatus ?? prev.omsStatus ?? null,
      }));
    } catch (err) {
      setAlpacaFeedError(
        err instanceof Error ? err.message : 'Unable to reconcile Alpaca paper OMS.'
      );
    } finally {
      setReconcilingOms(false);
    }
  }, [feedMode]);

  const handleEmergencyFlatten = useCallback(() => {
    if (feedMode === 'alpaca') {
      void callLiveEndpoint('/api/live/flatten', 'POST');
      return;
    }
    setWorkspace((prev) => {
      const nextSleeves = { ...prev.sleeves };
      const nextDecisions = { ...prev.decisionsByStrategy };
      const symbols = Object.keys(prev.candlesBySymbol);
      const panelQuant = computeCrossSectionalQuantSignals(prev.candlesBySymbol, {
        skipHorizonValidation: true,
      }).symbols;
      for (const strat of STRATEGY_LIST) {
        const closed = flattenPortfolioPositions(
          prev.sleeves[strat.id],
          prev.candlesBySymbol,
          strategyConfigs[strat.id],
          riskLimits,
          'Manual emergency flatten executed across desk sleeve.',
          undefined,
          panelQuant
        );
        nextSleeves[strat.id] = markToMarketAndRecord(closed, prev.candlesBySymbol, activeSymbol);
        const eq = computeTotalEquity(nextSleeves[strat.id], prev.candlesBySymbol);
        nextDecisions[strat.id] = { ...prev.decisionsByStrategy[strat.id] };
        for (const symbol of symbols) {
          const candles = prev.candlesBySymbol[symbol];
          if (!candles || candles.length === 0) continue;
          const pos = nextSleeves[strat.id].positions[symbol];
          const qty = pos?.quantity ?? 0;
          const unrealizedPct = pos?.unrealizedPnlPct ?? 0;
          nextDecisions[strat.id][symbol] = evaluateModel(
            symbol,
            candles,
            strategyConfigs[strat.id],
            nextSleeves[strat.id].weights,
            qty > 0,
            unrealizedPct,
            computeMarketBreadth(prev.candlesBySymbol, symbol),
            {
              metaWeights: nextSleeves[strat.id].metaWeights,
              barsHeld: pos ? computeBarsHeld(candles, pos) : 0,
              highWaterPrice: pos?.highWaterPrice ?? pos?.avgEntryPrice ?? 0,
              avgEntryPrice: pos?.avgEntryPrice ?? 0,
              cusumLocked: nextSleeves[strat.id].cusumLocked,
              flattenBeforeClose: riskLimits.flattenBeforeClose,
              enforceMarketHours: riskLimits.enforceMarketHours,
              assumedEquity: eq,
              quantSignal: panelQuant[symbol],
            }
          );
        }
      }
      return {
        ...prev,
        sleeves: nextSleeves,
        decisionsByStrategy: nextDecisions,
      };
    });
  }, [feedMode, callLiveEndpoint, strategyConfigs, riskLimits, activeSymbol]);

  const handleToggleFeedMode = useCallback(() => {
    setInspectedTicker(null);
    setUniverseNotice(null);
    if (feedMode === 'simulated') {
      liveStateVersionRef.current = null;
      void syncAlpacaLiveWorkspace(false, false).then((ok) => {
        if (ok) {
          setFeedMode('alpaca');
          void scanMarketMovers('alpaca', true);
        }
      });
    } else {
      liveStateVersionRef.current = null;
      setIsRunning(false);
      setFeedMode('simulated');
      setAlpacaFeedError(null);
      setWorkspace(createWorkspace(strategyConfigs, riskLimits, 18, resetSalt, CORE_SYMBOL_IDS));
      setActiveSymbol('NVDA');
      void scanMarketMovers('simulated', false, CORE_SYMBOL_IDS);
    }
  }, [feedMode, syncAlpacaLiveWorkspace, scanMarketMovers, strategyConfigs, riskLimits, resetSalt]);

  const handlePromoteTicker = useCallback(
    async (rawTicker: string) => {
      const symbol = normalizeUsTicker(rawTicker);
      if (!symbol) {
        setUniverseNotice('Enter a valid 1-5 letter US equity or ETF ticker (no warrants).');
        return;
      }
      setUniverseNotice(null);

      if (workspace.candlesBySymbol[symbol]) {
        setInspectedTicker(null);
        setActiveSymbol(symbol);
        setTickerInput('');
        setWatchlistQuery('');
        setActiveTab('desk');
        return;
      }

      setPromotingSymbol(symbol);
      setDiscoveryError(null);
      try {
        if (feedMode === 'alpaca') {
          const ok = await callLiveEndpoint(
            '/api/live/universe/add',
            'POST',
            { symbol },
            (msg) => {
              setUniverseNotice(msg);
              setDiscoveryError(msg);
            }
          );
          if (ok) {
            const moverPx = discoveryMovers.find((m) => m.symbol === symbol)?.price;
            if (typeof moverPx === 'number' && moverPx < 10) {
              setUniverseNotice(
                `Added ${symbol} ($${moverPx.toFixed(2)}) — sub-$10 micro-cap: wider % swings can stretch ATR stops and skew the equal-weight benchmark.`
              );
            }
            setInspectedTicker(null);
            setActiveSymbol(symbol);
            setTickerInput('');
            setWatchlistQuery('');
            setActiveTab('desk');
            void scanMarketMovers('alpaca', true, [...universeSymbols, symbol]);
          }
          return;
        }

        const { rawCandles, nextSeed } = generateRawSeries(symbol, 82, resetSalt);
        const enriched = enrichMarketIntelligence(rawCandles);
        const latestPrice = enriched[enriched.length - 1]?.close ?? 100;
        const nextExclusions = [...universeSymbols, symbol];
        if (latestPrice < 10) {
          setUniverseNotice(
            `Added ${symbol} ($${latestPrice.toFixed(2)}) — sub-$10 micro-cap: wider % swings can stretch ATR stops and skew the equal-weight benchmark.`
          );
        }

        setWorkspace((prev) => {
          if (prev.candlesBySymbol[symbol]) return prev;
          const nextCandles = { ...prev.candlesBySymbol, [symbol]: enriched };
          const nextSeeds = { ...prev.seedsBySymbol, [symbol]: nextSeed };
          const nextSleeves = { ...prev.sleeves };
          const nextDecisions = { ...prev.decisionsByStrategy };
          const panelQuant = computeCrossSectionalQuantSignals(nextCandles, {
            skipHorizonValidation: true,
          }).symbols;

          for (const strat of STRATEGY_LIST) {
            const pf = prev.sleeves[strat.id];
            const existingPos = pf.positions[symbol] ?? {
              symbol,
              quantity: 0,
              avgEntryPrice: 0,
              marketPrice: latestPrice,
              openedAtIndex: 0,
              unrealizedPnl: 0,
              unrealizedPnlPct: 0,
            };
            const updatedPf: PortfolioState = {
              ...pf,
              positions: {
                ...pf.positions,
                [symbol]: existingPos,
              },
            };
            nextSleeves[strat.id] = updatedPf;
            const eq = computeTotalEquity(updatedPf, nextCandles);
            nextDecisions[strat.id] = {
              ...prev.decisionsByStrategy[strat.id],
              [symbol]: evaluateModel(
                symbol,
                enriched,
                strategyConfigs[strat.id],
                updatedPf.weights,
                existingPos.quantity > 0,
                existingPos.unrealizedPnlPct,
                computeMarketBreadth(nextCandles, symbol),
                {
                  metaWeights: updatedPf.metaWeights,
                  barsHeld: computeBarsHeld(enriched, existingPos),
                  highWaterPrice: existingPos.highWaterPrice ?? existingPos.avgEntryPrice,
                  avgEntryPrice: existingPos.avgEntryPrice,
                  cusumLocked: updatedPf.cusumLocked,
                  flattenBeforeClose: riskLimits.flattenBeforeClose,
                  enforceMarketHours: riskLimits.enforceMarketHours,
                  assumedEquity: eq,
                  quantSignal: panelQuant[symbol],
                }
              ),
            };
          }

          return {
            ...prev,
            candlesBySymbol: nextCandles,
            seedsBySymbol: nextSeeds,
            sleeves: nextSleeves,
            decisionsByStrategy: nextDecisions,
          };
        });

        setInspectedTicker(null);
        setActiveSymbol(symbol);
        setTickerInput('');
        setWatchlistQuery('');
        setActiveTab('desk');
        setDiscoveryMovers((prev) => prev.filter((m) => !nextExclusions.includes(m.symbol)));
      } finally {
        setPromotingSymbol(null);
      }
    },
    [
      workspace.candlesBySymbol,
      feedMode,
      callLiveEndpoint,
      scanMarketMovers,
      discoveryMovers,
      universeSymbols,
      resetSalt,
      strategyConfigs,
      riskLimits.flattenBeforeClose,
      riskLimits.enforceMarketHours,
    ]
  );

  const handleActivateEligibleUniverse = useCallback(async () => {
    setActivatingEligible(true);
    setUniverseNotice(null);
    setDiscoveryError(null);
    try {
      if (feedMode === 'alpaca') {
        const ok = await callLiveEndpoint(
          '/api/live/universe/activate-eligible',
          'POST',
          undefined,
          (msg) => {
            setUniverseNotice(msg);
          }
        );
        if (ok) {
          const targetPool = Array.from(
            new Set([
              ...universeSymbols,
              ...(liveResearchState.researchEligibility?.tradableEquitySymbols ?? RESEARCH_EQUITY_IDS),
            ])
          );
          setUniverseNotice(
            `Activated all eligible research equities (${targetPool.length} total active symbols).`
          );
          void scanMarketMovers('alpaca', true, targetPool);
        }
        return;
      }

      const simPanel: Record<SymbolId, Candle[]> = {};
      for (const sym of RESEARCH_UNIVERSE_IDS) {
        if (workspace.candlesBySymbol[sym] && workspace.candlesBySymbol[sym].length > 0) {
          simPanel[sym] = workspace.candlesBySymbol[sym];
        } else {
          const { rawCandles } = generateRawSeries(sym, 160, resetSalt);
          simPanel[sym] = enrichMarketIntelligence(rawCandles);
        }
      }
      const simElig = evaluateUniverseEligibility(simPanel).tradableEquitySymbols;
      const toAdd = simElig.filter((sym) => !workspace.candlesBySymbol[sym]);
      if (toAdd.length === 0) {
        setUniverseNotice('All eligible research equities are already active.');
        return;
      }

      const nextCandles: Record<SymbolId, Candle[]> = { ...workspace.candlesBySymbol };
      const nextSeeds: Record<SymbolId, number> = { ...workspace.seedsBySymbol };
      for (const sym of toAdd) {
        if (simPanel[sym]?.length) {
          nextCandles[sym] = simPanel[sym];
          nextSeeds[sym] = resetSalt;
        } else {
          const { rawCandles, nextSeed } = generateRawSeries(sym, 82, resetSalt);
          nextCandles[sym] = enrichMarketIntelligence(rawCandles);
          nextSeeds[sym] = nextSeed;
        }
      }

      const panelQuant = computeCrossSectionalQuantSignals(nextCandles, {
        skipHorizonValidation: true,
      }).symbols;
      setWorkspace((prev) => {
        const nextSleeves = { ...prev.sleeves };
        const nextDecisions = { ...prev.decisionsByStrategy };
        for (const strat of STRATEGY_LIST) {
          const pf = prev.sleeves[strat.id];
          const updatedPositions = { ...pf.positions };
          for (const sym of toAdd) {
            const candles = nextCandles[sym];
            const latestPrice = candles[candles.length - 1]?.close ?? 100;
            if (!updatedPositions[sym]) {
              updatedPositions[sym] = {
                symbol: sym,
                quantity: 0,
                avgEntryPrice: 0,
                marketPrice: latestPrice,
                openedAtIndex: 0,
                unrealizedPnl: 0,
                unrealizedPnlPct: 0,
              };
            }
          }
          const updatedPf: PortfolioState = { ...pf, positions: updatedPositions };
          nextSleeves[strat.id] = updatedPf;
          const eq = computeTotalEquity(updatedPf, nextCandles);
          const stratDec = { ...prev.decisionsByStrategy[strat.id] };
          for (const sym of Object.keys(nextCandles)) {
            const candles = nextCandles[sym];
            const pos = updatedPositions[sym];
            stratDec[sym] = evaluateModel(
              sym,
              candles,
              strategyConfigs[strat.id],
              updatedPf.weights,
              (pos?.quantity ?? 0) > 0,
              pos?.unrealizedPnlPct ?? 0,
              computeMarketBreadth(nextCandles, sym),
              {
                metaWeights: updatedPf.metaWeights,
                barsHeld: pos ? computeBarsHeld(candles, pos) : 0,
                highWaterPrice: pos?.highWaterPrice ?? pos?.avgEntryPrice ?? 0,
                avgEntryPrice: pos?.avgEntryPrice ?? 0,
                cusumLocked: updatedPf.cusumLocked,
                flattenBeforeClose: riskLimits.flattenBeforeClose,
                enforceMarketHours: riskLimits.enforceMarketHours,
                assumedEquity: eq,
                quantSignal: panelQuant[sym],
              }
            );
          }
          nextDecisions[strat.id] = stratDec;
        }
        return {
          ...prev,
          candlesBySymbol: nextCandles,
          seedsBySymbol: nextSeeds,
          sleeves: nextSleeves,
          decisionsByStrategy: nextDecisions,
        };
      });

      const nextExclusions = Array.from(new Set([...universeSymbols, ...toAdd]));
      setDiscoveryMovers((prev) => prev.filter((m) => !nextExclusions.includes(m.symbol)));
      setUniverseNotice(
        `Activated ${toAdd.length} eligible research equities (${nextExclusions.length} total active symbols).`
      );
    } finally {
      setActivatingEligible(false);
    }
  }, [
    feedMode,
    callLiveEndpoint,
    universeSymbols,
    liveResearchState.researchEligibility?.tradableEquitySymbols,
    scanMarketMovers,
    workspace.candlesBySymbol,
    workspace.seedsBySymbol,
    resetSalt,
    strategyConfigs,
    riskLimits.flattenBeforeClose,
    riskLimits.enforceMarketHours,
  ]);

  const handleRemoveTicker = useCallback(
    async (symbol: SymbolId) => {
      if (symbol === 'SPY') {
        setUniverseNotice('SPY cannot be removed because it anchors market beta & residual spreads.');
        return;
      }
      const hasOpen = STRATEGY_LIST.some(
        (strat) => (workspace.sleeves[strat.id]?.positions?.[symbol]?.quantity ?? 0) > 0
      );
      if (hasOpen) {
        setUniverseNotice(`Close open ${symbol} positions across all sleeves before removing it.`);
        return;
      }
      setUniverseNotice(null);

      if (feedMode === 'alpaca') {
        const ok = await callLiveEndpoint('/api/live/universe/remove', 'POST', { symbol });
        if (ok && activeSymbol === symbol) {
          setActiveSymbol('SPY');
        }
        return;
      }

      setWorkspace((prev) => {
        const nextCandles = { ...prev.candlesBySymbol };
        delete nextCandles[symbol];
        const nextSeeds = { ...prev.seedsBySymbol };
        delete nextSeeds[symbol];
        const nextDecisions = { ...prev.decisionsByStrategy };
        for (const strat of STRATEGY_LIST) {
          const stratDec = { ...prev.decisionsByStrategy[strat.id] };
          delete stratDec[symbol];
          nextDecisions[strat.id] = stratDec;
        }
        return {
          ...prev,
          candlesBySymbol: nextCandles,
          seedsBySymbol: nextSeeds,
          decisionsByStrategy: nextDecisions,
        };
      });

      if (activeSymbol === symbol) {
        const remaining = universeSymbols.filter((s) => s !== symbol);
        setActiveSymbol(remaining.includes('NVDA') ? 'NVDA' : remaining[0] ?? 'SPY');
      }
    },
    [workspace.sleeves, feedMode, callLiveEndpoint, activeSymbol, universeSymbols]
  );

  const syncLiveConfig = useCallback(
    (payload: {
      autoExecuteAI?: boolean;
      riskLimits?: Partial<RiskLimits>;
      strategyConfigs?: Partial<Record<StrategyId, Partial<StrategyConfig>>>;
      resetWeightsStrategyId?: StrategyId;
    }) => {
      if (feedMode !== 'alpaca') return;
      void fetch('/api/live/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => {
        // Live server sync retry occurs on next poll
      });
    },
    [feedMode]
  );

  const handleManualOrder = (side: 'BUY' | 'SELL', targetSymbol: SymbolId = activeSymbol) => {
    if (feedMode === 'alpaca') {
      void callLiveEndpoint('/api/live/order', 'POST', {
        strategyId: activeStrategyId,
        symbol: targetSymbol,
        side,
      });
      return;
    }
    setWorkspace((prev) => {
      const candles = prev.candlesBySymbol[targetSymbol];
      if (!candles || candles.length === 0) return prev;
      const sleeve = prev.sleeves[activeStrategyId];
      const quantSignal = computeCrossSectionalQuantSignals(prev.candlesBySymbol, {
        skipHorizonValidation: true,
      }).symbols[targetSymbol];
      const nextPortfolio = executeOrder(
        sleeve,
        targetSymbol,
        side,
        candles,
        prev.candlesBySymbol,
        currentStrategyConfig,
        'MANUAL',
        null,
        `Manual ${side.toLowerCase()} order executed on ${currentStrategyConfig.name} sleeve.`,
        riskLimits,
        { forceExit: side === 'SELL', quantSignal }
      );
      const marked = markToMarketAndRecord(nextPortfolio, prev.candlesBySymbol, activeSymbol);
      const pos = marked.positions[targetSymbol];
      const barsHeld = computeBarsHeld(candles, pos);
      const eq = computeTotalEquity(marked, prev.candlesBySymbol);
      const nextDecision = evaluateModel(
        targetSymbol,
        candles,
        currentStrategyConfig,
        marked.weights,
        pos.quantity > 0,
        pos.unrealizedPnlPct,
        computeMarketBreadth(prev.candlesBySymbol, targetSymbol),
        {
          metaWeights: marked.metaWeights,
          barsHeld,
          highWaterPrice: pos.highWaterPrice ?? pos.avgEntryPrice,
          avgEntryPrice: pos.avgEntryPrice,
          cusumLocked: marked.cusumLocked,
          flattenBeforeClose: riskLimits.flattenBeforeClose,
          enforceMarketHours: riskLimits.enforceMarketHours,
          assumedEquity: eq,
          quantSignal,
        }
      );
      return {
        ...prev,
        sleeves: {
          ...prev.sleeves,
          [activeStrategyId]: marked,
        },
        decisionsByStrategy: {
          ...prev.decisionsByStrategy,
          [activeStrategyId]: {
            ...prev.decisionsByStrategy[activeStrategyId],
            [targetSymbol]: nextDecision,
          },
        },
      };
    });
  };

  const handleSelectStrategy = (id: StrategyId) => {
    setActiveStrategyId(id);
  };

  const handleUpdateStrategyConfig = (patch: Partial<StrategyConfig>) => {
    const nextConfigs = {
      ...strategyConfigs,
      [activeStrategyId]: {
        ...strategyConfigs[activeStrategyId],
        ...patch,
      },
    };
    setStrategyConfigs(nextConfigs);
    if (patch.sleeveMode !== undefined) {
      setWorkspace((prev) => {
        if (!prev.metaAllocator) return prev;
        const bucket = prev.metaAllocator.regimeWeights[prev.metaAllocator.activeRegime];
        return {
          ...prev,
          metaAllocator: {
            ...prev.metaAllocator,
            currentWeights: computeParityWeights(bucket, prev.sleeves, nextConfigs),
          },
        };
      });
    }
    syncLiveConfig({ strategyConfigs: { [activeStrategyId]: patch } });
  };

  const handleToggleGlobalFilter = (
    key:
      | 'useAtrSizingAndStops'
      | 'useBreadthFilter'
      | 'useTimeOfDayFilter'
      | 'useVwapAnchor'
      | 'useAdxRegimeGate'
      | 'useBetaResidualSpread'
      | 'useMetaLabeling'
      | 'useEvKellyGate'
      | 'useCzarFactor'
      | 'useLiveQuantSignals'
  ) => {
    const allOn = Object.values(strategyConfigs).every((c) => c[key] !== false);
    const nextVal = !allOn;
    const extraPatch: Partial<StrategyConfig> =
      key === 'useCzarFactor'
        ? { czarIntegrationMode: nextVal ? 'active' : 'observational' }
        : {};
    setStrategyConfigs((prev) => {
      const updated = { ...prev };
      for (const strat of STRATEGY_LIST) {
        updated[strat.id] = {
          ...prev[strat.id],
          [key]: nextVal,
          ...extraPatch,
        };
      }
      return updated;
    });
    syncLiveConfig({
      strategyConfigs: {
        'neural-perceptron': { [key]: nextVal, ...extraPatch },
        'mean-reversion': { [key]: nextVal, ...extraPatch },
        'regime-ensemble': { [key]: nextVal, ...extraPatch },
      },
    });
  };

  const handleResetWeights = () => {
    setWorkspace((prev) => ({
      ...prev,
      sleeves: {
        ...prev.sleeves,
        [activeStrategyId]: {
          ...prev.sleeves[activeStrategyId],
          weights: getDefaultWeightsForStrategy(activeStrategyId),
          weightUpdates: 0,
          metaWeights: getDefaultMetaWeightsForStrategy(activeStrategyId),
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
        },
      },
    }));
    syncLiveConfig({ resetWeightsStrategyId: activeStrategyId });
  };

  const handleSaveBacktestExperiment = (row: BacktestRow) => {
    const cfg = strategyConfigs[row.strategyId];
    const record: ExperimentRecord = {
      id: `exp-${Date.now()}-${row.symbol}`,
      createdAt: new Date().toISOString(),
      title: `${row.strategyName} on ${row.symbol} (${row.horizonBars}b WFO)`,
      hypothesis: `Testing whether ${row.strategyName} achieves positive out-of-sample risk-adjusted return on ${row.symbol} under ${row.feeBps} bps transaction costs.`,
      limitations: `Simulated 15m multi-regime series (${row.inSamplePct}/${100 - row.inSamplePct} IS/OOS split; ${row.oosSessionCount ?? 0} distinct OOS sessions); single-symbol isolation.`,
      verdict:
        row.validationStatus === 'STATISTICAL_OOS_READY' &&
        row.outOfSampleSharpe >= 0.8 &&
        row.outOfSampleReturnPct > 0
          ? 'Validated'
          : 'Pending Review',
      strategyId: row.strategyId,
      strategyName: row.strategyName,
      strategyVersion: row.strategyVersion,
      modelProvenance: row.modelProvenance,
      validationStatus: row.validationStatus,
      oosSessionCount: row.oosSessionCount,
      symbol: row.symbol,
      datasetFingerprint: row.datasetFingerprint,
      horizonBars: row.horizonBars,
      feeBps: row.feeBps,
      parameters: {
        confidenceThreshold: cfg.confidenceThreshold,
        maxPositionPct: cfg.maxPositionPct,
        stopLossPct: cfg.stopLossPct,
        takeProfitPct: cfg.takeProfitPct,
        learningRate: cfg.learningRate,
      },
      metrics: {
        inSampleReturnPct: row.inSampleReturnPct,
        outOfSampleReturnPct: row.outOfSampleReturnPct,
        benchmarkReturnPct: row.benchmarkOosReturnPct,
        sharpeRatio: row.outOfSampleSharpe,
        guardedSharpeRatio: row.oosGuardedSharpe ?? null,
        dailySharpeRatio: row.oosDailySharpe ?? null,
        maxDrawdownPct: row.maxDrawdownPct,
        winRatePct: row.winRatePct,
        profitFactor: row.profitFactor,
        tradeCount: row.tradeCount,
      },
    };
    setExperiments((prev) => [record, ...prev]);
    fetch('/api/experiments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
    }).catch(() => {
      // Fallback to localStorage only
    });
  };

  const handleSavePortfolioExperiment = (summary: PortfolioBacktestSummary) => {
    const cfg = strategyConfigs[summary.strategyId];
    const record: ExperimentRecord = {
      id: `exp-port-${Date.now()}-${summary.strategyId}`,
      createdAt: new Date().toISOString(),
      title: `${summary.strategyName} Multi-Asset Portfolio WFO (${summary.horizonBars}b)`,
      hypothesis: `Testing whether ${summary.strategyName} beats the equal-weight ${universeSymbols.length}-ticker benchmark across one shared $100k pool with correlation & exposure caps enforced.`,
      limitations: `${summary.inSamplePct}/${100 - summary.inSamplePct} IS/OOS split with frozen OOS weights (${summary.feeBps} bps costs; ${summary.oosSessionCount ?? 0} distinct OOS sessions; ${summary.riskBlockedCount} orders blocked by Risk Gateway).`,
      verdict:
        summary.validationStatus === 'STATISTICAL_OOS_READY' &&
        summary.outOfSampleSharpe >= 0.8 &&
        summary.outOfSampleReturnPct > summary.benchmarkOosReturnPct
          ? 'Validated'
          : 'Pending Review',
      strategyId: summary.strategyId,
      strategyName: summary.strategyName,
      strategyVersion: summary.strategyVersion,
      modelProvenance: summary.modelProvenance,
      validationStatus: summary.validationStatus,
      oosSessionCount: summary.oosSessionCount,
      symbol: 'MULTI-ASSET',
      datasetFingerprint: `port-wfo-${summary.horizonBars}b-${summary.feeBps}bps-${summary.modelProvenance?.codeFingerprint ?? 'unknown'}`,
      horizonBars: summary.horizonBars,
      feeBps: summary.feeBps,
      parameters: {
        confidenceThreshold: cfg.confidenceThreshold,
        maxPositionPct: cfg.maxPositionPct,
        stopLossPct: cfg.stopLossPct,
        takeProfitPct: cfg.takeProfitPct,
        learningRate: cfg.learningRate,
      },
      metrics: {
        inSampleReturnPct: summary.inSampleReturnPct,
        outOfSampleReturnPct: summary.outOfSampleReturnPct,
        benchmarkReturnPct: summary.benchmarkOosReturnPct,
        sharpeRatio: summary.outOfSampleSharpe,
        guardedSharpeRatio: summary.oosGuardedSharpe ?? null,
        dailySharpeRatio: summary.oosDailySharpe ?? null,
        maxDrawdownPct: summary.oosMaxDrawdownPct ?? summary.maxDrawdownPct,
        winRatePct: summary.oosWinRatePct ?? summary.winRatePct,
        profitFactor: summary.oosProfitFactor ?? summary.profitFactor,
        tradeCount: summary.oosTradeCount ?? summary.tradeCount,
      },
    };
    setExperiments((prev) => [record, ...prev]);
    fetch('/api/experiments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
    }).catch(() => {
      // Fallback to localStorage only
    });
  };

  const resolvedActiveSymbol = workspace.candlesBySymbol[activeSymbol]
    ? activeSymbol
    : universeSymbols[0] ?? 'SPY';
  const activeCandles = workspace.candlesBySymbol[resolvedActiveSymbol] ?? [];
  const latestCandle = activeCandles[activeCandles.length - 1] ?? {
    index: 0,
    timestamp: '--',
    barEpochMs: 0,
    isRegularHours: false,
    open: 100,
    high: 100,
    low: 100,
    close: 100,
    volume: 0,
    ema9: 100,
    ema21: 100,
    rsi14: 50,
    macdHist: 0,
    atr14: 1,
    bbMiddle20: 100,
    bbUpper20: 102,
    bbLower20: 98,
    zScore20: 0,
    volumeZ: 0,
    vwap: 100,
    vwapDistancePct: 0,
    adx14: 15,
    plusDi14: 20,
    minusDi14: 20,
    er5: 0.4,
    er20: 0.4,
    atrPct20Norm: 1,
    rvol20: 1,
    sessionWindow: 'Midday Chop' as const,
    regime: 'Consolidation' as const,
  };
  const activeProfile = resolveSymbolProfile(resolvedActiveSymbol);
  const activeDecision = workspace.decisionsByStrategy[activeStrategyId]?.[resolvedActiveSymbol] ?? {
    symbol: resolvedActiveSymbol,
    action: 'HOLD' as const,
    confidence: 0.5,
    rationale: 'Evaluating symbol state.',
    contributions: [],
  };
  const activePosition = activePortfolio.positions[resolvedActiveSymbol] ?? {
    symbol: resolvedActiveSymbol,
    quantity: 0,
    avgEntryPrice: 0,
    marketPrice: latestCandle.close,
    openedAtIndex: 0,
    unrealizedPnl: 0,
    unrealizedPnlPct: 0,
  };

  const isInspectingExternal = inspectedTicker !== null;
  const displayedSymbol = inspectedTicker ? inspectedTicker.symbol : resolvedActiveSymbol;
  const displayedTitle = inspectedTicker
    ? `${inspectedTicker.symbol} · ${inspectedTicker.sourceLabel}`
    : `${resolvedActiveSymbol} · ${activeProfile.name}`;
  const displayedAssetClass = inspectedTicker
    ? 'Discovery Inspection (Read-Only)'
    : `${activeProfile.assetClass} · ${activeProfile.sector}`;
  const displayedCandles = inspectedTicker ? inspectedTicker.candles : activeCandles;
  const displayedLatestCandle = displayedCandles[displayedCandles.length - 1] ?? latestCandle;
  const displayedPrevCandle = displayedCandles[Math.max(0, displayedCandles.length - 2)] ?? displayedLatestCandle;
  const priceChange = displayedLatestCandle.close - displayedPrevCandle.close;
  const priceChangePct = (priceChange / Math.max(0.01, displayedPrevCandle.close)) * 100;

  const sleeveSummaries = useMemo(() => {
    return STRATEGY_LIST.map((strat) => {
      const portfolio = workspace.sleeves[strat.id];
      const equity = computeTotalEquity(portfolio, workspace.candlesBySymbol);
      const s = computePortfolioStats(portfolio, equity);
      const openCount = Object.values(portfolio.positions).filter((p) => p.quantity > 0).length;
      return {
        strategy: strat,
        portfolio,
        equity,
        stats: s,
        openCount,
      };
    });
  }, [workspace]);

  const activeSummary =
    sleeveSummaries.find((s) => s.strategy.id === activeStrategyId) ?? sleeveSummaries[0];

  const totalEquity = activeSummary.equity;
  const stats = activeSummary.stats;
  const metaAllocatorStats = useMemo(
    () => computeAllocatorStats(workspace.metaAllocator),
    [workspace.metaAllocator]
  );

  const simBaseResearchMarket = useMemo(() => {
    if (feedMode === 'alpaca') return null;
    const panel: Record<SymbolId, Candle[]> = {};
    for (const sym of RESEARCH_UNIVERSE_IDS) {
      const { rawCandles } = generateRawSeries(sym, 160, resetSalt);
      panel[sym] = enrichMarketIntelligence(rawCandles);
    }
    return panel;
  }, [feedMode, resetSalt]);

  const simResearchBundle = useMemo(() => {
    if (!simBaseResearchMarket || (activeTab !== 'risk' && activeTab !== 'backtest')) {
      return null;
    }
    const mergedPanel: Record<SymbolId, Candle[]> = {
      ...simBaseResearchMarket,
      ...workspace.candlesBySymbol,
    };
    const researchEligibility = evaluateUniverseEligibility(mergedPanel);
    const spectralControl = computeSpectralControlSummary(mergedPanel, {
      lookbackBars: 120,
      positions: activePortfolio.positions,
      totalEquity,
    });
    const informationTheory =
      activeTab === 'backtest'
        ? computeInformationTheoryDiagnostics({
            marketBySymbol: mergedPanel,
            attributionRecords: activePortfolio.attributionLog,
            maxBarsPerSymbol: 160,
          })
        : null;
    return { researchEligibility, spectralControl, informationTheory };
  }, [
    simBaseResearchMarket,
    workspace.candlesBySymbol,
    activeTab,
    activePortfolio.positions,
    activePortfolio.attributionLog,
    totalEquity,
  ]);

  const simLiveQuant = useMemo<LiveQuantControlSummary | null>(() => {
    if (feedMode === 'alpaca' || activeTab !== 'desk') return null;
    const panel: Record<SymbolId, Candle[]> = {
      ...(simBaseResearchMarket ?? {}),
      ...workspace.candlesBySymbol,
    };
    const trades = STRATEGY_LIST.flatMap((s) => workspace.sleeves[s.id]?.trades ?? []);
    const attributionRecords = STRATEGY_LIST.flatMap(
      (s) => workspace.sleeves[s.id]?.attributionLog ?? []
    );
    return computeCrossSectionalQuantSignals(panel, {
      roundTripCostBps: (strategyConfigs[activeStrategyId]?.feeBps ?? 1) * 2 + 2,
      trades,
      attributionRecords,
    });
  }, [
    feedMode,
    activeTab,
    simBaseResearchMarket,
    workspace.candlesBySymbol,
    workspace.sleeves,
    strategyConfigs,
    activeStrategyId,
  ]);

  const activeSpectralSummary =
    feedMode === 'alpaca'
      ? (liveResearchState.spectralControl ?? workspace.metaAllocator.spectralSummary ?? null)
      : (simResearchBundle?.spectralControl ?? workspace.metaAllocator.spectralSummary ?? null);
  const activeResearchEligibility =
    feedMode === 'alpaca'
      ? liveResearchState.researchEligibility
      : (simResearchBundle?.researchEligibility ?? null);
  const activeInformationTheory =
    feedMode === 'alpaca'
      ? liveResearchState.informationTheory
      : (simResearchBundle?.informationTheory ?? null);
  const activeLiveQuant =
    feedMode === 'alpaca' ? liveResearchState.liveQuant : simLiveQuant;
  const eligibleTargetEquities =
    activeResearchEligibility?.tradableEquitySymbols ?? RESEARCH_EQUITY_IDS;
  const pendingEligibleCount = useMemo(
    () => eligibleTargetEquities.filter((sym) => !workspace.candlesBySymbol[sym]).length,
    [eligibleTargetEquities, workspace.candlesBySymbol]
  );

  const handleSnapshotActiveSleeve = () => {
    const cfg = currentStrategyConfig;
    const curve = activePortfolio.equityCurve;
    const benchStart = curve[0]?.benchmarkEquity ?? INITIAL_CAPITAL;
    const benchEnd = curve[curve.length - 1]?.benchmarkEquity ?? INITIAL_CAPITAL;
    const benchReturnPct = ((benchEnd - benchStart) / benchStart) * 100;

    const record: ExperimentRecord = {
      id: `exp-live-${Date.now()}`,
      createdAt: new Date().toISOString(),
      title: `${cfg.name} Live Multi-Asset Sleeve Snapshot`,
      hypothesis: `Evaluating live isolated paper sleeve for ${cfg.name} across ${universeSymbols.length} US equities & ETFs with Risk Gateway limits active.`,
      limitations:
        feedMode === 'alpaca'
          ? `Live Alpaca ${alpacaStatus.feed.toUpperCase()} 15m market feed with local paper sleeves; ${curve.length} recorded equity points.`
          : `Simulated streaming market bars (seed ${resetSalt}); ${curve.length} recorded equity points.`,
      verdict: 'Pending Review',
      strategyId: cfg.id,
      strategyName: cfg.name,
      strategyVersion: cfg.version,
      symbol: 'MULTI-ASSET',
      datasetFingerprint:
        feedMode === 'alpaca'
          ? `alpaca-${alpacaStatus.feed}-15m-b${latestCandle.index}`
          : `live-sim-15m-s${resetSalt}-b${latestCandle.index}`,
      horizonBars: curve.length,
      feeBps: cfg.feeBps,
      parameters: {
        confidenceThreshold: cfg.confidenceThreshold,
        maxPositionPct: cfg.maxPositionPct,
        stopLossPct: cfg.stopLossPct,
        takeProfitPct: cfg.takeProfitPct,
        learningRate: cfg.learningRate,
      },
      metrics: {
        inSampleReturnPct: stats.totalReturnPct,
        outOfSampleReturnPct: stats.totalReturnPct,
        benchmarkReturnPct: benchReturnPct,
        sharpeRatio: stats.sharpeRatio,
        maxDrawdownPct: activePortfolio.maxDrawdownPct,
        winRatePct: stats.winRatePct,
        profitFactor: stats.profitFactor,
        tradeCount: stats.closedCount,
      },
    };
    setExperiments((prev) => [record, ...prev]);
    fetch('/api/experiments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
    }).catch(() => {
      // Fallback to localStorage only
    });
  };

  const openPositions = useMemo(
    () => Object.values(activePortfolio.positions).filter((p) => p.quantity > 0),
    [activePortfolio.positions]
  );

  const breadth = useMemo(
    () => computeMarketBreadth(workspace.candlesBySymbol, resolvedActiveSymbol),
    [workspace.candlesBySymbol, resolvedActiveSymbol]
  );

  const displayedDecision = useMemo(() => {
    if (!inspectedTicker) return activeDecision;
    return evaluateModel(
      inspectedTicker.symbol,
      inspectedTicker.candles,
      currentStrategyConfig,
      activePortfolio.weights,
      false,
      0,
      breadth,
      {
        metaWeights: activePortfolio.metaWeights,
        cusumLocked: activePortfolio.cusumLocked,
        flattenBeforeClose: riskLimits.flattenBeforeClose,
        assumedEquity: totalEquity,
      }
    );
  }, [
    inspectedTicker,
    activeDecision,
    currentStrategyConfig,
    activePortfolio.weights,
    activePortfolio.metaWeights,
    activePortfolio.cusumLocked,
    riskLimits.flattenBeforeClose,
    totalEquity,
    breadth,
  ]);

  const inspectedWfoCheck = useMemo(() => {
    if (!inspectedTicker) return null;
    return runDiscoveredSymbolWalkForward(
      inspectedTicker.symbol,
      inspectedTicker.candles,
      currentStrategyConfig,
      INITIAL_CAPITAL,
      65,
      riskLimits
    );
  }, [inspectedTicker, currentStrategyConfig, riskLimits]);

  const [discoveryLoggedSymbol, setDiscoveryLoggedSymbol] = useState<string | null>(null);

  const handleSaveDiscoveryExperiment = () => {
    if (!inspectedWfoCheck || !inspectedTicker) return;
    const cfg = currentStrategyConfig;
    const record: ExperimentRecord = {
      id: `exp-disc-${Date.now()}-${inspectedWfoCheck.symbol}`,
      createdAt: new Date().toISOString(),
      title: `Discovery Check: ${cfg.name} on ${inspectedWfoCheck.symbol}`,
      hypothesis: `Evaluating ${inspectedTicker.sourceLabel} mover ${inspectedWfoCheck.symbol} out-of-sample using ${cfg.name} before considering watchlist promotion.`,
      limitations: `Read-only external discovery check (${inspectedWfoCheck.horizonBars} bars, ${feedMode === 'alpaca' ? 'Alpaca IEX' : 'Simulated'}); not routed to core sleeves.`,
      verdict:
        inspectedWfoCheck.outOfSampleSharpe >= 0.8 && inspectedWfoCheck.outOfSampleReturnPct > 0
          ? 'Validated'
          : 'Pending Review',
      strategyId: cfg.id,
      strategyName: cfg.name,
      strategyVersion: cfg.version,
      symbol: inspectedWfoCheck.symbol,
      datasetFingerprint: inspectedWfoCheck.datasetFingerprint,
      horizonBars: inspectedWfoCheck.horizonBars,
      feeBps: cfg.feeBps,
      parameters: {
        confidenceThreshold: cfg.confidenceThreshold,
        maxPositionPct: cfg.maxPositionPct,
        stopLossPct: cfg.stopLossPct,
        takeProfitPct: cfg.takeProfitPct,
        learningRate: cfg.learningRate,
      },
      metrics: {
        inSampleReturnPct: inspectedWfoCheck.inSampleReturnPct,
        outOfSampleReturnPct: inspectedWfoCheck.outOfSampleReturnPct,
        benchmarkReturnPct: inspectedWfoCheck.benchmarkOosReturnPct,
        sharpeRatio: inspectedWfoCheck.outOfSampleSharpe,
        maxDrawdownPct: inspectedWfoCheck.maxDrawdownPct,
        winRatePct: inspectedWfoCheck.winRatePct,
        profitFactor: inspectedWfoCheck.profitFactor,
        tradeCount: inspectedWfoCheck.tradeCount,
      },
    };
    setExperiments((prev) => [record, ...prev]);
    setDiscoveryLoggedSymbol(inspectedWfoCheck.symbol);
    window.setTimeout(() => {
      setDiscoveryLoggedSymbol((curr) => (curr === inspectedWfoCheck.symbol ? null : curr));
    }, 1800);
    fetch('/api/experiments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
    }).catch(() => {
      // Fallback to localStorage only
    });
  };

  const opportunities = useMemo(
    () =>
      rankMarketOpportunities(
        workspace.candlesBySymbol,
        workspace.decisionsByStrategy[activeStrategyId],
        activeLiveQuant?.symbols
      ),
    [workspace.candlesBySymbol, workspace.decisionsByStrategy, activeStrategyId, activeLiveQuant]
  );

  const investedValue = totalEquity - activePortfolio.cash;
  const investedPct = totalEquity > 0 ? (investedValue / totalEquity) * 100 : 0;

  const hasAnyOpenPositions = useMemo(
    () =>
      STRATEGY_LIST.some((strat) =>
        Object.values(workspace.sleeves[strat.id].positions).some((p) => p.quantity > 0)
      ),
    [workspace.sleeves]
  );

  const equitySeriesForChart = useMemo(
    () =>
      STRATEGY_LIST.map((strat) => ({
        id: strat.id,
        label: strat.name,
        curve: workspace.sleeves[strat.id].equityCurve,
      })),
    [workspace.sleeves]
  );

  const navItems: { id: NavTab; label: string; icon: React.ReactNode }[] = [
    { id: 'desk', label: 'Live Desk', icon: <Activity className="w-4 h-4" /> },
    { id: 'strategy', label: 'Strategy & Weights', icon: <Sliders className="w-4 h-4" /> },
    { id: 'ledger', label: 'Execution Ledger', icon: <BookOpen className="w-4 h-4" /> },
    { id: 'risk', label: 'Risk & Governance', icon: <Shield className="w-4 h-4" /> },
    { id: 'backtest', label: 'Walk-Forward Lab', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'shadow', label: 'Shadow Forensics', icon: <FileSpreadsheet className="w-4 h-4" /> },
    { id: 'experiments', label: 'Experiments', icon: <FlaskConical className="w-4 h-4" /> },
  ];

  const activeTabLabel = navItems.find((n) => n.id === activeTab)?.label ?? 'Live Desk';

  const SidebarContent = (
    <div className="flex flex-col h-full">
      <div className="px-5 h-14 flex items-center justify-between border-b border-stone-200/90 dark:border-amber-500/15 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            aria-hidden="true"
            className="w-2.5 h-2.5 rotate-45 border border-amber-600 dark:border-amber-400 bg-amber-500/20 shrink-0"
          />
          <span className="font-display text-base font-bold tracking-tight text-stone-900 dark:text-amber-50 whitespace-nowrap">
            Trading-Czar
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-[2px] text-stone-500 hover:text-stone-900 dark:hover:text-amber-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/45"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav
        aria-label="Primary navigation"
        className="p-3 space-y-1 border-b border-stone-200/90 dark:border-amber-500/15 shrink-0"
      >
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                playHudClick();
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-[2px] transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/45 ${
                active
                  ? 'bg-amber-600 text-white dark:bg-amber-500/16 dark:text-amber-300 dark:ring-1 dark:ring-amber-400/40'
                  : 'text-stone-600 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-amber-500/8 hover:text-stone-900 dark:hover:text-amber-100'
              }`}
            >
              <span className="flex items-center gap-2.5">
                {item.icon}
                <span>{item.label}</span>
              </span>
              {item.id === 'experiments' && experiments.length > 0 && (
                <span className="font-mono text-[10px] opacity-75">{experiments.length}</span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="flex-1 overflow-hidden p-3 flex flex-col min-h-0">
        <div className="px-2 pb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Market Watchlist
          </span>
          <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
            {universeSymbols.length} tracked
          </span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handlePromoteTicker(tickerInput);
          }}
          className="px-1 pb-2 flex items-center gap-1.5"
        >
          <input
            type="text"
            value={tickerInput}
            onChange={(e) => {
              setTickerInput(e.target.value.toUpperCase());
              if (universeNotice) setUniverseNotice(null);
            }}
            placeholder="Add ticker (e.g. PLTR)"
            maxLength={7}
            aria-label="Add US stock or ETF ticker to watchlist"
            className="flex-1 min-w-0 h-7 px-2 rounded-md text-xs font-mono uppercase bg-slate-50 dark:bg-[#070B12] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:normal-case placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
          />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={promotingSymbol !== null || tickerInput.trim().length === 0}
            className="h-7 px-2 text-[11px] shrink-0"
          >
            <Plus className="w-3 h-3" />
            {promotingSymbol ? '...' : 'Add'}
          </Button>
        </form>

        {universeSymbols.length > 8 && (
          <div className="px-1 pb-2 relative">
            <Search className="w-3 h-3 text-slate-400 absolute left-3 top-2 pointer-events-none" />
            <input
              type="text"
              value={watchlistQuery}
              onChange={(e) => setWatchlistQuery(e.target.value)}
              placeholder="Filter symbol or sector..."
              aria-label="Filter tracked watchlist"
              className="w-full h-7 pl-7 pr-2 rounded-md text-[11px] bg-slate-50/70 dark:bg-[#070B12]/70 border border-slate-200/80 dark:border-slate-800/80 text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-sky-500/40"
            />
          </div>
        )}

        {universeNotice && (
          <div
            role="status"
            aria-live="polite"
            className="mx-1 mb-2 px-2 py-1.5 rounded text-[11px] text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/20"
          >
            {universeNotice}
          </div>
        )}

        <div className="space-y-1 flex-1 overflow-y-auto pr-0.5">
          {universeSymbols
            .map((sym) => resolveSymbolProfile(sym))
            .filter((profile) => {
              const q = watchlistQuery.trim().toLowerCase();
              if (!q) return true;
              return (
                profile.id.toLowerCase().includes(q) ||
                profile.name.toLowerCase().includes(q) ||
                profile.sector.toLowerCase().includes(q)
              );
            })
            .map((profile) => {
              const cList = workspace.candlesBySymbol[profile.id] ?? [];
              if (cList.length === 0) return null;
              const last = cList[cList.length - 1];
              const prev = cList[Math.max(0, cList.length - 2)];
              const pct = ((last.close - prev.close) / Math.max(0.01, prev.close)) * 100;
              const pos = activePortfolio.positions[profile.id];
              const hasOpenInAnySleeve = STRATEGY_LIST.some(
                (s) => (workspace.sleeves[s.id]?.positions?.[profile.id]?.quantity ?? 0) > 0
              );
              const canRemove = profile.id !== 'SPY' && !hasOpenInAnySleeve;
              const isSelected = !isInspectingExternal && resolvedActiveSymbol === profile.id;

              const sparkSlice = cList.slice(-16);
              let sMin = Infinity;
              let sMax = -Infinity;
              for (const c of sparkSlice) {
                if (c.close < sMin) sMin = c.close;
                if (c.close > sMax) sMax = c.close;
              }
              const sRange = Math.max(0.0001, sMax - sMin);
              const sparkPoints = sparkSlice
                .map((c, idx) => {
                  const x = (idx / Math.max(1, sparkSlice.length - 1)) * 42;
                  const y = 16 - ((c.close - sMin) / sRange) * 14;
                  return `${x.toFixed(1)},${y.toFixed(1)}`;
                })
                .join(' ');
              const sparkUp =
                sparkSlice.length >= 2
                  ? sparkSlice[sparkSlice.length - 1].close >= sparkSlice[0].close
                  : pct >= 0;

              return (
                <div
                  key={profile.id}
                  className={`group flex items-center justify-between px-2.5 py-2 rounded-[2px] text-left transition-colors ${
                    isSelected
                      ? 'bg-amber-500/12 text-stone-900 ring-1 ring-amber-600/35 dark:bg-amber-500/12 dark:text-amber-50 dark:ring-amber-400/40'
                      : 'hover:bg-stone-50 dark:hover:bg-amber-500/[0.06] text-stone-700 dark:text-stone-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setInspectedTicker(null);
                      setActiveSymbol(profile.id);
                      setActiveTab('desk');
                      setMobileMenuOpen(false);
                    }}
                    className="flex-1 min-w-0 flex items-center justify-between text-left rounded cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <span>{profile.id}</span>
                        {(pos?.quantity ?? 0) > 0 && (
                          <span className="text-[10px] font-mono font-normal text-sky-600 dark:text-sky-400">
                            · Long
                          </span>
                        )}
                        {last.close < 10 && (
                          <span
                            title="Sub-$10 micro-cap: higher % volatility can skew ATR stops and equal-weight benchmark"
                            className="text-[10px] font-mono font-normal text-amber-600 dark:text-amber-400"
                          >
                            &lt;$10
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {profile.name}
                      </div>
                    </div>

                    <svg
                      viewBox="0 0 42 18"
                      aria-hidden="true"
                      className="w-10 h-4 shrink-0 mx-1.5 overflow-visible"
                    >
                      <polyline
                        fill="none"
                        strokeWidth={1.35}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={sparkPoints}
                        className={
                          sparkUp
                            ? 'stroke-emerald-500/80 dark:stroke-emerald-400/85'
                            : 'stroke-rose-500/80 dark:stroke-rose-400/85'
                        }
                      />
                    </svg>

                    <div className="text-right shrink-0">
                      <div className="text-xs font-mono font-medium text-slate-900 dark:text-slate-100">
                        ${last.close.toFixed(2)}
                      </div>
                      <div
                        className={`text-[11px] font-mono ${
                          pct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {pct >= 0 ? '+' : ''}
                        {pct.toFixed(2)}%
                      </div>
                    </div>
                  </button>
                  {canRemove && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveTicker(profile.id)}
                      title={`Remove ${profile.id} from active watchlist`}
                      aria-label={`Remove ${profile.id} from watchlist`}
                      className="ml-1.5 p-0.5 rounded text-slate-400 opacity-0 group-hover:opacity-100 hover:text-rose-500 focus:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45 transition-opacity cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
        </div>
      </div>

      <div className="p-4 border-t border-slate-200/80 dark:border-slate-800/80 text-xs text-slate-500 dark:text-slate-400 shrink-0">
        <div>
          {feedMode === 'alpaca'
            ? `Alpaca ${alpacaStatus.feed.toUpperCase()} Live Feed · Durable Paper`
            : 'Simulated Feed · Paper Mode'}
        </div>
        <div className="mt-0.5 font-mono">
          {riskLimits.halted
            ? 'Gateway Halted (Exits Open)'
            : latestCandle.isRegularHours
              ? 'US Session Open (09:30–16:00)'
              : 'Extended Hours (Entries Gated)'}
        </div>
        {feedMode === 'alpaca' && liveServerMeta.serverTimeEt && (
          <div className="mt-0.5 font-mono text-[11px] text-slate-400 dark:text-slate-500">
            Server {liveServerMeta.serverTimeEt}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
    <div className="min-h-screen flex desk-canvas-bg text-stone-900 dark:text-stone-100">
      <CommandBootSequence
        universeCount={universeSymbols.length}
        sleeveCount={STRATEGY_LIST.length}
        feedLabel={
          feedMode === 'alpaca'
            ? `Alpaca ${alpacaStatus.feed.toUpperCase()} Live`
            : 'Simulated Desk'
        }
        brokerConnected={Boolean(liveServerMeta.omsStatus?.brokerConnected)}
        paperLocked={liveServerMeta.omsStatus?.paperOnlyLocked ?? alpacaStatus.paperOnlyLocked}
        replayToken={bootReplayToken}
      />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2.5 focus:left-2.5 focus:z-50 focus:px-3 focus:py-1.5 focus:rounded-[2px] focus:bg-amber-600 focus:text-white dark:focus:bg-amber-500 dark:focus:text-slate-950 focus:text-xs focus:font-medium focus:shadow-md focus:outline-none focus:ring-2 focus:ring-amber-400"
      >
        Skip to main content
      </a>
      <aside className="hidden lg:block w-68 shrink-0 bg-white/95 dark:bg-[#05070B]/95 border-r border-stone-200/90 dark:border-amber-500/15 backdrop-blur-md">
        <div className="sticky top-0 h-screen">{SidebarContent}</div>
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-68 max-w-[82vw] bg-white dark:bg-[#05070B] border-r border-stone-200/90 dark:border-amber-500/20 h-full">
            {SidebarContent}
          </aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 bg-white/92 dark:bg-[#05070B]/92 backdrop-blur-md border-b border-stone-200/90 dark:border-amber-500/18 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Button
              variant="outline"
              size="icon"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden"
            >
              <Menu className="w-4 h-4" />
            </Button>
            <div className="flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400 truncate">
              <span className="font-display font-semibold text-stone-900 dark:text-amber-50 whitespace-nowrap">
                Trading-Czar
              </span>
              <span aria-hidden="true" className="text-amber-600/50 dark:text-amber-500/40">/</span>
              <span className="whitespace-nowrap">{activeTabLabel}</span>
              <span aria-hidden="true" className="text-amber-600/50 dark:text-amber-500/40">/</span>
              <span className="whitespace-nowrap text-stone-700 dark:text-stone-200">
                {currentStrategyConfig.name}
              </span>
              {activeTab === 'desk' && (
                <>
                  <span aria-hidden="true" className="text-amber-600/50 dark:text-amber-500/40">/</span>
                  <span className="font-mono font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                    {displayedSymbol}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant={isRunning ? 'destructive' : 'primary'}
              size="sm"
              onClick={() => {
                playHudClick();
                handleToggleStartPause();
              }}
            >
              {isRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {isRunning ? 'Pause AI' : 'Start AI'}
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setBootReplayToken((n) => n + 1)}
              title="Replay initialization sequence"
              className="hidden sm:inline-flex font-mono text-[11px]"
            >
              Boot
            </Button>

            <Button
              variant="outline"
              size="icon"
              onClick={() => {
                const next = !hudSoundOn;
                setHudSoundEnabled(next);
                setHudSoundOn(next);
                if (next) playHudClick();
              }}
              aria-label={hudSoundOn ? 'Mute HUD audio cues' : 'Enable HUD audio cues'}
              title={hudSoundOn ? 'Audio cues On (click to mute)' : 'Audio cues Off (click to enable)'}
            >
              {hudSoundOn ? (
                <Volume2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              ) : (
                <VolumeX className="w-3.5 h-3.5" />
              )}
            </Button>

            <Button
              variant="outline"
              size="icon"
              onClick={() => {
                playHudClick();
                setDarkMode((d) => !d);
              }}
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </Button>
          </div>
        </header>
        {(alpacaFeedError || (feedMode === 'alpaca' && liveServerMeta.heartbeatAlert)) && (
          <div
            role="alert"
            aria-live="polite"
            className="bg-rose-50 dark:bg-rose-950/40 border-b border-rose-200 dark:border-rose-800/60 px-6 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-4"
          >
            <span>{alpacaFeedError ?? liveServerMeta.heartbeatAlert}</span>
            <div className="flex items-center gap-3 shrink-0">
              {feedMode === 'alpaca' && (
                <button
                  type="button"
                  onClick={() => void syncAlpacaLiveWorkspace(false, false)}
                  className="rounded-xs underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/50"
                >
                  Retry Sync
                </button>
              )}
              {alpacaFeedError && (
                <button
                  type="button"
                  onClick={() => setAlpacaFeedError(null)}
                  className="rounded-xs underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/50"
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>
        )}

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-5 focus:outline-none"
        >
          <Surface className="px-4 py-2.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {alpacaStatus.configured && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleToggleFeedMode}
                    disabled={alpacaSyncing}
                    title="Switch Live Desk between real Alpaca IEX bars and simulated bars (orders always remain local paper)"
                    className="font-mono"
                  >
                    <span
                      aria-hidden="true"
                      className={`inline-block w-1.5 h-1.5 rounded-full ${
                        feedMode === 'alpaca'
                          ? 'bg-emerald-500 dark:bg-emerald-400'
                          : 'bg-slate-400 dark:bg-slate-500'
                      }`}
                    />
                    {alpacaSyncing
                      ? 'Syncing...'
                      : feedMode === 'alpaca'
                        ? `Feed: Alpaca ${alpacaStatus.feed.toUpperCase()}`
                        : 'Feed: Simulated'}
                  </Button>
                )}

                <Button
                  variant="outline"
                  size="sm"
                  onClick={advanceMarketBar}
                  disabled={alpacaSyncing}
                >
                  <StepForward className="w-3.5 h-3.5" />
                  {feedMode === 'alpaca' ? 'Sync Live' : 'Step Bar'}
                </Button>

                {hasAnyOpenPositions && (
                  <Button
                    variant="amber"
                    size="sm"
                    onClick={handleEmergencyFlatten}
                    disabled={alpacaSyncing}
                    title="Close all open long positions across all three strategy sleeves"
                  >
                    Flatten All
                  </Button>
                )}

                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleReset}
                  title="Reset all strategy sleeves to $100,000 cash"
                  aria-label="Reset portfolio sleeves"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">Pace</span>
                  <SegmentedControl<number>
                    ariaLabel="Simulation bar pace"
                    value={speedMs}
                    onChange={setSpeedMs}
                    mono
                    options={[
                      { value: 1200, label: '1x' },
                      { value: 650, label: '2x' },
                      { value: 260, label: '5x' },
                    ]}
                  />
                </div>

                <div className="h-4 w-px bg-slate-200 dark:bg-slate-800 hidden sm:block" aria-hidden="true" />

                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Auto-Trade
                  </span>
                  <Switch
                    ariaLabel="Toggle autonomous AI execution"
                    checked={autoExecuteAI}
                    onCheckedChange={(nextVal) => {
                      setAutoExecuteAI(nextVal);
                      syncLiveConfig({ autoExecuteAI: nextVal });
                    }}
                    statusLabel={autoExecuteAI ? 'On' : 'Off'}
                  />
                </div>
              </div>
            </div>

            {macroContext && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span>
                    Macro Regime:{' '}
                    <strong
                      className={
                        macroContext.macroStance === 'Stress'
                          ? 'text-rose-600 dark:text-rose-400'
                          : macroContext.macroStance === 'Elevated'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                      }
                    >
                      {macroContext.macroStance}
                    </strong>{' '}
                    ({Math.round(macroContext.exposureScale * 100)}% Cap)
                  </span>
                  {macroContext.vixLevel !== null && (
                    <span>VIX {macroContext.vixLevel.toFixed(2)}</span>
                  )}
                  {macroContext.yield10yPct !== null && (
                    <span>US 10Y {macroContext.yield10yPct.toFixed(2)}%</span>
                  )}
                  {macroContext.yieldCurve10y2yPct !== null && (
                    <span>
                      2s10s Spread {macroContext.yieldCurve10y2yPct >= 0 ? '+' : ''}
                      {macroContext.yieldCurve10y2yPct.toFixed(2)}%
                    </span>
                  )}
                  {macroContext.hyCreditSpreadPct !== null && (
                    <span>HY OAS {macroContext.hyCreditSpreadPct.toFixed(2)}%</span>
                  )}
                  {macroContext.dxyLevel !== null && (
                    <span>DXY {macroContext.dxyLevel.toFixed(1)}</span>
                  )}
                </div>
                <div>
                  {feedMode === 'alpaca'
                    ? volumeFeedMode === 'alpaca-iex+yahoo'
                      ? 'Bars: Alpaca IEX + Yahoo Consol. Vol'
                      : volumeFeedMode === 'alpaca-sip'
                        ? 'Bars: Alpaca SIP Consol.'
                        : 'Bars: Alpaca IEX'
                    : 'Bars: Simulated + Public Macro'}
                </div>
              </div>
            )}
          </Surface>

          <TelemetryCoreRing
            equity={
              liveServerMeta.omsStatus?.brokerConnected &&
              typeof liveServerMeta.omsStatus.brokerEquity === 'number'
                ? liveServerMeta.omsStatus.brokerEquity
                : totalEquity
            }
            investedPct={investedPct}
            dayOrReturnPct={
              liveServerMeta.omsStatus?.brokerConnected &&
              typeof liveServerMeta.omsStatus.brokerDayPnlPct === 'number'
                ? liveServerMeta.omsStatus.brokerDayPnlPct * 100
                : stats.totalReturnPct
            }
            dayOrReturnLabel={
              liveServerMeta.omsStatus?.brokerConnected &&
              typeof liveServerMeta.omsStatus.brokerDayPnlPct === 'number'
                ? 'Broker Day'
                : 'Sleeve Return'
            }
            isRunning={isRunning}
            autoExecuteAI={autoExecuteAI}
            openPositions={openPositions.length}
            stopOrdersCount={liveServerMeta.omsStatus?.openStopCount ?? null}
            discrepancyCount={liveServerMeta.omsStatus?.discrepancyCount ?? 0}
            brokerConnected={Boolean(liveServerMeta.omsStatus?.brokerConnected)}
            paperLocked={liveServerMeta.omsStatus?.paperOnlyLocked ?? alpacaStatus.paperOnlyLocked}
            macroStance={macroContext?.macroStance ?? null}
            effectiveBets={activeSpectralSummary?.effectiveIndependentBets ?? null}
            symbolCount={activeSpectralSummary?.symbolCount ?? null}
            strategyName={currentStrategyConfig.name}
            onToggleRun={() => {
              playHudClick();
              handleToggleStartPause();
            }}
            onJumpToRisk={() => {
              playHudClick();
              setActiveTab('risk');
            }}
          />

          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="relative desk-surface hud-brackets rounded-[2px] px-5 py-4 overflow-hidden">
              <BorderBeam active={isRunning} />
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Sleeve Net Equity · {currentStrategyConfig.name}
              </div>
              <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                <AnimatedNumber
                  value={totalEquity}
                  format={(v) =>
                    `$${v.toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}`
                  }
                />
              </div>
              <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Cash ${activePortfolio.cash.toLocaleString('en-US', { maximumFractionDigits: 0 })} · {investedPct.toFixed(0)}% Invested
              </div>
            </div>

            <div className="desk-surface rounded-lg px-5 py-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Sleeve Return &amp; Alpha
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setOpenMetricHelp((prev) => (prev === 'return' ? null : 'return'))
                  }
                  aria-label="Explain Return and Alpha metrics"
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </button>
              </div>
              <div
                className={`mt-1 text-2xl font-mono font-semibold tabular-nums ${
                  stats.totalReturnPct >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                <AnimatedNumber
                  value={stats.totalReturnPct}
                  format={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`}
                />
              </div>
              <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Alpha vs. Bench {stats.alphaPct >= 0 ? '+' : ''}
                {stats.alphaPct.toFixed(2)}% · Fees ${activePortfolio.totalFees.toFixed(2)}
              </div>
              <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Realized {stats.realizedPnl >= 0 ? '+' : ''}${stats.realizedPnl.toFixed(2)} · Open{' '}
                {stats.unrealizedPnl >= 0 ? '+' : ''}${stats.unrealizedPnl.toFixed(2)}
              </div>
              {openMetricHelp === 'return' && (
                <p className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                  <strong>Alpha vs. Bench</strong> shows how much better (or worse) the AI did than simply buying and holding the {universeSymbols.length}-ticker active universe equally over the same window.
                </p>
              )}
            </div>

            <div className="desk-surface rounded-lg px-5 py-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Risk-Adjusted Ratios
                </span>
                <button
                  type="button"
                  onClick={() => setOpenMetricHelp((prev) => (prev === 'risk' ? null : 'risk'))}
                  aria-label="Explain Sharpe, Sortino, Calmar, and Max Drawdown"
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {stats.sharpeSampleReady
                  ? `${stats.sharpeRatio.toFixed(2)} Sharpe`
                  : stats.sharpeSampleCount < 52
                    ? `Warming (${stats.sharpeSampleCount}/52b)`
                    : `Warming (${stats.sharpeActiveBars}/16 act)`}
              </div>
              <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {stats.sharpeSampleReady
                  ? `Sortino ${stats.sortinoRatio.toFixed(2)}`
                  : 'Sortino Warming'}{' '}
                · Calmar {stats.calmarRatio.toFixed(2)} · DD -
                {activePortfolio.maxDrawdownPct.toFixed(2)}%
              </div>
              {openMetricHelp === 'risk' && (
                <p className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                  <strong>Sharpe</strong> grades return vs. total volatility only after at least 52 observed 15m bars (2 full sessions) and 16 active mark-to-market bars to prevent tiny-sample annualization spikes. <strong>Sortino</strong> only penalizes losing drops. <strong>Calmar</strong> compares gain to <strong>Max Drawdown</strong>.
                </p>
              )}
            </div>

            <div className="desk-surface rounded-lg px-5 py-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Closed Trade Accuracy
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setOpenMetricHelp((prev) => (prev === 'accuracy' ? null : 'accuracy'))
                  }
                  aria-label="Explain Win Rate and Profit Factor"
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {stats.winRatePct.toFixed(1)}% Win
              </div>
              <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {stats.closedCount} Closed · PF{' '}
                {stats.hasZeroLosses ? '∞' : stats.profitFactor.toFixed(2)}
              </div>
              {openMetricHelp === 'accuracy' && (
                <p className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                  <strong>Profit Factor</strong> is total dollars won divided by total dollars lost. Displays ∞ when winners have zero offsetting losses.
                </p>
              )}
            </div>
          </section>

          {activeTab === 'desk' && (
            <>
              <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {sleeveSummaries.map((item) => {
                  const selected = item.strategy.id === activeStrategyId;
                  return (
                    <button
                      key={item.strategy.id}
                      type="button"
                      onClick={() => handleSelectStrategy(item.strategy.id)}
                      className={`text-left px-4 py-3.5 rounded-[2px] transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/45 ${
                        selected
                          ? 'desk-surface hud-brackets ring-1 ring-amber-600/50 dark:ring-amber-400/55 dark:bg-amber-500/[0.06]'
                          : 'desk-surface opacity-85 hover:opacity-100'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {item.strategy.name}
                        </span>
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums ${
                            item.stats.totalReturnPct >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {item.stats.totalReturnPct >= 0 ? '+' : ''}
                          {item.stats.totalReturnPct.toFixed(2)}%
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        <span>${item.equity.toLocaleString('en-US', { maximumFractionDigits: 0 })}</span>
                        <span>
                          {item.stats.sharpeSampleReady
                            ? `Sharpe ${item.stats.sharpeRatio.toFixed(2)}`
                            : item.stats.sharpeSampleCount < 52
                              ? `Sharpe ${item.stats.sharpeSampleCount}/52b`
                              : `Sharpe ${item.stats.sharpeActiveBars}/16a`}{' '}
                          · {item.openCount} open · {item.portfolio.trades.length} fills
                        </span>
                      </div>
                    </button>
                  );
                })}
              </section>

              <Surface as="section" className="px-5 py-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Czar Causal Meta-Allocator
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                      ·
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-violet-700 dark:text-violet-300">
                      Regime {workspace.metaAllocator.activeRegime.replace('_', ' ')} ·{' '}
                      {workspace.metaAllocator.updates} hedge updates
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-mono tabular-nums">
                    <span className="text-slate-900 dark:text-slate-100 font-semibold">
                      ${workspace.metaAllocator.equity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                    <span
                      className={
                        metaAllocatorStats.totalReturnPct >= 0
                          ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                          : 'text-rose-600 dark:text-rose-400 font-semibold'
                      }
                    >
                      {metaAllocatorStats.totalReturnPct >= 0 ? '+' : ''}
                      {metaAllocatorStats.totalReturnPct.toFixed(2)}% (Alpha{' '}
                      {metaAllocatorStats.alphaPct >= 0 ? '+' : ''}
                      {metaAllocatorStats.alphaPct.toFixed(2)}%)
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {metaAllocatorStats.sharpeSampleReady
                        ? `Sharpe ${metaAllocatorStats.sharpeRatio.toFixed(2)}`
                        : metaAllocatorStats.sharpeSampleCount < 52
                          ? `Warming ${metaAllocatorStats.sharpeSampleCount}/52b`
                          : `Warming ${metaAllocatorStats.sharpeActiveBars}/16 act`}{' '}
                      · DD -{workspace.metaAllocator.maxDrawdownPct.toFixed(2)}%
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex-1 min-w-[200px] h-1.5 rounded-full overflow-hidden bg-slate-100 dark:bg-[#070B12] flex">
                    <div
                      className="h-full bg-sky-500 dark:bg-sky-400 transition-all duration-200"
                      style={{
                        width: `${(workspace.metaAllocator.currentWeights['neural-perceptron'] * 100).toFixed(1)}%`,
                      }}
                    />
                    <div
                      className="h-full bg-amber-500 dark:bg-amber-400 transition-all duration-200"
                      style={{
                        width: `${(workspace.metaAllocator.currentWeights['mean-reversion'] * 100).toFixed(1)}%`,
                      }}
                    />
                    <div
                      className="h-full bg-emerald-500 dark:bg-emerald-400 transition-all duration-200"
                      style={{
                        width: `${(workspace.metaAllocator.currentWeights['regime-ensemble'] * 100).toFixed(1)}%`,
                      }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block w-2 h-2 rounded-xs bg-sky-500 dark:bg-sky-400" />
                        Momentum{' '}
                        {strategyConfigs['neural-perceptron']?.sleeveMode === 'shadow-only'
                          ? 'SHADOW'
                          : `${(workspace.metaAllocator.currentWeights['neural-perceptron'] * 100).toFixed(0)}%`}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block w-2 h-2 rounded-xs bg-amber-500 dark:bg-amber-400" />
                        Mean-Rev{' '}
                        {strategyConfigs['mean-reversion']?.sleeveMode === 'shadow-only'
                          ? 'SHADOW'
                          : `${(workspace.metaAllocator.currentWeights['mean-reversion'] * 100).toFixed(0)}%`}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block w-2 h-2 rounded-xs bg-emerald-500 dark:bg-emerald-400" />
                        Ensemble{' '}
                        {strategyConfigs['regime-ensemble']?.sleeveMode === 'shadow-only'
                          ? 'SHADOW'
                          : `${(workspace.metaAllocator.currentWeights['regime-ensemble'] * 100).toFixed(0)}%`}
                      </span>
                    </div>
                    {activeSpectralSummary && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-500 dark:text-slate-400">
                        <span aria-hidden="true" className="hidden sm:inline text-slate-300 dark:text-slate-700">
                          |
                        </span>
                        <span>
                          Effective Bets{' '}
                          <strong className="font-semibold text-slate-800 dark:text-slate-200">
                            {activeSpectralSummary.effectiveIndependentBets.toFixed(1)}/{activeSpectralSummary.symbolCount}
                          </strong>
                        </span>
                        <span>
                          Entropy{' '}
                          <strong className="font-semibold text-slate-800 dark:text-slate-200">
                            {activeSpectralSummary.spectralEntropy.toFixed(2)}
                          </strong>
                        </span>
                        <span>
                          Spectral Scale{' '}
                          <strong
                            className={`font-semibold ${
                              activeSpectralSummary.diversificationScale >= 0.98
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {activeSpectralSummary.diversificationScale.toFixed(2)}×
                          </strong>
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </Surface>

              <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                <Surface className="lg:col-span-8 flex flex-col">
                  <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80">
                    <div>
                      <div className="flex flex-wrap items-baseline gap-3">
                        <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                          {displayedTitle}
                        </h1>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {displayedAssetClass} ·{' '}
                          {displayedLatestCandle.isRegularHours ? 'Regular Session' : 'Extended Session'} ·{' '}
                          {displayedLatestCandle.sessionWindow}
                        </span>
                        {isInspectingExternal && (
                          <button
                            type="button"
                            onClick={() => setInspectedTicker(null)}
                            className="rounded-xs text-xs font-medium text-sky-600 dark:text-sky-400 underline underline-offset-4 hover:opacity-80 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
                          >
                            Return to {resolvedActiveSymbol}
                          </button>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-3 font-mono text-sm tabular-nums">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          <AnimatedNumber
                            value={displayedLatestCandle.close}
                            format={(v) => `$${v.toFixed(2)}`}
                          />
                        </span>
                        <span
                          className={
                            priceChange >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }
                        >
                          {priceChange >= 0 ? '+' : ''}
                          {priceChange.toFixed(2)} ({priceChangePct >= 0 ? '+' : ''}
                          {priceChangePct.toFixed(2)}%)
                        </span>
                      </div>
                    </div>

                    <div className="text-right font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      <div>15m Institutional Bars</div>
                      <div>
                        {autoExecuteAI ? 'AI Auto-Execution Active' : 'Manual Evaluation Mode'}
                      </div>
                    </div>
                  </div>

                  <PriceChart
                    candles={displayedCandles}
                    trades={isInspectingExternal ? [] : activePortfolio.trades}
                    symbol={displayedSymbol}
                  />
                  <div className="px-5 py-3 border-t border-slate-200/80 dark:border-slate-800/80 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs desk-surface-muted mt-auto">
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Universe Adv / Dec</div>
                      <div className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                        {breadth.advancingCount} / {breadth.decliningCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Above EMA 21</div>
                      <div className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                        {breadth.aboveEma21Pct.toFixed(0)}% ({breadth.dominantRegime})
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Universe Mean RSI</div>
                      <div className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                        {breadth.meanRsi14.toFixed(1)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">SPY Corr · Beta · Residual</div>
                      <div className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                        Corr {breadth.corrToSpy.toFixed(2)} · β {breadth.betaToSpy.toFixed(2)} ·{' '}
                        {breadth.residualZScore20 >= 0 ? '+' : ''}
                        {breadth.residualZScore20.toFixed(2)}σ
                      </div>
                    </div>
                  </div>
                </Surface>

                <Surface className="lg:col-span-4 flex flex-col justify-between">
                  <div>
                    <SurfaceHeader className="py-4">
                      <div>
                        <SurfaceTitle>AI Model Evaluation</SurfaceTitle>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {currentStrategyConfig.name} · v{currentStrategyConfig.version}
                        </div>
                      </div>
                      {(() => {
                        const isSell = displayedDecision.action === 'SELL';
                        const headerProb = isSell
                          ? displayedDecision.confidence
                          : (displayedDecision.buyProb ?? displayedDecision.confidence);
                        return (
                          <div
                            className={`font-mono text-xs font-semibold tabular-nums ${
                              displayedDecision.action === 'BUY'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : isSell
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {displayedDecision.action} · {(headerProb * 100).toFixed(0)}%
                            {displayedDecision.action === 'HOLD' &&
                            displayedDecision.buyProb !== undefined
                              ? ' buy'
                              : ''}
                          </div>
                        );
                      })()}
                    </SurfaceHeader>

                    <div className="p-5 space-y-4">
                      {(() => {
                        const isSell = displayedDecision.action === 'SELL';
                        const gaugeProb = isSell
                          ? displayedDecision.confidence
                          : (displayedDecision.buyProb ?? displayedDecision.confidence);
                        const baseGate = currentStrategyConfig.confidenceThreshold;
                        const effGate = displayedDecision.effectiveEntryThreshold ?? baseGate;
                        const hasGateShift = !isSell && Math.abs(effGate - baseGate) >= 0.005;
                        return (
                          <div>
                            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mb-1.5">
                              <span>
                                {isSell ? 'Exit Conviction' : 'Buy Probability'}{' '}
                                {(gaugeProb * 100).toFixed(0)}%
                              </span>
                              <span>
                                Gate {(effGate * 100).toFixed(0)}%
                                {hasGateShift ? ` (base ${(baseGate * 100).toFixed(0)}%)` : ''}
                              </span>
                            </div>
                            <div className="relative h-2 w-full rounded-full bg-slate-100 dark:bg-[#070B12] overflow-hidden border border-slate-200/70 dark:border-slate-800">
                              <div
                                className={`h-full transition-all duration-200 rounded-full ${
                                  displayedDecision.action === 'BUY'
                                    ? 'bg-emerald-500 dark:bg-emerald-400'
                                    : isSell
                                      ? 'bg-rose-500 dark:bg-rose-400'
                                      : 'bg-sky-500/75 dark:bg-sky-400/75'
                                }`}
                                style={{
                                  width: `${Math.max(4, Math.min(100, gaugeProb * 100))}%`,
                                }}
                              />
                              <div
                                aria-hidden="true"
                                className="absolute top-0 bottom-0 w-0.5 bg-slate-900/70 dark:bg-white/80"
                                style={{
                                  left: `${Math.min(98, Math.max(2, effGate * 100))}%`,
                                }}
                              />
                            </div>
                          </div>
                        );
                      })()}

                      {displayedDecision.metaPassProb !== undefined && (
                        <div className="flex items-center justify-between text-[11px] font-mono px-2.5 py-1.5 rounded desk-surface-muted border border-slate-200/70 dark:border-slate-800/80">
                          <span className="text-slate-500 dark:text-slate-400">
                            Triple-Barrier Meta-Label
                          </span>
                          <span
                            className={`font-semibold tabular-nums ${
                              displayedDecision.metaVetoed
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {(displayedDecision.metaPassProb * 100).toFixed(0)}%{' '}
                            {displayedDecision.metaVetoed ? 'VETOED' : 'APPROVED'}
                          </span>
                        </div>
                      )}

                      {displayedDecision.czarVetoed && (
                        <div className="flex items-center justify-between text-[11px] font-mono px-2.5 py-1.5 rounded desk-surface-muted border border-amber-500/30 dark:border-amber-400/30">
                          <span className="text-slate-500 dark:text-slate-400">
                            Czar 2.1 Fracture/Stall Gate
                          </span>
                          <span className="font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                            VETOED
                          </span>
                        </div>
                      )}

                      {(() => {
                        const q =
                          displayedDecision.quantSignal ??
                          activeLiveQuant?.symbols?.[displayedSymbol];
                        if (!q) return null;
                        const preProb = displayedDecision.preQuantBuyProb;
                        const postProb = displayedDecision.postQuantBuyProb;
                        const deltaScore = displayedDecision.quantScoreDelta ?? q.quantScoreDelta;
                        const sizeMult = displayedDecision.quantSizeScale ?? q.quantSizeScale;
                        return (
                          <div className="px-2.5 py-2 rounded desk-surface-muted border border-slate-200/70 dark:border-slate-800/80 space-y-1.5 text-[11px] font-mono tabular-nums">
                            <div className="flex items-center justify-between">
                              <span className="font-sans font-medium text-slate-600 dark:text-slate-300">
                                Live Cross-Sectional Quant
                              </span>
                              <span
                                className={
                                  q.rleRaw >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                    : 'text-rose-600 dark:text-rose-400 font-semibold'
                                }
                              >
                                RLE {q.rleRaw >= 0 ? '+' : ''}
                                {q.rleRaw.toFixed(3)} · P{Math.round(q.rleRankPct)}
                              </span>
                            </div>
                            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-slate-600 dark:text-slate-300">
                              <span>
                                Pers {q.rlePersistence.toFixed(2)} · IR {q.rleInfoRatio.toFixed(2)}
                              </span>
                              <span className="text-right">
                                LAA {q.laaScore >= 0 ? '+' : ''}
                                {q.laaScore.toFixed(2)}
                              </span>
                              <span>
                                CIS {q.cisScore >= 0 ? '+' : ''}
                                {q.cisScore.toFixed(2)}
                              </span>
                              <span className="text-right">
                                VTP {q.vtpScore >= 0 ? '+' : ''}
                                {q.vtpScore.toFixed(2)}
                                {q.isSqueezeRelease ? ' REL' : ''}
                              </span>
                            </div>
                            {typeof preProb === 'number' && typeof postProb === 'number' && (
                              <div className="pt-1 border-t border-slate-200/60 dark:border-slate-800/70 flex items-center justify-between text-slate-500 dark:text-slate-400">
                                <span>
                                  Prob {(preProb * 100).toFixed(0)}% → {(postProb * 100).toFixed(0)}%
                                </span>
                                <span>
                                  Δ{deltaScore >= 0 ? '+' : ''}
                                  {deltaScore.toFixed(2)} · {sizeMult.toFixed(2)}×
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {displayedDecision.rationale}
                      </p>

                      <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          Feature Signal Breakdown
                        </div>
                        {(() => {
                          const maxAbs = Math.max(
                            0.25,
                            ...displayedDecision.contributions.map((c) => Math.abs(c.contribution))
                          );
                          return displayedDecision.contributions.map((feat) => {
                            const barPct = Math.min(
                              100,
                              (Math.abs(feat.contribution) / maxAbs) * 100
                            );
                            const positive = feat.contribution >= 0;
                            return (
                              <div key={feat.label} className="space-y-1">
                                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs">
                                  <span className="text-slate-700 dark:text-slate-300 shrink-0">
                                    {feat.label}
                                  </span>
                                  <div className="flex items-baseline justify-end gap-2.5 font-mono tabular-nums min-w-0 ml-auto">
                                    <span className="text-slate-500 dark:text-slate-400 text-right break-words min-w-0">
                                      {feat.rawValue}
                                    </span>
                                    <span
                                      className={
                                        positive
                                          ? 'text-emerald-600 dark:text-emerald-400 font-medium w-12 text-right shrink-0'
                                          : 'text-rose-600 dark:text-rose-400 font-medium w-12 text-right shrink-0'
                                      }
                                    >
                                      {positive ? '+' : ''}
                                      {feat.contribution.toFixed(2)}
                                    </span>
                                  </div>
                                </div>
                                <div className="h-1 w-full rounded-full bg-slate-100 dark:bg-[#070B12] overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all duration-200 ${
                                      positive
                                        ? 'bg-emerald-500/75 dark:bg-emerald-400/75'
                                        : 'bg-rose-500/75 dark:bg-rose-400/75'
                                    }`}
                                    style={{ width: `${Math.max(2, barPct)}%` }}
                                  />
                                </div>
                              </div>
                            );
                          });
                        })()}
                      </div>
                    </div>
                  </div>

                  <div className="p-5 border-t border-slate-200/80 dark:border-slate-800/80 space-y-3">
                    {isInspectingExternal ? (
                      <>
                        {inspectedWfoCheck && (
                          <div className="space-y-1.5 text-xs pb-2 border-b border-slate-100 dark:border-slate-800">
                            <div className="flex items-center justify-between">
                              <span className="text-slate-500 dark:text-slate-400">
                                Instant WFO Check ({inspectedWfoCheck.horizonBars}b)
                              </span>
                              <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                                {inspectedWfoCheck.validationFlags.join(' · ')}
                              </span>
                            </div>
                            <div className="flex items-center justify-between font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                              <span>
                                OOS {inspectedWfoCheck.outOfSampleReturnPct >= 0 ? '+' : ''}
                                {inspectedWfoCheck.outOfSampleReturnPct.toFixed(2)}%
                              </span>
                              <span>Sharpe {inspectedWfoCheck.outOfSampleSharpe.toFixed(2)}</span>
                              <span>
                                {inspectedWfoCheck.tradeCount} trades · DD -{inspectedWfoCheck.maxDrawdownPct.toFixed(1)}%
                              </span>
                            </div>
                          </div>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <Button
                            variant="positive"
                            size="md"
                            disabled={promotingSymbol === displayedSymbol}
                            onClick={() => void handlePromoteTicker(displayedSymbol)}
                          >
                            <Plus className="w-3.5 h-3.5" />
                            {promotingSymbol === displayedSymbol ? 'Adding...' : 'Add to Desk'}
                          </Button>
                          <Button variant="primary" size="md" onClick={handleSaveDiscoveryExperiment}>
                            {discoveryLoggedSymbol === displayedSymbol ? 'Logged Run' : 'Log Run'}
                          </Button>
                          <Button variant="outline" size="md" onClick={() => setInspectedTicker(null)}>
                            Back to {resolvedActiveSymbol}
                          </Button>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-500 dark:text-slate-400">
                            Current {resolvedActiveSymbol} Holding
                          </span>
                          <span className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                            {activePosition.quantity > 0
                              ? `${activePosition.quantity} @ $${activePosition.avgEntryPrice.toFixed(2)}`
                              : 'Flat (0 shares)'}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <Button
                            variant="positive"
                            size="md"
                            onClick={() => handleManualOrder('BUY', resolvedActiveSymbol)}
                          >
                            Manual Buy
                          </Button>
                          <Button
                            variant="destructive"
                            size="md"
                            onClick={() => handleManualOrder('SELL', resolvedActiveSymbol)}
                            disabled={activePosition.quantity <= 0}
                          >
                            Close Position
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                </Surface>
              </section>

              <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                <Surface className="lg:col-span-6">
                  <EquityChart
                    sleeves={equitySeriesForChart}
                    activeStrategyId={activeStrategyId}
                    metaAllocatorCurve={workspace.metaAllocator.equityCurve}
                  />
                </Surface>

                <Surface className="lg:col-span-6 flex flex-col">
                  <SurfaceHeader className="py-3.5">
                    <SurfaceTitle>
                      {currentStrategyConfig.name} Positions ({openPositions.length})
                    </SurfaceTitle>
                    <button
                      type="button"
                      onClick={() => setActiveTab('ledger')}
                      className="rounded-xs text-xs font-medium text-sky-600 dark:text-sky-400 hover:opacity-80 underline underline-offset-4 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
                    >
                      View Sleeve Ledger
                    </button>
                  </SurfaceHeader>

                  {openPositions.length === 0 ? (
                    <div className="flex-1 flex flex-col items-center justify-center py-10 px-6 text-center">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        This strategy sleeve is currently 100% cash
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Start the AI Trader or place a manual buy on {resolvedActiveSymbol} to open a position.
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200/80 dark:border-slate-800/80 text-[11px] font-medium text-slate-500 dark:text-slate-400 desk-surface-muted">
                            <th scope="col" className="py-2.5 px-4">Symbol</th>
                            <th scope="col" className="py-2.5 px-4 text-right">Qty</th>
                            <th scope="col" className="py-2.5 px-4 text-right">Avg Entry</th>
                            <th scope="col" className="py-2.5 px-4 text-right">Mark</th>
                            <th scope="col" className="py-2.5 px-4 text-right">Unrealized P&amp;L</th>
                            <th scope="col" className="py-2.5 px-4 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                          {openPositions.map((pos) => (
                            <tr
                              key={pos.symbol}
                              className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                            >
                              <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100">
                                <button
                                  type="button"
                                  onClick={() => setActiveSymbol(pos.symbol)}
                                  className="rounded-xs hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
                                >
                                  {pos.symbol}
                                </button>
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums">{pos.quantity}</td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                                ${pos.avgEntryPrice.toFixed(2)}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                                ${pos.marketPrice.toFixed(2)}
                              </td>
                              <td
                                className={`py-2.5 px-4 text-right font-mono tabular-nums font-medium ${
                                  pos.unrealizedPnl >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {pos.unrealizedPnl >= 0 ? '+' : ''}$
                                {pos.unrealizedPnl.toFixed(2)} ({pos.unrealizedPnlPct >= 0 ? '+' : ''}
                                {(pos.unrealizedPnlPct * 100).toFixed(2)}%)
                              </td>
                              <td className="py-2.5 px-4 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleManualOrder('SELL', pos.symbol)}
                                  className="rounded-xs text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/45"
                                >
                                  Close
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Surface>
              </section>

              <SpectralConstellation3D
                spectralControl={activeSpectralSummary ?? null}
                activeSymbol={resolvedActiveSymbol}
                onSelectSymbol={(sym) => {
                  if (workspace.candlesBySymbol[sym]) {
                    setInspectedTicker(null);
                    setActiveSymbol(sym);
                  }
                }}
                darkMode={darkMode}
              />

              {activeLiveQuant && (
                <Surface as="section">
                  <SurfaceHeader className="py-3.5">
                    <div>
                      <SurfaceTitle>
                        Live Cross-Sectional Quant Telemetry &amp; Paper Diagnostics
                      </SurfaceTitle>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                        {activeLiveQuant.equityCount} equities ({activeLiveQuant.universeCount} total) ·
                        Mean RLE {activeLiveQuant.meanRle >= 0 ? '+' : ''}
                        {activeLiveQuant.meanRle.toFixed(3)} · Mean Pers{' '}
                        {activeLiveQuant.meanPersistence.toFixed(2)} ·{' '}
                        {activeLiveQuant.squeezeReleaseCount} VTP squeeze releases
                      </p>
                    </div>
                    <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {currentStrategyConfig.useLiveQuantSignals !== false
                        ? 'Live Admission & Sizing Active'
                        : 'Observational Only'}
                    </div>
                  </SurfaceHeader>

                  <div className="border-t border-slate-200/80 dark:border-slate-800/80 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800/80">
                    <div>
                      <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between">
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          Top 2-Factor RLE Leaders
                        </h3>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          SPY + Sector Orthogonalized
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              <th scope="col" className="py-2 px-4">Ticker</th>
                              <th scope="col" className="py-2 px-3 text-right">RLE</th>
                              <th scope="col" className="py-2 px-3 text-right">Pers P</th>
                              <th scope="col" className="py-2 px-3 text-right">Res IR</th>
                              <th scope="col" className="py-2 px-3 text-right">LAA</th>
                              <th scope="col" className="py-2 px-3 text-right">VTP</th>
                              <th scope="col" className="py-2 px-4 text-right">Rank</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                            {activeLiveQuant.topLeaders.map((q) => (
                              <tr
                                key={`lead-${q.symbol}`}
                                className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                              >
                                <td className="py-2 px-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (workspace.candlesBySymbol[q.symbol]) {
                                        setInspectedTicker(null);
                                        setActiveSymbol(q.symbol);
                                      }
                                    }}
                                    className="hover:underline cursor-pointer rounded-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
                                  >
                                    {q.symbol}
                                  </button>
                                  <span className="ml-1.5 font-sans text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                    {q.rleSectorSource}
                                  </span>
                                </td>
                                <td className="py-2 px-3 text-right font-semibold text-emerald-600 dark:text-emerald-400">
                                  {q.rleRaw >= 0 ? '+' : ''}
                                  {q.rleRaw.toFixed(3)}
                                </td>
                                <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-300">
                                  {q.rlePersistence.toFixed(2)}
                                </td>
                                <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                                  {q.rleInfoRatio.toFixed(2)}
                                </td>
                                <td
                                  className={`py-2 px-3 text-right ${
                                    q.laaScore >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {q.laaScore >= 0 ? '+' : ''}
                                  {q.laaScore.toFixed(2)}
                                </td>
                                <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-300">
                                  {q.vtpScore >= 0 ? '+' : ''}
                                  {q.vtpScore.toFixed(2)}
                                  {q.isSqueezeRelease ? '*' : ''}
                                </td>
                                <td className="py-2 px-4 text-right text-slate-500 dark:text-slate-400">
                                  P{Math.round(q.rleRankPct)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div>
                      <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between">
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          Weakest / Absorbed Laggards
                        </h3>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          Penalized on BUY Admission
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              <th scope="col" className="py-2 px-4">Ticker</th>
                              <th scope="col" className="py-2 px-3 text-right">RLE</th>
                              <th scope="col" className="py-2 px-3 text-right">Pers P</th>
                              <th scope="col" className="py-2 px-3 text-right">LAA</th>
                              <th scope="col" className="py-2 px-3 text-right">CIS</th>
                              <th scope="col" className="py-2 px-3 text-right">VTP</th>
                              <th scope="col" className="py-2 px-4 text-right">Scale</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                            {activeLiveQuant.weakestLaggards.map((q) => (
                              <tr
                                key={`lag-${q.symbol}`}
                                className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                              >
                                <td className="py-2 px-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (workspace.candlesBySymbol[q.symbol]) {
                                        setInspectedTicker(null);
                                        setActiveSymbol(q.symbol);
                                      }
                                    }}
                                    className="hover:underline cursor-pointer rounded-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
                                  >
                                    {q.symbol}
                                  </button>
                                  <span className="ml-1.5 font-sans text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                    {q.rleSectorSource}
                                  </span>
                                </td>
                                <td className="py-2 px-3 text-right font-semibold text-rose-600 dark:text-rose-400">
                                  {q.rleRaw >= 0 ? '+' : ''}
                                  {q.rleRaw.toFixed(3)}
                                </td>
                                <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-300">
                                  {q.rlePersistence.toFixed(2)}
                                </td>
                                <td
                                  className={`py-2 px-3 text-right ${
                                    q.laaScore >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {q.laaScore >= 0 ? '+' : ''}
                                  {q.laaScore.toFixed(2)}
                                </td>
                                <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                                  {q.cisScore >= 0 ? '+' : ''}
                                  {q.cisScore.toFixed(2)}
                                </td>
                                <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-300">
                                  {q.vtpScore >= 0 ? '+' : ''}
                                  {q.vtpScore.toFixed(2)}
                                </td>
                                <td className="py-2 px-4 text-right text-slate-500 dark:text-slate-400">
                                  {q.quantSizeScale.toFixed(2)}×
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-slate-200/80 dark:border-slate-800/80">
                    <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Same-Session Forward Horizon Validation (Purged Intraday Horizons)
                      </h3>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        Live Rank IC &amp; Top vs. Bottom RLE Quintile Net Spread
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            <th scope="col" className="py-2 px-4">Horizon</th>
                            <th scope="col" className="py-2 px-4 text-right">Obs (N)</th>
                            <th scope="col" className="py-2 px-4 text-right">IC (RLE)</th>
                            <th scope="col" className="py-2 px-4 text-right">IC (LAA)</th>
                            <th scope="col" className="py-2 px-4 text-right">IC (CIS)</th>
                            <th scope="col" className="py-2 px-4 text-right">IC (VTP)</th>
                            <th scope="col" className="py-2 px-4 text-right">Q5 − Q1 Net</th>
                            <th scope="col" className="py-2 px-4 text-right">Leader Hit %</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
                          {activeLiveQuant.horizonValidation.map((h) => (
                            <tr key={`hz-${h.horizonBars}`}>
                              <td className="py-2 px-4 font-semibold text-slate-900 dark:text-slate-100">
                                +{h.horizonBars} {h.horizonBars === 1 ? 'Bar' : 'Bars'}
                              </td>
                              <td className="py-2 px-4 text-right text-slate-600 dark:text-slate-400">
                                {h.sampleObservations.toLocaleString()}
                              </td>
                              <td
                                className={`py-2 px-4 text-right font-semibold ${
                                  (h.icRle ?? 0) >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {h.icRle !== null ? `${h.icRle >= 0 ? '+' : ''}${h.icRle.toFixed(3)}` : '—'}
                              </td>
                              <td className="py-2 px-4 text-right text-slate-700 dark:text-slate-300">
                                {h.icLaa !== null ? `${h.icLaa >= 0 ? '+' : ''}${h.icLaa.toFixed(3)}` : '—'}
                              </td>
                              <td className="py-2 px-4 text-right text-slate-700 dark:text-slate-300">
                                {h.icCis !== null ? `${h.icCis >= 0 ? '+' : ''}${h.icCis.toFixed(3)}` : '—'}
                              </td>
                              <td className="py-2 px-4 text-right text-slate-700 dark:text-slate-300">
                                {h.icVtp !== null ? `${h.icVtp >= 0 ? '+' : ''}${h.icVtp.toFixed(3)}` : '—'}
                              </td>
                              <td
                                className={`py-2 px-4 text-right font-semibold ${
                                  (h.rleQ5MinusQ1Bps ?? 0) >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {h.rleQ5MinusQ1Bps !== null
                                  ? `${h.rleQ5MinusQ1Bps >= 0 ? '+' : ''}${h.rleQ5MinusQ1Bps.toFixed(1)} bps`
                                  : '—'}
                              </td>
                              <td className="py-2 px-4 text-right text-slate-700 dark:text-slate-300">
                                {h.rleLeaderHitRatePct !== null ? `${h.rleLeaderHitRatePct.toFixed(1)}%` : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="border-t border-slate-200/80 dark:border-slate-800/80">
                    <div className="px-5 py-2.5 desk-surface-muted border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Live Paper Trade &amp; Attribution Outcome Diagnostics (Why &amp; How)
                      </h3>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        Realized Round-Trips &amp; Resolved Candidates by Quant Regime
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            <th scope="col" className="py-2 px-4">Quant Signal Bucket</th>
                            <th scope="col" className="py-2 px-4">Diagnostic Cause</th>
                            <th scope="col" className="py-2 px-4 text-right">N</th>
                            <th scope="col" className="py-2 px-4 text-right">Win Rate</th>
                            <th scope="col" className="py-2 px-4 text-right">Avg Net %</th>
                            <th scope="col" className="py-2 px-4 text-right">Net P&amp;L</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                          {activeLiveQuant.liveOutcomeAttribution.map((bucket) => (
                            <tr key={bucket.id}>
                              <td className="py-2 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                {bucket.label}
                              </td>
                              <td className="py-2 px-4 text-slate-600 dark:text-slate-300">
                                {bucket.diagnosticNote}
                              </td>
                              <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                {bucket.tradeCount}
                              </td>
                              <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                {bucket.winRatePct !== null ? `${bucket.winRatePct.toFixed(1)}%` : '—'}
                              </td>
                              <td
                                className={`py-2 px-4 text-right font-mono tabular-nums ${
                                  bucket.avgNetPnlPct === null
                                    ? 'text-slate-500 dark:text-slate-400'
                                    : bucket.avgNetPnlPct >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {bucket.avgNetPnlPct !== null
                                  ? `${bucket.avgNetPnlPct >= 0 ? '+' : ''}${bucket.avgNetPnlPct.toFixed(3)}%`
                                  : '—'}
                              </td>
                              <td
                                className={`py-2 px-4 text-right font-mono tabular-nums font-medium ${
                                  bucket.totalNetPnl === null
                                    ? 'text-slate-500 dark:text-slate-400'
                                    : bucket.totalNetPnl >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {bucket.totalNetPnl !== null
                                  ? `${bucket.totalNetPnl >= 0 ? '+' : ''}$${bucket.totalNetPnl.toFixed(2)}`
                                  : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </Surface>
              )}

              <Surface as="section">
                <SurfaceHeader className="py-3.5">
                  <div>
                    <SurfaceTitle>
                      Universe Setup Scanner · {currentStrategyConfig.name}
                    </SurfaceTitle>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Read-only intelligence ranking across {universeSymbols.length} active US equities &amp; sector ETFs — click any row to inspect on chart
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={activatingEligible || pendingEligibleCount === 0}
                      onClick={() => void handleActivateEligibleUniverse()}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {activatingEligible
                        ? 'Activating...'
                        : pendingEligibleCount > 0
                          ? `Activate All Eligible (+${pendingEligibleCount})`
                          : `All ${eligibleTargetEquities.length} Eligible Active`}
                    </Button>
                    <SegmentedControl<'all' | 'actionable'>
                      ariaLabel="Filter scanner setups"
                      value={scannerFilter}
                      onChange={setScannerFilter}
                      options={[
                        { value: 'all', label: `All (${universeSymbols.length})` },
                        { value: 'actionable', label: 'BUY / SELL' },
                      ]}
                    />
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Top Setup: {opportunities[0]?.symbol ?? resolvedActiveSymbol} ({opportunities[0]?.opportunityScore.toFixed(1) ?? '0.0'})
                    </span>
                  </div>
                </SurfaceHeader>

                <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-[#0B111D]">
                      <tr className="border-b border-slate-200/80 dark:border-slate-800/80 text-[11px] font-medium text-slate-500 dark:text-slate-400 desk-surface-muted">
                        <th scope="col" className="py-2.5 px-4">Symbol</th>
                        <th scope="col" className="py-2.5 px-4 text-right">Last Price</th>
                        <th scope="col" className="py-2.5 px-4">Regime</th>
                        <th scope="col" className="py-2.5 px-4">Session</th>
                        <th scope="col" className="py-2.5 px-4 text-right">BB Z-Score</th>
                        <th scope="col" className="py-2.5 px-4 text-right">Vol Z</th>
                        <th scope="col" className="py-2.5 px-4 text-right">ATR %</th>
                        <th scope="col" className="py-2.5 px-4 text-right">RLE</th>
                        <th scope="col" className="py-2.5 px-4 text-right">LAA</th>
                        <th scope="col" className="py-2.5 px-4 text-right">VTP</th>
                        <th scope="col" className="py-2.5 px-4 text-right">CIS</th>
                        <th scope="col" className="py-2.5 px-4">Signal</th>
                        <th scope="col" className="py-2.5 px-4 text-right">Setup Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                      {opportunities
                        .filter((row) =>
                          scannerFilter === 'actionable' ? row.action !== 'HOLD' : true
                        )
                        .map((row) => {
                          const isSelected =
                            !isInspectingExternal && row.symbol === resolvedActiveSymbol;
                          return (
                            <tr
                              key={row.symbol}
                              onClick={() => {
                                setInspectedTicker(null);
                                setActiveSymbol(row.symbol);
                              }}
                              className={`cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-amber-500/10 dark:bg-amber-400/12'
                                  : 'hover:bg-stone-50/80 dark:hover:bg-amber-500/[0.04]'
                              }`}
                            >
                              <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                {row.symbol}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                ${row.price.toFixed(2)}
                              </td>
                              <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                {row.regime}
                              </td>
                              <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {row.sessionWindow}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                {row.zScore20 >= 0 ? '+' : ''}
                                {row.zScore20.toFixed(2)}σ
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                {row.volumeZ >= 0 ? '+' : ''}
                                {row.volumeZ.toFixed(2)}σ
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                {row.atrPct.toFixed(2)}%
                              </td>
                              <td
                                className={`py-2.5 px-4 text-right font-mono tabular-nums font-medium ${
                                  typeof row.rleRaw !== 'number'
                                    ? 'text-slate-500 dark:text-slate-400'
                                    : row.rleRaw >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {typeof row.rleRaw === 'number'
                                  ? `${row.rleRaw >= 0 ? '+' : ''}${row.rleRaw.toFixed(2)}`
                                  : '—'}
                              </td>
                              <td
                                className={`py-2.5 px-4 text-right font-mono tabular-nums ${
                                  typeof row.laaScore !== 'number'
                                    ? 'text-slate-500 dark:text-slate-400'
                                    : row.laaScore >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {typeof row.laaScore === 'number'
                                  ? `${row.laaScore >= 0 ? '+' : ''}${row.laaScore.toFixed(2)}`
                                  : '—'}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                {typeof row.vtpScore === 'number'
                                  ? `${row.vtpScore >= 0 ? '+' : ''}${row.vtpScore.toFixed(2)}`
                                  : '—'}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                {typeof row.cisScore === 'number'
                                  ? `${row.cisScore >= 0 ? '+' : ''}${row.cisScore.toFixed(2)}`
                                  : '—'}
                              </td>
                              <td
                                className={`py-2.5 px-4 font-mono font-semibold tabular-nums whitespace-nowrap ${
                                  row.action === 'BUY'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : row.action === 'SELL'
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {row.action} · {(row.confidence * 100).toFixed(0)}%
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                                <div className="inline-flex items-center gap-2 justify-end">
                                  <div className="w-12 h-1.5 rounded-[1px] bg-stone-200/80 dark:bg-amber-500/15 overflow-hidden hidden sm:block">
                                    <div
                                      className="h-full bg-amber-600 dark:bg-amber-400 rounded-[1px]"
                                      style={{
                                        width: `${Math.max(4, Math.min(100, row.opportunityScore))}%`,
                                      }}
                                    />
                                  </div>
                                  <span>{row.opportunityScore.toFixed(1)}</span>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </Surface>

              <DiscoveryRadarPanel
                movers={discoveryMovers}
                sourceSummary={discoverySourceSummary}
                fetchedAt={discoveryFetchedAt}
                loading={discoveryLoading}
                error={discoveryError}
                inspectedSymbol={inspectedTicker?.symbol ?? null}
                inspectingLoading={inspectingLoading}
                universeCount={universeSymbols.length}
                activeSymbols={universeSymbols}
                promotingSymbol={promotingSymbol}
                onRefresh={() => void scanMarketMovers()}
                onInspectTicker={(mover) => void handleInspectDiscoveredTicker(mover)}
                onPromoteTicker={(sym) => void handlePromoteTicker(sym)}
              />
            </>
          )}

          {activeTab === 'strategy' && (
            <StrategyConfigView
              activeStrategyId={activeStrategyId}
              strategyConfig={currentStrategyConfig}
              allStrategyConfigs={strategyConfigs}
              weights={activePortfolio.weights}
              weightUpdates={activePortfolio.weightUpdates}
              metaWeights={activePortfolio.metaWeights}
              metaUpdates={activePortfolio.metaUpdates}
              metaTruePositives={activePortfolio.metaTruePositives}
              metaTotalEvaluated={activePortfolio.metaTotalEvaluated}
              metaBrierSum={activePortfolio.metaBrierSum ?? 0}
              shadowUpdates={activePortfolio.shadowUpdates ?? 0}
              shadowEvaluated={activePortfolio.shadowEvaluated ?? 0}
              shadowFalseNegatives={activePortfolio.shadowFalseNegatives ?? 0}
              shadowBrierSum={activePortfolio.shadowBrierSum ?? 0}
              activeShadowCount={activePortfolio.shadowTrades?.length ?? 0}
              brierCusum={activePortfolio.brierCusum ?? 0}
              rollingBrierEma={activePortfolio.rollingBrierEma ?? 0.22}
              cusumLocked={activePortfolio.cusumLocked ?? false}
              cusumLockTrips={activePortfolio.cusumLockTrips ?? 0}
              onSelectStrategy={handleSelectStrategy}
              onUpdateConfig={handleUpdateStrategyConfig}
              onResetWeights={handleResetWeights}
            />
          )}

          {activeTab === 'ledger' && (
            <TradeLedgerView
              trades={activePortfolio.trades}
              activeStrategyId={activeStrategyId}
              allSleeveTrades={STRATEGY_LIST.map((s) => ({
                strategyId: s.id,
                strategyName: s.name,
                trades: workspace.sleeves[s.id]?.trades ?? [],
              }))}
              allSleeveAttribution={STRATEGY_LIST.map((s) => ({
                strategyId: s.id,
                strategyName: s.name,
                records: workspace.sleeves[s.id]?.attributionLog ?? [],
              }))}
              onStepMarket={advanceMarketBar}
            />
          )}

          {activeTab === 'risk' && (
            <RiskGovernanceView
              limits={riskLimits}
              riskEvents={activePortfolio.riskEvents}
              alpacaStatus={alpacaStatus}
              serverMeta={feedMode === 'alpaca' ? liveServerMeta : undefined}
              omsStatus={feedMode === 'alpaca' ? liveServerMeta.omsStatus : undefined}
              reconcilingOms={reconcilingOms}
              onReconcileOms={feedMode === 'alpaca' ? handleReconcileOms : undefined}
              macroContext={macroContext}
              spectralControl={activeSpectralSummary}
              volumeFeedMode={volumeFeedMode}
              hasAnyOpenPositions={hasAnyOpenPositions}
              onEmergencyFlatten={handleEmergencyFlatten}
              onUpdateLimits={(patch) => {
                setRiskLimits((prev) => ({ ...prev, ...patch }));
                syncLiveConfig({ riskLimits: patch });
              }}
            />
          )}

          {activeTab === 'backtest' && (
            <BacktestMatrixView
              initialCapital={INITIAL_CAPITAL}
              alpacaConfigured={alpacaStatus.configured}
              activeSymbols={universeSymbols}
              researchEligibility={activeResearchEligibility}
              spectralControl={activeSpectralSummary}
              informationTheory={activeInformationTheory}
              strategyConfigs={strategyConfigs}
              riskLimits={riskLimits}
              onToggleGlobalFilter={handleToggleGlobalFilter}
              onSelectStrategyAndSymbol={(stratId, sym) => {
                handleSelectStrategy(stratId);
                setActiveSymbol(sym);
                setActiveTab('desk');
              }}
              onSaveExperiment={handleSaveBacktestExperiment}
              onSavePortfolioExperiment={handleSavePortfolioExperiment}
              onOpenShadowCsv={(dataset) => {
                if (dataset) {
                  setUploadedShadowDataset(dataset);
                }
                setActiveTab('shadow');
              }}
            />
          )}

          {activeTab === 'shadow' && (
            <ShadowCsvAnalyzer
              externalDataset={uploadedShadowDataset}
              onDatasetLoaded={setUploadedShadowDataset}
              spectralControl={activeSpectralSummary}
              feedMode={feedMode}
              onStepDesk={advanceMarketBar}
              onOpenBacktest={() => setActiveTab('backtest')}
              liveSleeves={STRATEGY_LIST.map((s) => {
                const pf = workspace.sleeves[s.id];
                const stats = computePortfolioStats(pf, INITIAL_CAPITAL);
                const attrLog = pf?.attributionLog ?? [];
                const shadowEval = pf?.shadowEvaluated ?? 0;
                return {
                  strategyId: s.id,
                  strategyName: s.name,
                  closedTrades: stats.closedCount,
                  winRatePct: stats.closedCount > 0 ? stats.winRatePct : null,
                  realizedNetPnl: stats.realizedPnl,
                  profitFactor: Number.isFinite(stats.profitFactor) ? stats.profitFactor : null,
                  attributionCount: attrLog.length,
                  resolvedAttributionCount: attrLog.filter((r) => r.status === 'RESOLVED').length,
                  activeShadowEpisodes: pf?.shadowTrades?.length ?? 0,
                  shadowUpdates: pf?.shadowUpdates ?? 0,
                  shadowEvaluated: shadowEval,
                  shadowFalseNegatives: pf?.shadowFalseNegatives ?? 0,
                  shadowBrier:
                    shadowEval > 0 ? Number(((pf?.shadowBrierSum ?? 0) / shadowEval).toFixed(4)) : null,
                  brierCusum: pf?.brierCusum ?? 0,
                  rollingBrierEma: pf?.rollingBrierEma ?? 0.22,
                  cusumLocked: pf?.cusumLocked ?? false,
                  cusumLockTrips: pf?.cusumLockTrips ?? 0,
                  competingRisksState: pf?.competingRisksState,
                  trades: pf?.trades ?? [],
                  attributionLog: attrLog,
                  shadowTrades: pf?.shadowTrades ?? [],
                };
              })}
            />
          )}

          {activeTab === 'experiments' && (
            <ExperimentRegistryView
              experiments={experiments}
              onUpdateExperiment={(id, patch) => {
                setExperiments((prev) =>
                  prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
                );
                fetch(`/api/experiments/${encodeURIComponent(id)}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(patch),
                }).catch(() => {
                  // Fallback to localStorage only
                });
              }}
              onDeleteExperiment={(id) => {
                setExperiments((prev) => prev.filter((item) => item.id !== id));
                fetch(`/api/experiments/${encodeURIComponent(id)}`, {
                  method: 'DELETE',
                }).catch(() => {
                  // Fallback to localStorage only
                });
              }}
              onSnapshotActiveSleeve={handleSnapshotActiveSleeve}
            />
          )}
        </main>
      </div>
    </div>
    </MotionConfig>
  );
}

export default App;
