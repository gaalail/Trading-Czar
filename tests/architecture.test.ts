import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeWfoShadowDataset,
  DEFAULT_SHADOW_REPLAY_FILTERS,
  isWfoShadowCsvText,
  parseWfoShadowCsv,
  replayShadowFilters,
} from '../src/engine/intelligence/shadowCsvAnalyzer';
import {
  generateRawSeries,
  generateSampleScenarioSeries,
  normalizeUsTicker,
  parseHistoricalOhlcvCsv,
  RESEARCH_EQUITY_IDS,
  RESEARCH_EQUITY_LIST,
  RESEARCH_UNIVERSE_IDS,
  resolveSymbolProfile,
  SYMBOL_LIST,
} from '../src/engine/data/marketData';
import {
  buildAllowedFredUrl,
  buildAllowedYahooChartUrl,
  computeMacroRegimeContext,
  enrichUniverseWithConsolidatedVolume,
  mergeConsolidatedVolumeBars,
  parseFredCsvLatest,
  parseYahooChartBars,
} from '../src/engine/data/publicFeeds';
import { computeMarketBreadth } from '../src/engine/intelligence/breadth';
import {
  computeAllocatorStats,
  createInitialMetaAllocator,
  detectDeskRegime,
  stepMetaAllocator,
} from '../src/engine/intelligence/allocator';
import {
  buildSimulatedDiscoveredBars,
  buildSimulatedDiscoverySnapshots,
  classifyLongOnlyStrategyFit,
  computeSessionNormalizedRvol,
  rankDiscoveryMovers,
} from '../src/engine/intelligence/discovery';
import {
  buildCzarBarsCsv,
  classifyCzarElasticState,
  classifyCzarLiquidityRegime,
  classifyRegime,
  computeCzarFactor,
  computeCzarFactorRaw,
  computeCzarLegacy,
  computeCzarTailExcess,
  computeCzarViscousElasticPhase,
  computeCzarVolumeMultiplier,
  computeCzarYieldIndex,
  computeIndependentRegimeScale,
  computeRobustLogVolumeZ,
  DEFAULT_BAR_DURATION_MS,
  DEFAULT_BAR_FINALIZE_GRACE_MS,
  enrichMarketIntelligence,
  evaluateCzarAblation,
  getRegimeNormalizer,
  hydrateCandleSeries,
  isRawCandleComplete,
  needsMarketIntelligenceHydration,
  partitionCompletedRawCandles,
  softClipCzar,
  stripCandleToRaw,
} from '../src/engine/intelligence/indicators';
import {
  computeAbsorptionPrimitivesAt,
  computeCausalPriceImpactAt,
  computeCausalPriceImpactSeries,
  computeCausalSectorResiduals,
  computeCrossSectionalResidualDispersion,
} from '../src/engine/intelligence/observationalTelemetry';
import {
  computeInformationTheoryDiagnostics,
  computePermutationEntropy,
  evaluateConditionalMutualInformation,
} from '../src/engine/intelligence/informationTheory';
import {
  computeCausalQuantSeriesForPanel,
  computeCrossSectionalQuantSignals,
  extractQuantSnapshotsAtBarPos,
  extractQuantSnapshotsAtTimestamp,
  summarizeLiveQuantOutcomes,
} from '../src/engine/intelligence/quantSignals';
import { rankMarketOpportunities } from '../src/engine/intelligence/scanner';
import {
  computeSpectralControlSummary,
  computeSpectralOrderAdjustments,
  jacobiEigenSymmetric,
} from '../src/engine/intelligence/spectral';
import {
  buildModelProvenance,
  classifyValidationStatus,
  CODE_FINGERPRINT,
  computeOosSessionAndSharpeDiagnostics,
  extractTradingDateKey,
} from '../src/engine/intelligence/modelProvenance';
import {
  buildNormalizedShadowCsv,
  buildShadowMarkdownBrief,
  buildShadowProjectsOverview,
  buildUnifiedShadowBundleJson,
  computeCompetingRisksForensics,
  computeMetaCalibrationSplit,
  computeViscousElasticForensics,
} from '../src/engine/intelligence/shadowBundle';
import {
  buildShadowDatasetFromAttributionRecords,
  parseWfoShadowCsv as parseUnifiedShadowCsv,
  analyzeWfoShadowDataset as analyzeUnifiedShadowDataset,
} from '../src/engine/intelligence/shadowCsvAnalyzer';
import { evaluateUniverseEligibility } from '../src/engine/intelligence/universe';
import {
  applyInProgressMarkToCandles,
  computeBarsHeld,
  computePortfolioStats,
  computePriorMarkedEquity,
  computeTotalEquity,
  createInitialPortfolio,
  executeOrder,
  markToMarketAndRecord,
  resolveEodOpenTelemetry,
  runDiscoveredSymbolWalkForward,
  runPortfolioWalkForward,
  runPortfolioWalkForwardWithDiagnostics,
  runWalkForwardMatrix,
  stepAISignals,
  stepDeskSleeves,
  updateBrierCusumState,
} from '../src/engine/portfolio';
import { DEFAULT_RISK_LIMITS, evaluateRiskGate } from '../src/engine/risk';
import {
  buildCompetingRisksShadowCsv,
  createInitialCompetingRisksState,
  evaluateCompetingRisksShadow,
  updateCompetingRisksShadowState,
} from '../src/engine/intelligence/competingRisks';
import {
  buildCzarSignalContext,
  computeCzarStateTransitionStats,
  evaluateCzarAdvisory,
  summarizeCzarAttributionLog,
  summarizeCzarEntryCounterfactuals,
  summarizeWalkForwardCzarDiagnostics,
} from '../src/engine/intelligence/czarHook';
import {
  adaptMetaWeights,
  adaptPerceptronWeights,
  computeAtrScaledRiskGuards,
  computeDynamicVerticalBarrier,
  computeErAtrChopPenalty,
  computeOverlayAlignmentFromPrimitives,
  computeSessionEvAndKelly,
  DEFAULT_META_WEIGHTS,
  DEFAULT_STRATEGY_META_WEIGHTS,
  DEFAULT_STRATEGY_WEIGHTS,
  DEFAULT_WEIGHTS,
  evaluateMetaProbability,
  computeBollingerGateMetrics,
  computeSoftConvictionRank,
  evaluateModel,
  extractMetaFeatures,
  extractModelFeatures,
  fitRegularizedMetaWeights,
  getDefaultWeightsForStrategy,
  STRATEGIES,
} from '../src/engine/strategies';
import {
  aggregateDeskTargetPositions,
  reconcileBrokerHoldings,
  submitAlpacaPaperOrder,
} from '../src/server/alpacaOms';
import { createEmptyLiveState } from '../src/server/config';
import { createSqlitePersistence } from '../src/server/persistence';
import type {
  Candle,
  CzarAttributionRecord,
  EntryFeatureSnapshot,
  RawCandle,
  SymbolId,
  TradeFill,
} from '../src/engine/types';

describe('Layer Separation & Research Integrity', () => {
  it('Data layer outputs pure OHLCV bars without indicator or regime leakage', () => {
    const { rawCandles } = generateRawSeries('NVDA', 40, 101);
    expect(rawCandles).toHaveLength(40);
    const bar = rawCandles[0] as unknown as Record<string, unknown>;
    expect(bar.ema9).toBeUndefined();
    expect(bar.rsi14).toBeUndefined();
    expect(bar.regime).toBeUndefined();
    expect(typeof bar.isRegularHours).toBe('boolean');
  });

  it('Intelligence layer computes causal indicators and Bollinger Bands without look-ahead leakage', () => {
    const { rawCandles } = generateRawSeries('AAPL', 60, 202);
    const prefixEnriched = enrichMarketIntelligence(rawCandles.slice(0, 45));
    const fullEnriched = enrichMarketIntelligence(rawCandles);

    const barPrefix = prefixEnriched[44];
    const barFull = fullEnriched[44];

    expect(barPrefix.ema9).toBeCloseTo(barFull.ema9, 10);
    expect(barPrefix.ema21).toBeCloseTo(barFull.ema21, 10);
    expect(barPrefix.rsi14).toBeCloseTo(barFull.rsi14, 10);
    expect(barPrefix.zScore20).toBeCloseTo(barFull.zScore20, 10);
    expect(barPrefix.bbMiddle20).toBeCloseTo(barFull.bbMiddle20, 10);
    expect(barPrefix.bbUpper20).toBeCloseTo(barFull.bbUpper20, 10);
    expect(barPrefix.bbLower20).toBeCloseTo(barFull.bbLower20, 10);
    expect(barPrefix.vwap).toBeCloseTo(barFull.vwap, 10);
    expect(barPrefix.adx14).toBeCloseTo(barFull.adx14, 10);
    expect(barPrefix.plusDi14).toBeCloseTo(barFull.plusDi14, 10);
    expect(barPrefix.minusDi14).toBeCloseTo(barFull.minusDi14, 10);
    expect(barFull.adx14).toBeGreaterThanOrEqual(0);
    expect(barFull.adx14).toBeLessThanOrEqual(100);
    expect(barFull.bbLower20).toBeLessThanOrEqual(barFull.bbMiddle20);
    expect(barFull.bbMiddle20).toBeLessThanOrEqual(barFull.bbUpper20);
    expect(barPrefix.regime).toBe(barFull.regime);
  });

  it('Breadth intelligence computes universe advance/decline and SPY correlation', () => {
    const market = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      const { rawCandles } = generateRawSeries(profile.id, 60, 101);
      market[profile.id] = enrichMarketIntelligence(rawCandles);
    }

    const spyBreadth = computeMarketBreadth(market, 'SPY');
    expect(spyBreadth.advancingCount + spyBreadth.decliningCount).toBe(SYMBOL_LIST.length);
    expect(spyBreadth.corrToSpy).toBeCloseTo(1, 5);
    expect(spyBreadth.betaToSpy).toBeCloseTo(1, 5);
    expect(spyBreadth.residualZScore20).toBe(0);
    expect(spyBreadth.aboveEma21Pct).toBeGreaterThanOrEqual(0);
    expect(spyBreadth.aboveEma21Pct).toBeLessThanOrEqual(100);

    const nvdaBreadth = computeMarketBreadth(market, 'NVDA');
    expect(Number.isFinite(nvdaBreadth.betaToSpy)).toBe(true);
    expect(Number.isFinite(nvdaBreadth.residualZScore20)).toBe(true);
  });

  it('Sample stress-test scenarios generate 240 valid bars for each regime', () => {
    const scenarios = ['sideways-chop', 'tech-rally', 'vol-selloff'] as const;
    for (const sc of scenarios) {
      const dataset = generateSampleScenarioSeries(sc, 'NVDA', 240);
      expect(dataset.rawCandles).toHaveLength(240);
      expect(dataset.fingerprint).toContain(`sample-${sc}-nvda-240b`);
      for (const bar of dataset.rawCandles) {
        expect(bar.high).toBeGreaterThanOrEqual(bar.low);
        expect(bar.close).toBeGreaterThan(0);
      }
    }
  });

  it('CSV parser validates OHLCV format and feeds walk-forward matrix', () => {
    const header = 'Date,Open,High,Low,Close,Volume';
    const rows: string[] = [header];
    for (let i = 0; i < 80; i++) {
      const px = 100 + Math.sin(i / 6) * 4 + i * 0.1;
      rows.push(
        `2026-10-${String((i % 28) + 1).padStart(2, '0')} 10:00,${px.toFixed(2)},${(px + 1).toFixed(2)},${(px - 1).toFixed(2)},${(px + 0.3).toFixed(2)},900000`
      );
    }

    const parsed = parseHistoricalOhlcvCsv(rows.join('\n'), 'nvda_real.csv', {
      sourceTimezone: 'America/New_York',
    });
    expect(parsed.rawCandles).toHaveLength(80);
    expect(parsed.fingerprint).toContain('csv-nvda_realcsv-80b');

    const matrix = runWalkForwardMatrix(100000, 240, 65, 5, { NVDA: parsed });
    const nvdaRow = matrix.find((r) => r.symbol === 'NVDA');
    expect(nvdaRow?.datasetFingerprint).toBe(parsed.fingerprint);
    expect(nvdaRow?.horizonBars).toBe(80);
  });

  it('Strategy layer returns deterministic signal decisions without mutating inputs', () => {
    const { rawCandles } = generateRawSeries('SPY', 64, 303);
    const candles = enrichMarketIntelligence(rawCandles);
    const snapshot = JSON.stringify(candles);

    const decision = evaluateModel(
      'SPY',
      candles,
      STRATEGIES['mean-reversion'],
      DEFAULT_WEIGHTS,
      false,
      0
    );

    expect(['BUY', 'SELL', 'HOLD']).toContain(decision.action);
    expect(decision.confidence).toBeGreaterThanOrEqual(0);
    expect(decision.confidence).toBeLessThanOrEqual(1);
    expect(JSON.stringify(candles)).toBe(snapshot);
  });

  it('Walk-forward backtest matrix is reproducible and includes dataset fingerprints and validationFlags', () => {
    const run1 = runWalkForwardMatrix(100000, 180, 65, 5);
    const run2 = runWalkForwardMatrix(100000, 180, 65, 5);

    expect(run1).toHaveLength(SYMBOL_LIST.length * 3);
    expect(run1[0].datasetFingerprint).toMatch(/^sim-15m-/);
    expect(run1[0].outOfSampleReturnPct).toBe(run2[0].outOfSampleReturnPct);
    expect(run1[0].outOfSampleSharpe).toBe(run2[0].outOfSampleSharpe);
    for (const row of run1) {
      expect(Array.isArray(row.validationFlags)).toBe(true);
      expect(row.validationFlags.length).toBeGreaterThan(0);
    }
  });

  it('Portfolio stats compute finite Sortino, Calmar, and Alpha vs. Benchmark', () => {
    const market = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      const { rawCandles } = generateRawSeries(profile.id, 60, 404);
      market[profile.id] = enrichMarketIntelligence(rawCandles);
    }
    let portfolio = createInitialPortfolio('neural-perceptron', 100000, market);
    for (let i = 0; i < 6; i++) {
      const stepped = stepAISignals(
        portfolio,
        market,
        STRATEGIES['neural-perceptron'],
        true,
        DEFAULT_RISK_LIMITS
      );
      portfolio = markToMarketAndRecord(stepped.portfolio, market, 'NVDA');
    }
    const equity = computeTotalEquity(portfolio, market);
    const stats = computePortfolioStats(portfolio, equity);

    expect(Number.isFinite(stats.sortinoRatio)).toBe(true);
    expect(Number.isFinite(stats.calmarRatio)).toBe(true);
    expect(Number.isFinite(stats.alphaPct)).toBe(true);
    expect(Number.isFinite(stats.benchmarkReturnPct)).toBe(true);
  });

  it('Session windows, ATR risk scaling, and breadth/time-of-day filters behave causally', () => {
    const { rawCandles } = generateRawSeries('TSLA', 64, 505);
    const tslaCandles = enrichMarketIntelligence(rawCandles);
    const windows = new Set(tslaCandles.map((c) => c.sessionWindow));
    expect(windows.has('Open Drive')).toBe(true);
    expect(windows.has('Midday Chop')).toBe(true);
    expect(windows.has('Power Hour')).toBe(true);

    const highAtrBar: Candle = {
      ...tslaCandles[tslaCandles.length - 1],
      close: 300,
      atr14: 6.6,
    };
    const lowAtrBar: Candle = {
      ...tslaCandles[tslaCandles.length - 1],
      close: 300,
      atr14: 1.8,
    };
    const cfg = STRATEGIES['neural-perceptron'];
    const highGuards = computeAtrScaledRiskGuards(highAtrBar, cfg);
    const lowGuards = computeAtrScaledRiskGuards(lowAtrBar, cfg);

    expect(highGuards.sizeScale).toBeLessThan(lowGuards.sizeScale);
    expect(highGuards.stopLossPct).toBeGreaterThan(lowGuards.stopLossPct);

    const decision = evaluateModel(
      'TSLA',
      tslaCandles,
      cfg,
      DEFAULT_WEIGHTS,
      false,
      0,
      {
        advancingCount: 1,
        decliningCount: 5,
        aboveEma21Pct: 16.7,
        meanRsi14: 38,
        corrToSpy: 0.72,
        betaToSpy: 1.25,
        residualZScore20: -0.9,
        dominantRegime: 'Mean Reverting',
      }
    );
    expect(decision.contributions.some((c) => c.label === 'Market Breadth')).toBe(true);
    expect(decision.contributions.some((c) => c.label === 'Time-of-Day')).toBe(true);
  });

  it('Opportunity scanner ranks the entire universe read-only by setup score', () => {
    const market = {} as Record<SymbolId, Candle[]>;
    const decisions = {} as Record<SymbolId, ReturnType<typeof evaluateModel>>;
    for (const profile of SYMBOL_LIST) {
      const { rawCandles } = generateRawSeries(profile.id, 64, 606);
      market[profile.id] = enrichMarketIntelligence(rawCandles);
    }
    for (const profile of SYMBOL_LIST) {
      decisions[profile.id] = evaluateModel(
        profile.id,
        market[profile.id],
        STRATEGIES['regime-ensemble'],
        DEFAULT_WEIGHTS,
        false,
        0,
        computeMarketBreadth(market, profile.id)
      );
    }
    const ranked = rankMarketOpportunities(market, decisions);
    expect(ranked).toHaveLength(SYMBOL_LIST.length);
    for (let i = 1; i < ranked.length; i++) {
      expect(ranked[i - 1].opportunityScore).toBeGreaterThanOrEqual(ranked[i].opportunityScore);
    }
  });

  it('Market-Wide Discovery Radar prioritizes liquidity-passing movers and supports read-only inspection', () => {
    const snapshots = buildSimulatedDiscoverySnapshots(202);
    snapshots.push({
      symbol: 'PENNY',
      price: 3.4,
      prevClose: 2.1,
      changePct: 61.9,
      volume: 150000,
      prevVolume: 50000,
      rvol: 3.0,
      rangePct: 18.5,
      dollarVolume: 510000,
      sourceLabel: 'Top Gainer',
      passedLiquidityGate: false,
      filterReason: 'Filtered: price $3.40 below $10.00 minimum',
    });

    const ranked = rankDiscoveryMovers(snapshots);
    expect(ranked[0].passedLiquidityGate).toBe(true);
    expect(ranked[ranked.length - 1].symbol).toBe('PENNY');
    expect(ranked[ranked.length - 1].passedLiquidityGate).toBe(false);

    const bars = buildSimulatedDiscoveredBars('AMD', 90);
    const enriched = enrichMarketIntelligence(bars);
    const previewDecision = evaluateModel(
      'AMD',
      enriched,
      STRATEGIES['neural-perceptron'],
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(previewDecision.symbol).toBe('AMD');
    expect(['BUY', 'SELL', 'HOLD']).toContain(previewDecision.action);

    const wfoCheck = runDiscoveredSymbolWalkForward('AMD', enriched, STRATEGIES['neural-perceptron']);
    expect(wfoCheck.symbol).toBe('AMD');
    expect(wfoCheck.datasetFingerprint).toBe('discover-15m-amd-90b');
    expect(wfoCheck.validationFlags.length).toBeGreaterThan(0);
  });

  it('Entry-snapshot credit assignment updates weights from entry features and portfolio WFO enforces shared pool contention', () => {
    const updatedWeights = adaptPerceptronWeights(
      DEFAULT_WEIGHTS,
      { emaSpread: 1.5, rsiCentered: -0.4, macdNorm: 1.2, zScore20: -0.8, volAligned: 0.9 },
      450,
      0.1
    );
    expect(updatedWeights.emaCross).toBeGreaterThan(DEFAULT_WEIGHTS.emaCross);
    expect(updatedWeights.macd).toBeGreaterThan(DEFAULT_WEIGHTS.macd);

    const portfolioWfo = runPortfolioWalkForward(100000, 180, 65, 5);
    expect(portfolioWfo).toHaveLength(3);
    for (const summary of portfolioWfo) {
      expect(Number.isFinite(summary.outOfSampleSharpe)).toBe(true);
      expect(Number.isFinite(summary.outOfSampleSortino)).toBe(true);
      expect(summary.validationFlags.length).toBeGreaterThan(0);
    }
  });

  it('Session VWAP anchor, ADX(14) gate, and 15:45 ET pre-close flatten execute deterministically', () => {
    const market = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      const { rawCandles } = generateRawSeries(profile.id, 64, 707);
      market[profile.id] = enrichMarketIntelligence(rawCandles);
    }

    const decision = evaluateModel(
      'NVDA',
      market.NVDA,
      STRATEGIES['neural-perceptron'],
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(decision.contributions.some((c) => c.label === 'Session VWAP Anchor')).toBe(true);
    expect(decision.contributions.some((c) => c.label === 'ADX(14) Trend Gate')).toBe(true);

    // Verify 15:45 ET bar triggers pre-close flatten exit on held position
    let portfolio = createInitialPortfolio('neural-perceptron', 100000, market);
    portfolio.positions.NVDA.quantity = 25;
    portfolio.positions.NVDA.avgEntryPrice = market.NVDA[market.NVDA.length - 1].close;
    const lateNvda = {
      ...market.NVDA[market.NVDA.length - 1],
      timestamp: '11-27 15:45',
      isRegularHours: true,
    };
    market.NVDA = [...market.NVDA.slice(0, -1), lateNvda];

    const stepped = stepAISignals(
      portfolio,
      market,
      STRATEGIES['neural-perceptron'],
      true,
      { ...DEFAULT_RISK_LIMITS, flattenBeforeClose: true }
    );
    expect(stepped.decisions.NVDA.action).toBe('SELL');
    expect(stepped.decisions.NVDA.rationale).toContain('Pre-close flatten');
    expect(stepped.portfolio.positions.NVDA.quantity).toBe(0);
  });

  it('Beta-Residual Z-score is strictly causal and Triple-Barrier Meta-Labeler vetoes low-quality BUY setups without impairing protective exits', () => {
    const marketPrefix = {} as Record<SymbolId, Candle[]>;
    const marketFull = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      const { rawCandles } = generateRawSeries(profile.id, 80, 909);
      const enriched = enrichMarketIntelligence(rawCandles);
      marketPrefix[profile.id] = enriched.slice(0, 50);
      // Perturb future bars after index 49 to prove zero look-ahead leakage
      const perturbed = enriched.map((bar, idx) =>
        idx >= 50 ? { ...bar, close: bar.close * 1.45 } : bar
      );
      marketFull[profile.id] = perturbed;
    }

    const b1 = computeMarketBreadth(marketPrefix, 'TSLA');
    const b2 = computeMarketBreadth(
      Object.fromEntries(
        SYMBOL_LIST.map((p) => [p.id, marketFull[p.id].slice(0, 50)])
      ) as Record<SymbolId, Candle[]>,
      'TSLA'
    );
    expect(b1.betaToSpy).toBeCloseTo(b2.betaToSpy, 10);
    expect(b1.residualZScore20).toBeCloseTo(b2.residualZScore20, 10);

    // Construct an aggressive primary BUY setup, then test strict Meta-Labeler veto vs protective exit
    const baseCfg = {
      ...STRATEGIES['neural-perceptron'],
      confidenceThreshold: 0.52,
      useMetaLabeling: true,
      metaThreshold: 0.99, // Guarantee veto on BUY
      maxHoldingBars: 10,
    };
    const bullishCandles = marketPrefix.NVDA.map((c, idx, arr) =>
      idx === arr.length - 1
        ? {
            ...c,
            ema9: c.ema21 * 1.03,
            macdHist: c.atr14 * 2.0,
            rsi14: 66,
            zScore20: -1.4,
            volumeZ: 1.8,
            close: c.open * 1.02,
          }
        : c
    );

    const vetoedBuy = evaluateModel(
      'NVDA',
      bullishCandles,
      baseCfg,
      DEFAULT_WEIGHTS,
      false,
      0,
      b1,
      { metaWeights: DEFAULT_META_WEIGHTS }
    );
    expect(vetoedBuy.action).toBe('HOLD');
    expect(vetoedBuy.metaVetoed).toBe(true);
    expect(typeof vetoedBuy.metaPassProb).toBe('number');

    // Protective stop-loss & vertical time barrier SELLs must NEVER be vetoed
    const stopExit = evaluateModel(
      'NVDA',
      bullishCandles,
      baseCfg,
      DEFAULT_WEIGHTS,
      true,
      -0.12,
      b1,
      { metaWeights: DEFAULT_META_WEIGHTS, barsHeld: 2 }
    );
    expect(stopExit.action).toBe('SELL');

    const timeBarrierExit = evaluateModel(
      'NVDA',
      bullishCandles,
      baseCfg,
      DEFAULT_WEIGHTS,
      true,
      0.005,
      b1,
      { metaWeights: DEFAULT_META_WEIGHTS, barsHeld: 14 }
    );
    expect(timeBarrierExit.action).toBe('SELL');
    expect(timeBarrierExit.rationale).toContain('vertical horizon');

    // Verify causal Meta-Label weight adaptation reinforces winning entry features including volatilityPenalty
    const updatedMeta = adaptMetaWeights(
      DEFAULT_META_WEIGHTS,
      {
        emaSpread: 1.2,
        rsiCentered: -0.2,
        macdNorm: 0.9,
        zScore20: -1.1,
        volAligned: 0.8,
        adx14: 32,
        vwapDistPct: 0.3,
        breadthSupport: 0.6,
        residualZScore20: -1.4,
        atrPct: 2.6,
        primaryConfidence: 0.72,
      },
      1,
      0.15
    );
    expect(updatedMeta.primaryConviction).not.toBe(DEFAULT_META_WEIGHTS.primaryConviction);
    expect(updatedMeta.volatilityPenalty).not.toBe(DEFAULT_META_WEIGHTS.volatilityPenalty * 0.99);
  });

  it('Tracks Vertical Time Horizon via openedAtTimestamp on sliding-window Alpaca feeds and handles short/empty series safely', () => {
    const market = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      const { rawCandles } = generateRawSeries(profile.id, 60, 808);
      market[profile.id] = enrichMarketIntelligence(rawCandles);
    }

    // Simulate a sliding 40-bar Alpaca window where every poll re-indexes bars 0..39
    const openedBar = market.NVDA[30];
    const slidingWindow = market.NVDA.slice(20, 60).map((bar, idx) => ({
      ...bar,
      index: idx,
      isRegularHours: true,
    }));
    const slidingMarket = { ...market, NVDA: slidingWindow };

    const portfolio = createInitialPortfolio('neural-perceptron', 100000, slidingMarket);
    portfolio.positions.NVDA = {
      ...portfolio.positions.NVDA,
      quantity: 15,
      // Flat entry price so the vertical time barrier fires instead of hard stop-loss/take-profit
      avgEntryPrice: slidingWindow[slidingWindow.length - 1].close,
      marketPrice: slidingWindow[slidingWindow.length - 1].close,
      openedAtIndex: 39, // Same as latestBar.index in sliding window
      openedAtTimestamp: openedBar.timestamp, // 29 bars ago inside slidingWindow
    };

    const stepped = stepAISignals(
      portfolio,
      slidingMarket,
      { ...STRATEGIES['neural-perceptron'], maxHoldingBars: 10 },
      true,
      DEFAULT_RISK_LIMITS
    );
    expect(stepped.decisions.NVDA.action).toBe('SELL');
    expect(stepped.decisions.NVDA.rationale).toContain('vertical horizon');
    expect(stepped.portfolio.positions.NVDA.quantity).toBe(0);

    // Empty-series guard in computeMarketBreadth
    const partialMarket = { ...market, TSLA: [] };
    const breadth = computeMarketBreadth(partialMarket, 'NVDA');
    expect(Number.isFinite(breadth.aboveEma21Pct)).toBe(true);

    // Short 30-bar discovered dataset guard in runDiscoveredSymbolWalkForward
    const shortDisc = runDiscoveredSymbolWalkForward(
      'AMD',
      enrichMarketIntelligence(buildSimulatedDiscoveredBars('AMD', 30)),
      STRATEGIES['neural-perceptron']
    );
    expect(shortDisc.horizonBars).toBe(30);
    expect(Number.isFinite(shortDisc.outOfSampleReturnPct)).toBe(true);
  });

  it('Computes unpinned SPY beta-residual Z-score, enforces 09:30 opening stabilization, and records same-bar equity in-place', () => {
    const market = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      const { rawCandles } = generateRawSeries(profile.id, 40, 1212);
      market[profile.id] = enrichMarketIntelligence(rawCandles);
    }

    // Create a sharp idiosyncratic drop at the end of NVDA vs flat/steady SPY
    const laggedNvda = market.NVDA.map((c, idx) =>
      idx >= market.NVDA.length - 4 ? { ...c, close: c.close * (1 - 0.03 * (idx - (market.NVDA.length - 5))) } : c
    );
    const laggedBreadth = computeMarketBreadth({ ...market, NVDA: laggedNvda }, 'NVDA');
    expect(laggedBreadth.residualZScore20).toBeLessThan(-0.8);

    const spikedNvda = market.NVDA.map((c, idx) =>
      idx >= market.NVDA.length - 4 ? { ...c, close: c.close * (1 + 0.03 * (idx - (market.NVDA.length - 5))) } : c
    );
    const spikedBreadth = computeMarketBreadth({ ...market, NVDA: spikedNvda }, 'NVDA');
    expect(spikedBreadth.residualZScore20).toBeGreaterThan(0.8);

    // 09:30 ET opening-bell stabilization blocks new BUY entries on the opening gap bar
    const openGapCandles = market.NVDA.map((c, idx, arr) =>
      idx === arr.length - 1
        ? {
            ...c,
            timestamp: '12-02 09:30',
            isRegularHours: true,
            ema9: c.ema21 * 1.03,
            macdHist: c.atr14 * 2,
            rsi14: 66,
            zScore20: -1.3,
            volumeZ: 1.5,
            close: c.open * 1.02,
          }
        : c
    );
    const openDecision = evaluateModel(
      'NVDA',
      openGapCandles,
      { ...STRATEGIES['neural-perceptron'], useMetaLabeling: false, useTimeOfDayFilter: true },
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(openDecision.action).toBe('HOLD');
    expect(openDecision.rationale).toContain('Opening-bell stabilization');

    // In-place equityCurve recording for repeated live 15s ticks inside the same bar timestamp
    let portfolio = createInitialPortfolio('neural-perceptron', 100000, market);
    const lenAfterInit = portfolio.equityCurve.length;
    portfolio = markToMarketAndRecord(portfolio, market, 'NVDA');
    expect(portfolio.equityCurve.length).toBe(lenAfterInit);

    // Intrabar entriesEnabled: false skips BUYs while allowing SELL exits
    portfolio.positions.SPY.quantity = 10;
    portfolio.positions.SPY.avgEntryPrice = market.SPY[market.SPY.length - 1].close;
    const lateSpy = { ...market.SPY[market.SPY.length - 1], timestamp: '12-02 15:45', isRegularHours: true };
    const intrabarMarket = { ...market, SPY: [...market.SPY.slice(0, -1), lateSpy] };
    const stepped = stepAISignals(
      portfolio,
      intrabarMarket,
      STRATEGIES['neural-perceptron'],
      true,
      { ...DEFAULT_RISK_LIMITS, flattenBeforeClose: true },
      { entriesEnabled: false }
    );
    expect(stepped.portfolio.positions.SPY.quantity).toBe(0);
    expect(stepped.portfolio.trades.some((t) => t.side === 'BUY')).toBe(false);
  });

  it('Computes strictly causal er5, er20, and atrPct20Norm and differentiates chop vs clean volatility in ER×ATR Chop Filter', () => {
    const { rawCandles } = generateRawSeries('TSLA', 75, 1313);
    const prefix = enrichMarketIntelligence(rawCandles.slice(0, 50));
    const full = enrichMarketIntelligence(rawCandles);

    expect(prefix[49].er5).toBeCloseTo(full[49].er5, 10);
    expect(prefix[49].er20).toBeCloseTo(full[49].er20, 10);
    expect(prefix[49].atrPct20Norm).toBeCloseTo(full[49].atrPct20Norm, 10);
    expect(full[49].er5).toBeGreaterThanOrEqual(0);
    expect(full[49].er5).toBeLessThanOrEqual(1);
    expect(full[49].er20).toBeGreaterThanOrEqual(0);
    expect(full[49].er20).toBeLessThanOrEqual(1);
    expect(full[49].atrPct20Norm).toBeGreaterThan(0);

    const cfg = {
      ...STRATEGIES['neural-perceptron'],
      confidenceThreshold: 0.52,
      useMetaLabeling: true,
      metaThreshold: 0.54,
    };
    const baseTail = full.slice(-1)[0];
    const cleanVolCandles = [
      ...full.slice(0, -1),
      { ...baseTail, er5: 0.92, er20: 0.85, atrPct20Norm: 1.4 },
    ];
    const choppyVolCandles = [
      ...full.slice(0, -1),
      { ...baseTail, er5: 0.1, er20: 0.12, atrPct20Norm: 1.4 },
    ];

    const cleanDecision = evaluateModel('TSLA', cleanVolCandles, cfg, DEFAULT_WEIGHTS, false, 0);
    const chopDecision = evaluateModel('TSLA', choppyVolCandles, cfg, DEFAULT_WEIGHTS, false, 0);
    expect(cleanDecision.contributions.some((c) => c.label === 'ER×ATR Chop Filter')).toBe(true);
    if (cleanDecision.metaPassProb !== undefined && chopDecision.metaPassProb !== undefined) {
      expect(cleanDecision.metaPassProb).toBeGreaterThan(chopDecision.metaPassProb);
    }
  });

  it('Tracks deduplicated counterfactual shadow labeling on vetoed setups and enforces 26-bar Sharpe guard + PF zero-loss flag', () => {
    const market = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      const { rawCandles } = generateRawSeries(profile.id, 64, 1414);
      market[profile.id] = enrichMarketIntelligence(rawCandles);
    }

    // Build two consecutive vetoed regular-hours bars on NVDA so overlapping shadow episodes track maxOverlap
    const barA = {
      ...market.NVDA[market.NVDA.length - 2],
      timestamp: '12-02 10:00',
      isRegularHours: true,
      ema9: market.NVDA[market.NVDA.length - 2].ema21 * 1.04,
      macdHist: market.NVDA[market.NVDA.length - 2].atr14 * 2,
      rsi14: 66,
      zScore20: -1.4,
      volumeZ: 1.8,
    };
    const barB = {
      ...market.NVDA[market.NVDA.length - 1],
      timestamp: '12-02 10:15',
      isRegularHours: true,
      open: barA.close,
      high: barA.close * 1.004,
      low: barA.close * 0.996,
      close: barA.close * 1.002,
      ema9: market.NVDA[market.NVDA.length - 1].ema21 * 1.04,
      macdHist: market.NVDA[market.NVDA.length - 1].atr14 * 2,
      rsi14: 66,
      zScore20: -1.4,
      volumeZ: 1.8,
    };
    const strictCfg = {
      ...STRATEGIES['neural-perceptron'],
      confidenceThreshold: 0.52,
      useMetaLabeling: true,
      metaThreshold: 0.99,
      maxHoldingBars: 2,
    };

    let pf = createInitialPortfolio('neural-perceptron', 100000, market);
    const m1 = { ...market, NVDA: [...market.NVDA.slice(0, -2), barA] };
    pf = stepAISignals(pf, m1, strictCfg, true, DEFAULT_RISK_LIMITS).portfolio;
    expect((pf.shadowTrades ?? []).some((s) => s.symbol === 'NVDA')).toBe(true);

    const m2 = { ...market, NVDA: [...market.NVDA.slice(0, -2), barA, barB] };
    pf = stepAISignals(pf, m2, strictCfg, true, DEFAULT_RISK_LIMITS).portfolio;
    const nvdaShadows = (pf.shadowTrades ?? []).filter((s) => s.symbol === 'NVDA');
    expect(nvdaShadows.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...nvdaShadows.map((s) => s.maxOverlap))).toBeGreaterThanOrEqual(2);

    // Advance enough bars with high close so the shadow barrier resolves profitably as a False Negative
    const breakoutBar = {
      ...barB,
      index: barB.index + 1,
      timestamp: '12-02 10:30',
      close: barA.close * 1.08,
    };
    const m3 = { ...m2, NVDA: [...m2.NVDA, breakoutBar] };
    pf = stepAISignals(pf, m3, strictCfg, true, DEFAULT_RISK_LIMITS).portfolio;
    expect(pf.shadowEvaluated).toBeGreaterThanOrEqual(1);
    expect(pf.shadowUpdates).toBeGreaterThanOrEqual(1);
    expect(pf.shadowFalseNegatives).toBeGreaterThanOrEqual(1);
    expect(pf.shadowBrierSum).toBeGreaterThanOrEqual(0);

    // Verify computePortfolioStats small-sample Sharpe guard (<26 bars) & zero-loss Profit Factor flag
    const shortStats = computePortfolioStats(pf, 100500);
    expect(shortStats.sharpeSampleReady).toBe(false);
    expect(shortStats.sharpeRatio).toBe(0);
    expect(shortStats.sortinoRatio).toBe(0);
    expect(shortStats.realizedPnl).toBe(0);

    const zeroLossPf = {
      ...pf,
      trades: [
        {
          id: 't1',
          clientOrderId: 'c1',
          timestamp: '12-02 10:15',
          candleIndex: 1,
          symbol: 'NVDA' as const,
          side: 'SELL' as const,
          origin: 'AI' as const,
          quantity: 10,
          price: 105,
          fee: 1,
          impactBps: 1.5,
          realizedPnl: 120,
          confidence: 0.72,
          reason: 'TP',
        },
      ],
    };
    const zeroLossStats = computePortfolioStats(zeroLossPf, 100120);
    expect(zeroLossStats.hasZeroLosses).toBe(true);
  });

  it('Uses stored metaPassProb rather than primary buyProb for live Meta-Labeler Brier calibration and caps thin-IEX impactBps', () => {
    const market = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      const { rawCandles } = generateRawSeries(profile.id, 64, 1515);
      market[profile.id] = enrichMarketIntelligence(rawCandles);
    }
    const thinBar = {
      ...market.SPY[market.SPY.length - 1],
      isRegularHours: true,
      volume: 1000,
    };
    const thinMarket = { ...market, SPY: [...market.SPY.slice(0, -1), thinBar] };
    let pf = createInitialPortfolio('neural-perceptron', 100000, thinMarket);
    pf = executeOrder(
      pf,
      'SPY',
      'BUY',
      thinMarket.SPY,
      thinMarket,
      STRATEGIES['neural-perceptron'],
      'AI',
      0.85, // primary buyProb
      'Entry',
      { ...DEFAULT_RISK_LIMITS, maxBarVolumePct: 0.5 },
      { metaPassProb: 0.55 }
    );
    expect(pf.positions.SPY.entryFeatures?.metaPassProb).toBe(0.55);
    expect(pf.trades[0].iexParticipationPct).toBeGreaterThan(0);

    // Force thin-bar exit and check Brier increment = (0.55 - 0)^2 = 0.3025, not (0.85 - 0)^2 = 0.7225
    const exitBar = { ...thinBar, close: thinBar.close * 0.99, volume: 1 };
    const exitMarket = { ...thinMarket, SPY: [...thinMarket.SPY.slice(0, -1), exitBar] };
    pf = executeOrder(
      pf,
      'SPY',
      'SELL',
      exitMarket.SPY,
      exitMarket,
      STRATEGIES['neural-perceptron'],
      'AI',
      0.9,
      'Exit',
      DEFAULT_RISK_LIMITS
    );
    expect(pf.trades[0].impactBps).toBeLessThanOrEqual(25);
    expect(pf.metaBrierSum).toBeCloseTo(0.3025, 4);
  });

  it('Eliminates ER×ATR dead-zone collapse, scales dynamic ER×RVOL vertical barrier, and fires ATR Chandelier trailing stops', () => {
    // Low-ATR dead chop (ER20=0.05, atrNorm=0.81) must still produce a meaningful chop penalty (> 0.25)
    const lowAtrChop = computeErAtrChopPenalty(0.43, 0.05, 0.81);
    const cleanTrend = computeErAtrChopPenalty(0.88, 0.82, 1.05);
    expect(lowAtrChop).toBeGreaterThan(0.25);
    expect(cleanTrend).toBeLessThan(0.1);

    const { rawCandles } = generateRawSeries('NVDA', 64, 1616);
    const candles = enrichMarketIntelligence(rawCandles);
    const tail = candles[candles.length - 1];

    // Causal rvol20 populated
    expect(typeof tail.rvol20).toBe('number');
    expect(tail.rvol20).toBeGreaterThan(0);

    // Dynamic Joint ER×RVOL Vertical Barrier compresses chop and extends high-RVOL breakouts
    const chopBarrier = computeDynamicVerticalBarrier(
      { ...tail, er5: 0.2, er20: 0.25, rvol20: 1.5 },
      16
    );
    const breakoutBarrier = computeDynamicVerticalBarrier(
      { ...tail, er5: 0.72, er20: 0.68, rvol20: 1.65 },
      16
    );
    expect(chopBarrier.effectiveMaxBars).toBeLessThan(16);
    expect(breakoutBarrier.effectiveMaxBars).toBeGreaterThan(16);

    // ATR Chandelier trailing stop exits after meaningful peak gain & ATR pullback without 1-bar micro-dip whipsaws
    const avgEntry = 100;
    const highWater = 103.6; // +3.6% peak gain (below ~4.5% TP)
    const pullbackClose = 100.8; // +0.8% open gain, -2.7% pullback from highWater
    const chandelierCandles = [
      ...candles.slice(0, -1),
      { ...tail, close: pullbackClose, atr14: 0.9, ema21: 100.2, ema9: 100.4 },
    ];
    const chandelierExit = evaluateModel(
      'NVDA',
      chandelierCandles,
      STRATEGIES['neural-perceptron'],
      DEFAULT_WEIGHTS,
      true,
      (pullbackClose - avgEntry) / avgEntry,
      undefined,
      {
        metaWeights: DEFAULT_META_WEIGHTS,
        barsHeld: 4,
        highWaterPrice: highWater,
        avgEntryPrice: avgEntry,
      }
    );
    expect(chandelierExit.action).toBe('SELL');
    expect(chandelierExit.rationale).toContain('ATR Chandelier trailing stop');
  });

  it('Enforces Cost-Cleared EV & Session-Horizon Gate on late-session entries and computes fractional Kelly scaling', () => {
    const { rawCandles } = generateRawSeries('TSLA', 64, 1717);
    const candles = enrichMarketIntelligence(rawCandles);
    const tail = candles[candles.length - 1];
    const cfg = {
      ...STRATEGIES['neural-perceptron'],
      confidenceThreshold: 0.54,
      useMetaLabeling: false,
      useEvKellyGate: true,
    };

    const bullTail: Candle = {
      ...tail,
      isRegularHours: true,
      ema9: tail.ema21 * 1.03,
      macdHist: tail.atr14 * 1.8,
      rsi14: 64,
      zScore20: -0.9,
      volumeZ: 1.4,
      er5: 0.75,
      er20: 0.65,
      volume: 120000,
      atr14: Math.max(tail.atr14, tail.close * 0.0095),
      close: tail.open * 1.015,
    };

    const earlyBar = { ...bullTail, timestamp: '12-03 10:00' };
    const lateBar = { ...bullTail, timestamp: '12-03 15:15' }; // only 2 bars to 15:45 flatten

    const earlyEv = computeSessionEvAndKelly({
      candle: earlyBar,
      config: cfg,
      guards: computeAtrScaledRiskGuards(earlyBar, cfg),
      winProb: 0.64,
      effectiveMaxBars: 16,
      flattenBeforeClose: true,
    });
    const lateEv = computeSessionEvAndKelly({
      candle: lateBar,
      config: cfg,
      guards: computeAtrScaledRiskGuards(lateBar, cfg),
      winProb: 0.64,
      effectiveMaxBars: 16,
      flattenBeforeClose: true,
    });
    expect(earlyEv.netEvBps).toBeGreaterThan(lateEv.netEvBps);
    expect(earlyEv.kellyScale).toBeGreaterThanOrEqual(0.55);
    expect(earlyEv.kellyScale).toBeLessThanOrEqual(1.15);

    const earlyDecision = evaluateModel(
      'TSLA',
      [...candles.slice(0, -1), earlyBar],
      cfg,
      DEFAULT_WEIGHTS,
      false,
      0,
      undefined,
      { flattenBeforeClose: true }
    );
    expect(earlyDecision.action).toBe('BUY');
    expect(earlyDecision.kellyScale).toBeGreaterThanOrEqual(0.55);

    // Late 15:15 bar with marginal conviction (~0.58-0.63), lower ER, and thin liquidity is blocked by EV floor
    const marginalLateBar: Candle = {
      ...lateBar,
      er5: 0.22,
      er20: 0.25,
      ema9: lateBar.ema21 * 1.004,
      macdHist: lateBar.atr14 * 0.35,
      rsi14: 53,
      zScore20: -0.25,
      volumeZ: 0.4,
      close: lateBar.open * 1.003,
      vwapDistancePct: 0.2,
      adx14: 18,
      volume: 2200, // thin IEX liquidity increases estImpactBps
    };
    const lateDecision = evaluateModel(
      'TSLA',
      [...candles.slice(0, -1), marginalLateBar],
      cfg,
      DEFAULT_WEIGHTS,
      false,
      0,
      undefined,
      { flattenBeforeClose: true }
    );
    expect(lateDecision.action).toBe('HOLD');
    expect(lateDecision.rationale).toContain('Session-Horizon EV Gate');
  });

  it('Trips Brier CUSUM drift lock with hysteresis, freezes primary perceptron weights while locked, and updates Causal Meta-Allocator cleanly', () => {
    // 1. Brier CUSUM hysteresis trip and recovery
    let cusum = {
      brierCusum: 0,
      rollingBrierEma: 0.22,
      cusumLocked: false,
      cusumLockTrips: 0,
    };
    for (let i = 1; i <= 3; i++) {
      cusum = updateBrierCusumState(cusum, 0.62, i, 1);
    }
    expect(cusum.cusumLocked).toBe(true);
    expect(cusum.cusumLockTrips).toBe(1);

    // Single good outcome should NOT unlock prematurely (hysteresis check)
    const afterOneGood = updateBrierCusumState(cusum, 0.05, 4, 1);
    expect(afterOneGood.cusumLocked).toBe(true);

    // Sustained well-calibrated outcomes recover lock
    let recovered = afterOneGood;
    for (let i = 5; i <= 12; i++) {
      recovered = updateBrierCusumState(recovered, 0.02, i, 1);
    }
    expect(recovered.cusumLocked).toBe(false);
    expect(recovered.cusumLockTrips).toBe(1);

    // 2. While cusumLocked is true, closing a trade freezes primary perceptron weights
    const market = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      const { rawCandles } = generateRawSeries(profile.id, 64, 1818);
      market[profile.id] = enrichMarketIntelligence(rawCandles);
    }
    let lockedPf = createInitialPortfolio('neural-perceptron', 100000, market);
    lockedPf = executeOrder(
      lockedPf,
      'NVDA',
      'BUY',
      market.NVDA,
      market,
      STRATEGIES['neural-perceptron'],
      'AI',
      0.7,
      'Entry',
      DEFAULT_RISK_LIMITS,
      { metaPassProb: 0.6 }
    );
    lockedPf = {
      ...lockedPf,
      cusumLocked: true,
      brierCusum: 0.55,
      rollingBrierEma: 0.34,
      cusumLockTrips: 1,
    };
    const weightsBeforeExit = { ...lockedPf.weights };
    const exitCandles = market.NVDA.map((c, idx, arr) =>
      idx === arr.length - 1 ? { ...c, close: c.close * 0.96 } : c
    );
    const closedLocked = executeOrder(
      lockedPf,
      'NVDA',
      'SELL',
      exitCandles,
      { ...market, NVDA: exitCandles },
      STRATEGIES['neural-perceptron'],
      'AI',
      0.9,
      'Stop-loss exit',
      DEFAULT_RISK_LIMITS,
      { forceExit: true }
    );
    expect(closedLocked.weights).toEqual(weightsBeforeExit);
    expect(closedLocked.weightUpdates).toBe(0);

    // 3. Causal Regime-Conditioned Meta-Allocator uses pre-bar weights w_t against post-bar returns r_{t+1}
    const sleeves = {
      'neural-perceptron': createInitialPortfolio('neural-perceptron', 100000, market),
      'mean-reversion': createInitialPortfolio('mean-reversion', 100000, market),
      'regime-ensemble': createInitialPortfolio('regime-ensemble', 100000, market),
    };
    const regime = detectDeskRegime(market);
    expect(['TREND', 'MEAN_REVERT', 'CHOP']).toContain(regime);

    const initAlloc = createInitialMetaAllocator(100000, market, sleeves, 'NVDA');
    const weightSum = Object.values(initAlloc.currentWeights).reduce((s, w) => s + w, 0);
    expect(weightSum).toBeCloseTo(1, 2);

    const preEq = {
      'neural-perceptron': 100000,
      'mean-reversion': 100000,
      'regime-ensemble': 100000,
    };
    const postEq = {
      'neural-perceptron': 101000, // +1%
      'mean-reversion': 100000, // 0%
      'regime-ensemble': 100500, // +0.5%
    };
    const expectedBlend =
      initAlloc.currentWeights['neural-perceptron'] * 0.01 +
      initAlloc.currentWeights['regime-ensemble'] * 0.005;
    const steppedAlloc = stepMetaAllocator(initAlloc, preEq, sleeves, postEq, market, 'NVDA');
    expect(steppedAlloc.equity).toBeCloseTo(100000 * (1 + expectedBlend), 1);
    // Same-bar intrabar poll must NOT increment Hedge updates or drift currentWeights
    expect(steppedAlloc.updates).toBe(0);
    expect(steppedAlloc.currentWeights).toEqual(initAlloc.currentWeights);

    // Advancing to a new bar timestamp DOES run Hedge update & increment updates
    const nextBarNvda = {
      ...market.NVDA[market.NVDA.length - 1],
      index: market.NVDA[market.NVDA.length - 1].index + 1,
      timestamp: '12-03 15:30',
    };
    const nextBarMarket = { ...market, NVDA: [...market.NVDA, nextBarNvda] };
    const newBarAlloc = stepMetaAllocator(
      steppedAlloc,
      postEq,
      sleeves,
      { 'neural-perceptron': 101800, 'mean-reversion': 100000, 'regime-ensemble': 100600 },
      nextBarMarket,
      'NVDA'
    );
    expect(newBarAlloc.updates).toBe(1);
    expect(newBarAlloc.equityCurve.length).toBe(initAlloc.equityCurve.length + 1);

    // Sequential deskSymbolStackPct contention across priorityOrder prevents simultaneous cap breaches
    const tightDeskLimits = {
      ...DEFAULT_RISK_LIMITS,
      maxDeskSymbolStackPct: 0.28,
      maxDeskAggregateExposurePct: 0.9,
      enforceMarketHours: false,
      flattenBeforeClose: false,
    };
    const bullMarket = {
      ...market,
      NVDA: market.NVDA.map((c, idx, arr) =>
        idx === arr.length - 1
          ? {
              ...c,
              isRegularHours: true,
              timestamp: '12-03 10:30',
              ema9: c.ema21 * 1.03,
              macdHist: c.atr14 * 2,
              rsi14: 66,
              zScore20: -1.4,
              volumeZ: 1.8,
              er5: 0.85,
              er20: 0.78,
              close: c.open * 1.02,
            }
          : c
      ),
    };
    const contentionCfg = {
      'neural-perceptron': {
        ...STRATEGIES['neural-perceptron'],
        confidenceThreshold: 0.54,
        useMetaLabeling: false,
        useEvKellyGate: false,
      },
      'mean-reversion': {
        ...STRATEGIES['mean-reversion'],
        confidenceThreshold: 0.54,
        useMetaLabeling: false,
        useEvKellyGate: false,
      },
      'regime-ensemble': {
        ...STRATEGIES['regime-ensemble'],
        confidenceThreshold: 0.54,
        useMetaLabeling: false,
        useEvKellyGate: false,
      },
    };
    const deskStep = stepDeskSleeves(sleeves, bullMarket, contentionCfg, true, tightDeskLimits, {
      entriesEnabled: true,
      activeSymbol: 'NVDA',
      metaAllocator: initAlloc,
    });
    expect(deskStep.metaAllocator.equityCurve.length).toBeGreaterThanOrEqual(1);
    const nvdaSleevesHolding = Object.values(deskStep.sleeves).filter(
      (pf) => pf.positions.NVDA.quantity > 0
    );
    // At most 1-2 sleeves can clear a 28% cross-sleeve stack cap depending on position size, never all 3 breaching 28%
    const totalNvdaRatio = nvdaSleevesHolding.reduce(
      (s, pf) =>
        s +
        (pf.positions.NVDA.quantity * bullMarket.NVDA[bullMarket.NVDA.length - 1].close) /
          computeTotalEquity(pf, bullMarket),
      0
    );
    expect(totalNvdaRatio).toBeLessThanOrEqual(0.35);
  });

  it('Supports 20+ multi-sector universe, validates custom US tickers, and steps/trades dynamically promoted symbols safely', () => {
    // 1. Multi-sector core universe coverage (20 US equities & sector/index ETFs)
    expect(SYMBOL_LIST.length).toBeGreaterThanOrEqual(20);
    const assetClasses = new Set(SYMBOL_LIST.map((p) => p.assetClass));
    expect(assetClasses.has('Equity')).toBe(true);
    expect(assetClasses.has('Index ETF')).toBe(true);
    expect(assetClasses.has('Sector ETF')).toBe(true);
    const sectors = new Set(SYMBOL_LIST.map((p) => p.sector));
    expect(sectors.size).toBeGreaterThanOrEqual(7);

    // 2. Ticker validation & metadata resolution
    expect(normalizeUsTicker(' pltr ')).toBe('PLTR');
    expect(normalizeUsTicker('brk.b')).toBeNull();
    expect(normalizeUsTicker('NVDAW')).toBeNull(); // 5-letter warrant blocked
    expect(normalizeUsTicker('TOOLONG')).toBeNull();
    expect(resolveSymbolProfile('PLTR').sector).toBe('AI Software');
    expect(resolveSymbolProfile('ACME').id).toBe('ACME');

    // 3. Dynamic promotion of PLTR into an already-running desk without undefined crashes
    const baseMarket = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      const { rawCandles } = generateRawSeries(profile.id, 72, 2026);
      baseMarket[profile.id] = enrichMarketIntelligence(rawCandles);
    }
    const sleeves = {
      'neural-perceptron': createInitialPortfolio('neural-perceptron', 100000, baseMarket),
      'mean-reversion': createInitialPortfolio('mean-reversion', 100000, baseMarket),
      'regime-ensemble': createInitialPortfolio('regime-ensemble', 100000, baseMarket),
    };
    const metaAlloc = createInitialMetaAllocator(100000, baseMarket, sleeves, 'NVDA');

    // Inject new external ticker PLTR with a strong regular-hours BUY setup
    const pltrRaw = generateRawSeries('PLTR', 72, 2026).rawCandles;
    const pltrEnriched = enrichMarketIntelligence(pltrRaw).map((c, idx, arr) =>
      idx === arr.length - 1
        ? {
            ...c,
            isRegularHours: true,
            timestamp: '12-03 10:30',
            ema9: c.ema21 * 1.03,
            macdHist: c.atr14 * 2.2,
            rsi14: 66,
            zScore20: -1.3,
            volumeZ: 1.8,
            er5: 0.85,
            er20: 0.8,
            close: c.open * 1.02,
          }
        : c
    );
    const expandedMarket = { ...baseMarket, PLTR: pltrEnriched };

    // Must step all sleeves, size PLTR cleanly, and track PLTR in desk exposures without missing keys
    const deskStep = stepDeskSleeves(
      sleeves,
      expandedMarket,
      {
        'neural-perceptron': {
          ...STRATEGIES['neural-perceptron'],
          confidenceThreshold: 0.54,
          useMetaLabeling: false,
          useEvKellyGate: false,
        },
        'mean-reversion': STRATEGIES['mean-reversion'],
        'regime-ensemble': STRATEGIES['regime-ensemble'],
      },
      true,
      { ...DEFAULT_RISK_LIMITS, enforceMarketHours: false, flattenBeforeClose: false },
      { entriesEnabled: true, activeSymbol: 'PLTR', metaAllocator: metaAlloc }
    );
    expect(deskStep.decisionsByStrategy['neural-perceptron'].PLTR).toBeDefined();
    expect(deskStep.sleeves['neural-perceptron'].positions.PLTR).toBeDefined();
    expect(Number.isFinite(computeTotalEquity(deskStep.sleeves['neural-perceptron'], expandedMarket))).toBe(true);

    // 4. Custom expanded universe Walk-Forward Lab execution
    const customSymbols = ['SPY', 'NVDA', 'JPM', 'XOM', 'PLTR'];
    const customMatrix = runWalkForwardMatrix(100000, 140, 65, 5, undefined, undefined, undefined, customSymbols);
    expect(customMatrix).toHaveLength(customSymbols.length * 3);
    expect(customMatrix.some((r) => r.symbol === 'PLTR')).toBe(true);

    const customPortfolioWfo = runPortfolioWalkForward(
      100000,
      140,
      65,
      5,
      undefined,
      undefined,
      undefined,
      customSymbols
    );
    expect(customPortfolioWfo).toHaveLength(3);
    for (const summary of customPortfolioWfo) {
      expect(Number.isFinite(summary.outOfSampleReturnPct)).toBe(true);
    }
  });

  it('Normalizes intraday Discovery RVOL by elapsed U-shaped session and classifies long-only Momentum vs Mean-Revert vs falling knives', () => {
    // 1. At 10:00 ET (600 mins), ~11.1% of U-curve volume weight has elapsed (30m * 1.45 / 391.2)
    // A breakout with 3.0M volume at 10:00 AM vs 10.0M full-day prev volume should read ~2.7x RVOL, not 0.30x
    const morningRvol = computeSessionNormalizedRvol(3_000_000, 10_000_000, 600, true, '12-03', '12-03');
    expect(morningRvol).toBeGreaterThan(2.2);

    // Settled post-close or prior-date snapshot uses full-day ratio 1.0x
    const settledRvol = computeSessionNormalizedRvol(10_000_000, 10_000_000, 1000, true, '12-03', '12-03');
    expect(settledRvol).toBeCloseTo(1.0, 2);
    const priorDateRvol = computeSessionNormalizedRvol(10_000_000, 10_000_000, 600, true, '12-02', '12-03');
    expect(priorDateRvol).toBeCloseTo(1.0, 2);

    // 2. Long-only Strategy Fit & Directional Scoring
    const breakout = {
      symbol: 'PLTR',
      price: 68.5,
      prevClose: 65.0,
      changePct: 5.38,
      volume: 42_000_000,
      prevVolume: 20_000_000,
      rvol: 2.1,
      rangePct: 4.8,
      closeInRangePct: 88,
      spreadBps: 4.5,
      dollarVolume: 2_877_000_000,
      sourceLabel: 'Most Active + Top Gainer',
      passedLiquidityGate: true,
      filterReason: 'Pass',
    };
    const bounce = {
      symbol: 'ORCL',
      price: 179.0,
      prevClose: 185.0,
      changePct: -3.24,
      volume: 14_000_000,
      prevVolume: 10_000_000,
      rvol: 1.4,
      rangePct: 3.6,
      closeInRangePct: 58,
      spreadBps: 6.2,
      dollarVolume: 2_506_000_000,
      sourceLabel: 'Most Active',
      passedLiquidityGate: true,
      filterReason: 'Pass',
    };
    const fallingKnife = {
      symbol: 'KNFE',
      price: 42.1,
      prevClose: 46.2,
      changePct: -8.87,
      volume: 18_000_000,
      prevVolume: 10_000_000,
      rvol: 1.8,
      rangePct: 9.2,
      closeInRangePct: 8,
      spreadBps: 29.0,
      dollarVolume: 757_800_000,
      sourceLabel: 'Top Mover',
      passedLiquidityGate: true,
      filterReason: 'Pass',
    };

    expect(classifyLongOnlyStrategyFit(breakout)).toBe('Momentum');
    expect(classifyLongOnlyStrategyFit(bounce)).toBe('Mean-Revert');
    expect(classifyLongOnlyStrategyFit(fallingKnife)).toBe('Avoid');

    const ranked = rankDiscoveryMovers([fallingKnife, bounce, breakout]);
    expect(ranked[0].symbol).toBe('PLTR');
    expect(ranked[1].symbol).toBe('ORCL');
    expect(ranked[2].symbol).toBe('KNFE');
    expect(ranked[1].discoveryScore).toBeGreaterThan(ranked[2].discoveryScore);
  });

  it('Distinguishes Trend Down vs Trend Up, blocks falling-knife Mean-Reversion buys, damps uncoupled SPY residuals, and enforces 52-bar/16-active Sharpe floor', () => {
    // 1. Directional Trend Down vs Trend Up classification in enrichMarketIntelligence
    const downRaw = Array.from({ length: 45 }, (_, idx) => {
      const px = 150 * Math.pow(0.994, idx);
      return {
        index: idx,
        timestamp: `12-04 ${String(9 + Math.floor((idx * 15 + 30) / 60)).padStart(2, '0')}:${String((idx * 15 + 30) % 60).padStart(2, '0')}`,
        isRegularHours: true,
        open: px * 1.002,
        high: px * 1.004,
        low: px * 0.995,
        close: px,
        volume: 1_200_000,
      };
    });
    const downEnriched = enrichMarketIntelligence(downRaw);
    expect(downEnriched[downEnriched.length - 1].regime).toBe('Trend Down');

    // 2. NVDA 12-04 pattern: falling knife (EMA -0.60%, ADX 25.5, minusDi > plusDi, Z -2.97, uncoupled r=-0.01, breadth 27% > EMA21 with 12/10 Adv/Dec)
    const { rawCandles } = generateRawSeries('NVDA', 64, 1919);
    const base = enrichMarketIntelligence(rawCandles);
    const tail = base[base.length - 1];
    const knifeCandles = [
      ...base.slice(0, -1),
      {
        ...tail,
        isRegularHours: true,
        timestamp: '12-04 14:15',
        regime: 'Trend Down' as const,
        ema21: 138.0,
        ema9: 138.0 * (1 - 0.006),
        close: 136.52,
        rsi14: 31.1,
        zScore20: -2.97,
        vwapDistancePct: -1.44,
        adx14: 25.5,
        plusDi14: 14.0,
        minusDi14: 28.0,
        er5: 0.42,
        er20: 0.2,
      },
    ];
    const weakBreadthUncoupled = {
      advancingCount: 12,
      decliningCount: 10,
      aboveEma21Pct: 27,
      meanRsi14: 44.2,
      corrToSpy: -0.01,
      betaToSpy: -0.02,
      residualZScore20: -2.89,
      dominantRegime: 'Consolidation',
    };
    const mrDecision = evaluateModel(
      'NVDA',
      knifeCandles,
      STRATEGIES['mean-reversion'],
      DEFAULT_WEIGHTS,
      false,
      0,
      weakBreadthUncoupled
    );
    expect(mrDecision.action).toBe('HOLD');
    const spyResContrib = mrDecision.contributions.find((c) => c.label === 'SPY Beta-Residual');
    expect(spyResContrib?.contribution).toBe(0);
    const breadthContrib = mrDecision.contributions.find((c) => c.label === 'Market Breadth');
    expect(breadthContrib?.contribution).toBeLessThan(0);

    // 3. 52-bar & 16-active-bar Sharpe guard prevents -47.31 spikes on short/flat curves
    const market = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      market[profile.id] = enrichMarketIntelligence(generateRawSeries(profile.id, 60, 2121).rawCandles);
    }
    const pf = createInitialPortfolio('regime-ensemble', 100000, market);
    for (let i = 1; i <= 32; i++) {
      pf.equityCurve.push({
        index: i,
        timestamp: `12-04 ${String(9 + Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`,
        equity: i > 24 ? 100000 - (i - 24) * 23 : 100000,
        benchmarkEquity: 100000 - i * 110,
        drawdownPct: 0.19,
      });
    }
    const stats = computePortfolioStats(pf, 99816);
    expect(stats.sharpeSampleCount).toBe(32);
    expect(stats.sharpeActiveBars).toBe(8);
    expect(stats.sharpeSampleReady).toBe(false);
    expect(stats.sharpeRatio).toBe(0);

    const alloc = createInitialMetaAllocator(100000, market, {
      'neural-perceptron': pf,
      'mean-reversion': pf,
      'regime-ensemble': pf,
    });
    alloc.equityCurve = pf.equityCurve;
    alloc.equity = 99816;
    const allocStats = computeAllocatorStats(alloc);
    expect(allocStats.sharpeSampleReady).toBe(false);
    expect(allocStats.sharpeActiveBars).toBe(8);
    expect(allocStats.sharpeRatio).toBe(0);
  });

  it('Computes causal CLV, sweep/VWAP reclaims, weak-tape relative-strength bypass, and Meta-Allocator sizing coupling', () => {
    // 1. Causal microstructure indicators (prefix vs full equality)
    const { rawCandles } = generateRawSeries('NVDA', 60, 2323);
    const prefix = enrichMarketIntelligence(rawCandles.slice(0, 40));
    const full = enrichMarketIntelligence(rawCandles);
    expect(prefix[39].clv).toBeCloseTo(full[39].clv ?? 0, 10);
    expect(prefix[39].intradayReturnPct).toBeCloseTo(full[39].intradayReturnPct ?? 0, 10);
    expect(prefix[39].gapPct).toBeCloseTo(full[39].gapPct ?? 0, 10);
    expect(prefix[39].vwapReclaim).toBe(full[39].vwapReclaim);
    expect(prefix[39].liquiditySweepReclaim).toBe(full[39].liquiditySweepReclaim);

    // 2. Weak-close rejection vs Failed-Breakdown Sweep Reclaim in Mean-Reversion
    const tail = full[full.length - 1];
    const weakClosePullback = [
      ...full.slice(0, -1),
      {
        ...tail,
        isRegularHours: true,
        timestamp: '12-04 11:30',
        zScore20: -1.65,
        rsi14: 33,
        high: 102,
        low: 98,
        close: 98.2,
        clv: -0.9,
        rvol20: 1.4,
        liquiditySweepReclaim: false,
        vwapReclaim: false,
      },
    ];
    const weakDecision = evaluateModel(
      'NVDA',
      weakClosePullback,
      STRATEGIES['mean-reversion'],
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(weakDecision.action).toBe('HOLD');
    expect(weakDecision.contributions.some((c) => c.label === 'Weak-Close Reject')).toBe(true);

    const sweepReclaimBar = [
      ...full.slice(0, -1),
      {
        ...tail,
        isRegularHours: true,
        timestamp: '12-04 11:45',
        regime: 'Mean Reverting' as const,
        ema21: 100.1,
        ema9: 100.0,
        zScore20: -1.65,
        rsi14: 33,
        high: 101.0,
        low: 97.5,
        close: 100.6,
        clv: 0.77,
        rvol20: 1.6,
        adx14: 16,
        vwapDistancePct: -0.7,
        liquiditySweepReclaim: true,
        vwapReclaim: false,
      },
    ];
    const sweepDecision = evaluateModel(
      'NVDA',
      sweepReclaimBar,
      STRATEGIES['mean-reversion'],
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(sweepDecision.score).toBeGreaterThan(weakDecision.score);
    expect(sweepDecision.contributions.some((c) => c.label === 'Sweep Reclaim')).toBe(true);

    // 3. Relative-Strength Lead bypasses weakTape penalty when stock outperforms SPY above VWAP
    const rsDecision = evaluateModel(
      'NVDA',
      [
        ...full.slice(0, -1),
        {
          ...tail,
          isRegularHours: true,
          timestamp: '12-04 11:45',
          vwapDistancePct: 0.45,
          clv: 0.65,
          rvol20: 1.45,
        },
      ],
      STRATEGIES['neural-perceptron'],
      DEFAULT_WEIGHTS,
      false,
      0,
      {
        advancingCount: 5,
        decliningCount: 17,
        aboveEma21Pct: 22,
        meanRsi14: 39,
        corrToSpy: 0.4,
        betaToSpy: 1.1,
        residualZScore20: 0.8,
        intradayRelStrengthVsSpy: 1.4,
        dominantRegime: 'Consolidation',
      }
    );
    const rsContrib = rsDecision.contributions.find((c) => c.label === 'Rel Strength Lead');
    expect(rsContrib).toBeDefined();
    expect(rsContrib?.contribution).toBeGreaterThan(0);

    // 4. Meta-Allocator weight couples to sleeve BUY notional size
    const market = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      market[profile.id] = enrichMarketIntelligence(generateRawSeries(profile.id, 60, 2424).rawCandles);
    }
    const bullBar = {
      ...market.NVDA[market.NVDA.length - 1],
      isRegularHours: true,
      timestamp: '12-04 10:30',
      ema9: market.NVDA[market.NVDA.length - 1].ema21 * 1.03,
      macdHist: market.NVDA[market.NVDA.length - 1].atr14 * 2.2,
      rsi14: 66,
      zScore20: -1.1,
      volumeZ: 1.6,
      clv: 0.8,
      rvol20: 1.5,
      vwapReclaim: true,
    };
    const bullMarket = {
      SPY: market.SPY,
      NVDA: [...market.NVDA.slice(0, -1), bullBar],
    } as Record<SymbolId, Candle[]>;
    const cfg = {
      ...STRATEGIES['neural-perceptron'],
      confidenceThreshold: 0.54,
      useMetaLabeling: false,
      useEvKellyGate: false,
    };
    const pfFull = stepAISignals(
      createInitialPortfolio('neural-perceptron', 100000, bullMarket),
      bullMarket,
      cfg,
      true,
      { ...DEFAULT_RISK_LIMITS, enforceMarketHours: false, flattenBeforeClose: false, maxBarVolumePct: 0.5 },
      { allocatorSizeScale: 1.0 }
    ).portfolio;
    const pfScaledDown = stepAISignals(
      createInitialPortfolio('neural-perceptron', 100000, bullMarket),
      bullMarket,
      cfg,
      true,
      { ...DEFAULT_RISK_LIMITS, enforceMarketHours: false, flattenBeforeClose: false, maxBarVolumePct: 0.5 },
      { allocatorSizeScale: 0.45 }
    ).portfolio;
    expect(pfScaledDown.positions.NVDA.quantity).toBeGreaterThan(0);
    expect(pfScaledDown.positions.NVDA.quantity).toBeLessThan(pfFull.positions.NVDA.quantity);
  });

  it('computes strictly causal Czar Factor 2.0 with sign preservation, session log-MAD volume, smooth independent R, and ablation telemetry', () => {
    const { rawCandles } = generateRawSeries('NVDA', 80, 9191);
    const full = enrichMarketIntelligence(rawCandles);
    const prefix = enrichMarketIntelligence(rawCandles.slice(0, 40));

    // 1. Strict causal invariance across all CF2 fields
    expect(prefix[39].czarFactor).toBe(full[39].czarFactor);
    expect(prefix[39].czarTrend).toBe(full[39].czarTrend);
    expect(prefix[39].czarImpulse).toBe(full[39].czarImpulse);
    expect(prefix[39].czarLegacy).toBe(full[39].czarLegacy);
    expect(prefix[39].czarPriceZ).toBe(full[39].czarPriceZ);
    expect(prefix[39].czarEmaAtr).toBe(full[39].czarEmaAtr);
    expect(prefix[39].czarVolZ).toBe(full[39].czarVolZ);
    expect(prefix[39].czarRegimeScale).toBe(full[39].czarRegimeScale);

    // 2. Zero baseline & sign-preserving volume confirmation (fixes v1 double-negative flip)
    expect(computeCzarFactor(0, 0, 1.0)).toBe(0);
    expect(computeCzarFactor(0, 3.0, 0.85)).toBe(0);
    const bullHighVol = computeCzarFactor(2.0, 2.0, 1.0);
    const bullLowVol = computeCzarFactor(2.0, -2.0, 1.0);
    const bearHighVol = computeCzarFactor(-2.0, 2.0, 1.0);
    const bearLowVol = computeCzarFactor(-2.0, -2.0, 1.0);
    expect(bullHighVol).toBeGreaterThan(bullLowVol);
    expect(bullLowVol).toBeGreaterThan(0);
    expect(bearHighVol).toBeLessThan(bearLowVol);
    expect(bearLowVol).toBeLessThan(0); // stays negative on weak-volume decline!
    // Contrast with legacy v1 double-negative flip
    expect(computeCzarLegacy(-2.0, -2.0, 'Mean Reverting')).toBeGreaterThan(0);

    // Volume multiplier bounded strictly in (0.5, 1.5) for alpha=0.5
    expect(computeCzarVolumeMultiplier(-50)).toBeGreaterThanOrEqual(0.5);
    expect(computeCzarVolumeMultiplier(50)).toBeLessThanOrEqual(1.5);
    expect(computeCzarVolumeMultiplier(0)).toBeCloseTo(1.0, 6);

    // Soft-clipping preserves tail ordering without flat plateau at +/-3
    expect(softClipCzar(5, 3)).toBeGreaterThan(softClipCzar(3, 3));
    expect(softClipCzar(3, 3)).toBeGreaterThan(softClipCzar(2, 3));
    expect(softClipCzar(50, 3)).toBeLessThanOrEqual(3);

    // 3. Smooth independent regime normalizer (cross-symbol portable, zero zScore20 dependency)
    const rConsol = computeIndependentRegimeScale(0.65, 0.18, 0.15, 12);
    const rNormal = computeIndependentRegimeScale(1.0, 0.35, 0.35, 18);
    const rTrend = computeIndependentRegimeScale(1.1, 0.72, 0.65, 34);
    const rHighVol = computeIndependentRegimeScale(2.4, 0.55, 0.5, 28);
    expect(rConsol).toBeGreaterThanOrEqual(0.8);
    expect(rConsol).toBeLessThan(rNormal);
    expect(rNormal).toBeLessThan(rTrend);
    expect(rTrend).toBeLessThan(rHighVol);
    expect(rHighVol).toBeLessThanOrEqual(1.55);

    // 4. Every enriched candle matches exact CF2 & legacy v1 formulas
    for (const c of full) {
      expect(c.czarFactor).toBe(computeCzarFactor(c.czarPriceZ!, c.czarVolZ!, c.czarRegimeScale!));
      expect(c.czarTrend).toBe(computeCzarFactor(c.czarEmaAtr!, c.czarVolZ!, c.czarRegimeScale!));
      expect(c.czarLegacy).toBeCloseTo(
        ((1 + c.zScore20) * (1 + c.volumeZ)) / getRegimeNormalizer(c.regime),
        2
      );
      expect(c.czarRegimeScale!).toBeGreaterThanOrEqual(0.8);
      expect(c.czarRegimeScale!).toBeLessThanOrEqual(1.55);
    }

    // 5. Robust log-volume MAD resists outliers and guards against MAD=0 / zero-volume bars
    const flatLogs = Array.from({ length: 12 }, () => Math.log1p(1000));
    expect(Number.isFinite(computeRobustLogVolumeZ(1000, flatLogs))).toBe(true);
    expect(computeRobustLogVolumeZ(1000, flatLogs)).toBe(0);
    expect(computeRobustLogVolumeZ(5000, flatLogs)).toBeGreaterThan(2);

    const zeroVol = enrichMarketIntelligence(
      rawCandles.slice(0, 25).map((b) => ({ ...b, volume: 0 }))
    );
    for (const zBar of zeroVol) {
      expect(Number.isFinite(zBar.volumeZ)).toBe(true);
      expect(Number.isFinite(zBar.czarVolZ)).toBe(true);
      expect(Number.isFinite(zBar.czarFactor)).toBe(true);
    }

    // 6. Session separation prevents thin extended-hours volume from poisoning RTH open
    const mixedRaw = rawCandles.slice(0, 30).map((b, idx) => {
      if (idx < 10) {
        return { ...b, isRegularHours: true, timestamp: `12-04 10:${String(idx).padStart(2, '0')}`, volume: 100000 };
      }
      if (idx < 20) {
        return { ...b, isRegularHours: false, timestamp: `12-04 17:${String(idx - 10).padStart(2, '0')}`, volume: 2500 };
      }
      return { ...b, isRegularHours: true, timestamp: `12-05 10:${String(idx - 20).padStart(2, '0')}`, volume: 100000 };
    });
    const mixedEnriched = enrichMarketIntelligence(mixedRaw);
    // Bar 20 is normal 100k RTH volume right after 10 thin extended bars; should stay ~0, not falsely spike!
    expect(Math.abs(mixedEnriched[20].czarVolZ!)).toBeLessThan(0.5);

    // 7. High-conviction breakout vs breakdown on identical history
    const tailSlice = rawCandles.slice(-20, -1);
    const mean20 = tailSlice.reduce((s, x) => s + x.close, 0) / tailSlice.length;
    const maxVol20 = Math.max(...tailSlice.map((x) => x.volume));
    const baseTail = rawCandles[rawCandles.length - 1];
    const bullLast = enrichMarketIntelligence([
      ...rawCandles.slice(0, -1),
      {
        ...baseTail,
        open: mean20 * 1.005,
        low: mean20 * 1.0,
        high: mean20 * 1.12,
        close: mean20 * 1.11,
        volume: maxVol20 * 3.5,
      },
    ]).slice(-1)[0];
    const bearLast = enrichMarketIntelligence([
      ...rawCandles.slice(0, -1),
      {
        ...baseTail,
        open: mean20 * 0.99,
        high: mean20 * 0.995,
        low: mean20 * 0.87,
        close: mean20 * 0.88,
        volume: maxVol20 * 3.5,
      },
    ]).slice(-1)[0];
    expect(bullLast.czarFactor!).toBeGreaterThanOrEqual(1.75);
    expect(bearLast.czarFactor!).toBeLessThanOrEqual(-1.75);
    expect(bullLast.czarFactorRaw!).toBeGreaterThan(bullLast.czarFactor!);
    expect(bearLast.czarFactorRaw!).toBeLessThan(bearLast.czarFactor!);
    expect(bullLast.czarFactorRaw).toBe(
      computeCzarFactorRaw(bullLast.czarPriceZ!, bullLast.czarVolZ!, bullLast.czarRegimeScale!)
    );
    expect(bullLast.czarImpulse!).toBeGreaterThan(0);
    expect(bearLast.czarImpulse!).toBeLessThan(0);
    // Denominator-safe TrendDelta stays positive on a strong upside breakout even when ATR expands
    expect(bullLast.czarTrendDelta!).toBeGreaterThan(0);

    // 7b. Exact 15m slot & ±15m slot3 matching activates on multi-day data without crossing 09:30 RTH/Ext boundary
    const multiDayRaw = Array.from({ length: 16 }, (_, idx) => {
      const day = Math.floor(idx / 2) + 1;
      const isExt = idx % 2 === 0;
      return {
        index: idx,
        timestamp: `12-${String(day).padStart(2, '0')} ${isExt ? '09:15' : '09:30'}`,
        isRegularHours: !isExt,
        open: 100,
        high: 101,
        low: 99,
        close: 100.5,
        volume: isExt ? 1500 : 250000,
      };
    });
    const multiDayEnriched = enrichMarketIntelligence(multiDayRaw);
    const lastOpenBar = multiDayEnriched[multiDayEnriched.length - 1];
    expect(lastOpenBar.czarVolNormTier).toBe('slot');
    expect(Math.abs(lastOpenBar.czarVolZ!)).toBeLessThan(0.1);

    // 8. Ablation evaluator returns all 8 rows including R=1 and ATR-only R decomposition controls
    const ablation = evaluateCzarAblation(full);
    expect(ablation.map((r) => r.id)).toEqual([
      'stretch',
      'atr-only',
      'unnorm',
      'price-only',
      'trend',
      'trend-delta',
      'impulse',
      'legacy',
    ]);
    for (const row of ablation) {
      expect(row.sampleSize).toBeGreaterThan(0);
      if (row.ic1 !== null) expect(Math.abs(row.ic1)).toBeLessThanOrEqual(1);
      if (row.ic4 !== null) expect(Math.abs(row.ic4)).toBeLessThanOrEqual(1);
      if (row.corrWithRawZ !== null) expect(Math.abs(row.corrWithRawZ)).toBeLessThanOrEqual(1);
    }

    // 8b. Unbiased Bar History CSV export contains both Display & Raw plus forward return columns
    const barsCsv = buildCzarBarsCsv('NVDA', full);
    const csvLines = barsCsv.split('\n');
    expect(csvLines.length).toBe(full.length + 1);
    expect(csvLines[0]).toContain('CzarFactorDisplay,CzarFactorRaw');
    expect(csvLines[0]).toContain('RawVolume,VolNormTier');
    expect(csvLines[0]).toContain('FwdRet1_bps,FwdRet2_bps,FwdRet4_bps,FwdRet8_bps');
    // Final bar has blank forward returns (no look-ahead)
    expect(csvLines[csvLines.length - 1].endsWith(',,,,')).toBe(true);

    // 9. TradeFill snapshots all CF2 variants and raw unclipped components on fills
    const market = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      market[profile.id] = enrichMarketIntelligence(generateRawSeries(profile.id, 60, 1212).rawCandles);
    }
    const basePf = createInitialPortfolio('neural-perceptron', 100000, market);
    const afterBuy = executeOrder(
      basePf,
      'NVDA',
      'BUY',
      market.NVDA,
      market,
      { ...STRATEGIES['neural-perceptron'] },
      'AI',
      0.8,
      'Test buy fill CF2 telemetry',
      { ...DEFAULT_RISK_LIMITS, enforceMarketHours: false, flattenBeforeClose: false, maxBarVolumePct: 0.5 }
    );
    expect(afterBuy.trades.length).toBeGreaterThan(0);
    const fill = afterBuy.trades[0];
    const lastNvda = market.NVDA[market.NVDA.length - 1];
    expect(fill.rawVolume).toBe(Math.round(lastNvda.volume));
    expect(fill.czarFactor).toBe(lastNvda.czarFactor);
    expect(fill.czarFactorRaw).toBe(lastNvda.czarFactorRaw);
    expect(fill.czarTrend).toBe(lastNvda.czarTrend);
    expect(fill.czarTrendChange).toBe(lastNvda.czarTrendChange);
    expect(fill.czarTrendDelta).toBe(lastNvda.czarTrendDelta);
    expect(fill.czarImpulse).toBe(lastNvda.czarImpulse);
    expect(fill.czarLegacy).toBe(lastNvda.czarLegacy);
    expect(fill.czarPriceZ).toBe(lastNvda.czarPriceZ);
    expect(fill.czarEmaAtr).toBe(lastNvda.czarEmaAtr);
    expect(fill.czarVolZ).toBe(lastNvda.czarVolZ);
    expect(fill.czarVolNormTier).toBe(lastNvda.czarVolNormTier);
    expect(fill.czarAtrRatio).toBe(lastNvda.czarAtrRatio);
    expect(fill.czarRegimeScale).toBe(lastNvda.czarRegimeScale);
    expect(fill.er5).toBeCloseTo(lastNvda.er5, 4);
    expect(fill.er20).toBeCloseTo(lastNvda.er20, 4);
    expect(fill.adx14).toBeCloseTo(lastNvda.adx14, 2);
    expect(fill.regime).toBe(lastNvda.regime);
  });

  it('Compacts enriched candles to raw OHLCV, hydrates stale series deterministically, and flips trade direction cleanly in fade ablation mode', () => {
    const { rawCandles } = generateRawSeries('NVDA', 120, 4242);
    const enriched = enrichMarketIntelligence(rawCandles);
    expect(needsMarketIntelligenceHydration(enriched)).toBe(false);

    // Strip to minimal raw OHLCV (simulates compact workspace.json persistence)
    const compact = enriched.map(stripCandleToRaw);
    expect(Object.keys(compact[0]).sort()).toEqual(
      ['close', 'high', 'index', 'isRegularHours', 'low', 'open', 'timestamp', 'volume']
    );
    expect(needsMarketIntelligenceHydration(compact)).toBe(true);

    // Simulate legacy pre-CF2 enriched snapshot (has ema9/regime, missing czarFactor*)
    const legacySnapshot = enriched.map(({ czarFactor: _a, czarFactorRaw: _b, czarVolNormTier: _c, czarTrendDelta: _d, ...rest }) => rest);
    expect(needsMarketIntelligenceHydration(legacySnapshot)).toBe(true);

    // Hydrating either compact or legacy series reproduces exact CF2 outputs
    const fromCompact = hydrateCandleSeries(compact);
    const fromLegacy = hydrateCandleSeries(legacySnapshot);
    const last = enriched.length - 1;
    expect(fromCompact[last]).toEqual(enriched[last]);
    expect(fromLegacy[last]).toEqual(enriched[last]);

    // Observational fade mode preserves raw IC & signal count while inverting gross 4-bar return around round-trip cost
    const costBps = 4;
    const momRows = evaluateCzarAblation(enriched, costBps, 'momentum');
    const fadeRows = evaluateCzarAblation(enriched, costBps, 'fade');
    expect(fadeRows.length).toBe(momRows.length);
    for (let i = 0; i < momRows.length; i++) {
      expect(fadeRows[i].id).toBe(momRows[i].id);
      expect(fadeRows[i].ic1).toBe(momRows[i].ic1);
      expect(fadeRows[i].ic4).toBe(momRows[i].ic4);
      expect(fadeRows[i].signalCount4).toBe(momRows[i].signalCount4);
      if (momRows[i].avgNetRet4Bps !== null && fadeRows[i].avgNetRet4Bps !== null) {
        // (gross - cost) + (-gross - cost) === -2 * cost
        expect(momRows[i].avgNetRet4Bps! + fadeRows[i].avgNetRet4Bps!).toBeCloseTo(-2 * costBps, 0);
      }
    }
  });

  it('Keeps Czar Factor 2.0 integration seam strictly dormant, snapshots CF2 onto entry features, and summarizes counterfactual buckets', () => {
    const { rawCandles } = generateRawSeries('SPY', 90, 7777);
    const candles = enrichMarketIntelligence(rawCandles);
    const last = candles[candles.length - 1];

    // 1. EntryFeatureSnapshot preserves CF2 telemetry without altering weight updates
    const features = extractModelFeatures(candles);
    expect(features.czarFactor).toBe(last.czarFactor);
    expect(features.czarFactorRaw).toBe(last.czarFactorRaw);
    expect(features.czarTrend).toBe(last.czarTrend);
    expect(features.czarTrendDelta).toBe(last.czarTrendDelta);
    expect(features.czarVolZ).toBe(last.czarVolZ);
    expect(features.czarVolNormTier).toBe(last.czarVolNormTier);
    const strippedFeatures = { ...features, czarFactor: undefined, czarTrendDelta: undefined, czarVolZ: undefined };
    expect(adaptPerceptronWeights(DEFAULT_WEIGHTS, features, 250, 0.04)).toEqual(
      adaptPerceptronWeights(DEFAULT_WEIGHTS, strippedFeatures, 250, 0.04)
    );

    // 2. evaluateModel attaches non-acting czarAdvisory with identical decisions across shadow modes
    const dObs = evaluateModel('SPY', candles, { ...STRATEGIES['mean-reversion'], czarIntegrationMode: 'observational' }, DEFAULT_WEIGHTS, false, 0);
    const dGate = evaluateModel('SPY', candles, { ...STRATEGIES['mean-reversion'], czarIntegrationMode: 'shadow-gate' }, DEFAULT_WEIGHTS, false, 0);
    const dScore = evaluateModel('SPY', candles, { ...STRATEGIES['mean-reversion'], czarIntegrationMode: 'shadow-score' }, DEFAULT_WEIGHTS, false, 0);
    expect(dObs.czarAdvisory?.applied).toBe(false);
    expect(dGate.czarAdvisory?.applied).toBe(false);
    expect(dScore.czarAdvisory?.applied).toBe(false);
    expect(dGate.action).toBe(dObs.action);
    expect(dGate.score).toBe(dObs.score);
    expect(dGate.confidence).toBe(dObs.confidence);
    expect(dScore.action).toBe(dObs.action);
    expect(dScore.score).toBe(dObs.score);
    expect(dScore.rationale).toBe(dObs.rationale);

    // 3. Advisory classifies curling-up dips, extreme falling knives, uptrend pullbacks, chasing, and thin tape
    const dipTurn = evaluateCzarAdvisory(
      { ...last, czarFactor: -1.25, czarFactorRaw: -1.3, czarTrend: -0.6, czarTrendDelta: 0.14, czarVolZ: 0.1 },
      'mean-reversion',
      'BUY'
    );
    expect(dipTurn.stance).toBe('supportive');
    expect(dipTurn.wouldFavorDip).toBe(true);
    expect(dipTurn.wouldVetoBuy).toBe(false);
    expect(dipTurn.context.turnState).toBe('curling-up');

    const knife = evaluateCzarAdvisory(
      { ...last, czarFactor: -1.8, czarFactorRaw: -2.1, czarTrend: -0.8, czarTrendDelta: -0.25, czarVolZ: 0.8 },
      'mean-reversion',
      'BUY'
    );
    expect(knife.stance).toBe('caution');
    expect(knife.wouldFlagFallingKnife).toBe(true);
    expect(knife.wouldVetoBuy).toBe(true);

    const chase = evaluateCzarAdvisory(
      { ...last, czarFactor: 1.75, czarFactorRaw: 1.9, czarTrend: 1.4, czarTrendDelta: 0.05, czarVolZ: -1.4 },
      'neural-perceptron',
      'BUY'
    );
    expect(chase.wouldFlagChasing).toBe(true);
    expect(chase.wouldFlagThinTape).toBe(true);
    expect(chase.wouldVetoBuy).toBe(true);
    expect(buildCzarSignalContext({ ...last, czarFactor: -0.9, czarTrend: 0.7 }).pullbackInUptrend).toBe(true);

    // 4. Counterfactual ledger aggregator handles newest-first FIFO fills
    const baseFill: Omit<TradeFill, 'id' | 'clientOrderId' | 'candleIndex' | 'timestamp' | 'side' | 'realizedPnl'> = {
      symbol: 'NVDA',
      origin: 'AI',
      quantity: 10,
      price: 150,
      fee: 1,
      impactBps: 2,
      confidence: 0.7,
      reason: 'test',
    };
    const sampleTradesNewestFirst: TradeFill[] = [
      { ...baseFill, id: '4', clientOrderId: '4', candleIndex: 40, timestamp: '12-03 13:00', side: 'SELL', realizedPnl: -100 },
      { ...baseFill, id: '3', clientOrderId: '3', candleIndex: 30, timestamp: '12-03 10:30', side: 'BUY', realizedPnl: null, czarFactor: 1.7, czarTrendDelta: -0.05, czarVolZ: -1.3 },
      { ...baseFill, id: '2', clientOrderId: '2', candleIndex: 20, timestamp: '12-03 10:15', side: 'SELL', realizedPnl: 300 },
      { ...baseFill, id: '1', clientOrderId: '1', candleIndex: 10, timestamp: '12-03 09:45', side: 'BUY', realizedPnl: null, czarFactor: -1.2, czarTrendDelta: 0.15, czarVolZ: 0.2 },
    ];
    const buckets = summarizeCzarEntryCounterfactuals(sampleTradesNewestFirst);
    const byId = Object.fromEntries(buckets.map((b) => [b.id, b]));
    expect(byId['all'].tradeCount).toBe(2);
    expect(byId['all'].totalNetPnl).toBe(200);
    expect(byId['dip-turning'].tradeCount).toBe(1);
    expect(byId['dip-turning'].totalNetPnl).toBe(300);
    expect(byId['would-veto'].tradeCount).toBe(1);
    expect(byId['would-veto'].totalNetPnl).toBe(-100);
    expect(byId['thin-tape'].tradeCount).toBe(1);
  });

  it('Replays aged historical bars in runPortfolioWalkForward without false staleness lockouts and zeros Sortino on flat curves', () => {
    const oldBaseEpoch = Date.UTC(2025, 0, 10, 14, 30, 0);
    const syms: SymbolId[] = ['SPY', 'QQQ', 'NVDA'];
    const custom: Record<string, { rawCandles: ReturnType<typeof generateRawSeries>['rawCandles']; fingerprint: string }> = {};
    for (const sym of syms) {
      const { rawCandles } = generateRawSeries(sym, 110, 909);
      custom[sym] = {
        rawCandles: rawCandles.map((c, idx) => ({ ...c, barEpochMs: oldBaseEpoch + idx * 15 * 60 * 1000 })),
        fingerprint: `old-${sym}`,
      };
    }
    const res = runPortfolioWalkForward(
      100000,
      110,
      55,
      undefined,
      custom,
      undefined,
      { ...DEFAULT_RISK_LIMITS, maxBarAgeMinutes: 45 },
      syms
    );
    // Flat halted replay must produce exact 0 Sortino (never -80.29 from RF_PER_BAR subtraction)
    const haltedRes = runPortfolioWalkForward(
      100000,
      110,
      55,
      undefined,
      custom,
      undefined,
      { ...DEFAULT_RISK_LIMITS, halted: true },
      syms
    );
    for (const row of haltedRes) {
      expect(row.tradeCount).toBe(0);
      expect(row.outOfSampleSortino).toBe(0);
      expect(row.outOfSampleSharpe).toBe(0);
    }
    expect(res.some((r) => r.tradeCount > 0 || r.riskBlockedCount < 110 * syms.length)).toBe(true);
    // Specifically verify no stale-data block count explosion compared to maxBarAgeMinutes: 0
    const resNoAge = runPortfolioWalkForward(
      100000,
      110,
      55,
      undefined,
      custom,
      undefined,
      { ...DEFAULT_RISK_LIMITS, maxBarAgeMinutes: 0 },
      syms
    );
    expect(res).toEqual(resNoAge);
  });

  it('Partitions in-progress 15-minute live stub bars out until closed plus aggregation grace', () => {
    const t0 = Date.UTC(2026, 11, 7, 17, 45, 0); // 12:45 ET
    const t1 = t0 + DEFAULT_BAR_DURATION_MS; // 13:00 ET
    const bars = [
      {
        index: 0,
        timestamp: '12-07 12:45',
        barEpochMs: t0,
        isRegularHours: true,
        open: 100,
        high: 101,
        low: 99.5,
        close: 100.5,
        volume: 14000,
      },
      {
        index: 1,
        timestamp: '12-07 13:00',
        barEpochMs: t1,
        isRegularHours: true,
        open: 100.5,
        high: 100.7,
        low: 100.3,
        close: 100.4,
        volume: 570,
      },
    ];

    // 30s into the 13:00 bucket: 12:45 is complete, 13:00 stub is held aside as inProgress
    const midPoll = partitionCompletedRawCandles(bars, t1 + 30_000);
    expect(midPoll.completed).toHaveLength(1);
    expect(midPoll.completed[0].timestamp).toBe('12-07 12:45');
    expect(midPoll.completed[0].index).toBe(0);
    expect(midPoll.inProgress?.timestamp).toBe('12-07 13:00');
    expect(midPoll.inProgress?.volume).toBe(570);

    // 5s past 13:15 close (inside 10s aggregation grace): still held aside
    const insideGrace = partitionCompletedRawCandles(
      bars,
      t1 + DEFAULT_BAR_DURATION_MS + DEFAULT_BAR_FINALIZE_GRACE_MS - 5_000
    );
    expect(insideGrace.completed).toHaveLength(1);
    expect(insideGrace.inProgress?.timestamp).toBe('12-07 13:00');

    // Exactly at 13:15 + grace: promoted to completed and sequentially indexed
    const finalized = partitionCompletedRawCandles(
      bars,
      t1 + DEFAULT_BAR_DURATION_MS + DEFAULT_BAR_FINALIZE_GRACE_MS
    );
    expect(finalized.completed).toHaveLength(2);
    expect(finalized.completed.map((b) => b.index)).toEqual([0, 1]);
    expect(finalized.inProgress).toBeNull();

    // Simulated / CSV bars without barEpochMs are always treated as complete
    expect(isRawCandleComplete({ barEpochMs: undefined }, t0)).toBe(true);
    const simBars = bars.map(({ barEpochMs: _omit, ...rest }) => rest);
    const simPart = partitionCompletedRawCandles(simBars, t0);
    expect(simPart.completed).toHaveLength(2);
    expect(simPart.inProgress).toBeNull();
  });

  it('Computes Czar Factor 2.1 Yield/Fracture index Y_t, distinguishes elastic stalls from breakouts, and respects active vs observational toggle', () => {
    // 1. Continuous viscous-elastic Yield Index (no clip dead-zone): CAT fracture >> MSFT/AAPL continuous elastic tension; IWM turning has Y=0 with negative snap-back power
    const catYield = computeCzarYieldIndex(-3.47, -0.31, 3);
    const msftYield = computeCzarYieldIndex(-1.05, -0.06, 3);
    const aaplYield = computeCzarYieldIndex(-0.46, -0.14, 3);
    const iwmPhase = computeCzarViscousElasticPhase(-1.13, 0.05, 0);
    const iwmTurning = iwmPhase.yieldIndex;
    expect(computeCzarTailExcess(-3.47, 3)).toBeGreaterThan(0.95);
    expect(catYield).toBeGreaterThan(0.3);
    expect(msftYield).toBeGreaterThan(0.01);
    expect(msftYield).toBeLessThan(0.15);
    expect(aaplYield).toBeGreaterThan(0.01);
    expect(aaplYield).toBeLessThan(0.15);
    expect(catYield).toBeGreaterThan(msftYield);
    expect(iwmTurning).toBe(0);
    expect(iwmPhase.fracturePower).toBeLessThan(0);

    expect(classifyCzarElasticState(-1.93, -3.47, catYield)).toBe('dip-fracture');
    expect(classifyCzarElasticState(-1.15, -1.05, msftYield)).toBe('elastic-dip');
    expect(classifyCzarElasticState(1.65, 1.75, 0.01)).toBe('elastic-stall');
    expect(classifyCzarElasticState(1.65, 2.8, 0.12)).toBe('upside-breakout');

    // 2. Active Momentum Perceptron vetoes stalled elastic rally (Y < 0.05) but confirms genuine plastic breakout (Y >= 0.05)
    const { rawCandles } = generateRawSeries('NVDA', 90, 4242);
    const candles = enrichMarketIntelligence(rawCandles);
    const base = candles[candles.length - 1];
    const strongBull: Candle = {
      ...base,
      isRegularHours: true,
      timestamp: '12-07 11:00',
      ema9: base.ema21 * 1.025,
      macdHist: base.atr14 * 1.6,
      rsi14: 66,
      zScore20: 1.8,
      volumeZ: 1.2,
      er5: 0.72,
      er20: 0.66,
      adx14: 30,
      volume: 140000,
      vwapDistancePct: 0.9,
      close: base.open * 1.012,
    };
    const momCfg = {
      ...STRATEGIES['neural-perceptron'],
      useMetaLabeling: false,
      useEvKellyGate: false,
      useCzarFactor: true,
      czarIntegrationMode: 'active' as const,
    };
    const stalledDecision = evaluateModel(
      'NVDA',
      [
        ...candles.slice(0, -1),
        {
          ...strongBull,
          czarFactor: 1.72,
          czarPriceZ: 1.8,
          czarTrendDelta: 0.02,
          czarYield: 0.004,
          czarElasticState: 'elastic-stall',
          czarVolZ: 0.4,
        },
      ],
      momCfg,
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(stalledDecision.czarAdvisory?.applied).toBe(true);
    expect(stalledDecision.czarVetoed).toBe(true);
    expect(stalledDecision.action).toBe('HOLD');
    expect(stalledDecision.rationale).toContain('elastic rally stall');

    const breakoutDecision = evaluateModel(
      'NVDA',
      [
        ...candles.slice(0, -1),
        {
          ...strongBull,
          czarFactor: 1.72,
          czarPriceZ: 2.85,
          czarTrendDelta: 0.22,
          czarYield: computeCzarYieldIndex(2.85, 0.22, 3),
          czarElasticState: 'upside-breakout',
          czarVolZ: 0.8,
        },
      ],
      momCfg,
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(breakoutDecision.czarVetoed).toBeUndefined();
    expect(breakoutDecision.action).toBe('BUY');
    expect(breakoutDecision.czarAdvisory?.wouldFlagUpsideBreakout).toBe(true);

    // 3. Active Mean-Reversion vetoes plastic dip fracture (CAT-style Y >= 0.20)
    const mrCfg = {
      ...STRATEGIES['mean-reversion'],
      useMetaLabeling: false,
      useEvKellyGate: false,
      useCzarFactor: true,
      czarIntegrationMode: 'active' as const,
    };
    const fractureBar: Candle = {
      ...base,
      isRegularHours: true,
      timestamp: '12-07 11:00',
      zScore20: -3.2,
      rsi14: 24,
      vwapDistancePct: -1.8,
      clv: 0.4,
      liquiditySweepReclaim: true,
      ema9: base.ema21 * 0.998,
      adx14: 19,
      volume: 120000,
      czarFactor: -1.93,
      czarPriceZ: -3.47,
      czarTrendDelta: -0.31,
      czarYield: catYield,
      czarElasticState: 'dip-fracture',
      czarVolZ: 0.1,
    };
    const withFlowTurn = (bar: Candle): Candle[] => [
      ...candles.slice(0, -3),
      { ...candles[candles.length - 3], isRegularHours: true, timestamp: bar.timestamp, clv: -0.5, volume: 100000 },
      { ...candles[candles.length - 2], isRegularHours: true, timestamp: bar.timestamp, clv: -0.5, volume: 100000 },
      bar,
    ];
    const fractureDecision = evaluateModel(
      'NVDA',
      withFlowTurn(fractureBar),
      mrCfg,
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(fractureDecision.action).toBe('HOLD');
    expect(fractureDecision.czarVetoed).toBe(true);

    // 4. Setting useCzarFactor: false cleanly reverts to observational mode
    const obsDecision = evaluateModel(
      'NVDA',
      withFlowTurn(fractureBar),
      { ...mrCfg, useCzarFactor: false },
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(obsDecision.czarAdvisory?.applied).toBe(false);
    expect(obsDecision.czarVetoed).toBeUndefined();
    expect(obsDecision.action).toBe('BUY');
  });

  it('Enforces bar-close pre-close cutoff, accurate late-day EV bars, bearish Meta-Labeler learning sign, and ADX regime labeling', () => {
    const { rawCandles } = generateRawSeries('JPM', 64, 5151);
    const candles = enrichMarketIntelligence(rawCandles);
    const tail = candles[candles.length - 1];
    const pf = createInitialPortfolio('mean-reversion', 100000, { JPM: candles });
    const nowMs = Date.UTC(2026, 11, 8, 20, 45, 10); // 15:45:10 ET

    // 1. Live finalized 15:30 bar (closes at 15:45 ET) is blocked by PRE_CLOSE_ENTRY_CUTOFF
    const bar1530: Candle = {
      ...tail,
      timestamp: '12-08 15:30',
      barEpochMs: nowMs - 15 * 60 * 1000 - 10_000,
      isRegularHours: true,
      volume: 50000,
    };
    const gate1530 = evaluateRiskGate({
      portfolio: pf,
      symbol: 'JPM',
      side: 'BUY',
      quantity: 10,
      price: bar1530.close,
      fee: 0.5,
      totalEquity: 100000,
      limits: DEFAULT_RISK_LIMITS,
      latestCandle: bar1530,
      nowMs,
    });
    expect(gate1530.approved).toBe(false);
    expect(gate1530.rule).toBe('PRE_CLOSE_ENTRY_CUTOFF');

    // Finalized 15:15 bar (closes at 15:30 ET) is still allowed
    const bar1515: Candle = {
      ...bar1530,
      timestamp: '12-08 15:15',
      barEpochMs: nowMs - 15 * 60 * 1000 - 10_000,
    };
    const gate1515 = evaluateRiskGate({
      portfolio: pf,
      symbol: 'JPM',
      side: 'BUY',
      quantity: 10,
      price: bar1515.close,
      fee: 0.5,
      totalEquity: 100000,
      limits: DEFAULT_RISK_LIMITS,
      latestCandle: bar1515,
      nowMs,
    });
    expect(gate1515.approved).toBe(true);

    // 2. Late-day EV remaining bars accounts for bar-start timestamp (+15m close)
    const guards = computeAtrScaledRiskGuards(bar1515, STRATEGIES['mean-reversion']);
    const ev1515 = computeSessionEvAndKelly({
      candle: bar1515,
      config: STRATEGIES['mean-reversion'],
      guards,
      winProb: 0.65,
      effectiveMaxBars: 14,
      flattenBeforeClose: true,
    });
    const ev1530 = computeSessionEvAndKelly({
      candle: bar1530,
      config: STRATEGIES['mean-reversion'],
      guards,
      winProb: 0.65,
      effectiveMaxBars: 14,
      flattenBeforeClose: true,
    });
    expect(ev1515.remainingSessionBars).toBe(1);
    expect(ev1530.remainingSessionBars).toBe(0);

    // 3. adaptMetaWeights matches extractMetaFeatures sign on bearish high-ADX trends
    const baseSnap = {
      emaSpread: -0.6,
      rsiCentered: 0.5,
      macdNorm: -0.4,
      zScore20: -1.4,
      volAligned: -0.2,
      adx14: 38,
      primaryConfidence: 0.68,
      vwapDistPct: -0.8,
      er5: 0.45,
      er20: 0.42,
      atrPct20Norm: 1.0,
    };
    const afterBullLoss = adaptMetaWeights(
      DEFAULT_META_WEIGHTS,
      { ...baseSnap, isBearishTrend: false },
      0,
      0.1,
      -150
    );
    const afterBearLoss = adaptMetaWeights(
      DEFAULT_META_WEIGHTS,
      { ...baseSnap, isBearishTrend: true },
      0,
      0.1,
      -150
    );
    expect(afterBullLoss.trendRegimeFit).toBeLessThan(DEFAULT_META_WEIGHTS.trendRegimeFit);
    expect(afterBearLoss.trendRegimeFit).toBeGreaterThan(DEFAULT_META_WEIGHTS.trendRegimeFit);

    // 4. High-ADX trend (like JPM ADX 40) is never mislabeled as Mean Reverting
    expect(classifyRegime(-0.15, 0.008, -1.53, 40.0)).toBe('Trend Down');
    expect(classifyRegime(0.15, 0.008, 1.4, 34.0)).toBe('Trend Up');
    expect(classifyRegime(0.02, 0.008, -1.53, 40.0)).toBe('Consolidation');
    expect(classifyRegime(-0.08, 0.008, -1.4, 18.0)).toBe('Mean Reverting');
  });

  it('Logs causal passive sector residuals, MAD dispersion, and absorption primitives with zero acting decision or fill drift', () => {
    // 1. Decomposed OHLCV absorption primitives on a classic bullish hammer bar
    const prevBar = {
      index: 0,
      timestamp: '12-08 10:00',
      isRegularHours: true,
      open: 100,
      high: 100.5,
      low: 99.5,
      close: 100,
      volume: 10000,
      atr14: 1.0,
    };
    const hammerBar = {
      index: 1,
      timestamp: '12-08 10:15',
      isRegularHours: true,
      open: 99.9,
      high: 100.1,
      low: 98.1,
      close: 100.0,
      volume: 30000,
      atr14: 1.0,
    };
    const abs = computeAbsorptionPrimitivesAt([prevBar, hammerBar], 1);
    expect(abs.obsTrAtrRatio).toBeCloseTo(2.0, 3);
    expect(abs.obsBodyTrRatio).toBeCloseTo(0.05, 3);
    expect(abs.obsLowerWickPct).toBeCloseTo(0.9, 3);
    expect(abs.obsUpperWickPct).toBeCloseTo(0.05, 3);
    expect(abs.obsClv).toBeCloseTo(0.9, 3);
    expect((abs.obsBodyTrRatio ?? 0) + (abs.obsUpperWickPct ?? 0) + (abs.obsLowerWickPct ?? 0)).toBeLessThanOrEqual(
      1.001
    );

    // 2. Causal sector-adjusted residuals: exact match gives ~0 residual, small sample shrinks beta toward 1.0,
    //    and mutating the final bar does NOT leak into obsSectorBeta.
    const { rawCandles: smhBars } = generateRawSeries('SMH', 40, 3131);
    const exactMatchNvda = smhBars.map((b) => ({ ...b }));
    const exactRes = computeCausalSectorResiduals('NVDA', exactMatchNvda, { NVDA: exactMatchNvda }, { SMH: smhBars });
    expect(exactRes.obsSectorBench).toBe('SMH');
    expect(exactRes.obsSectorBeta).toBeCloseTo(1.0, 3);
    expect(Math.abs(exactRes.obsSectorRes1Bps ?? 99)).toBeLessThan(0.05);
    expect(Math.abs(exactRes.obsSectorRes16Bps ?? 99)).toBeLessThan(0.1);

    // Weak sample (6 aligned returns, 2x sector beta) shrinks strongly toward 1.0 (k = 20)
    const shortBench = smhBars.slice(0, 7);
    const shortStock = shortBench.map((b, i) => {
      if (i === 0) return { ...b, close: 100 };
      const benchRet = (b.close - shortBench[0].close) / shortBench[0].close;
      return { ...b, close: 100 * (1 + 2.0 * benchRet) };
    });
    const shrunkRes = computeCausalSectorResiduals('NVDA', shortStock, { NVDA: shortStock }, { SMH: shortBench });
    expect(shrunkRes.obsSectorBeta).toBeGreaterThan(1.0);
    expect(shrunkRes.obsSectorBeta).toBeLessThan(1.4);

    // Strict causality: huge shock on the final bar t must leave obsSectorBeta identical
    const shockedNvda = exactMatchNvda.map((b, i) =>
      i === exactMatchNvda.length - 1 ? { ...b, close: b.close * 1.08 } : b
    );
    const shockedRes = computeCausalSectorResiduals('NVDA', shockedNvda, { NVDA: shockedNvda }, { SMH: smhBars });
    expect(shockedRes.obsSectorBeta).toBe(exactRes.obsSectorBeta);
    expect((shockedRes.obsSectorRes1Bps ?? 0)).toBeGreaterThan(700);

    // 3. Cross-sectional MAD dispersion excludes SPY and resists a single extreme outlier
    const baseMarket: Record<SymbolId, typeof smhBars> = {
      SPY: smhBars,
      AAPL: smhBars.map((b, i) => (i === smhBars.length - 1 ? { ...b, close: b.close * 1.001 } : b)),
      MSFT: smhBars.map((b, i) => (i === smhBars.length - 1 ? { ...b, close: b.close * 0.999 } : b)),
      NVDA: smhBars.map((b, i) => (i === smhBars.length - 1 ? { ...b, close: b.close * 1.002 } : b)),
      META: smhBars.map((b, i) => (i === smhBars.length - 1 ? { ...b, close: b.close * 0.998 } : b)),
      JPM: smhBars.map((b, i) => (i === smhBars.length - 1 ? { ...b, close: b.close * 1.000 } : b)),
    };
    const dispClean = computeCrossSectionalResidualDispersion(baseMarket);
    expect(dispClean.obsDispersionN).toBe(5); // SPY excluded
    expect(dispClean.obsDispersionMadBps).toBeGreaterThan(5);
    expect(dispClean.obsDispersionMadBps).toBeLessThan(20);

    const dispWithOutlier = computeCrossSectionalResidualDispersion({
      ...baseMarket,
      AMD: smhBars.map((b, i) => (i === smhBars.length - 1 ? { ...b, close: b.close * 1.25 } : b)),
    });
    expect(dispWithOutlier.obsDispersionN).toBe(6);
    expect(dispWithOutlier.obsDispersionMadBps).toBeLessThan(30); // MAD stays robust to +2500 bps outlier

    // 4. buildCzarBarsCsv includes decomposed absorption headers before trailing FwdRet columns
    const nvdaEnriched = enrichMarketIntelligence(generateRawSeries('NVDA', 45, 8181).rawCandles);
    const barCsvHeader = buildCzarBarsCsv('NVDA', nvdaEnriched).split('\n')[0];
    expect(barCsvHeader).toContain('CLV,Obs_TrAtrRatio,Obs_BodyTrRatio,Obs_UpperWickPct,Obs_LowerWickPct');
    expect(barCsvHeader.endsWith('FwdRet1_bps,FwdRet2_bps,FwdRet4_bps,FwdRet8_bps')).toBe(true);

    // 5. Strict zero-drift invariance: stepDeskSleeves with read-only sector ETF benchmarks vs omitted
    const market = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      market[profile.id] = enrichMarketIntelligence(generateRawSeries(profile.id, 65, 6262).rawCandles);
    }
    const bullTail = {
      ...market.NVDA[market.NVDA.length - 1],
      isRegularHours: true,
      timestamp: '12-08 11:00',
      ema9: market.NVDA[market.NVDA.length - 1].ema21 * 1.03,
      macdHist: market.NVDA[market.NVDA.length - 1].atr14 * 2.0,
      rsi14: 64,
      zScore20: 0.9,
      volumeZ: 1.4,
      clv: 0.85,
      rvol20: 1.6,
      vwapDistancePct: 0.4,
      vwapReclaim: true,
      czarFactor: 1.1,
      czarPriceZ: 1.1,
      czarTrendDelta: 0.15,
      czarYield: 0.08,
      czarElasticState: 'neutral' as const,
    };
    const bullMarket = { ...market, NVDA: [...market.NVDA.slice(0, -1), bullTail] };
    const configs = {
      'neural-perceptron': {
        ...STRATEGIES['neural-perceptron'],
        confidenceThreshold: 0.52,
        useMetaLabeling: false,
        useEvKellyGate: false,
      },
      'mean-reversion': { ...STRATEGIES['mean-reversion'] },
      'regime-ensemble': { ...STRATEGIES['regime-ensemble'] },
    };
    const makeSleeves = () => ({
      'neural-perceptron': createInitialPortfolio('neural-perceptron', 100000, bullMarket),
      'mean-reversion': createInitialPortfolio('mean-reversion', 100000, bullMarket),
      'regime-ensemble': createInitialPortfolio('regime-ensemble', 100000, bullMarket),
    });
    const relaxedLimits = {
      ...DEFAULT_RISK_LIMITS,
      enforceMarketHours: false,
      flattenBeforeClose: false,
      maxBarVolumePct: 0.5,
    };
    const readOnlyBench = {
      SMH: market.NVDA.map((c, idx) => ({
        index: idx,
        timestamp: c.timestamp,
        isRegularHours: c.isRegularHours,
        open: c.open * 0.5,
        high: c.high * 0.5,
        low: c.low * 0.5,
        close: c.close * 0.5,
        volume: c.volume,
      })),
    };

    const withoutBench = stepDeskSleeves(makeSleeves(), bullMarket, configs, true, relaxedLimits, {
      entriesEnabled: true,
      activeSymbol: 'NVDA',
    });
    const withBench = stepDeskSleeves(makeSleeves(), bullMarket, configs, true, relaxedLimits, {
      entriesEnabled: true,
      activeSymbol: 'NVDA',
      benchmarkBarsBySymbol: readOnlyBench,
    });

    expect(withBench.decisionsByStrategy).toEqual(withoutBench.decisionsByStrategy);
    expect(withBench.metaAllocator.currentWeights).toEqual(withoutBench.metaAllocator.currentWeights);

    const stripObs = (t: TradeFill) => {
      const {
        obsSectorBench: _a,
        obsSectorBeta: _b,
        obsSectorRes1Bps: _c,
        obsSectorRes4Bps: _d,
        obsSectorRes8Bps: _e,
        obsSectorRes16Bps: _f,
        obsDispersionMadBps: _g,
        obsDispersionN: _h,
        obsTrAtrRatio: _i,
        obsBodyTrRatio: _j,
        obsClv: _k,
        obsUpperWickPct: _l,
        obsLowerWickPct: _m,
        ...core
      } = t;
      return core;
    };

    let sawSmhFill = false;
    for (const sid of ['neural-perceptron', 'mean-reversion', 'regime-ensemble'] as const) {
      const a = withoutBench.sleeves[sid];
      const b = withBench.sleeves[sid];
      expect(b.cash).toBe(a.cash);
      expect(b.realizedPnl).toBe(a.realizedPnl);
      expect(b.totalFees).toBe(a.totalFees);
      expect(b.positions).toEqual(a.positions);
      expect(b.equityCurve).toEqual(a.equityCurve);
      expect(b.trades.map(stripObs)).toEqual(a.trades.map(stripObs));
      for (const fill of b.trades) {
        if (fill.symbol === 'NVDA') {
          expect(fill.obsSectorBench).toBe('SMH');
          expect(typeof fill.obsSectorBeta).toBe('number');
          expect(typeof fill.obsBodyTrRatio).toBe('number');
          sawSmhFill = true;
        }
      }
    }
    expect(sawSmhFill).toBe(true);
  });

  it('Refreshes live mark-to-market before exit evaluation, excludes overnight gaps from Obs_SectorBeta, and matches round-trip RealizedPnL to net cash', () => {
    // 1. Live stepAISignals refreshes stale pos.unrealizedPnlPct before evaluating exit guards (MSFT +1.22% vs +1.63% parity fix)
    const { rawCandles } = generateRawSeries('MSFT', 60, 7272);
    const enriched = enrichMarketIntelligence(rawCandles);
    const tail = enriched[enriched.length - 1];
    const entryPx = 468.0;
    const surgedClose = Number((entryPx * 1.0165).toFixed(2)); // +1.65% on current bar
    const surgedTail: Candle = {
      ...tail,
      isRegularHours: true,
      timestamp: '12-08 14:15',
      close: surgedClose,
      high: surgedClose * 1.002,
      low: surgedClose * 0.994,
      zScore20: 1.95,
      rsi14: 75,
      atr14: entryPx * 0.006, // takeProfitPct ~1.8%, midpoint 55% ~0.99%
      volume: 40000,
    };
    const msftSeries = [...enriched.slice(0, -1), surgedTail];
    const pf = createInitialPortfolio('neural-perceptron', 100000, { MSFT: msftSeries });
    const openedBar = enriched[enriched.length - 4];
    pf.positions.MSFT = {
      symbol: 'MSFT',
      quantity: 50,
      avgEntryPrice: entryPx,
      marketPrice: entryPx * 1.012, // stale 14:00 close (+1.20%)
      openedAtIndex: openedBar.index,
      openedAtTimestamp: openedBar.timestamp, // 3 bars held (well under vertical horizon)
      highWaterPrice: entryPx * 1.012,
      unrealizedPnl: (entryPx * 1.012 - entryPx) * 50,
      unrealizedPnlPct: 0.012, // stale!
      entryFeesPaid: 2.34,
    };
    pf.cash = Number((100000 - entryPx * 50 - 2.34).toFixed(2));

    const stepped = stepAISignals(
      pf,
      { MSFT: msftSeries },
      STRATEGIES['neural-perceptron'],
      true,
      { ...DEFAULT_RISK_LIMITS, enforceMarketHours: false, flattenBeforeClose: false, maxBarVolumePct: 0.5 },
      { entriesEnabled: false }
    );
    expect(stepped.decisions.MSFT.action).toBe('SELL');
    expect(stepped.decisions.MSFT.rationale).toContain('+1.65%');
    expect(stepped.decisions.MSFT.rationale).not.toContain('+1.20%');

    // 2. Round-trip RealizedPnL includes both entry fee and exit fee without double-charging cash
    const exitFill = stepped.portfolio.trades[0];
    expect(exitFill.side).toBe('SELL');
    expect(exitFill.strategyId).toBe('neural-perceptron');
    expect(exitFill.entryFee).toBe(2.34);
    expect(exitFill.entryPrice).toBe(entryPx);
    expect(exitFill.entryTimestamp).toBe(openedBar.timestamp);
    expect(exitFill.barsHeld).toBe(3);
    expect(stepped.portfolio.realizedPnl).toBeCloseTo(stepped.portfolio.cash - 100000, 2);

    // 3. Obs_SectorBeta ignores opposite-direction overnight gaps and sparse after-hours bars,
    //    and 09:30 opening bar does not reuse yesterday's 15:45 1-bar residual.
    const day1Times = [
      '09:30', '09:45', '10:00', '10:15', '10:30', '10:45',
      '11:00', '11:15', '11:30', '11:45', '12:00', '12:15',
    ];
    const day2Times = [
      '09:30', '09:45', '10:00', '10:15', '10:30', '10:45',
    ];
    const xlkBars: Array<{
      index: number; timestamp: string; barEpochMs: number; isRegularHours: boolean;
      open: number; high: number; low: number; close: number; volume: number;
    }> = [];
    const aaplBars: typeof xlkBars = [];
    let xlkPx = 200;
    let aaplPx = 250;
    const moves1 = [0.002, -0.0015, 0.003, -0.002, 0.0025, -0.001, 0.0018, -0.0022, 0.0032, -0.0014, 0.0021];
    const d1Start = Date.UTC(2026, 11, 7, 14, 30, 0);
    day1Times.forEach((tm, i) => {
      if (i > 0) {
        xlkPx *= 1 + moves1[i - 1];
        aaplPx *= 1 + moves1[i - 1]; // exact beta = 1.0 intraday!
      }
      xlkBars.push({ index: i, timestamp: `12-07 ${tm}`, barEpochMs: d1Start + i * 15 * 60_000, isRegularHours: true, open: xlkPx, high: xlkPx, low: xlkPx, close: xlkPx, volume: 10000 });
      aaplBars.push({ index: i, timestamp: `12-07 ${tm}`, barEpochMs: d1Start + i * 15 * 60_000, isRegularHours: true, open: aaplPx, high: aaplPx, low: aaplPx, close: aaplPx, volume: 10000 });
    });
    // Inject wild opposite-direction after-hours bar + huge opposite overnight gap
    const ahEpoch = Date.UTC(2026, 11, 7, 22, 0, 0);
    xlkBars.push({ index: xlkBars.length, timestamp: '12-07 17:00', barEpochMs: ahEpoch, isRegularHours: false, open: xlkPx, high: xlkPx, low: xlkPx, close: xlkPx * 0.96, volume: 200 });
    aaplBars.push({ index: aaplBars.length, timestamp: '12-07 17:00', barEpochMs: ahEpoch, isRegularHours: false, open: aaplPx, high: aaplPx, low: aaplPx, close: aaplPx * 1.05, volume: 200 });

    xlkPx *= 0.965; // -3.5% overnight gap on XLK
    aaplPx *= 1.045; // +4.5% opposite overnight gap on AAPL
    const d2Start = Date.UTC(2026, 11, 8, 14, 30, 0);
    const moves2 = [0.0022, -0.0018, 0.0028, -0.0012, 0.0019];
    day2Times.forEach((tm, i) => {
      if (i > 0) {
        xlkPx *= 1 + moves2[i - 1];
        aaplPx *= 1 + moves2[i - 1]; // still exact beta = 1.0 intraday!
      }
      xlkBars.push({ index: xlkBars.length, timestamp: `12-08 ${tm}`, barEpochMs: d2Start + i * 15 * 60_000, isRegularHours: true, open: xlkPx, high: xlkPx, low: xlkPx, close: xlkPx, volume: 10000 });
      aaplBars.push({ index: aaplBars.length, timestamp: `12-08 ${tm}`, barEpochMs: d2Start + i * 15 * 60_000, isRegularHours: true, open: aaplPx, high: aaplPx, low: aaplPx, close: aaplPx, volume: 10000 });
    });

    // At 12-08 09:30 open bar: beta remains ~1.0 (not pulled negative by gap!), Res1 is undefined (not stale day-1 close)
    const openIdx = aaplBars.findIndex((b) => b.timestamp === '12-08 09:30');
    const atOpen = computeCausalSectorResiduals('AAPL', aaplBars.slice(0, openIdx + 1), { AAPL: aaplBars }, { XLK: xlkBars });
    expect(atOpen.obsSectorBench).toBe('XLK');
    expect(atOpen.obsSectorBeta).toBeCloseTo(1.0, 2);
    expect(atOpen.obsSectorRes1Bps).toBeUndefined();

    // Later in day 2 (10:45): beta is STILL ~1.0 and intraday Res1/Res4/Res16 are ~0 bps (zero overnight gap bleed)
    const midDay = computeCausalSectorResiduals('AAPL', aaplBars, { AAPL: aaplBars }, { XLK: xlkBars });
    expect(midDay.obsSectorBeta).toBeCloseTo(1.0, 2);
    expect(Math.abs(midDay.obsSectorRes1Bps ?? 99)).toBeLessThan(0.1);
    expect(Math.abs(midDay.obsSectorRes4Bps ?? 99)).toBeLessThan(0.2);
    expect(Math.abs(midDay.obsSectorRes16Bps ?? 99)).toBeLessThan(0.5);
  });

  it('Computes causal realized price impact per clock-adjusted dollar volume (distinguishing Stock A absorption vs Stock B fragility)', () => {
    const times = ['09:30', '09:45', '10:00', '10:15', '10:30', '10:45', '11:00', '11:15'];
    const baseEpoch = Date.UTC(2026, 11, 7, 14, 30, 0);
    const baseBars: Array<{
      index: number;
      timestamp: string;
      barEpochMs: number;
      isRegularHours: boolean;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
    }> = [];

    for (let i = 0; i < 16; i++) {
      const tm = times[i % times.length];
      const dayOffset = Math.floor(i / times.length);
      const dayLabel = dayOffset === 0 ? '12-07' : '12-08';
      const epoch = baseEpoch + dayOffset * 24 * 60 * 60_000 + (i % times.length) * 15 * 60_000;
      const prevClose = i > 0 ? baseBars[i - 1].close : 100;
      const move = (i % 2 === 0 ? 1 : -1) * 0.0025;
      const open = prevClose;
      const close = Number((prevClose * (1 + move)).toFixed(4));
      const high = Number((Math.max(open, close) * 1.002).toFixed(4));
      const low = Number((Math.min(open, close) * 0.998).toFixed(4));
      baseBars.push({
        index: i,
        timestamp: `${dayLabel} ${tm}`,
        barEpochMs: epoch,
        isRegularHours: true,
        open,
        high,
        low,
        close,
        volume: 10_000,
      });
    }

    const lastBase = baseBars[baseBars.length - 1];
    const nextEpoch = baseEpoch + 24 * 60 * 60_000 + times.length * 15 * 60_000;
    // Stock A: 2.5x clock-adjusted dollar volume, tiny displacement (quiet absorption)
    const stockABars = [
      ...baseBars,
      {
        index: baseBars.length,
        timestamp: '12-08 11:30',
        barEpochMs: nextEpoch,
        isRegularHours: true,
        open: lastBase.close,
        high: Number((lastBase.close * 1.0005).toFixed(4)),
        low: Number((lastBase.close * 0.9996).toFixed(4)),
        close: Number((lastBase.close * 1.0002).toFixed(4)),
        volume: 25_000,
      },
    ];
    // Stock B: identical 2.5x clock-adjusted dollar volume, wide expansion & displacement (fragility)
    const stockBBars = [
      ...baseBars,
      {
        index: baseBars.length,
        timestamp: '12-08 11:30',
        barEpochMs: nextEpoch,
        isRegularHours: true,
        open: lastBase.close,
        high: Number((lastBase.close * 1.011).toFixed(4)),
        low: Number((lastBase.close * 0.999).toFixed(4)),
        close: Number((lastBase.close * 1.009).toFixed(4)),
        volume: 25_000,
      },
    ];

    const seriesA = computeCausalPriceImpactSeries(stockABars);
    const seriesB = computeCausalPriceImpactSeries(stockBBars);
    const snapA = seriesA[stockABars.length - 1];
    const snapB = seriesB[stockBBars.length - 1];

    expect(snapA.obsClockAdjDollarVol).toBeCloseTo(2.5, 1);
    expect(snapB.obsClockAdjDollarVol).toBeCloseTo(2.5, 1);
    expect(snapA.obsRangeImpactBps!).toBeLessThan(snapB.obsRangeImpactBps!);
    expect(snapA.obsReturnImpactBps!).toBeLessThan(snapB.obsReturnImpactBps!);
    expect(snapA.obsRangeImpactZ!).toBeLessThan(0);
    expect(snapB.obsRangeImpactZ!).toBeGreaterThan(snapA.obsRangeImpactZ!);
    expect(snapB.obsReturnImpactZ!).toBeGreaterThan(snapA.obsReturnImpactZ!);

    // Strict causality: prefix slicing matches full-series bar-for-bar
    for (let k = 0; k < stockABars.length; k++) {
      expect(computeCausalPriceImpactAt(stockABars.slice(0, k + 1), k)).toEqual(seriesA[k]);
    }
    // Opening bar of day 2 excludes overnight return from obsReturnImpactBps
    const day2OpenIdx = stockABars.findIndex((b) => b.timestamp === '12-08 09:30');
    expect(seriesA[day2OpenIdx].obsReturnImpactBps).toBeUndefined();
    expect(seriesA[day2OpenIdx].obsRangeImpactBps).toBeTypeOf('number');

    // Zero-volume safety: produces defined empty telemetry with zero NaNs
    const zeroVolBars = [
      ...baseBars,
      {
        index: baseBars.length,
        timestamp: '12-08 11:30',
        barEpochMs: nextEpoch,
        isRegularHours: true,
        open: lastBase.close,
        high: lastBase.close,
        low: lastBase.close,
        close: lastBase.close,
        volume: 0,
      },
    ];
    const snapZero = computeCausalPriceImpactAt(zeroVolBars, zeroVolBars.length - 1);
    expect(snapZero.obsClockAdjDollarVol).toBeUndefined();
    expect(snapZero.obsRangeImpactZ).toBeUndefined();

    // CSV header check: new Obs_*Impact* columns included and trailing FwdRet preserved
    const enriched = enrichMarketIntelligence(stockABars);
    const csvLines = buildCzarBarsCsv('AAPL', enriched).split('\n');
    expect(csvLines[0]).toContain(
      'Obs_ClockAdjDollarVol,Obs_ReturnImpact_bps,Obs_RangeImpact_bps,Obs_ReturnImpactZ,Obs_RangeImpactZ,Obs_ImpactNormTier'
    );
    expect(csvLines[0].endsWith('FwdRet1_bps,FwdRet2_bps,FwdRet4_bps,FwdRet8_bps')).toBe(true);
  });

  it('Records strictly passive Czar intervention attribution & blocked counterfactual outcomes without changing trading state', () => {
    const { rawCandles } = generateRawSeries('NVDA', 60, 8181);
    const enriched = enrichMarketIntelligence(rawCandles);
    const baseTail = enriched[enriched.length - 1];

    // Construct a dip-fracture candidate that scores high on mean-reversion primary perceptron but gets CZAR_HARD_VETO
    const fractureTail: Candle = {
      ...baseTail,
      isRegularHours: true,
      timestamp: '12-08 13:15',
      regime: 'Mean Reverting',
      sessionWindow: 'Midday Chop',
      zScore20: -2.2,
      rsi14: 24,
      macdHist: 0.05,
      ema9: baseTail.close * 0.999,
      ema21: baseTail.close * 0.998,
      adx14: 18,
      er5: 0.72,
      er20: 0.65,
      atrPct20Norm: 0.95,
      czarFactor: -2.1,
      czarPriceZ: -3.2,
      czarYield: 0.35,
      czarElasticState: 'dip-fracture',
      czarVolZ: 1.4,
      volume: 80_000,
    };
    const series = [...enriched.slice(0, -1), fractureTail];
    const cfg = {
      ...STRATEGIES['mean-reversion'],
      czarIntegrationMode: 'active' as const,
      useCzarFactor: true,
      useTimeOfDayFilter: false,
      useBreadthFilter: false,
    };

    const decision = evaluateModel('NVDA', series, cfg, DEFAULT_WEIGHTS, false, 0, undefined, {
      metaWeights: DEFAULT_META_WEIGHTS,
      flattenBeforeClose: false,
    });
    expect(decision.czarAttribution).toBeDefined();
    expect(decision.czarAttribution!.scoreDelta).toBeLessThan(0);
    expect(decision.czarAttribution!.buyProbDelta).toBeLessThanOrEqual(0);
    expect(['CZAR_HARD_VETO', 'CONFIDENCE_GATE', 'META_LABELER', 'EV_GATE']).toContain(
      decision.czarAttribution!.blockedStage
    );

    const pfBefore = createInitialPortfolio(cfg.id, 100_000, { NVDA: series });
    const weightsBefore = { ...pfBefore.weights };
    const metaWeightsBefore = { ...pfBefore.metaWeights };

    // Disable meta-labeling and raise confidence floor low enough that Czar hard veto explicitly catches it
    const vetoCfg = { ...cfg, useMetaLabeling: false, confidenceThreshold: 0.52 };
    const stepped1 = stepAISignals(
      pfBefore,
      { NVDA: series },
      vetoCfg,
      true,
      { ...DEFAULT_RISK_LIMITS, enforceMarketHours: false, flattenBeforeClose: false },
      { entriesEnabled: true }
    );
    expect(stepped1.decisions.NVDA.action).toBe('HOLD');
    expect(stepped1.decisions.NVDA.czarAttribution?.blockedStage).toBe('CZAR_HARD_VETO');
    expect(stepped1.portfolio.attributionLog?.length).toBe(1);
    const openRec = stepped1.portfolio.attributionLog![0];
    expect(openRec.status).toBe('OPEN');
    expect(openRec.blockedStage).toBe('CZAR_HARD_VETO');
    expect(openRec.finalAction).toBe('HOLD');

    // Step forward enough to hit virtual TP without altering live cash, positions, or online weights
    const tpClose = Number((openRec.entryPrice * (1 + openRec.takeProfitPct + 0.01)).toFixed(4));
    const nextBar: Candle = {
      ...fractureTail,
      index: fractureTail.index + 1,
      timestamp: '12-08 13:30',
      close: tpClose,
      high: tpClose,
      low: fractureTail.close,
    };
    const stepped2 = stepAISignals(
      stepped1.portfolio,
      { NVDA: [...series, nextBar] },
      vetoCfg,
      true,
      { ...DEFAULT_RISK_LIMITS, enforceMarketHours: false, flattenBeforeClose: false },
      { entriesEnabled: true }
    );
    const resolved = stepped2.portfolio.attributionLog!.find((r) => r.id === openRec.id);
    expect(resolved?.status).toBe('RESOLVED');
    expect(resolved?.exitReason).toBe('TP');
    expect(resolved?.outcomeLabel).toBe(1);
    expect(stepped2.portfolio.cash).toBe(pfBefore.cash);
    expect(stepped2.portfolio.weights).toEqual(weightsBefore);
    expect(stepped2.portfolio.metaWeights).toEqual(metaWeightsBefore);
  });

  it('Enforces non-Czar structural fixes: volAligned sign, 09:45 stabilization, MR target asymmetry & knife reject, Momentum chop/vol guard, and bounded thin-bar sizing', () => {
    const { rawCandles } = generateRawSeries('MSFT', 60, 9595);
    const enriched = enrichMarketIntelligence(rawCandles);
    const tail = enriched[enriched.length - 1];

    // 1. Red bar + negative volumeZ never flips into a positive bullish volAligned score
    const redDeadVol = [
      ...enriched.slice(0, -1),
      { ...tail, open: tail.close * 1.01, close: tail.close, volumeZ: -1.5 },
    ];
    expect(extractModelFeatures(redDeadVol).volAligned).toBe(0);

    // 2. 09:45 opening bar triggers OPEN_STABILIZATION HOLD (blocked until 10:00 ET)
    const open0945 = [
      ...enriched.slice(0, -1),
      {
        ...tail,
        timestamp: '12-09 09:45',
        isRegularHours: true,
        ema9: tail.ema21 * 1.03,
        macdHist: tail.atr14 * 2.2,
        rsi14: 64,
        zScore20: -1.1,
        volumeZ: 1.5,
        rvol20: 1.4,
        clv: 0.75,
      },
    ];
    const open0945Dec = evaluateModel(
      'MSFT',
      open0945,
      { ...STRATEGIES['neural-perceptron'], useMetaLabeling: false, useTimeOfDayFilter: true },
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(open0945Dec.action).toBe('HOLD');
    expect(open0945Dec.rationale).toContain('Opening-bell stabilization');

    // 3. Momentum blocks dead-volume (rvol20 < 0.5) and overbought weak-close chases (RSI >= 66, CLV <= -0.25)
    const deadVolMomentum = [
      ...enriched.slice(0, -1),
      {
        ...tail,
        timestamp: '12-09 13:30',
        isRegularHours: true,
        ema9: tail.ema21 * 1.03,
        macdHist: tail.atr14 * 2.0,
        rsi14: 70.5,
        zScore20: -0.5,
        volumeZ: -0.6,
        rvol20: 0.43,
        clv: -0.95,
        er5: 0.12,
        er20: 0.42,
      },
    ];
    const momBlocked = evaluateModel(
      'MSFT',
      deadVolMomentum,
      STRATEGIES['neural-perceptron'],
      DEFAULT_WEIGHTS,
      false,
      0,
      undefined,
      { metaWeights: DEFAULT_META_WEIGHTS }
    );
    expect(momBlocked.action).toBe('HOLD');
    expect(momBlocked.czarAttribution?.blockedStage).toBe('LIQUIDITY_CHOP_GUARD');
    expect(momBlocked.rationale).toContain('Momentum quality guard');

    // 4. Mean-Reversion holds past +0.25% bounce (no early scalp clip) and does not dump losing trade at z=0.95
    const mrSmallBounce = [
      ...enriched.slice(0, -1),
      { ...tail, timestamp: '12-09 11:00', isRegularHours: true, zScore20: 0.48, rsi14: 58 },
    ];
    const holdSmallBounce = evaluateModel(
      'MSFT',
      mrSmallBounce,
      { ...STRATEGIES['mean-reversion'], useCzarFactor: false },
      DEFAULT_WEIGHTS,
      true,
      0.0028 // +0.28% would previously have triggered early exit against -0.95% stop
    );
    expect(holdSmallBounce.action).toBe('HOLD');

    const mrLosingReversion = [
      ...enriched.slice(0, -1),
      { ...tail, timestamp: '12-09 11:30', isRegularHours: true, zScore20: 1.15, rsi14: 60 },
    ];
    const holdLoss = evaluateModel(
      'MSFT',
      mrLosingReversion,
      { ...STRATEGIES['mean-reversion'], useCzarFactor: false },
      DEFAULT_WEIGHTS,
      true,
      -0.001 // negative PnL must NOT exit just because rolling mean slid down
    );
    expect(holdLoss.action).toBe('HOLD');

    // Mean-Reversion rejects red-candle falling knives in Trend Down
    const mrTrendDownKnife = [
      ...enriched.slice(0, -1),
      {
        ...tail,
        timestamp: '12-09 11:30',
        isRegularHours: true,
        regime: 'Trend Down' as const,
        ema9: tail.ema21 * 0.992,
        plusDi14: 14,
        minusDi14: 28,
        adx14: 23.5,
        zScore20: -2.1,
        rsi14: 30,
        clv: -0.78,
        vwapReclaim: false,
        liquiditySweepReclaim: false,
      },
    ];
    const knifeDecision = evaluateModel(
      'MSFT',
      mrTrendDownKnife,
      { ...STRATEGIES['mean-reversion'], useCzarFactor: false },
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(knifeDecision.action).toBe('HOLD');
    expect(knifeDecision.contributions.some((c) => c.label === 'Downtrend Knife Reject')).toBe(true);

    // 5. executeOrder soft-caps thin-bar AI participation <= 2.5% and bounds combined multiplier <= 1.08x
    const thinBar = {
      ...tail,
      isRegularHours: true,
      timestamp: '12-09 12:15',
      close: 500,
      atr14: 2.0,
      volume: 1200, // 2.5% = 30 shares
    };
    const thinMarket = { MSFT: [...enriched.slice(0, -1), thinBar] } as Record<SymbolId, Candle[]>;
    const pf = createInitialPortfolio('neural-perceptron', 100_000, thinMarket);
    const bought = executeOrder(
      pf,
      'MSFT',
      'BUY',
      thinMarket.MSFT,
      thinMarket,
      STRATEGIES['neural-perceptron'],
      'AI',
      0.85,
      'Thin bar test',
      DEFAULT_RISK_LIMITS,
      { kellyScale: 1.15, czarSizeScale: 1.12, allocatorSizeScale: 1.25 }
    );
    expect(bought.trades.length).toBe(1);
    expect(bought.trades[0].quantity).toBeLessThanOrEqual(30);
    expect(bought.trades[0].iexParticipationPct!).toBeLessThanOrEqual(2.5);
  });

  it('Validates all four deep structural upgrades: calibrated probabilities, true cost-adjusted Kelly, strategy-specific Meta-Labeler/Ensemble separation, and symmetric exits with overlap risk-parity sizing', () => {
    const { rawCandles } = generateRawSeries('MSFT', 64, 9898);
    const enriched = enrichMarketIntelligence(rawCandles);
    const tail = enriched[enriched.length - 1];

    // 1. Stacked MR dip produces temperature-calibrated buyProb (< 0.86 instead of 0.95+ saturation) while firing BUY cleanly
    const stackedMrDip: Candle = {
      ...tail,
      isRegularHours: true,
      timestamp: '12-09 11:30',
      regime: 'Mean Reverting',
      zScore20: -2.4,
      rsi14: 26,
      vwapDistancePct: -1.7,
      ema9: tail.ema21 * 0.997,
      adx14: 18,
      clv: 0.55,
      liquiditySweepReclaim: true,
      volumeZ: 1.2,
      rvol20: 1.35,
      er5: 0.62,
      er20: 0.52,
    };
    const mrDecision = evaluateModel(
      'MSFT',
      [
        ...enriched.slice(0, -3),
        { ...enriched[enriched.length - 3], isRegularHours: true, timestamp: '12-09 11:00', clv: -0.5, volume: 100000 },
        { ...enriched[enriched.length - 2], isRegularHours: true, timestamp: '12-09 11:15', clv: -0.5, volume: 100000 },
        stackedMrDip,
      ],
      {
        ...STRATEGIES['mean-reversion'],
        useCzarFactor: false,
        useBreadthFilter: false,
        useEvKellyGate: false,
        metaThreshold: 0.45,
      },
      DEFAULT_STRATEGY_WEIGHTS['mean-reversion'],
      false,
      0,
      undefined,
      { metaWeights: DEFAULT_STRATEGY_META_WEIGHTS['mean-reversion'] }
    );
    expect(mrDecision.action).toBe('BUY');
    expect(mrDecision.buyProb!).toBeLessThan(0.86);
    expect(mrDecision.buyProb!).toBeGreaterThanOrEqual(0.64);

    // 2. Strategy-specific Meta-Labeler rejects high-ADX Trend Down falling-dip pattern for Mean-Reversion
    const costStyleTrendDown: Candle = {
      ...tail,
      isRegularHours: true,
      timestamp: '12-09 12:15',
      regime: 'Trend Down',
      adx14: 46.5,
      plusDi14: 11,
      minusDi14: 34,
      ema9: tail.ema21 * 0.985,
      zScore20: -1.9,
      rsi14: 28,
      vwapDistancePct: -1.2,
      clv: -0.32,
      er5: 0.7,
      er20: 0.62,
      rvol20: 1.1,
    };
    const mrMetaVec = extractMetaFeatures(costStyleTrendDown, 0.72, undefined, 'mean-reversion');
    const mrMetaProb = evaluateMetaProbability(DEFAULT_STRATEGY_META_WEIGHTS['mean-reversion'], mrMetaVec);
    expect(mrMetaProb).toBeLessThan(STRATEGIES['mean-reversion'].metaThreshold);

    // Regime-Ensemble differentiates Uptrend Pullback over extended Z > +1.8 breakout chasing
    const uptrendPullback: Candle = {
      ...tail,
      isRegularHours: true,
      timestamp: '12-09 13:00',
      regime: 'Trend Up',
      adx14: 28,
      plusDi14: 30,
      minusDi14: 14,
      ema9: tail.ema21 * 1.009,
      macdHist: tail.atr14 * 0.8,
      zScore20: -0.75,
      rsi14: 46,
      vwapDistancePct: -0.15,
      clv: 0.55,
      rvol20: 1.25,
      er5: 0.55,
      er20: 0.5,
    };
    const extendedBreakout: Candle = {
      ...uptrendPullback,
      zScore20: 2.05,
      rsi14: 74,
      vwapDistancePct: 1.85,
    };
    const ensPullbackDec = evaluateModel(
      'MSFT',
      [...enriched.slice(0, -1), uptrendPullback],
      { ...STRATEGIES['regime-ensemble'], useCzarFactor: false, useMetaLabeling: false, useEvKellyGate: false },
      DEFAULT_STRATEGY_WEIGHTS['regime-ensemble'],
      false,
      0
    );
    const ensExtendedDec = evaluateModel(
      'MSFT',
      [...enriched.slice(0, -1), extendedBreakout],
      { ...STRATEGIES['regime-ensemble'], useCzarFactor: false, useMetaLabeling: false, useEvKellyGate: false },
      DEFAULT_STRATEGY_WEIGHTS['regime-ensemble'],
      false,
      0
    );
    expect(ensPullbackDec.score).toBeGreaterThan(ensExtendedDec.score);

    // 3. Cost-adjusted Half-Kelly is not pegged to 1.150 on marginal EV setups & responds to Bayesian empirical shrinkage
    const evBar: Candle = {
      ...tail,
      isRegularHours: true,
      timestamp: '12-09 11:00',
      close: 250,
      atr14: 1.2,
      volume: 80000,
      er5: 0.5,
    };
    const guards = computeAtrScaledRiskGuards(evBar, STRATEGIES['mean-reversion']);
    const marginalEv = computeSessionEvAndKelly({
      candle: evBar,
      config: STRATEGIES['mean-reversion'],
      guards,
      winProb: 0.54,
      effectiveMaxBars: 12,
      smoothedVolume: 80000,
    });
    const strongEv = computeSessionEvAndKelly({
      candle: evBar,
      config: STRATEGIES['mean-reversion'],
      guards,
      winProb: 0.72,
      effectiveMaxBars: 12,
      smoothedVolume: 80000,
    });
    expect(marginalEv.kellyScale).toBeLessThan(0.95);
    expect(strongEv.kellyScale).toBeGreaterThan(marginalEv.kellyScale);

    const coldEmpEv = computeSessionEvAndKelly({
      candle: evBar,
      config: STRATEGIES['mean-reversion'],
      guards,
      winProb: 0.66,
      effectiveMaxBars: 12,
      smoothedVolume: 80000,
      calibration: { winRate: 0.25, avgWinPct: 0.008, avgLossPct: 0.015, sampleCount: 12 },
    });
    expect(coldEmpEv.netEvBps).toBeLessThan(strongEv.netEvBps);

    // 4. Exits & portfolio mechanics: MR Peak Lock + Momentum Early Thesis Invalidation + Overlap Dampening + All-Sleeve Adaptation
    const mrPeakLock = evaluateModel(
      'MSFT',
      [...enriched.slice(0, -1), { ...tail, close: 100.2, atr14: 0.55 }],
      { ...STRATEGIES['mean-reversion'], useCzarFactor: false },
      DEFAULT_STRATEGY_WEIGHTS['mean-reversion'],
      true,
      0.002,
      undefined,
      { barsHeld: 3, avgEntryPrice: 100, highWaterPrice: 101.3 }
    );
    expect(mrPeakLock.action).toBe('SELL');
    expect(mrPeakLock.contributions.some((c) => c.label === 'MR Peak Lock')).toBe(true);

    const momStaleLoss = evaluateModel(
      'MSFT',
      [
        ...enriched.slice(0, -2),
        { ...enriched[enriched.length - 2], macdHist: 0.05 },
        {
          ...tail,
          close: 99.1,
          open: 99.8,
          high: 100.0,
          low: 99.0,
          ema9: 99.6,
          vwap: 99.5,
          atr14: 0.55,
          macdHist: -0.08,
          clv: -0.7,
        },
      ],
      { ...STRATEGIES['neural-perceptron'], useCzarFactor: false, stopLossPct: 0.016, takeProfitPct: 0.028 },
      DEFAULT_STRATEGY_WEIGHTS['neural-perceptron'],
      true,
      -0.009,
      undefined,
      { barsHeld: 3, avgEntryPrice: 100, highWaterPrice: 100.2 }
    );
    expect(momStaleLoss.action).toBe('SELL');
    expect(momStaleLoss.rationale).toContain('Early thesis invalidation');

    // Cross-sleeve overlap dampening & all-sleeve AI weight adaptation + Bayesian counter update
    const liqBar: Candle = { ...tail, isRegularHours: true, timestamp: '12-09 12:00', close: 200, atr14: 1.0, volume: 250000 };
    const mkt = { MSFT: [...enriched.slice(0, -1), liqBar] } as Record<SymbolId, Candle[]>;
    const mrPf0 = createInitialPortfolio('mean-reversion', 100_000, mkt);
    const soloBuy = executeOrder(mrPf0, 'MSFT', 'BUY', mkt.MSFT, mkt, STRATEGIES['mean-reversion'], 'AI', 0.7, 'Solo', DEFAULT_RISK_LIMITS, {
      deskSymbolStackRatio: 0,
    });
    const stackedBuy = executeOrder(mrPf0, 'MSFT', 'BUY', mkt.MSFT, mkt, STRATEGIES['mean-reversion'], 'AI', 0.7, 'Stacked', DEFAULT_RISK_LIMITS, {
      deskSymbolStackRatio: 0.28,
    });
    expect(stackedBuy.trades[0].quantity).toBeLessThan(soloBuy.trades[0].quantity);

    const exitBar: Candle = { ...liqBar, index: liqBar.index + 1, timestamp: '12-09 12:15', close: 204 };
    const soloSold = executeOrder(soloBuy, 'MSFT', 'SELL', [liqBar, exitBar], { MSFT: [liqBar, exitBar] }, STRATEGIES['mean-reversion'], 'AI', 0.9, 'Exit', DEFAULT_RISK_LIMITS);
    expect(soloSold.weightUpdates).toBe(1);
    expect(soloSold.resolvedOutcomeCount).toBe(1);
  });

  it('Public macro feeds, host allowlists, and consolidated 15m volume overlay behave safely and deterministically', () => {
    // Allowlist guards reject non-allowlisted FRED/Yahoo requests
    expect(() => buildAllowedFredUrl('VIXCLS')).not.toThrow();
    expect(() => buildAllowedFredUrl('EVIL_SERIES' as never)).toThrow();
    expect(() => buildAllowedYahooChartUrl('NVDA')).not.toThrow();
    expect(() => buildAllowedYahooChartUrl('../evil')).toThrow();

    // FRED CSV parsing skips "." missing placeholders and picks latest numeric observation
    const fredParsed = parseFredCsvLatest(
      'observation_date,VIXCLS\n2026-12-05,16.40\n2026-12-08,18.25\n2026-12-09,.\n',
      'VIXCLS'
    );
    expect(fredParsed).toEqual({
      seriesId: 'VIXCLS',
      value: 18.25,
      prevValue: 16.4,
      date: '2026-12-08',
    });

    // Yahoo chart parsing drops 16:00 ET zero-volume stubs and marks consolidated RTH volume
    const t0945Sec = Math.floor(Date.UTC(2026, 11, 8, 14, 45) / 1000);
    const t1600Sec = Math.floor(Date.UTC(2026, 11, 8, 21, 0) / 1000);
    const yahooParsed = parseYahooChartBars({
      chart: {
        result: [
          {
            timestamp: [t0945Sec, t1600Sec],
            indicators: {
              quote: [
                {
                  open: [120.0, 121.0],
                  high: [121.2, 121.0],
                  low: [119.8, 121.0],
                  close: [120.8, 121.0],
                  volume: [1_450_000, 0],
                },
              ],
            },
          },
        ],
      },
    });
    expect(yahooParsed.bars).toHaveLength(1);
    expect(yahooParsed.bars[0].volume).toBe(1_450_000);
    expect(yahooParsed.bars[0].volumeSource).toBe('yahoo-consolidated');

    // Merge consolidated volume onto IEX bars without altering OHLC prices
    const alpacaIex: RawCandle[] = [
      {
        index: 0,
        timestamp: '12-08 09:45',
        barEpochMs: t0945Sec * 1000,
        open: 120.1,
        high: 121.3,
        low: 119.7,
        close: 120.85,
        volume: 18_500,
        isRegularHours: true,
        volumeSource: 'alpaca-iex',
      },
    ];
    const merged = mergeConsolidatedVolumeBars(alpacaIex, yahooParsed.bars);
    expect(merged.overlaidCount).toBe(1);
    expect(merged.bars[0].close).toBe(120.85);
    expect(merged.bars[0].volume).toBe(1_450_000);
    expect(merged.bars[0].volumeSource).toBe('yahoo-consolidated');

    // Macro stance regimes
    const calm = computeMacroRegimeContext({
      vixLevel: 14.8,
      vixChangePct: -1.2,
      yield10yPct: 4.15,
      yieldCurve10y2yPct: 0.25,
      hyCreditSpreadPct: 3.1,
      dxyLevel: 103.5,
      hygTltRatioDeltaPct: 0.2,
      sources: ['FRED'],
    });
    expect(calm.macroStance).toBe('Calm');
    expect(calm.exposureScale).toBe(1.05);

    const elevated = computeMacroRegimeContext({
      vixLevel: 24.5,
      vixChangePct: 3.0,
      yield10yPct: 4.4,
      yieldCurve10y2yPct: 0.05,
      hyCreditSpreadPct: 3.9,
      dxyLevel: 105.0,
      hygTltRatioDeltaPct: -0.4,
      sources: ['FRED'],
    });
    expect(elevated.macroStance).toBe('Elevated');
    expect(elevated.exposureScale).toBe(0.85);

    const stress = computeMacroRegimeContext({
      vixLevel: 32.1,
      vixChangePct: 9.5,
      yield10yPct: 4.6,
      yieldCurve10y2yPct: -0.35,
      hyCreditSpreadPct: 5.4,
      dxyLevel: 107.2,
      hygTltRatioDeltaPct: -1.1,
      sources: ['FRED', 'Yahoo Finance'],
    });
    expect(stress.macroStance).toBe('Stress');
    expect(stress.exposureScale).toBe(0.62);
  });

  it('Session-isolated rolling windows prevent thin extended-hours volume & overnight gaps from distorting RTH indicators', () => {
    const raw: RawCandle[] = [];
    for (let i = 0; i < 10; i++) {
      // Alternating RTH bars (high liquidity) and thin overnight bars (1/50th volume)
      raw.push({
        index: i * 2,
        timestamp: `12-0${1 + Math.floor(i / 4)} 10:${String((i % 4) * 15).padStart(2, '0')}`,
        open: 100 + i * 0.2,
        high: 100.5 + i * 0.2,
        low: 99.6 + i * 0.2,
        close: 100.3 + i * 0.2,
        volume: 100_000,
        isRegularHours: true,
      });
      raw.push({
        index: i * 2 + 1,
        timestamp: `12-0${1 + Math.floor(i / 4)} 19:${String((i % 4) * 15).padStart(2, '0')}`,
        open: 100.3 + i * 0.2,
        high: 100.4 + i * 0.2,
        low: 100.2 + i * 0.2,
        close: 100.35 + i * 0.2,
        volume: 1_500,
        isRegularHours: false,
      });
    }
    // Cross-session overnight open gap bar with normal intrabar range (1.0) but +6.0 gap jump
    raw.push({
      index: raw.length,
      timestamp: '12-05 09:30',
      open: 107.0,
      high: 107.5,
      low: 106.5,
      close: 107.2,
      volume: 105_000,
      isRegularHours: true,
    });

    const enriched = enrichMarketIntelligence(raw);
    const openGapBar = enriched[enriched.length - 1];
    // RVOL on RTH bar should compare against prior RTH ~100k pool (~1.05x), not inflated 50x from overnight thin bars
    expect(openGapBar.rvol20).toBeLessThan(1.4);
    expect(openGapBar.rvol20).toBeGreaterThan(0.8);
    // Overnight TR damping keeps ATR14 near realistic intrabar scale rather than spiking from +6.0 overnight gap
    expect(openGapBar.atr14).toBeLessThan(1.5);
  });

  it('Sector concentration cap, daily drawdown breaker, 3-bar post-stop cooldown, and attribution summary work cleanly', () => {
    const { rawCandles } = generateRawSeries('AMD', 60, 42);
    const amdSeries = enrichMarketIntelligence(rawCandles);
    const spySeries = enrichMarketIntelligence(generateRawSeries('SPY', 60, 77).rawCandles);
    const nvdaSeries = enrichMarketIntelligence(generateRawSeries('NVDA', 60, 88).rawCandles);
    const lastIdx = amdSeries.length - 1;
    const rthAmd: Candle = {
      ...amdSeries[lastIdx],
      isRegularHours: true,
      timestamp: '12-09 11:30',
      close: 150,
      volume: 500_000,
    };
    const rthSpy: Candle = { ...spySeries[lastIdx], isRegularHours: true, timestamp: '12-09 11:30', volume: 500_000 };
    const rthNvda: Candle = { ...nvdaSeries[lastIdx], isRegularHours: true, timestamp: '12-09 11:30', volume: 500_000 };
    const market = {
      AMD: [...amdSeries.slice(0, -1), rthAmd],
      SPY: [...spySeries.slice(0, -1), rthSpy],
      NVDA: [...nvdaSeries.slice(0, -1), rthNvda],
    } as Record<SymbolId, Candle[]>;

    const pf = createInitialPortfolio('neural-perceptron', 100_000, market);

    // 1. Sector cap blocks additional Semiconductors BUY when sectorOpenValue + notional > maxSectorExposurePct
    const sectorBlocked = evaluateRiskGate({
      portfolio: pf,
      symbol: 'AMD',
      side: 'BUY',
      quantity: 100,
      price: 150,
      fee: 1.5,
      totalEquity: 100_000,
      limits: { ...DEFAULT_RISK_LIMITS, maxSectorExposurePct: 0.45 },
      latestCandle: rthAmd,
      sectorOpenValue: 35_000,
    });
    expect(sectorBlocked.approved).toBe(false);
    expect(sectorBlocked.rule).toBe('SECTOR_CONCENTRATION_CAP');

    // 2. Daily drawdown circuit breaker blocks BUYs once intraday loss exceeds threshold, but allows SELL exits
    const ddPortfolio = {
      ...pf,
      sessionDateKey: '12-09',
      sessionStartEquity: 100_000,
    };
    const ddBuy = evaluateRiskGate({
      portfolio: ddPortfolio,
      symbol: 'SPY',
      side: 'BUY',
      quantity: 50,
      price: 500,
      fee: 2,
      totalEquity: 97_000, // -3.0% intraday > 2.5% cap
      limits: { ...DEFAULT_RISK_LIMITS, maxDailyLossPct: 0.025 },
      latestCandle: rthSpy,
    });
    expect(ddBuy.approved).toBe(false);
    expect(ddBuy.rule).toBe('DAILY_DRAWDOWN_THROTTLE');

    const ddSell = evaluateRiskGate({
      portfolio: {
        ...ddPortfolio,
        positions: {
          ...ddPortfolio.positions,
          SPY: {
            ...ddPortfolio.positions.SPY,
            quantity: 50,
            avgEntryPrice: 510,
          },
        },
      },
      symbol: 'SPY',
      side: 'SELL',
      quantity: 50,
      price: 500,
      fee: 2,
      totalEquity: 97_000,
      limits: { ...DEFAULT_RISK_LIMITS, maxDailyLossPct: 0.025 },
      latestCandle: rthSpy,
    });
    expect(ddSell.approved).toBe(true);

    // 3. Losing AI exit arms 3-bar post-stop cooldown on that symbol
    const bought = executeOrder(pf, 'NVDA', 'BUY', market.NVDA, market, STRATEGIES['neural-perceptron'], 'AI', 0.8, 'Entry', DEFAULT_RISK_LIMITS);
    const stopBar: Candle = {
      ...rthNvda,
      index: rthNvda.index + 1,
      timestamp: '12-09 11:45',
      close: rthNvda.close * 0.97,
    };
    const stopped = executeOrder(
      bought,
      'NVDA',
      'SELL',
      [...market.NVDA, stopBar],
      { ...market, NVDA: [...market.NVDA, stopBar] },
      STRATEGIES['neural-perceptron'],
      'AI',
      0.95,
      'Stop-loss hit',
      DEFAULT_RISK_LIMITS
    );
    expect(stopped.cooldownUntilIndexBySymbol?.NVDA).toBe(stopBar.index + 3);

    // 4. Passive Czar attribution summary counts stages & outcomes accurately
    const mockAttr: CzarAttributionRecord[] = [
      {
        id: 'a1',
        strategyId: 'neural-perceptron',
        symbol: 'NVDA',
        openedAtTimestamp: '12-09 10:00',
        openedAtIndex: 10,
        finalAction: 'BUY',
        blockedStage: 'NONE',
        admissionEffect: 'admitted-by-czar',
        preCzarBuyProb: 0.56,
        postCzarBuyProb: 0.61,
        buyProbDelta: 0.05,
        preCzarGate: 0.58,
        postCzarGate: 0.58,
        gateShift: 0,
        czarScoreDelta: 0.12,
        czarSizeScale: 1.04,
        obsRangeImpactZ: 1.4,
        entryPrice: 120,
        stopLossPct: 0.015,
        takeProfitPct: 0.025,
        maxHoldingBars: 16,
        barsHeld: 4,
        status: 'RESOLVED',
        virtualNetPnlPct: 1.85,
        outcomeLabel: 1,
      },
      {
        id: 'a2',
        strategyId: 'neural-perceptron',
        symbol: 'AMD',
        openedAtTimestamp: '12-09 10:15',
        openedAtIndex: 11,
        finalAction: 'HOLD',
        blockedStage: 'CZAR_HARD_VETO',
        admissionEffect: 'fail-unchanged',
        preCzarBuyProb: 0.62,
        postCzarBuyProb: 0.44,
        buyProbDelta: -0.18,
        preCzarGate: 0.58,
        postCzarGate: 0.62,
        gateShift: 0.04,
        czarScoreDelta: -0.45,
        czarSizeScale: 0.85,
        obsRangeImpactZ: 0.3,
        entryPrice: 145,
        stopLossPct: 0.015,
        takeProfitPct: 0.025,
        maxHoldingBars: 16,
        barsHeld: 5,
        status: 'RESOLVED',
        virtualNetPnlPct: -1.1,
        outcomeLabel: 0,
      },
    ];
    const summary = summarizeCzarAttributionLog(mockAttr);
    expect(summary.totalCandidates).toBe(2);
    expect(summary.executedBuys).toBe(1);
    expect(summary.admittedByCzarCount).toBe(1);
    expect(summary.admittedByCzarWinRatePct).toBe(100);
    expect(summary.rejectedByCzarCount).toBe(1);
    expect(summary.rejectedByCzarAvgPnlPct).toBe(-1.1);
    expect(summary.highImpactCount).toBe(1);
    expect(summary.highImpactWinRatePct).toBe(100);
    expect(summary.lowImpactWinRatePct).toBe(0);
  });

  it('Eliminates Mean-Reversion chop starvation and prevents Regime-Ensemble bearish-DI / parabolic chases', () => {
    const { rawCandles } = generateRawSeries('MSFT', 64, 9898);
    const enriched = enrichMarketIntelligence(rawCandles);
    const tail = enriched[enriched.length - 1];

    // 1. Midday Chop + low-ADX (13) dip with calm-volatility low ER fires Mean-Reversion BUY cleanly
    const middayRangeDip: Candle = {
      ...tail,
      isRegularHours: true,
      timestamp: '12-09 12:30',
      sessionWindow: 'Midday Chop',
      regime: 'Mean Reverting',
      adx14: 13.5,
      plusDi14: 18,
      minusDi14: 19,
      ema9: tail.ema21 * 0.9985,
      zScore20: -1.65,
      rsi14: 38,
      vwapDistancePct: -0.75,
      clv: 0.48,
      rvol20: 1.2,
      volume: 120_000,
      er5: 0.24,
      er20: 0.22,
      atrPct20Norm: 0.92,
    };
    const mrRangeDec = evaluateModel(
      'MSFT',
      [
        ...enriched.slice(0, -3),
        { ...enriched[enriched.length - 3], isRegularHours: true, timestamp: '12-09 12:00', clv: -0.5, volume: 120_000 },
        { ...enriched[enriched.length - 2], isRegularHours: true, timestamp: '12-09 12:15', clv: -0.5, volume: 120_000 },
        middayRangeDip,
      ],
      { ...STRATEGIES['mean-reversion'], useCzarFactor: false, useBreadthFilter: false },
      DEFAULT_STRATEGY_WEIGHTS['mean-reversion'],
      false,
      0,
      undefined,
      { metaWeights: DEFAULT_STRATEGY_META_WEIGHTS['mean-reversion'] }
    );
    expect(mrRangeDec.effectiveEntryThreshold).toBeLessThanOrEqual(0.61);
    expect(mrRangeDec.action).toBe('BUY');

    // 2. Bearish-DI dominant ADX (>=25 with -DI > +DI and negative EMA spread) never receives positive ADX bonus
    const earlySelloffBar: Candle = {
      ...tail,
      isRegularHours: true,
      timestamp: '12-09 10:15',
      sessionWindow: 'Open Drive',
      regime: 'Mean Reverting',
      adx14: 26.2,
      plusDi14: 15,
      minusDi14: 32,
      ema9: tail.ema21 * 0.9984,
      zScore20: -1.9,
      macdHist: -tail.atr14 * 0.5,
      clv: 0.4,
    };
    const ensBearDi = evaluateModel(
      'AAPL',
      [...enriched.slice(0, -1), earlySelloffBar],
      { ...STRATEGIES['regime-ensemble'], useCzarFactor: false, useMetaLabeling: false, useEvKellyGate: false },
      DEFAULT_STRATEGY_WEIGHTS['regime-ensemble'],
      false,
      0
    );
    const adxContrib = ensBearDi.contributions.find((c) => c.label === 'ADX(14) Trend Gate');
    expect(adxContrib?.rawValue).toContain('Downtrend');
    expect(adxContrib?.contribution).toBeLessThan(0);

    // 3. Parabolic Z > +1.9 blowoff chase scores strictly below healthy uptrend pullback in Regime-Ensemble
    const healthyPullback: Candle = {
      ...tail,
      isRegularHours: true,
      timestamp: '12-09 13:15',
      regime: 'Trend Up',
      adx14: 29,
      plusDi14: 31,
      minusDi14: 13,
      ema9: tail.ema21 * 1.008,
      macdHist: tail.atr14 * 0.65,
      zScore20: -0.35,
      rsi14: 50,
      vwapDistancePct: -0.1,
      clv: 0.45,
      rvol20: 1.2,
      er5: 0.52,
      er20: 0.48,
    };
    const parabolicChase: Candle = {
      ...healthyPullback,
      zScore20: 2.35,
      rsi14: 79,
      vwapDistancePct: 1.9,
      ema9: tail.ema21 * 1.024,
    };
    const ensPullback = evaluateModel(
      'NVDA',
      [...enriched.slice(0, -1), healthyPullback],
      { ...STRATEGIES['regime-ensemble'], useCzarFactor: false, useMetaLabeling: false, useEvKellyGate: false },
      DEFAULT_STRATEGY_WEIGHTS['regime-ensemble'],
      false,
      0
    );
    const ensChase = evaluateModel(
      'NVDA',
      [...enriched.slice(0, -1), parabolicChase],
      { ...STRATEGIES['regime-ensemble'], useCzarFactor: false, useMetaLabeling: false, useEvKellyGate: false },
      DEFAULT_STRATEGY_WEIGHTS['regime-ensemble'],
      false,
      0
    );
    expect(ensPullback.score).toBeGreaterThan(ensChase.score + 0.5);

    // 4. Mean-Reversion actively participates in multi-asset WFO instead of sitting starved at 0 trades
    const coreSyms = ['SPY', 'QQQ', 'AAPL', 'MSFT', 'NVDA', 'AMZN', 'META', 'TSLA', 'XLF', 'JPM'] as const;
    const mrUnstarvedCfgs = {
      ...STRATEGIES,
      'mean-reversion': { ...STRATEGIES['mean-reversion'], metaThreshold: 0.45 },
    };
    const wfo = runPortfolioWalkForward(100_000, 240, 65, undefined, undefined, mrUnstarvedCfgs, DEFAULT_RISK_LIMITS, [...coreSyms]);
    const mrWfo = wfo.find((s) => s.strategyId === 'mean-reversion');
    expect(mrWfo).toBeDefined();
    // Confirmed-turn ORDER_FLOW_GATE intentionally prunes unconfirmed dips while still participating (>= 2)
    expect(mrWfo!.tradeCount).toBeGreaterThanOrEqual(2);
  });

  it('Consolidated volume overlay returns barsBySymbol keyed by SPY without undefined dereference', async () => {
    const { rawCandles } = generateRawSeries('SPY', 40, 505);
    const result = await enrichUniverseWithConsolidatedVolume({ SPY: rawCandles }, 1);
    expect(result).toHaveProperty('barsBySymbol');
    expect(result.barsBySymbol.SPY).toBeDefined();
    expect(result.barsBySymbol.SPY.length).toBe(rawCandles.length);
  });

  it('Permits clock-normal midday Momentum continuations, labels LIQUIDITY_CHOP_GUARD distinctly, damps parabolic chases, and caps intrabar stop overshoots', () => {
    const { rawCandles } = generateRawSeries('AVGO', 75, 2026);
    const enriched = enrichMarketIntelligence(rawCandles);
    const tail = enriched[enriched.length - 1];

    // 1. Midday lull continuation with RVOL20=0.44x, normal clock-VolZ (-0.85), strong ADX/ER20 passes liquidity guard
    const middayCont = [
      ...enriched.slice(0, -1),
      {
        ...tail,
        timestamp: '11-18 13:15',
        sessionWindow: 'Midday Chop' as const,
        isRegularHours: true,
        ema9: tail.ema21 * 1.018,
        macdHist: tail.atr14 * 1.2,
        rsi14: 62,
        zScore20: 0.7,
        vwapDistancePct: 1.1,
        rvol20: 0.44,
        volumeZ: -0.5,
        czarVolZ: -0.85,
        adx14: 34,
        er5: 0.55,
        er20: 0.48,
        clv: 0.35,
      },
    ];
    const middayDecision = evaluateModel(
      'AVGO',
      middayCont,
      { ...STRATEGIES['neural-perceptron'], useCzarFactor: false, useMetaLabeling: false, useEvKellyGate: false },
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(middayDecision.czarAttribution?.blockedStage).not.toBe('LIQUIDITY_CHOP_GUARD');
    expect(middayDecision.action).toBe('BUY');

    // 2. Truly dead liquidity (RVOL 0.24x) blocks and attributes to LIQUIDITY_CHOP_GUARD (not CONFIDENCE_GATE)
    const trulyThin = [
      ...enriched.slice(0, -1),
      {
        ...middayCont[middayCont.length - 1],
        rvol20: 0.24,
        czarVolZ: -2.8,
        adx14: 18,
        er20: 0.22,
      },
    ];
    const thinDecision = evaluateModel(
      'AVGO',
      trulyThin,
      { ...STRATEGIES['neural-perceptron'], useCzarFactor: false },
      DEFAULT_WEIGHTS,
      false,
      0,
      undefined,
      { metaWeights: DEFAULT_META_WEIGHTS }
    );
    expect(thinDecision.action).toBe('HOLD');
    expect(thinDecision.czarAttribution?.blockedStage).toBe('LIQUIDITY_CHOP_GUARD');

    // 3. Parabolic VWAP/RSI/Z top chase scores materially lower than disciplined continuation
    const parabolicTop = [
      ...enriched.slice(0, -1),
      {
        ...middayCont[middayCont.length - 1],
        rsi14: 81.8,
        zScore20: 2.38,
        vwapDistancePct: 6.8,
        clv: 0.18,
      },
    ];
    const chaseDecision = evaluateModel(
      'AVGO',
      parabolicTop,
      { ...STRATEGIES['neural-perceptron'], useCzarFactor: false, useMetaLabeling: false, useEvKellyGate: false },
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(chaseDecision.score).toBeLessThan(middayDecision.score - 0.8);

    // 4. Intrabar hard stop caps -4.3% close overshoot at stopPrice when open >= stopPrice, and respects gap-down open
    const entryPx = 100;
    const intrabarDipBar = {
      ...tail,
      isRegularHours: true,
      open: 99.8,
      high: 100.1,
      low: 95.2,
      close: 95.7,
    };
    const dipGuards = computeAtrScaledRiskGuards(intrabarDipBar, STRATEGIES['neural-perceptron']);
    const expectedStop = Number((entryPx * (1 - dipGuards.stopLossPct)).toFixed(4));
    const stopDec = evaluateModel(
      'AVGO',
      [...enriched.slice(0, -1), intrabarDipBar],
      STRATEGIES['neural-perceptron'],
      DEFAULT_WEIGHTS,
      true,
      (95.7 - entryPx) / entryPx,
      undefined,
      { avgEntryPrice: entryPx, barsHeld: 2 }
    );
    expect(stopDec.action).toBe('SELL');
    expect(stopDec.executionPriceOverride).toBeCloseTo(expectedStop, 3);

    const gapDownBar = {
      ...intrabarDipBar,
      open: 94.0,
      high: 94.5,
      low: 93.4,
      close: 93.8,
    };
    const gapDec = evaluateModel(
      'AVGO',
      [...enriched.slice(0, -1), gapDownBar],
      STRATEGIES['neural-perceptron'],
      DEFAULT_WEIGHTS,
      true,
      (93.8 - entryPx) / entryPx,
      undefined,
      { avgEntryPrice: entryPx, barsHeld: 2 }
    );
    expect(gapDec.action).toBe('SELL');
    expect(gapDec.executionPriceOverride).toBeCloseTo(94.0, 3);
  });
});

describe('Walk-Forward OOS Isolation, Market-Hours Signal Guard & Czar Diagnostics', () => {
  it('suppresses flat BUY noise on extended-hours bars when enforceMarketHours is active without altering standalone calls', () => {
    const { rawCandles } = generateRawSeries('NVDA', 120, 409);
    const enriched = enrichMarketIntelligence(rawCandles);
    const extBar = enriched.find((c, idx) => idx >= 60 && !c.isRegularHours);
    expect(extBar).toBeDefined();
    const extSlice = enriched.slice(0, (extBar?.index ?? 60) + 1);
    const bullishExtendedSlice = [
      ...extSlice.slice(0, -1),
      {
        ...extSlice[extSlice.length - 1],
        isRegularHours: false,
        ema9: extSlice[extSlice.length - 1].close * 1.015,
        ema21: extSlice[extSlice.length - 1].close * 0.995,
        macdHist: 0.45,
        rsi14: 60,
        adx14: 26,
        plusDi14: 28,
        minusDi14: 14,
        vwapDistancePct: 0.35,
        clv: 0.65,
      },
    ];

    const guarded = evaluateModel(
      'NVDA',
      bullishExtendedSlice,
      STRATEGIES['neural-perceptron'],
      DEFAULT_WEIGHTS,
      false,
      0,
      undefined,
      { enforceMarketHours: true }
    );
    expect(guarded.action).toBe('HOLD');
    expect(guarded.czarAttribution).toBeUndefined();

    const standalone = evaluateModel(
      'NVDA',
      bullishExtendedSlice,
      { ...STRATEGIES['neural-perceptron'], useCzarFactor: false, useMetaLabeling: false, useEvKellyGate: false },
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(['BUY', 'HOLD']).toContain(standalone.action);
  });

  it('maintains exact summary parity in runPortfolioWalkForwardWithDiagnostics and isolates OOS calibration from IS CUSUM lockouts under 30 bps stress', () => {
    const smallUniverse: SymbolId[] = ['MSFT', 'AMZN', 'AMD', 'XLF'];
    const baseSummaries = runPortfolioWalkForward(
      100000,
      360,
      65,
      15,
      undefined,
      undefined,
      DEFAULT_RISK_LIMITS,
      smallUniverse
    );
    const diagRun = runPortfolioWalkForwardWithDiagnostics(
      100000,
      360,
      65,
      15,
      undefined,
      undefined,
      DEFAULT_RISK_LIMITS,
      smallUniverse,
      'OOS'
    );

    expect(diagRun.summaries).toEqual(baseSummaries);
    // Extended-hours BUY noise suppression keeps Risk Gateway blocks free of session spam
    const totalBlocks = diagRun.summaries.reduce((acc, s) => acc + s.riskBlockedCount, 0);
    expect(totalBlocks).toBeLessThanOrEqual(2);
    // At least one sleeve executes trades rather than all sleeves freezing at 0 OOS trades due to IS CUSUM carryover
    const totalTrades = diagRun.summaries.reduce((acc, s) => acc + s.tradeCount, 0);
    expect(totalTrades).toBeGreaterThan(0);
    expect(diagRun.diagnostics.scopeLabel).toBe('OOS');
    expect(diagRun.diagnostics.stateStability.totalBars).toBeGreaterThan(0);
  });

  it('computes 1-bar ping-pong chatter strictly for runLen===1, stall counterfactuals, and elastic-dip/thin-tape slices accurately', () => {
    const { rawCandles } = generateRawSeries('MSFT', 90, 409);
    const enriched = enrichMarketIntelligence(rawCandles);
    // Construct deterministic regular-hours sequence on MSFT for state transition checks:
    // Bars 50..56: neutral -> elastic-stall (1 bar) -> neutral [1 ping-pong], then neutral (2 bars) -> elastic-stall (2 bars) -> neutral [NOT ping-pong]
    const customSeq = enriched.slice(0, 58).map((c, idx) => ({
      ...c,
      index: idx,
      isRegularHours: true,
      czarElasticState:
        idx === 51
          ? ('elastic-stall' as const)
          : idx === 54 || idx === 55
            ? ('elastic-stall' as const)
            : ('neutral' as const),
    }));

    const transitionStats = computeCzarStateTransitionStats(
      { MSFT: customSeq } as Record<SymbolId, Candle[]>,
      50
    );
    expect(transitionStats.totalBars).toBe(8);
    expect(transitionStats.totalTransitions).toBe(4);
    expect(transitionStats.pingPongFlips).toBe(1);
    expect(transitionStats.pingPongRatePct).toBeCloseTo(25, 1);

    // Build deterministic attribution + exit fills for counterfactual & conditioning summary
    const marketSeq = customSeq.map((c, idx) => ({
      ...c,
      close: idx === 51 ? 105 : idx === 52 ? 102 : idx === 53 ? 100 : idx === 55 ? 98 : 101,
    }));
    const sellFill: TradeFill = {
      id: 'sell-stall-1',
      clientOrderId: 'ord-sell-stall-1',
      origin: 'AI',
      timestamp: marketSeq[51].timestamp,
      symbol: 'MSFT',
      side: 'SELL',
      quantity: 10,
      price: 105,
      entryPrice: 100,
      impactBps: 5,
      realizedPnl: 50,
      confidence: 0.72,
      fee: 0.5,
      strategyId: 'regime-ensemble',
      reason: 'Exit: Elastic rally stall lock-in',
      candleIndex: 51,
      czarElasticState: 'elastic-stall',
    };

    const sampleAttr: CzarAttributionRecord[] = [
      {
        id: 'attr-dip-1',
        symbol: 'MSFT',
        strategyId: 'regime-ensemble',
        openedAtIndex: 50,
        openedAtTimestamp: marketSeq[50].timestamp,
        entryPrice: 100,
        stopLossPct: 0.015,
        takeProfitPct: 0.03,
        maxHoldingBars: 6,
        barsHeld: 6,
        czarFactor: -1.4,
        czarYield: 0.25,
        czarElasticState: 'elastic-dip',
        czarScoreDelta: 0.55,
        czarSizeScale: 1,
        preCzarBuyProb: 0.52,
        postCzarBuyProb: 0.62,
        buyProbDelta: 0.1,
        preCzarGate: 0.55,
        postCzarGate: 0.53,
        gateShift: -0.02,
        admissionEffect: 'admitted-by-czar',
        finalAction: 'BUY',
        blockedStage: 'NONE',
        czarVolZ: -1.4,
        czarTrendDelta: 0.12,
        czarRegimeScale: 1.15,
        regime: 'High Volatility',
        atrPct20Norm: 1.4,
        breadthSupport: 0.68,
        volumeSource: 'yahoo-consolidated',
        metaPassProb: 0.64,
        metaThreshold: 0.55,
        obsRangeImpactZ: 0.42,
        status: 'RESOLVED',
        virtualNetPnlPct: 1.25,
      },
      {
        id: 'attr-dip-2',
        symbol: 'MSFT',
        strategyId: 'regime-ensemble',
        openedAtIndex: 52,
        openedAtTimestamp: marketSeq[52].timestamp,
        entryPrice: 102,
        stopLossPct: 0.015,
        takeProfitPct: 0.03,
        maxHoldingBars: 6,
        barsHeld: 6,
        czarFactor: -1.2,
        czarYield: 0.4,
        czarElasticState: 'elastic-dip',
        czarScoreDelta: -0.35,
        czarSizeScale: 0.85,
        preCzarBuyProb: 0.56,
        postCzarBuyProb: 0.54,
        buyProbDelta: -0.02,
        preCzarGate: 0.55,
        postCzarGate: 0.55,
        gateShift: 0,
        admissionEffect: 'fail-unchanged',
        finalAction: 'HOLD',
        blockedStage: 'META_LABELER',
        czarVolZ: 0.3,
        czarTrendDelta: -0.08,
        czarRegimeScale: 0.85,
        regime: 'Trend Down',
        atrPct20Norm: 0.9,
        breadthSupport: 0.32,
        volumeSource: 'alpaca-iex',
        metaPassProb: 0.48,
        metaThreshold: 0.55,
        obsRangeImpactZ: -0.1,
        status: 'RESOLVED',
        virtualNetPnlPct: -0.75,
      },
    ];

    const diag = summarizeWalkForwardCzarDiagnostics({
      marketBySymbol: { MSFT: marketSeq } as Record<SymbolId, Candle[]>,
      attributionRecords: sampleAttr,
      closedTrades: [sellFill],
      splitIndex: 50,
      scope: 'OOS',
    });

    // At h=1 (bar 52, close=102): actual +5% vs hold +2% => +3.0% Exit Value Added
    const h1 = diag.stallExitHorizons.find((r) => r.horizonBars === 1);
    expect(h1?.stallCount).toBe(1);
    expect(h1?.stallValueAddedPct).toBeCloseTo(3.0, 2);

    // Elastic-dip slices: dip-high-vol (1 win), dip-meta-reject (1 loss)
    const atrSpike = diag.elasticDipSlices.find((s) => s.id === 'dip-high-vol');
    expect(atrSpike?.count).toBe(1);
    expect(atrSpike?.winRatePct).toBeCloseTo(100, 1);
    const metaReject = diag.elasticDipSlices.find((s) => s.id === 'dip-meta-reject');
    expect(metaReject?.count).toBe(1);
    expect(metaReject?.avgNetPnlPct).toBeCloseTo(-0.75, 2);

    // Thin-tape attribution (< -1.0 z vs normal) & volumeSource breakdown
    const thinTape = diag.thinTapeAttribution.find((r) => r.id === 'thin-tape');
    expect(thinTape?.count).toBe(1);
    expect(thinTape?.avgRangeImpactZ).toBeCloseTo(0.42, 2);
    const yahooSlice = diag.thinTapeAttribution.find((r) => r.id === 'feed-yahoo-consolidated');
    expect(yahooSlice?.count).toBe(1);
  });

  it('expires losing-exit cooldowns cleanly across sliding 140-bar live windows and prevents barsHeld double-counting on staggered or off-hours polls', () => {
    const { rawCandles: spyRaw } = generateRawSeries('SPY', 155, 707);
    const { rawCandles: nvdaRaw } = generateRawSeries('NVDA', 155, 708);
    const reindexWindow = (arr: RawCandle[]): Candle[] =>
      enrichMarketIntelligence(arr.map((b, idx) => ({ ...b, index: idx })));

    const cfg = {
      ...STRATEGIES['neural-perceptron'],
      confidenceThreshold: 0.52,
      useMetaLabeling: false,
      useEvKellyGate: false,
      useTimeOfDayFilter: false,
      useAdxRegimeGate: false,
      useBreadthFilter: false,
      useCzarFactor: false,
    };

    // Base 140-bar window ending at index 139 on a regular-hours bar
    const makeWindow = (endSlice: number, bullBoost = false): Record<SymbolId, Candle[]> => {
      const s = reindexWindow(spyRaw.slice(endSlice - 140, endSlice)).map((c) => ({
        ...c,
        isRegularHours: true,
      }));
      const nBase = reindexWindow(nvdaRaw.slice(endSlice - 140, endSlice)).map((c) => ({
        ...c,
        isRegularHours: true,
      }));
      if (bullBoost) {
        const last = nBase[nBase.length - 1];
        nBase[nBase.length - 1] = {
          ...last,
          ema9: last.close * 1.02,
          ema21: last.close * 0.99,
          macdHist: 0.55,
          rsi14: 61,
          clv: 0.7,
          volumeZ: 1.5,
        };
      }
      return { SPY: s, NVDA: nBase };
    };

    const w0 = makeWindow(140);
    let pf = createInitialPortfolio('neural-perceptron', 100000, w0);
    // Simulate a losing AI SELL exit at w0's last bar (index 139) -> sets cooldownUntilIndex = 142 AND timestamp
    pf = {
      ...pf,
      positions: {
        ...pf.positions,
        NVDA: {
          ...pf.positions.NVDA,
          quantity: 100,
          avgEntryPrice: w0.NVDA[139].close * 1.05,
          marketPrice: w0.NVDA[139].close,
          openedAtIndex: 135,
          openedAtTimestamp: w0.NVDA[135].timestamp,
        },
      },
      attributionLog: [
        {
          id: 'open-attr-1',
          strategyId: 'neural-perceptron',
          symbol: 'NVDA',
          openedAtTimestamp: w0.NVDA[138].timestamp,
          openedAtIndex: 138,
          status: 'OPEN',
          finalAction: 'HOLD',
          blockedStage: 'NONE',
          admissionEffect: 'pass-unchanged',
          preCzarBuyProb: 0.6,
          postCzarBuyProb: 0.6,
          buyProbDelta: 0,
          preCzarGate: 0.55,
          postCzarGate: 0.55,
          gateShift: 0,
          czarScoreDelta: 0,
          czarSizeScale: 1,
          entryPrice: w0.NVDA[138].close,
          stopLossPct: 0.03,
          takeProfitPct: 0.06,
          maxHoldingBars: 8,
          barsHeld: 0,
        },
      ],
    };

    const stopped = executeOrder(
      pf,
      'NVDA',
      'SELL',
      w0.NVDA,
      w0,
      cfg,
      'AI',
      0.95,
      'Stop loss',
      { ...DEFAULT_RISK_LIMITS, enforceMarketHours: false, flattenBeforeClose: false }
    );
    expect(stopped.cooldownUntilIndexBySymbol?.NVDA).toBe(142);
    expect(stopped.cooldownTriggeredAtTimestampBySymbol?.NVDA).toBe(w0.NVDA[139].timestamp);

    // Step 1 on bar 141 (sliding index STILL 139): cooldown active (1 bar elapsed <= 3), attr barsHeld increments 0 -> 1
    const w1 = makeWindow(141, true);
    const step1 = stepAISignals(stopped, w1, cfg, true, { ...DEFAULT_RISK_LIMITS, flattenBeforeClose: false });
    expect(step1.portfolio.positions.NVDA.quantity).toBe(0);
    expect(step1.portfolio.attributionLog?.[0]?.barsHeld).toBe(1);

    // Duplicate poll on exact SAME w1 bar timestamp (staggered close): barsHeld MUST remain 1, NOT 2!
    const step1Dup = stepAISignals(step1.portfolio, w1, cfg, true, { ...DEFAULT_RISK_LIMITS, flattenBeforeClose: false });
    expect(step1Dup.portfolio.attributionLog?.[0]?.barsHeld).toBe(1);

    // Extended-hours bar when enforceMarketHours is true: barsHeld MUST NOT advance off-hours!
    const w1Ext: Record<SymbolId, Candle[]> = {
      SPY: w1.SPY,
      NVDA: [
        ...w1.NVDA.slice(0, -1),
        { ...w1.NVDA[139], timestamp: '12-11 08:45', isRegularHours: false },
      ],
    };
    const stepExt = stepAISignals(step1Dup.portfolio, w1Ext, cfg, true, {
      ...DEFAULT_RISK_LIMITS,
      enforceMarketHours: true,
      flattenBeforeClose: false,
    });
    expect(stepExt.portfolio.attributionLog?.[0]?.barsHeld).toBe(1);

    // Advance 3 more bars (bars 142, 143, 144 -> 4 bars since cooldown triggered at 140; latest index STILL 139!)
    const w2 = makeWindow(142, true);
    const w3 = makeWindow(143, true);
    const w4 = makeWindow(144, true);
    const s2 = stepAISignals(step1Dup.portfolio, w2, cfg, true, { ...DEFAULT_RISK_LIMITS, flattenBeforeClose: false });
    const s3 = stepAISignals(s2.portfolio, w3, cfg, true, { ...DEFAULT_RISK_LIMITS, flattenBeforeClose: false });
    const s4 = stepAISignals(s3.portfolio, w4, cfg, true, { ...DEFAULT_RISK_LIMITS, flattenBeforeClose: false });
    // On the 4th bar (144, > 3 bars elapsed), NVDA is unblocked despite latestBar.index === 139 < 142!
    expect(s4.decisions.NVDA.action).toBe('BUY');
    expect(s4.portfolio.positions.NVDA.quantity).toBeGreaterThan(0);
  });

  it('resolveEodOpenTelemetry settles OPEN attribution and shadow trades at EOD and prevents cross-session overnight gap leaks', () => {
    const cfg = STRATEGIES['neural-perceptron'];
    const baseMarket = {
      SPY: enrichMarketIntelligence(generateRawSeries('SPY', 80, 101).rawCandles),
      NVDA: enrichMarketIntelligence(generateRawSeries('NVDA', 80, 202).rawCandles),
    };
    const lastIdx = baseMarket.NVDA.length - 1;
    const entryTs = '12-11 15:30';
    const eodTs = '12-11 15:45';
    const nextDayTs = '12-12 09:30';
    const entryClose = baseMarket.NVDA[lastIdx - 1].close;
    const eodClose = Number((entryClose * 1.005).toFixed(2));
    const entryFeatures = extractModelFeatures(baseMarket.NVDA, computeMarketBreadth(baseMarket, 'NVDA'), 0.65);

    const eodMarket: Record<SymbolId, Candle[]> = {
      SPY: [
        ...baseMarket.SPY.slice(0, -2),
        { ...baseMarket.SPY[lastIdx - 1], timestamp: entryTs, isRegularHours: true },
        { ...baseMarket.SPY[lastIdx], timestamp: eodTs, isRegularHours: true },
      ],
      NVDA: [
        ...baseMarket.NVDA.slice(0, -2),
        { ...baseMarket.NVDA[lastIdx - 1], timestamp: entryTs, close: entryClose, isRegularHours: true },
        {
          ...baseMarket.NVDA[lastIdx],
          timestamp: eodTs,
          open: entryClose,
          high: eodClose * 1.001,
          low: entryClose * 0.999,
          close: eodClose,
          isRegularHours: true,
        },
      ],
    };

    let pf = createInitialPortfolio('neural-perceptron', 100000, eodMarket);
    pf = {
      ...pf,
      shadowTrades: [
        {
          id: 'shadow-eod-1',
          symbol: 'NVDA',
          source: 'META_VETO',
          openedAtTimestamp: entryTs,
          openedAtIndex: lastIdx - 1,
          barsHeld: 0,
          entryPrice: entryClose,
          stopLossPct: 0.02,
          takeProfitPct: 0.04,
          maxHoldingBars: 8,
          predictedProb: 0.45,
          maxOverlap: 1,
          entryFeatures,
        },
      ],
      attributionLog: [
        {
          id: 'attr-eod-1',
          strategyId: 'neural-perceptron',
          symbol: 'NVDA',
          openedAtTimestamp: entryTs,
          openedAtIndex: lastIdx - 1,
          status: 'OPEN',
          finalAction: 'HOLD',
          blockedStage: 'META_LABELER',
          admissionEffect: 'pass-unchanged',
          preCzarBuyProb: 0.64,
          postCzarBuyProb: 0.64,
          buyProbDelta: 0,
          preCzarGate: 0.57,
          postCzarGate: 0.57,
          gateShift: 0,
          czarScoreDelta: 0,
          czarSizeScale: 1,
          entryPrice: entryClose,
          stopLossPct: 0.02,
          takeProfitPct: 0.04,
          maxHoldingBars: 8,
          barsHeld: 0,
        },
      ],
    };

    const resolved = resolveEodOpenTelemetry(pf, eodMarket, cfg, DEFAULT_RISK_LIMITS, 100);
    expect(resolved.shadowTrades).toHaveLength(0);
    expect(resolved.shadowEvaluated).toBe(1);
    expect(resolved.attributionLog).toHaveLength(1);
    expect(resolved.attributionLog?.[0]?.status).toBe('RESOLVED');
    expect(resolved.attributionLog?.[0]?.exitReason).toBe('EOD');
    expect(resolved.attributionLog?.[0]?.exitTimestamp).toBe(eodTs);

    // Cross-session guard: if an unresolved record from 12-11 enters stepAISignals on 12-12 09:30 with no 12-11 EOD bar in window,
    // it resolves flat EOD without scoring the overnight gap, and cross-session shadow trades expire cleanly.
    const nextMorningMarket: Record<SymbolId, Candle[]> = {
      SPY: [
        ...baseMarket.SPY.slice(0, -1),
        { ...baseMarket.SPY[lastIdx], timestamp: nextDayTs, isRegularHours: true },
      ],
      NVDA: [
        ...baseMarket.NVDA.slice(0, -1),
        {
          ...baseMarket.NVDA[lastIdx],
          timestamp: nextDayTs,
          open: entryClose * 1.15,
          high: entryClose * 1.16,
          low: entryClose * 1.14,
          close: entryClose * 1.15,
          isRegularHours: true,
        },
      ],
    };
    const stepNextDay = stepAISignals(pf, nextMorningMarket, cfg, false, DEFAULT_RISK_LIMITS, {
      entriesEnabled: false,
    });
    expect(stepNextDay.portfolio.shadowTrades).toHaveLength(0);
    expect(stepNextDay.portfolio.shadowEvaluated).toBe(0);
    expect(stepNextDay.portfolio.attributionLog?.[0]?.status).toBe('RESOLVED');
    expect(stepNextDay.portfolio.attributionLog?.[0]?.exitReason).toBe('EOD');
    expect(stepNextDay.portfolio.attributionLog?.[0]?.virtualNetPnlPct).toBe(0);
  });

  it('LIQUIDITY_CHOP_GUARD respects clock-slot czarVolZ >= -1.0 when raw rvol20 is below 0.30 midday', () => {
    const cfg = { ...STRATEGIES['neural-perceptron'], useCzarFactor: false };
    const raw = generateRawSeries('AVGO', 75, 2026).rawCandles;
    const candles = enrichMarketIntelligence(raw);
    const spyCandles = enrichMarketIntelligence(generateRawSeries('SPY', 75, 888).rawCandles);
    const tail = candles[candles.length - 1];
    const baseBullCandle: Candle = {
      ...tail,
      timestamp: '12-11 13:00',
      sessionWindow: 'Midday Chop',
      isRegularHours: true,
      regime: 'Trend Up',
      ema9: tail.ema21 * 1.018,
      macdHist: tail.atr14 * 1.2,
      rsi14: 62,
      zScore20: 0.7,
      vwapDistancePct: 1.1,
      adx14: 34,
      er5: 0.55,
      er20: 0.48,
      clv: 0.35,
      rvol20: 0.24,
      volumeZ: -0.65,
      czarVolZ: 1.25,
    };
    const breadth = computeMarketBreadth({ SPY: spyCandles, AVGO: candles }, 'AVGO');

    const healthyClockDecision = evaluateModel(
      'AVGO',
      [...candles.slice(0, -1), baseBullCandle],
      cfg,
      DEFAULT_STRATEGY_WEIGHTS['neural-perceptron'],
      false,
      0,
      breadth,
      {
        metaWeights: DEFAULT_STRATEGY_META_WEIGHTS['neural-perceptron'],
        enforceMarketHours: true,
      }
    );
    expect(healthyClockDecision.czarAttribution?.blockedStage).not.toBe('LIQUIDITY_CHOP_GUARD');

    const genuinelyThinDecision = evaluateModel(
      'AVGO',
      [...candles.slice(0, -1), { ...baseBullCandle, czarVolZ: -1.45 }],
      cfg,
      DEFAULT_STRATEGY_WEIGHTS['neural-perceptron'],
      false,
      0,
      breadth,
      {
        metaWeights: DEFAULT_STRATEGY_META_WEIGHTS['neural-perceptron'],
        enforceMarketHours: true,
      }
    );
    expect(genuinelyThinDecision.action).toBe('HOLD');
    expect(genuinelyThinDecision.czarAttribution?.blockedStage).toBe('LIQUIDITY_CHOP_GUARD');
  });

  it('adaptMetaWeights for neural-perceptron uses intradayRelStrengthVsSpy consistently with extractMetaFeatures', () => {
    const raw = generateRawSeries('NVDA', 120, 321).rawCandles;
    const candles = enrichMarketIntelligence(raw);
    const spyCandles = enrichMarketIntelligence(generateRawSeries('SPY', 120, 654).rawCandles);
    const baseBreadth = computeMarketBreadth({ SPY: spyCandles, NVDA: candles }, 'NVDA');
    const breadth = {
      ...baseBreadth,
      intradayRelStrengthVsSpy: 1.5,
      corrToSpy: 0.4,
      residualZScore20: 0.3,
    };
    const snap = extractModelFeatures(candles, breadth, 0.72, 0.65);
    expect(snap.intradayRelStrengthVsSpy).toBe(1.5);

    const liveMetaFeatures = extractMetaFeatures(
      candles[candles.length - 1],
      0.72,
      breadth,
      'neural-perceptron'
    );
    expect(liveMetaFeatures.residualSpread).toBe(1);

    const initialMeta = DEFAULT_STRATEGY_META_WEIGHTS['neural-perceptron'];
    const updatedPositive = adaptMetaWeights(
      initialMeta,
      snap,
      1,
      0.1,
      200,
      1,
      'neural-perceptron'
    );
    expect(updatedPositive.residualSpread).not.toBe(
      Number((initialMeta.residualSpread * (1 - 0.012) + initialMeta.residualSpread * 0.012).toFixed(3))
    );
    expect(updatedPositive.residualSpread).toBeGreaterThan(initialMeta.residualSpread);
  });

  it('Czar 2.1 blocks falling-knife dip bonuses when ΔT <= -0.10 while preserving stabilized/curling elastic dips', () => {
    const { rawCandles } = generateRawSeries('META', 90, 919);
    const candles = enrichMarketIntelligence(rawCandles);
    const base = candles[candles.length - 1];

    // 1. 12-09 style falling-knife dip (CF2 = -1.46, ΔT = -0.169, Y = 0.0997) receives negative score delta, not +0.28
    const fallingKnifeBar: Candle = {
      ...base,
      isRegularHours: true,
      timestamp: '12-09 11:30',
      czarFactor: -1.459,
      czarPriceZ: -2.774,
      czarTrend: -0.35,
      czarTrendDelta: -0.169,
      czarYield: 0.0997,
      czarVolZ: -0.718,
      czarElasticState: 'elastic-dip',
    };
    const knifeAdv = evaluateCzarAdvisory(fallingKnifeBar, 'mean-reversion', 'BUY', 'active');
    expect(knifeAdv.wouldFlagFallingKnife).toBe(true);
    expect(knifeAdv.wouldFavorDip).toBe(false);
    expect(knifeAdv.shadowScoreDelta).toBeLessThan(0);
    expect(knifeAdv.sizeScale).toBeLessThan(1);

    // 2. Actively sliding moderate dip (-0.10 < ΔT < -0.02) gets no positive dip bonus
    const slidingBar: Candle = {
      ...fallingKnifeBar,
      czarFactor: -1.386,
      czarPriceZ: -1.836,
      czarTrendDelta: -0.055,
      czarYield: 0.0054,
      czarVolZ: -0.611,
    };
    const slidingAdv = evaluateCzarAdvisory(slidingBar, 'mean-reversion', 'BUY', 'active');
    expect(slidingAdv.wouldFavorDip).toBe(false);
    expect(slidingAdv.shadowScoreDelta).toBeLessThanOrEqual(0);

    // 3. Stabilized/flat quiet dip (12-11 TSLA-style ΔT = -0.017 inside turnDeltaEps = 0.02) keeps supportive dip credit
    const stabilizedBar: Candle = {
      ...fallingKnifeBar,
      timestamp: '12-11 11:45',
      czarFactor: -1.276,
      czarPriceZ: -1.434,
      czarTrendDelta: -0.017,
      czarYield: 0.0017,
      czarVolZ: -0.039,
    };
    const stabilizedAdv = evaluateCzarAdvisory(stabilizedBar, 'mean-reversion', 'BUY', 'active');
    expect(stabilizedAdv.wouldFavorDip).toBe(true);
    expect(stabilizedAdv.shadowScoreDelta).toBeGreaterThanOrEqual(0.18);
    expect(stabilizedAdv.shadowScoreDelta).toBeGreaterThan(slidingAdv.shadowScoreDelta);
  });

  it('Regime-Ensemble avoids Z-score dead-zone starvation on orderly uptrend continuations and early Trend Down turnarounds', () => {
    const { rawCandles } = generateRawSeries('AMD', 90, 5050);
    const candles = enrichMarketIntelligence(rawCandles);
    const spyCandles = enrichMarketIntelligence(generateRawSeries('SPY', 90, 6060).rawCandles);
    const tail = candles[candles.length - 1];
    const ensCfg = {
      ...STRATEGIES['regime-ensemble'],
      useCzarFactor: false,
      useMetaLabeling: false,
      useEvKellyGate: false,
    };

    const orderlyCont: Candle = {
      ...tail,
      isRegularHours: true,
      timestamp: '12-11 12:30',
      regime: 'Trend Up',
      adx14: 28,
      plusDi14: 30,
      minusDi14: 14,
      ema9: tail.ema21 * 1.009,
      macdHist: tail.atr14 * 0.7,
      zScore20: 0.8,
      rsi14: 60,
      vwapDistancePct: 0.7,
      clv: 0.45,
      rvol20: 1.25,
      er5: 0.54,
      er20: 0.48,
    };
    const chaseTop: Candle = {
      ...orderlyCont,
      zScore20: 2.25,
      rsi14: 78,
      vwapDistancePct: 1.9,
      ema9: tail.ema21 * 1.024,
    };
    const contEval = evaluateModel(
      'AMD',
      [...candles.slice(0, -1), orderlyCont],
      ensCfg,
      DEFAULT_STRATEGY_WEIGHTS['regime-ensemble'],
      false,
      0
    );
    const chaseEval = evaluateModel(
      'AMD',
      [...candles.slice(0, -1), chaseTop],
      ensCfg,
      DEFAULT_STRATEGY_WEIGHTS['regime-ensemble'],
      false,
      0
    );
    expect(contEval.score).toBeGreaterThan(chaseEval.score + 0.6);

    // Early turnaround in Trend Down (curling ΔT >= 0.08, MACD > 0, strong CLV, no bearish EMA/DI breakdown) avoids heavy Meta penalty
    const breadth = computeMarketBreadth({ SPY: spyCandles, AMD: candles }, 'AMD');
    const turnaroundBar: Candle = {
      ...tail,
      regime: 'Trend Down',
      adx14: 29,
      ema9: tail.ema21 * 0.9985,
      plusDi14: 24,
      minusDi14: 25,
      macdHist: tail.atr14 * 0.25,
      clv: 0.5,
      czarTrendDelta: 0.178,
    };
    const stalledTrendDown: Candle = {
      ...turnaroundBar,
      ema9: tail.ema21 * 0.99,
      plusDi14: 14,
      minusDi14: 32,
      macdHist: -tail.atr14 * 0.4,
      clv: -0.4,
      czarTrendDelta: -0.1,
    };
    const turnMeta = extractMetaFeatures(turnaroundBar, 0.6, breadth, 'regime-ensemble');
    const bearMeta = extractMetaFeatures(stalledTrendDown, 0.6, breadth, 'regime-ensemble');
    expect(turnMeta.trendRegimeFit).toBeGreaterThanOrEqual(0);
    expect(bearMeta.trendRegimeFit).toBeLessThan(-0.5);
  });
});

describe('Phase 1: Equity-Only Universe Expansion, Spectral Correlation Control & Observational Information Theory', () => {
  it('defines a 50-stock equity-only Research Universe spanning sectors, caps, and vol tiers plus causal eligibility filtering', () => {
    expect(RESEARCH_EQUITY_IDS.length).toBe(50);
    expect(RESEARCH_EQUITY_LIST.every((p) => p.assetClass === 'Equity')).toBe(true);
    expect(RESEARCH_UNIVERSE_IDS.length).toBe(55);

    const sectors = new Set(RESEARCH_EQUITY_LIST.map((p) => p.sector));
    const caps = new Set(RESEARCH_EQUITY_LIST.map((p) => p.marketCapTier));
    const vols = new Set(RESEARCH_EQUITY_LIST.map((p) => p.volatilityTier));
    expect(sectors.size).toBeGreaterThanOrEqual(10);
    expect(caps.has('Mega') && caps.has('Large') && caps.has('Mid')).toBe(true);
    expect(vols.has('Low') && vols.has('Moderate') && vols.has('High')).toBe(true);

    // Causal eligibility filters out short-history, low-price, and illiquid series while separating SPY
    const market: Record<string, RawCandle[]> = {
      SPY: generateRawSeries('SPY', 120, 11).rawCandles,
      NVDA: generateRawSeries('NVDA', 120, 12).rawCandles,
      JNJ: generateRawSeries('JNJ', 120, 13).rawCandles,
      DHI: generateRawSeries('DHI', 120, 17).rawCandles.map((b) => ({
        ...b,
        open: 150,
        high: 151,
        low: 149,
        close: 150,
        volume: 2000, // $300k/bar single-venue IEX (>= $45k IEX floor, < $500k consolidated)
        volumeSource: 'alpaca-iex' as const,
      })),
      THIN: generateRawSeries('PG', 120, 14).rawCandles.map((b) => ({
        ...b,
        volume: 5,
        volumeSource: 'alpaca-iex' as const,
      })),
      PENNY: generateRawSeries('KO', 120, 15).rawCandles.map((b) => ({
        ...b,
        open: 4.5,
        high: 4.6,
        low: 4.4,
        close: 4.5,
      })),
      SHORT: generateRawSeries('DE', 25, 16).rawCandles,
    };

    const summary = evaluateUniverseEligibility(market);
    expect(summary.tradableEquitySymbols).toContain('NVDA');
    expect(summary.tradableEquitySymbols).toContain('JNJ');
    expect(summary.tradableEquitySymbols).toContain('DHI');
    expect(summary.tradableEquitySymbols).not.toContain('SPY');
    expect(summary.tradableEquitySymbols).not.toContain('THIN');
    expect(summary.tradableEquitySymbols).not.toContain('PENNY');
    expect(summary.tradableEquitySymbols).not.toContain('SHORT');
  });

  it('computes signed residual correlation eigenspectrum, negative-corr hedge credit, Laplacian clustering, stability, and SPECTRAL_CLUSTER_CAP', () => {
    // Symmetric Jacobi test
    const eig = jacobiEigenSymmetric([
      [2, 1],
      [1, 2],
    ]);
    expect(eig.eigenvalues[0]).toBeCloseTo(3, 6);
    expect(eig.eigenvalues[1]).toBeCloseTo(1, 6);

    // Synthetic 2-cluster negatively correlated residual returns (Cluster A: NVDA/AMD, Cluster B: JNJ/PG)
    const barsCount = 110;
    const baseSpy = generateRawSeries('SPY', barsCount, 901).rawCandles;
    const makeFactorSeries = (_sym: string, seedPx: number, factorSign: number): RawCandle[] => {
      let px = seedPx;
      return baseSpy.map((b, idx) => {
        const prevSpy = idx > 0 ? baseSpy[idx - 1].close : b.close;
        const mktRet = prevSpy > 0 ? (b.close - prevSpy) / prevSpy : 0;
        const factorPulse = ((idx % 4 === 0 ? 1 : idx % 4 === 2 ? -1 : 0.25) * 0.008) * factorSign;
        const noise = ((idx % 3) - 1) * 0.0005;
        const ret = mktRet + factorPulse + noise;
        const nextPx = Math.max(10, px * (1 + ret));
        const candle: RawCandle = {
          index: idx,
          timestamp: b.timestamp,
          isRegularHours: true,
          open: px,
          high: Math.max(px, nextPx) * 1.001,
          low: Math.min(px, nextPx) * 0.999,
          close: nextPx,
          volume: 120000,
        };
        px = nextPx;
        return candle;
      });
    };

    const market: Record<string, RawCandle[]> = {
      SPY: baseSpy,
      NVDA: makeFactorSeries('NVDA', 120, 1),
      AMD: makeFactorSeries('AMD', 110, 1),
      JNJ: makeFactorSeries('JNJ', 150, -1),
      PG: makeFactorSeries('PG', 160, -1),
    };

    const spectral = computeSpectralControlSummary(market, {
      lookbackBars: 100,
      positions: {
        NVDA: {
          symbol: 'NVDA',
          quantity: 100,
          avgEntryPrice: 120,
          marketPrice: 120,
          openedAtIndex: 10,
          unrealizedPnl: 0,
          unrealizedPnlPct: 0,
        },
        JNJ: {
          symbol: 'JNJ',
          quantity: 80,
          avgEntryPrice: 150,
          marketPrice: 150,
          openedAtIndex: 10,
          unrealizedPnl: 0,
          unrealizedPnlPct: 0,
        },
      },
      totalEquity: 100000,
    });

    expect(spectral).not.toBeNull();
    expect(spectral!.symbolCount).toBe(4);
    expect(spectral!.effectiveIndependentBets).toBeGreaterThanOrEqual(1);
    expect(spectral!.effectiveIndependentBets).toBeLessThanOrEqual(4);
    expect(spectral!.portfolioVolBps).toBeLessThan(spectral!.positiveOnlyVolBps);
    expect(spectral!.signedHedgeReductionPct).toBeGreaterThan(0);
    expect(spectral!.eigenvectorStability).not.toBeNull();
    expect(spectral!.eigenvectorStability!).toBeGreaterThan(0.75);
    expect(spectral!.symbolMetrics.NVDA.clusterId).toBe(spectral!.symbolMetrics.AMD.clusterId);
    expect(spectral!.symbolMetrics.JNJ.clusterId).toBe(spectral!.symbolMetrics.PG.clusterId);
    expect(spectral!.symbolMetrics.NVDA.clusterId).not.toBe(spectral!.symbolMetrics.JNJ.clusterId);
    expect(spectral!.symbolMetrics.NVDA.minSignedCorr).toBeLessThan(-0.5);

    const lw = spectral!.ledoitWolfShadow;
    expect(lw).toBeDefined();
    expect(lw!.priority).toBe('Priority Shadow');
    expect(lw!.observationalOnly).toBe(true);
    expect(lw!.shrinkageTarget).toBe('identity');
    expect(lw!.shrinkageDelta).toBeGreaterThanOrEqual(0);
    expect(lw!.shrinkageDelta).toBeLessThanOrEqual(1);
    expect(lw!.shrunkConditionNumber).toBeLessThanOrEqual(lw!.rawConditionNumber + 0.1);
    expect(lw!.diversificationScaleRaw).toBe(spectral!.diversificationScale);
    expect(lw!.scaleDelta).toBeCloseTo(
      lw!.diversificationScaleShadow - lw!.diversificationScaleRaw,
      3
    );

    const cf = spectral!.cfDecomposition;
    expect(cf).toBeDefined();
    expect(cf!.priority).toBe('Priority Shadow');
    expect(cf!.observationalOnly).toBe(true);
    expect(cf!.shrinkageTarget).toBe('scaled-identity');
    expect(cf!.coordinateBasis).toBe('covariance-centered');
    expect(cf!.topCovModeShare).toBeGreaterThan(0);
    expect(cf!.topCovModeShare!).toBeLessThanOrEqual(1.0001);
    expect(cf!.alignedSymbols).toBe(4);
    expect(cf!.eligibleSymbols).toBe(4);
    expect(cf!.coveragePct).toBeCloseTo(100, 1);
    expect(cf!.shrinkageDelta).toBeGreaterThanOrEqual(0);
    expect(cf!.shrinkageDelta).toBeLessThanOrEqual(1);
    expect(cf!.shrunkConditionNumber).toBeLessThanOrEqual(cf!.rawConditionNumber + 0.1);
    // Exact Pythagorean decomposition: C_common + ||c̃_perp||^2 == ||c̃||^2
    expect(cf!.commonModeStrain + cf!.orthogonalStrain).toBeCloseTo(cf!.normSq, 1);
    expect(cf!.commonModeShare + cf!.orthogonalShare).toBeCloseTo(1, 2);
    expect(cf!.mahalanobisLwId).toBeGreaterThanOrEqual(0);
    expect(cf!.mahalanobisLwIdentity).toBeGreaterThanOrEqual(0);
    expect(cf!.mahalanobisRaw).toBeGreaterThanOrEqual(0);
    expect(cf!.researchQuadrant.id).toBe('LOW_B_HIGH_M2');
    expect(cf!.researchQuadrant.status).toBe('Shadow hypothesis');
    expect(cf!.researchQuadrant.boundaryMode).toBe('Frozen initial calibration median');

    // Coordinate-system invariance: shifting every symbol's CF2 series by a constant offset
    // must leave centered A, B, ||c̃||², and M²_LW strictly unchanged.
    const shiftedMarket: typeof market = {};
    for (const [sym, bars] of Object.entries(market)) {
      const offset = sym === 'NVDA' ? 3.5 : -2.25;
      shiftedMarket[sym] = enrichMarketIntelligence(bars.slice()).map((b) => ({
        ...b,
        czarFactor: typeof b.czarFactor === 'number' && Number.isFinite(b.czarFactor)
          ? b.czarFactor + offset
          : b.czarFactor,
      }));
    }
    const spectralShifted = computeSpectralControlSummary(shiftedMarket, {
      lookbackBars: 100,
    });
    expect(spectralShifted?.cfDecomposition?.coordinateBasis).toBe('covariance-centered');
    expect(spectralShifted!.cfDecomposition!.commonModeStrain).toBeCloseTo(cf!.commonModeStrain, 2);
    expect(spectralShifted!.cfDecomposition!.orthogonalStrain).toBeCloseTo(cf!.orthogonalStrain, 2);
    expect(spectralShifted!.cfDecomposition!.normSq).toBeCloseTo(cf!.normSq, 2);
    expect(spectralShifted!.cfDecomposition!.mahalanobisLwId).toBeCloseTo(cf!.mahalanobisLwId, 2);

    const adjDiv = computeSpectralOrderAdjustments(
      spectral!,
      {
        NVDA: {
          symbol: 'NVDA',
          quantity: 200,
          avgEntryPrice: 120,
          marketPrice: 120,
          openedAtIndex: 10,
          unrealizedPnl: 0,
          unrealizedPnlPct: 0,
        },
      },
      100000,
      'JNJ',
      market
    );
    const adjCrowd = computeSpectralOrderAdjustments(
      spectral!,
      {
        NVDA: {
          symbol: 'NVDA',
          quantity: 200,
          avgEntryPrice: 120,
          marketPrice: 120,
          openedAtIndex: 10,
          unrealizedPnl: 0,
          unrealizedPnlPct: 0,
        },
      },
      100000,
      'AMD',
      market
    );
    expect(adjDiv.spectralSizeScale).toBeGreaterThan(adjCrowd.spectralSizeScale);

    // Risk Gateway enforces SPECTRAL_CLUSTER_CAP cleanly
    const pf = createInitialPortfolio('neural-perceptron', 100000, {
      AMD: enrichMarketIntelligence(market.AMD),
    });
    const blocked = evaluateRiskGate({
      portfolio: pf,
      symbol: 'AMD',
      side: 'BUY',
      quantity: 100,
      price: 110,
      fee: 1,
      totalEquity: 100000,
      limits: {
        ...DEFAULT_RISK_LIMITS,
        enableSpectralControl: true,
        maxSpectralClusterExposurePct: 0.35,
        enforceMarketHours: false,
        flattenBeforeClose: false,
        maxBarAgeMinutes: 0,
      },
      latestCandle: enrichMarketIntelligence(market.AMD).slice(-1)[0],
      spectralClusterId: 0,
      spectralClusterLabel: 'C1: Semiconductors',
      spectralClusterOpenValue: 30000,
    });
    expect(blocked.approved).toBe(false);
    expect(blocked.rule).toBe('SPECTRAL_CLUSTER_CAP');
  });

  it('computes normalized permutation entropy, incremental conditional MI I(CF2,Y; MAE | X), and maintains strict zero-drift WFO parity', () => {
    const ramp = Array.from({ length: 80 }, (_, i) => i * 0.001 + 0.01);
    const noisy = Array.from({ length: 80 }, (_, i) => Math.sin(i * 1.93) * 0.01 + ((i * 37) % 11) * 0.0007);
    const peRamp = computePermutationEntropy(ramp, 4, 60);
    const peNoisy = computePermutationEntropy(noisy, 4, 60);
    expect(peRamp).not.toBeNull();
    expect(peNoisy).not.toBeNull();
    expect(peRamp!.hNorm).toBeCloseTo(0, 4);
    expect(peNoisy!.hNorm).toBeGreaterThan(0.5);

    // Conditional MI detects true incremental structural relationship beyond X
    const xBins: number[] = [];
    const zBins: number[] = [];
    const targetBins: number[] = [];
    for (let i = 0; i < 400; i++) {
      const x = i % 4;
      const z = (Math.floor(i / 4) * 3 + (i % 7)) % 4;
      // Target depends on BOTH x and z (specifically z === 0 -> high MAE bin 2, z === 2 -> low bin 0)
      const t = z === 0 ? (i % 10 === 0 ? 1 : 2) : z === 2 ? (i % 10 === 0 ? 1 : 0) : x >= 2 ? 1 : 0;
      xBins.push(x);
      zBins.push(z);
      targetBins.push(t);
    }
    const cmiRes = evaluateConditionalMutualInformation({
      id: 'test-cmi',
      label: 'Test CMI',
      targetLabel: 'MAE',
      conditioningLabel: 'X',
      xBins,
      zBins,
      targetBins,
    });
    expect(cmiRes.cmiRawBits).toBeGreaterThan(0.2);
    expect(cmiRes.cmiBiasCorrectedBits).toBeGreaterThan(cmiRes.shuffleNullP95Bits);
    expect(cmiRes.incrementalSignalDetected).toBe(true);

    // Zero-drift WFO parity check (with diagnostics & informationTheory ON vs OFF)
    const coreSyms = SYMBOL_LIST.map((s) => s.id);
    const plain = runPortfolioWalkForward(100000, 180, 65, undefined, undefined, undefined, DEFAULT_RISK_LIMITS, coreSyms);
    const withDiag = runPortfolioWalkForwardWithDiagnostics(
      100000,
      180,
      65,
      undefined,
      undefined,
      undefined,
      DEFAULT_RISK_LIMITS,
      coreSyms,
      'OOS'
    );
    expect(withDiag.summaries).toEqual(plain);
    expect(withDiag.diagnostics.spectralControl).not.toBeNull();
    expect(withDiag.diagnostics.informationTheory?.observationalOnly).toBe(true);
    expect(withDiag.diagnostics.informationTheory?.metrics.length).toBeGreaterThanOrEqual(4);
  }, 15000);

  it('computes strictly causal 2-factor orthogonalized RLE, LAA, CIS, VTP, stamps live attribution, and validates CMI metrics', () => {
    const barsCount = 90;
    const baseSpy = generateRawSeries('SPY', barsCount, 404).rawCandles;
    const makeTechSeries = (
      mode: 'steady-leader' | 'single-spike' | 'laggard' | 'low-atr-drift' | 'sector-etf'
    ): Candle[] => {
      let px = mode === 'low-atr-drift' ? 140 : 100;
      return enrichMarketIntelligence(
        baseSpy.map((b, idx) => {
          const prevSpy = idx > 0 ? baseSpy[idx - 1].close : b.close;
          const mktRet = prevSpy > 0 ? (b.close - prevSpy) / prevSpy : 0;
          let idio = 0;
          if (idx >= barsCount - 20) {
            if (mode === 'steady-leader') {
              idio = 0.0022;
            } else if (mode === 'single-spike') {
              idio = idx === barsCount - 2 ? 0.036 : -0.0012;
            } else if (mode === 'laggard') {
              idio = -0.0022;
            } else if (mode === 'low-atr-drift') {
              idio = 0.0005;
            }
          } else {
            idio = ((idx % 5) - 2) * 0.0004;
          }
          const ret = (mode === 'sector-etf' ? 1.05 * mktRet : 1.15 * mktRet) + idio;
          const nextPx = Math.max(10, px * (1 + ret));
          const spread = mode === 'low-atr-drift' ? 0.0003 : 0.0025;
          const raw: RawCandle = {
            index: idx,
            timestamp: b.timestamp,
            barEpochMs: b.barEpochMs,
            isRegularHours: true,
            open: px,
            high: Math.max(px, nextPx) * (1 + spread),
            low: Math.min(px, nextPx) * (1 - spread),
            close: nextPx,
            volume: mode === 'single-spike' && idx === barsCount - 2 ? 450000 : 110000,
            volumeSource: 'sim',
          };
          px = nextPx;
          return raw;
        })
      );
    };

    const panel: Record<string, Candle[]> = {
      SPY: enrichMarketIntelligence(baseSpy),
      XLK: makeTechSeries('sector-etf'),
      NVDA: makeTechSeries('steady-leader'),
      AMD: makeTechSeries('single-spike'),
      MU: makeTechSeries('laggard'),
      INTC: makeTechSeries('low-atr-drift'),
    };

    const quantSummary = computeCrossSectionalQuantSignals(panel);
    expect(quantSummary.universeCount).toBe(6);
    expect(quantSummary.equityCount).toBe(4);
    expect(quantSummary.horizonValidation.map((h) => h.horizonBars)).toEqual([1, 2, 4, 8]);

    const nvda = quantSummary.symbols.NVDA;
    const amd = quantSummary.symbols.AMD;
    const mu = quantSummary.symbols.MU;
    const intc = quantSummary.symbols.INTC;

    // Steady 2-factor residual leader must achieve higher directional persistence & RLE than a single-candle spike
    expect(nvda.rlePersistence).toBeGreaterThan(amd.rlePersistence);
    expect(nvda.rleRaw).toBeGreaterThan(amd.rleRaw);
    expect(nvda.rleRaw).toBeGreaterThan(mu.rleRaw);
    expect(nvda.rleRankPct).toBeGreaterThan(mu.rleRankPct);
    expect(nvda.rleInfoRatio).toBeGreaterThan(intc.rleInfoRatio * 0.5);

    // Strict causality test: altering final bar must NOT alter any prior bar's quant snapshot
    const { seriesBySymbol: baseSeries } = computeCausalQuantSeriesForPanel(panel);
    const mutatedPanel: Record<string, Candle[]> = {
      ...panel,
      NVDA: enrichMarketIntelligence(
        panel.NVDA.map((c, idx) =>
          idx === panel.NVDA.length - 1
            ? { ...stripCandleToRaw(c), close: c.close * 1.25, high: c.high * 1.25, volume: c.volume * 8 }
            : stripCandleToRaw(c)
        )
      ),
    };
    const { seriesBySymbol: mutatedSeries } = computeCausalQuantSeriesForPanel(mutatedPanel);
    const prevPos = panel.NVDA.length - 2;
    expect(extractQuantSnapshotsAtBarPos(mutatedSeries, prevPos).NVDA).toEqual(
      extractQuantSnapshotsAtBarPos(baseSeries, prevPos).NVDA
    );

    // Active desk integration stamps quant fields onto ModelDecision, AttributionRecord, and TradeFill
    const deskSleeves = {
      'neural-perceptron': createInitialPortfolio('neural-perceptron', 100000, panel),
      'mean-reversion': createInitialPortfolio('mean-reversion', 100000, panel),
      'regime-ensemble': createInitialPortfolio('regime-ensemble', 100000, panel),
    };
    const stepped = stepDeskSleeves(deskSleeves, panel, STRATEGIES, true, DEFAULT_RISK_LIMITS, {
      entriesEnabled: true,
      activeSymbol: 'NVDA',
      quantSignalsBySymbol: quantSummary.symbols,
    });
    const nvdaDec = stepped.decisionsByStrategy['neural-perceptron'].NVDA;
    expect(nvdaDec.quantSignal).toBeDefined();
    expect(nvdaDec.preQuantBuyProb).toBeDefined();
    expect(nvdaDec.postQuantBuyProb).toBeDefined();
    expect(nvdaDec.quantScoreDelta).toBeDefined();
    expect(nvdaDec.quantSizeScale).toBeDefined();

    // Scanner surfaces live quant telemetry
    const scanned = rankMarketOpportunities(
      panel,
      stepped.decisionsByStrategy['neural-perceptron'],
      quantSummary.symbols
    );
    expect(scanned.find((r) => r.symbol === 'NVDA')?.rleRaw).toBeCloseTo(nvda.rleRaw, 5);

    // Outcome attribution summarizes closed paper round-trips & resolved attribution records cleanly
    const activeSleeve = stepped.sleeves['neural-perceptron'];
    const outcomes = summarizeLiveQuantOutcomes(activeSleeve.trades, activeSleeve.attributionLog ?? []);
    expect(outcomes.length).toBeGreaterThanOrEqual(4);

    // Information Theory diagnostics expose incremental RLE and LAA/VTP CMI checks
    const info = computeInformationTheoryDiagnostics({
      marketBySymbol: panel,
      attributionRecords: activeSleeve.attributionLog ?? [],
      maxBarsPerSymbol: 90,
    });
    expect(info).not.toBeNull();
    expect(info!.metrics.some((m) => m.id === 'cmi-rle-r4-given-x-cf2')).toBe(true);
    expect(info!.metrics.some((m) => m.id === 'cmi-laa-vtp-r4-given-x')).toBe(true);
  });

  it('enforces non-monotonic RLE/VTP sweet-spot scoring, mutes date-mismatched peers, and avoids upside-breakout chasing boosts', () => {
    const { rawCandles: spyBase } = generateRawSeries('SPY', 90, 501);
    const makePeer = (_sym: string, seedOffset: number, driftFromBar70: number) => {
      let px = 100;
      return enrichMarketIntelligence(
        spyBase.map((b, idx) => {
          const prev = idx > 0 ? spyBase[idx - 1].close : b.close;
          const mkt = prev > 0 ? (b.close - prev) / prev : 0;
          const idio = idx >= 70 ? driftFromBar70 : ((idx + seedOffset) % 5 - 2) * 0.0005;
          const next = Math.max(10, px * (1 + 1.05 * mkt + idio));
          const raw: RawCandle = {
            index: idx,
            timestamp: b.timestamp,
            barEpochMs: b.barEpochMs,
            isRegularHours: true,
            open: px,
            high: Math.max(px, next) * 1.0025,
            low: Math.min(px, next) * 0.9975,
            close: next,
            volume: 100000,
            volumeSource: 'sim',
          };
          px = next;
          return raw;
        })
      );
    };

    const mismatchedNvda = enrichMarketIntelligence(
      generateRawSeries('NVDA', 90, 777).rawCandles.map((b, idx) => ({
        ...b,
        timestamp: `12-${String(10 + Math.floor(idx / 26)).padStart(2, '0')} ${b.timestamp.split(' ')[1] ?? '10:00'}`,
      }))
    );

    const panel: Record<string, Candle[]> = {
      SPY: enrichMarketIntelligence(spyBase),
      AAPL: makePeer('AAPL', 1, 0.0014),
      MSFT: makePeer('MSFT', 2, 0.0004),
      GOOGL: makePeer('GOOGL', 3, 0.0001),
      META: makePeer('META', 4, -0.0002),
      AMZN: makePeer('AMZN', 5, 0.0085), // extreme parabolic outlier -> stretched RLE_Z
      NVDA: mismatchedNvda, // unaligned date -> must be muted cleanly
    };

    const summary = computeCrossSectionalQuantSignals(panel, { skipHorizonValidation: true });
    expect(summary.symbols.NVDA.quantScoreDelta).toBe(0);
    expect(summary.symbols.NVDA.quantSizeScale).toBe(1);
    expect(summary.symbols.AMZN.rleZ).toBeGreaterThan(1.4);
    expect(summary.symbols.AMZN.quantScoreDelta).toBeLessThanOrEqual(summary.symbols.AAPL.quantScoreDelta);

    // Czar upside-breakout should NOT add a positive chasing delta in active mode
    const lastBar = panel.AAPL[panel.AAPL.length - 1];
    const breakoutEval = evaluateCzarAdvisory(
      {
        ...lastBar,
        czarFactor: 1.65,
        czarPriceZ: 2.8,
        czarTrendDelta: 0.2,
        czarYield: 0.12,
        czarElasticState: 'upside-breakout',
        czarVolZ: 0.5,
      },
      'neural-perceptron',
      'BUY',
      'active'
    );
    expect(breakoutEval.wouldFlagUpsideBreakout).toBe(true);
    expect(breakoutEval.wouldVetoBuy).toBe(false);
    expect(breakoutEval.shadowScoreDelta).toBeLessThanOrEqual(0);
  });

  it('guards quant signals against lagged SPY, extended-hours bars, ETF overlays, and partial bucket coercion', () => {
    const baseSpy = generateRawSeries('SPY', 45, 901).rawCandles.map((b) => ({
      ...b,
      isRegularHours: true,
    }));
    const spyWithAfterHours = enrichMarketIntelligence([
      ...baseSpy,
      {
        ...baseSpy[baseSpy.length - 1],
        index: baseSpy.length,
        timestamp: `${baseSpy[baseSpy.length - 1].timestamp.split(' ')[0]} 16:30`,
        isRegularHours: false,
        close: baseSpy[baseSpy.length - 1].close * 0.98,
        low: baseSpy[baseSpy.length - 1].close * 0.979,
        high: baseSpy[baseSpy.length - 1].close * 0.985,
      },
    ]);

    const makePeer = (sym: string, seed: number, dropNextDay: boolean) => {
      const raw = generateRawSeries(sym, 45, seed).rawCandles.map((b, i) => ({
        ...b,
        timestamp: baseSpy[i].timestamp,
        barEpochMs: baseSpy[i].barEpochMs,
        isRegularHours: true,
      }));
      if (dropNextDay) {
        const last = raw[raw.length - 1];
        const nextDay = '12-99';
        raw.push({
          ...last,
          index: raw.length,
          timestamp: `${nextDay} 15:30`,
          barEpochMs: (last.barEpochMs ?? 0) + 86_400_000,
          close: last.close * 0.95,
          open: last.close,
          high: last.close,
          low: last.close * 0.949,
          isRegularHours: true,
        });
        raw.push({
          ...raw[raw.length - 1],
          index: raw.length,
          timestamp: `${nextDay} 15:45`,
          barEpochMs: (raw[raw.length - 1].barEpochMs ?? 0) + 900_000,
          close: raw[raw.length - 1].close * 0.95,
          open: raw[raw.length - 1].close,
          high: raw[raw.length - 1].close,
          low: raw[raw.length - 1].close * 0.949,
          isRegularHours: true,
        });
      }
      return enrichMarketIntelligence(raw);
    };

    const panel: Record<string, Candle[]> = {
      SPY: spyWithAfterHours,
      AAPL: makePeer('AAPL', 11, true),
      MSFT: makePeer('MSFT', 12, true),
      GOOGL: makePeer('GOOGL', 13, true),
      META: makePeer('META', 14, true),
      AMZN: makePeer('AMZN', 15, true),
    };

    const seriesOut = computeCausalQuantSeriesForPanel(panel);
    // 1:1 barPos parity preserved, while after-hours SPY bar and unaligned next-day equity bars are ineligible
    expect(seriesOut.seriesBySymbol.SPY.length).toBe(panel.SPY.length);
    expect(seriesOut.seriesBySymbol.SPY[seriesOut.seriesBySymbol.SPY.length - 1].quantEligible).toBe(false);
    expect(seriesOut.seriesBySymbol.AAPL.length).toBe(panel.AAPL.length);
    expect(seriesOut.seriesBySymbol.AAPL[seriesOut.seriesBySymbol.AAPL.length - 1].quantEligible).toBe(false);

    const summary = computeCrossSectionalQuantSignals(panel, { skipHorizonValidation: true });
    // Benchmark ETF stays strictly neutral
    expect(summary.symbols.SPY.quantScoreDelta).toBe(0);
    expect(summary.symbols.SPY.quantSizeScale).toBe(1);
    // Snapshot snaps back to last SPY-matched RTH bar (never the un-hedged 12-99 drop)
    expect(summary.symbols.AAPL.timestamp.startsWith('12-99')).toBe(false);
    expect(summary.symbols.AAPL.rleMarketBeta).toBeGreaterThan(0);

    // Null-safe outcome bucket matching + consistent Attribution proxy prefix across all 5 buckets
    const buckets = summarizeLiveQuantOutcomes(
      [],
      [
        {
          id: 'partial-rec',
          strategyId: 'neural-perceptron',
          symbol: 'AAPL',
          timestamp: '12-10 14:00',
          candleIndex: 10,
          status: 'RESOLVED',
          entryReason: 'test',
          preCzarBuyProb: 0.6,
          postCzarBuyProb: 0.6,
          metaThreshold: 0.5,
          outcomeLabel: 1,
          virtualNetPnlPct: 0.4,
          rleZ: 1.2, // missing laaScore must NOT falsely match High RLE + Positive LAA
        } as unknown as CzarAttributionRecord,
      ]
    );
    expect(buckets.find((b) => b.id === 'leader-aligned')?.tradeCount).toBe(0);
    for (const b of buckets) {
      expect(b.diagnosticNote.startsWith('Attribution proxy: ')).toBe(true);
    }

    // Non-equity ETFs like IBIT must never enter equity overlays
    expect(resolveSymbolProfile('IBIT').assetClass).toBe('Index ETF');
    const panelWithIbit: Record<string, Candle[]> = {
      ...panel,
      IBIT: makePeer('IBIT', 99, false),
    };
    const ibitSummary = computeCrossSectionalQuantSignals(panelWithIbit, { skipHorizonValidation: true });
    expect(ibitSummary.symbols.IBIT.quantScoreDelta).toBe(0);
    expect(ibitSummary.symbols.IBIT.quantSizeScale).toBe(1);

    // Information Theory asOfTimestamp ignores extended-hours tail bars
    const infoOut = computeInformationTheoryDiagnostics({
      marketBySymbol: panel,
      maxBarsPerSymbol: 100,
    });
    expect(infoOut).not.toBeNull();
    expect(infoOut!.asOfTimestamp.endsWith('16:30')).toBe(false);

    // Live SPY + 4 equities on newer day (12-24) must beat 6 stale equities stuck on older day
    const makeDayPeer = (sym: string, seed: number, targetDay: string) => {
      const raw = generateRawSeries(sym, 45, seed).rawCandles.map((b, i) => ({
        ...b,
        timestamp: baseSpy[i].timestamp,
        barEpochMs: baseSpy[i].barEpochMs,
        isRegularHours: true,
      }));
      if (targetDay === '12-24') {
        const last = raw[raw.length - 1];
        raw.push(
          {
            ...last,
            index: raw.length,
            timestamp: '12-24 12:30',
            barEpochMs: (last.barEpochMs ?? 0) + 86_400_000,
            isRegularHours: true,
          },
          {
            ...last,
            index: raw.length + 1,
            timestamp: '12-24 12:45',
            barEpochMs: (last.barEpochMs ?? 0) + 86_400_000 + 900_000,
            isRegularHours: true,
          }
        );
      }
      return enrichMarketIntelligence(raw);
    };
    const splitLivePanel: Record<string, Candle[]> = {
      SPY: makeDayPeer('SPY', 901, '12-24'),
      AAPL: makeDayPeer('AAPL', 11, '12-24'),
      MSFT: makeDayPeer('MSFT', 12, '12-24'),
      GOOGL: makeDayPeer('GOOGL', 13, '12-24'),
      META: makeDayPeer('META', 14, '12-24'),
      CB: makeDayPeer('CB', 21, 'old'),
      JNJ: makeDayPeer('JNJ', 22, 'old'),
      UNH: makeDayPeer('UNH', 23, 'old'),
      KO: makeDayPeer('KO', 24, 'old'),
      MCD: makeDayPeer('MCD', 25, 'old'),
      PG: makeDayPeer('PG', 26, 'old'),
    };
    const splitLiveSummary = computeCrossSectionalQuantSignals(splitLivePanel, {
      skipHorizonValidation: true,
    });
    expect(splitLiveSummary.asOfTimestamp).toBe('12-24 12:45');
    expect(splitLiveSummary.symbols.SPY.quantScoreDelta).toBe(0);
    expect(splitLiveSummary.symbols.AAPL.timestamp).toBe('12-24 12:45');
  });

  it('parses WFO Shadow Diagnostic CSVs, surfaces gate inversion & feature separation, and replays counterfactual filters cleanly', () => {
    const header = [
      'Scope',
      'Strategy',
      'Symbol',
      'OpenedAt',
      'OpenedIndex',
      'Status',
      'FinalAction',
      'BlockedStage',
      'AdmissionEffect',
      'PreCzarProb',
      'PostCzarProb',
      'CzarScoreDelta',
      'CzarSizeScale',
      'MetaPassProb',
      'NetEvBps',
      'CzarFactor',
      'CzarYield',
      'CzarElasticState',
      'CzarTrendDelta',
      'CzarVolZ',
      'CzarRegimeScale',
      'Regime',
      'AtrNorm',
      'BreadthSupport',
      'VolumeSource',
      'ObsRangeImpactZ',
      'ObsSectorBench',
      'ObsSectorRes4Bps',
      'RLE',
      'RLE_Z',
      'RLE_RankPct',
      'RLE_Persistence',
      'RLE_InfoRatio',
      'LAA',
      'CIS',
      'VTP',
      'PreQuantProb',
      'PostQuantProb',
      'QuantScoreDelta',
      'QuantSizeScale',
      'QuantAdmissionEffect',
      'ExitReason',
      'BarsHeld',
      'VirtualNetPnlPct',
      'OutcomeLabel',
    ].join(',');

    const fixtureCsv = [
      header,
      [
        'OOS',
        'mean-reversion',
        'NVDA',
        '11-17 11:00',
        '10',
        'RESOLVED',
        'BUY',
        'NONE',
        'admitted-by-czar',
        '0.54',
        '0.63',
        '0.09',
        '1.05',
        '0.68',
        '18.5',
        '1.25',
        '0.08',
        'stretched-high',
        '0.12',
        '0.60',
        '1.00',
        'Mean Reverting',
        '0.92',
        '0.68',
        'alpaca',
        '-0.75',
        'XLK',
        '14.2',
        '0.12',
        '-0.45',
        '0.40',
        '0.62',
        '0.85',
        '0.30',
        '0.22',
        '0.20',
        '0.54',
        '0.54',
        '0.00',
        '1.00',
        'pass-unchanged',
        'TP',
        '5',
        '1.20',
        '1',
      ].join(','),
      [
        'OOS',
        'neural-perceptron',
        'TSLA',
        '11-18 10:00',
        '14',
        'RESOLVED',
        'BUY',
        'NONE',
        'pass-unchanged',
        '0.59',
        '0.58',
        '-0.01',
        '0.95',
        '0.61',
        '4.0',
        '-0.20',
        '-0.02',
        'neutral',
        '-0.15',
        '0.10',
        '0.85',
        'High Volatility',
        '1.48',
        '0.24',
        'alpaca',
        '1.45',
        'XLY',
        '-18.5',
        '-0.30',
        '1.60',
        '0.91',
        '0.35',
        '-0.40',
        '-0.40',
        '-0.25',
        '-0.10',
        '0.59',
        '0.59',
        '0.00',
        '1.00',
        'pass-unchanged',
        'SL',
        '1',
        '-1.50',
        '0',
      ].join(','),
      [
        'OOS',
        'mean-reversion',
        'AAPL',
        '11-17 11:30',
        '16',
        'RESOLVED',
        'HOLD',
        'EV_GATE',
        'pass-unchanged',
        '0.56',
        '0.57',
        '0.01',
        '1.00',
        '0.64',
        '-12.0',
        '0.35',
        '0.04',
        'neutral',
        '0.05',
        '0.20',
        '1.00',
        'Consolidation',
        '0.65',
        '0.64',
        'alpaca',
        '-0.62',
        'XLK',
        '9.5',
        '0.05',
        '-0.30',
        '0.44',
        '0.55',
        '0.48',
        '0.22',
        '0.18',
        '0.15',
        '0.52',
        '0.56',
        '0.04',
        '1.08',
        'admitted-by-quant',
        'TP',
        '6',
        '0.80',
        '1',
      ].join(','),
    ].join('\n');

    expect(isWfoShadowCsvText(fixtureCsv)).toBe(true);
    expect(isWfoShadowCsvText('timestamp,open,high,low,close,volume\n2025-01-01,100,101,99,100.5,1000')).toBe(false);

    const parsed = parseWfoShadowCsv(fixtureCsv, 'fixture-shadow.csv');
    expect(parsed.totalRows).toBe(3);
    expect(parsed.resolvedRows).toBe(3);
    const analysis = analyzeWfoShadowDataset(parsed.rows);
    expect(analysis.executedCount).toBe(2);
    expect(analysis.resolvedCount).toBe(3);
    expect(analysis.byBlockedStage.some((s) => s.key === 'EV_GATE' && s.totalCount === 1)).toBe(true);
    expect(analysis.byClockSlot.some((s) => s.key === '10:00' && s.totalCount === 1)).toBe(true);

    const filtered = replayShadowFilters(parsed.rows, {
      ...DEFAULT_SHADOW_REPLAY_FILTERS,
      scopeMode: 'PASSED_META_OR_EV',
      excludeMorningWindow: true,
      maxObsRangeImpactZ: 0.5,
    });
    expect(filtered.matchedCount).toBe(2);
    expect(filtered.winRatePct).toBeCloseTo(100, 3);
    expect(filtered.avgNetPnlPct).toBeCloseTo(1.0, 3);
    expect(filtered.deltaAvgPnlPct).toBeGreaterThan(0);

    const attachedPath = path.resolve(
      process.cwd(),
      'public/assets/aistudio/trading-czar-wfo-shadow-all_d0e06e57.csv'
    );
    if (fs.existsSync(attachedPath)) {
      const attachedText = fs.readFileSync(attachedPath, 'utf8');
      expect(isWfoShadowCsvText(attachedText)).toBe(true);
      const attachedDs = parseWfoShadowCsv(attachedText, 'trading-czar-wfo-shadow-all.csv');
      expect(attachedDs.totalRows).toBe(5276);
      expect(attachedDs.resolvedRows).toBe(5273);
      const attachedAnalysis = analyzeWfoShadowDataset(attachedDs.rows);
      expect(attachedAnalysis.executedCount).toBe(154);
      expect(attachedAnalysis.featureSeparation.length).toBeGreaterThan(5);
      expect(attachedAnalysis.findings.some((f) => f.id === 'ev-gate-inversion')).toBe(true);
      expect(attachedAnalysis.findings.some((f) => f.id === 'adverse-gate-selectivity')).toBe(true);

      const cleanReplay = replayShadowFilters(attachedDs.rows, {
        ...DEFAULT_SHADOW_REPLAY_FILTERS,
        scopeMode: 'PASSED_META_OR_EV',
        excludeMorningWindow: true,
        maxObsRangeImpactZ: 0.0,
      });
      expect(cleanReplay.avgNetPnlPct).not.toBeNull();
      expect(cleanReplay.baselineExecutedAvgPnlPct).not.toBeNull();
      expect(cleanReplay.avgNetPnlPct!).toBeGreaterThan(cleanReplay.baselineExecutedAvgPnlPct!);
    }
  });

  it('scales EV reward and risk horizons symmetrically, enforces O(1) causal obsRangeImpactZ chop guard, de-inflates Open Drive, and separates COOLDOWN_GUARD / RISK_GATEWAY attribution', () => {
    const { rawCandles } = generateRawSeries('NVDA', 90, 9191);
    const enriched = enrichMarketIntelligence(rawCandles);
    const prefixEnriched = enrichMarketIntelligence(rawCandles.slice(0, 60));
    const impactSeries = computeCausalPriceImpactSeries(rawCandles);

    // 1. Causal obsRangeImpactZ is stamped in O(N) on Candle and matches prefix computation strictly
    expect(enriched[59].obsRangeImpactZ).toBe(impactSeries[59].obsRangeImpactZ);
    expect(prefixEnriched[59].obsRangeImpactZ).toBe(enriched[59].obsRangeImpactZ);

    // 2. EV Gate horizon symmetry: afternoon 14:30 bar scales both reward and risk instead of collapsing EV while 15:30 ultra-late bar still fails
    const baseTail = enriched[enriched.length - 1];
    const config = STRATEGIES['neural-perceptron'];
    const guards = computeAtrScaledRiskGuards(baseTail, config);
    const afternoonEv = computeSessionEvAndKelly({
      candle: { ...baseTail, timestamp: '12-09 14:30', isRegularHours: true, er5: 0.72 },
      config,
      guards,
      winProb: 0.56,
      effectiveMaxBars: 14,
      flattenBeforeClose: true,
    });
    const morningEv = computeSessionEvAndKelly({
      candle: { ...baseTail, timestamp: '12-09 10:15', isRegularHours: true, er5: 0.72 },
      config,
      guards,
      winProb: 0.56,
      effectiveMaxBars: 14,
      flattenBeforeClose: true,
    });
    expect(afternoonEv.remainingSessionBars).toBe(4);
    expect(afternoonEv.netEvBps).toBeGreaterThan(0);
    expect(Math.abs(morningEv.netEvBps - afternoonEv.netEvBps)).toBeLessThan(80);

    // 3. O(1) fragile obsRangeImpactZ spike blocks neural-perceptron at LIQUIDITY_CHOP_GUARD without altering mean-reversion
    const highImpactCandle: Candle = {
      ...baseTail,
      timestamp: '12-09 13:30',
      sessionWindow: 'Midday Chop',
      isRegularHours: true,
      regime: 'Trend Up',
      ema9: baseTail.ema21 * 1.03,
      macdHist: baseTail.atr14 * 2.0,
      adx14: 34,
      plusDi14: 32,
      minusDi14: 12,
      rsi14: 58,
      zScore20: 0.65,
      volumeZ: 1.1,
      rvol20: 1.35,
      clv: 0.58,
      er5: 0.68,
      er20: 0.58,
      atrPct20Norm: 0.95,
      vwap: baseTail.close * 0.99,
      vwapDistancePct: 1.0,
      vwapReclaim: false,
      liquiditySweepReclaim: false,
      obsRangeImpactZ: 1.62,
    };
    const highImpactSeries = [...enriched.slice(0, -1), highImpactCandle];
    const momImpactDec = evaluateModel(
      'NVDA',
      highImpactSeries,
      STRATEGIES['neural-perceptron'],
      DEFAULT_WEIGHTS,
      false,
      0,
      undefined,
      { metaWeights: DEFAULT_META_WEIGHTS }
    );
    expect(momImpactDec.action).toBe('HOLD');
    expect(momImpactDec.czarAttribution?.blockedStage).toBe('LIQUIDITY_CHOP_GUARD');
    expect(momImpactDec.rationale).toContain('ImpactZ 1.62');

    const mrImpactDec = evaluateModel(
      'NVDA',
      [
        ...enriched.slice(0, -1),
        {
          ...highImpactCandle,
          regime: 'Mean Reverting',
          zScore20: -1.65,
          rsi14: 29,
          clv: 0.35,
        },
      ],
      STRATEGIES['mean-reversion'],
      DEFAULT_WEIGHTS,
      false,
      0,
      undefined,
      { metaWeights: DEFAULT_META_WEIGHTS }
    );
    expect(mrImpactDec.czarAttribution?.blockedStage).not.toBe('LIQUIDITY_CHOP_GUARD');

    // 4. Open Drive weak/wide bar applies confirmation threshold shift instead of 1.2x inflation
    const openWeakBar: Candle = {
      ...baseTail,
      timestamp: '12-09 10:15',
      sessionWindow: 'Open Drive',
      isRegularHours: true,
      regime: 'High Volatility',
      rvol20: 0.72,
      clv: -0.05,
      atrPct20Norm: 1.25,
    };
    const openWeakDec = evaluateModel(
      'NVDA',
      [...enriched.slice(0, -1), openWeakBar],
      STRATEGIES['neural-perceptron'],
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(openWeakDec.effectiveEntryThreshold).toBeGreaterThan(config.confidenceThreshold);

    // 5. Phase 3 attribution honesty: cooldown-skipped BUY becomes COOLDOWN_GUARD, risk-rejected BUY becomes RISK_GATEWAY
    const buyReadyCandle: Candle = {
      ...baseTail,
      timestamp: '12-09 13:30',
      sessionWindow: 'Midday Chop',
      isRegularHours: true,
      regime: 'Trend Up',
      ema9: baseTail.ema21 * 1.03,
      macdHist: baseTail.atr14 * 2.0,
      adx14: 34,
      plusDi14: 32,
      minusDi14: 12,
      rsi14: 58,
      zScore20: 0.65,
      volumeZ: 1.2,
      rvol20: 1.45,
      clv: 0.62,
      er5: 0.72,
      er20: 0.62,
      atrPct20Norm: 0.95,
      obsRangeImpactZ: -0.25,
      vwap: baseTail.close * 0.99,
      vwapDistancePct: 1.0,
    };
    const buySeries = [...enriched.slice(0, -1), buyReadyCandle];
    const cleanConfig = {
      ...STRATEGIES['neural-perceptron'],
      useMetaLabeling: false,
      useEvKellyGate: false,
      useCzarFactor: false,
      useLiveQuantSignals: false,
    };
    const previewBuy = evaluateModel('NVDA', buySeries, cleanConfig, DEFAULT_WEIGHTS, false, 0);
    expect(previewBuy.action).toBe('BUY');

    const marketMap: Record<SymbolId, Candle[]> = { NVDA: buySeries };
    const cooldownPortfolio = createInitialPortfolio('neural-perceptron', 100000, marketMap);
    cooldownPortfolio.cooldownTriggeredAtTimestampBySymbol = { NVDA: buyReadyCandle.timestamp };
    const afterCooldown = stepAISignals(
      cooldownPortfolio,
      marketMap,
      cleanConfig,
      true,
      DEFAULT_RISK_LIMITS,
      { recordAttributionLog: true }
    );
    expect(afterCooldown.portfolio.trades).toHaveLength(0);
    expect(afterCooldown.portfolio.attributionLog?.[0]?.finalAction).toBe('HOLD');
    expect(afterCooldown.portfolio.attributionLog?.[0]?.blockedStage).toBe('COOLDOWN_GUARD');

    const riskPortfolio = createInitialPortfolio('neural-perceptron', 100000, marketMap);
    const afterRisk = stepAISignals(
      riskPortfolio,
      marketMap,
      cleanConfig,
      true,
      { ...DEFAULT_RISK_LIMITS, maxOrderNotional: 1 },
      { recordAttributionLog: true }
    );
    expect(afterRisk.portfolio.trades).toHaveLength(0);
    expect(afterRisk.portfolio.attributionLog?.[0]?.finalAction).toBe('HOLD');
    expect(afterRisk.portfolio.attributionLog?.[0]?.blockedStage).toBe('RISK_GATEWAY');
  });

  it('aligns post-CF2.1 Quant, Meta, EV, ATR stop floor, earlyInvalidation, and 10:00-10:29 guards with empirical expectancy', () => {
    const raw = generateRawSeries('NVDA', 90, 4242).rawCandles;
    const enriched = hydrateCandleSeries(raw);
    const tail = enriched[enriched.length - 1];
    const prev = enriched[enriched.length - 2];

    // 1. ATR stop floor (0.75x) prevents micro-stop compression while keeping calm 15m stops/targets reachable intraday
    const calmGuards = computeAtrScaledRiskGuards(
      { ...tail, atr14: tail.close * 0.0045 },
      STRATEGIES['neural-perceptron']
    );
    expect(calmGuards.stopLossPct).toBeGreaterThanOrEqual(STRATEGIES['neural-perceptron'].stopLossPct * 0.75 - 1e-9);
    expect(calmGuards.stopLossPct).toBeGreaterThanOrEqual(0.005);
    expect(calmGuards.takeProfitPct).toBeGreaterThanOrEqual(0.009);

    // 2. Meta-Labeler prefers calm compression over expanded-ATR / high-ImpactZ spikes & preserves adaptMetaWeights parity
    const calmBar: Candle = {
      ...tail,
      timestamp: '12-09 13:30',
      sessionWindow: 'Midday Chop',
      regime: 'Trend Up',
      adx14: 28,
      plusDi14: 30,
      minusDi14: 14,
      ema9: tail.ema21 * 1.01,
      zScore20: 0.45,
      vwapDistancePct: 0.35,
      clv: 0.45,
      er5: 0.55,
      er20: 0.5,
      rvol20: 1.1,
      atrPct20Norm: 0.78,
      obsRangeImpactZ: -0.35,
      czarFactor: 1.35,
    };
    const spikeBar: Candle = {
      ...calmBar,
      atrPct20Norm: 1.42,
      obsRangeImpactZ: 1.25,
      er5: 0.28,
    };
    const breadthLead = {
      advancingCount: 14,
      decliningCount: 6,
      aboveEma21Pct: 70,
      avgZScore20: 0.3,
      meanRsi14: 58,
      betaToSpy: 1.05,
      dominantRegime: 'Trend Up' as const,
      breadthSupport: 0.4,
      intradayRelStrengthVsSpy: 0.85,
      residualZScore20: 0.9,
      corrToSpy: 0.75,
    };
    const neMetaWeights = DEFAULT_STRATEGY_META_WEIGHTS['neural-perceptron'];
    const reMetaWeights = DEFAULT_STRATEGY_META_WEIGHTS['regime-ensemble'];

    const calmProb = evaluateMetaProbability(
      neMetaWeights,
      extractMetaFeatures(calmBar, 0.68, breadthLead, 'neural-perceptron')
    );
    const spikeProb = evaluateMetaProbability(
      neMetaWeights,
      extractMetaFeatures(spikeBar, 0.68, breadthLead, 'neural-perceptron')
    );
    expect(calmProb).toBeGreaterThan(spikeProb + 0.15);

    // regime-ensemble in uptrend rewards positive SPY leadership (not inverted -residualZScore20)
    const reLeaderFeat = extractMetaFeatures(calmBar, 0.68, breadthLead, 'regime-ensemble');
    const reLagFeat = extractMetaFeatures(
      calmBar,
      0.68,
      { ...breadthLead, intradayRelStrengthVsSpy: -0.85, residualZScore20: -0.9 },
      'regime-ensemble'
    );
    expect(reLeaderFeat.residualSpread).toBeGreaterThan(reLagFeat.residualSpread);
    expect(
      evaluateMetaProbability(reMetaWeights, reLeaderFeat)
    ).toBeGreaterThan(evaluateMetaProbability(reMetaWeights, reLagFeat));

    // adaptMetaWeights reads obsRangeImpactZ cleanly without NaN or sign inversion
    const adaptedRe = adaptMetaWeights(
      reMetaWeights,
      {
        emaSpread: 0.01,
        rsiCentered: -0.32,
        macdNorm: 0.2,
        zScore20: 0.45,
        volAligned: 0.3,
        adx14: 28,
        atrPct: 0.8,
        atrPct20Norm: 1.4,
        obsRangeImpactZ: 1.2,
        breadthSupport: 0.4,
        intradayRelStrengthVsSpy: 0.85,
        residualZScore20: 0.9,
        corrToSpy: 0.75,
        er5: 0.3,
        er20: 0.4,
        rvol20: 1.1,
        clv: 0.4,
        primaryConfidence: 0.68,
      },
      0,
      0.04,
      -150,
      1,
      'regime-ensemble'
    );
    expect(Number.isFinite(adaptedRe.residualSpread)).toBe(true);
    expect(Number.isFinite(adaptedRe.volatilityPenalty)).toBe(true);

    // 3. Non-trending regime-ensemble routes negative-RLE pullbacks with positive CLV constructively
    const reDipBar: Candle = {
      ...calmBar,
      ema9: calmBar.ema21 * 0.996,
      plusDi14: 18,
      minusDi14: 20,
      adx14: 17,
      atr14: calmBar.close * 0.008,
      regime: 'Mean Reverting',
      clv: 0.42,
      zScore20: -0.9,
    };
    const reDipQuant = evaluateModel(
      'NVDA',
      [...enriched.slice(0, -1), reDipBar],
      { ...STRATEGIES['regime-ensemble'], useMetaLabeling: false, useEvKellyGate: false, useCzarFactor: false, useLiveQuantSignals: true },
      DEFAULT_STRATEGY_WEIGHTS['regime-ensemble'],
      false,
      0,
      undefined,
      {
        quantSignal: {
          symbol: 'NVDA',
          timestamp: reDipBar.timestamp,
          sector: 'Tech',
          rleRaw: -0.012,
          rleZ: -0.95,
          rleRankPct: 22,
          rleCumulativeResBps: -18,
          rlePersistence: 0.45,
          rleInfoRatio: -0.3,
          rleMarketBeta: 1.1,
          rleSectorBeta: 0.9,
          rleSectorSource: 'XLK',
          laaScore: 0.12,
          laaZ: 0.4,
          cisScore: 0.2,
          cisMagnitude: 0.2,
          vtpScore: 0.0,
          vtpCompressionRatio: 0.85,
          isSqueezeRelease: false,
          quantCompositeScore: -0.4,
          quantScoreDelta: -0.1,
          quantSizeScale: 0.92,
          quantConvictionNudge: -0.03,
          sampleBars: 60,
        },
      }
    );
    const quantContrib = reDipQuant.contributions.find((c) => c.label.includes('Live RLE'));
    expect(quantContrib?.contribution ?? 0).toBeLessThanOrEqual(0);
    expect(quantContrib?.contribution ?? 0).toBe(0);

    // 4. Quant overlay damps extreme LAA exhaustion and un-squeezed VTP spikes vs balanced compressed peer
    const spyBars = hydrateCandleSeries(generateRawSeries('SPY', 75, 100).rawCandles);
    const buildPeer = (sym: string, seed: number, lastGain: number, lastRangeMult: number) => {
      const base = generateRawSeries(sym, 75, seed).rawCandles.map((b, i) => ({
        ...b,
        timestamp: spyBars[i].timestamp,
        barEpochMs: spyBars[i].barEpochMs,
        isRegularHours: true,
        open: spyBars[i].open,
        high: spyBars[i].open * 1.0025,
        low: spyBars[i].open * 0.9975,
        close: spyBars[i].open * 1.0005,
        volume: 100000,
      }));
      const n = base.length - 1;
      const lastOpen = base[n].open;
      const lastClose = lastOpen * (1 + lastGain);
      base[n] = {
        ...base[n],
        high: Math.max(lastOpen, lastClose) * (1 + 0.002 * lastRangeMult),
        low: Math.min(lastOpen, lastClose) * (1 - 0.002 * lastRangeMult),
        close: lastClose,
        volume: 180000,
      };
      return hydrateCandleSeries(base);
    };
    const qSummary = computeCrossSectionalQuantSignals(
      {
        SPY: spyBars,
        AAPL: buildPeer('AAPL', 201, 0.0025, 0.8),
        MSFT: buildPeer('MSFT', 202, 0.0005, 1.0),
        GOOGL: buildPeer('GOOGL', 203, -0.0004, 1.0),
        META: buildPeer('META', 204, 0.011, 5.5), // extreme VTP expansion spike
      },
      { skipHorizonValidation: true }
    );
    expect(qSummary.symbols.META.vtpScore).toBeGreaterThan(0.25);
    expect(qSummary.symbols.META.quantScoreDelta).toBeLessThan(qSummary.symbols.AAPL.quantScoreDelta);

    // 4b. Verify P4 soft conviction ceiling peaks at 0.64 and penalizes overextended blow-offs
    expect(computeSoftConvictionRank(0.64)).toBeGreaterThan(computeSoftConvictionRank(0.78));
    expect(computeSoftConvictionRank(0.64)).toBeGreaterThan(computeSoftConvictionRank(0.58));

    // 4c. Verify L8 anti-exhaustion LAA sign in Quant scoring (negative LAA > positive exhaustion LAA)
    const revHighLaa = evaluateModel(
      'NVDA',
      [...enriched.slice(0, -1), reDipBar],
      { ...STRATEGIES['regime-ensemble'], useMetaLabeling: false, useEvKellyGate: false, useCzarFactor: false, useLiveQuantSignals: true },
      DEFAULT_STRATEGY_WEIGHTS['regime-ensemble'],
      false,
      0,
      undefined,
      {
        quantSignal: {
          symbol: 'NVDA',
          timestamp: reDipBar.timestamp,
          sector: 'Tech',
          rleRaw: 0,
          rleZ: 0,
          rleRankPct: 50,
          rleCumulativeResBps: 0,
          rlePersistence: 0.5,
          rleInfoRatio: 0,
          rleMarketBeta: 1.0,
          rleSectorBeta: 1.0,
          rleSectorSource: 'XLK',
          laaScore: 0.25,
          laaZ: 1.0,
          cisScore: 0,
          cisMagnitude: 0,
          vtpScore: 0,
          vtpCompressionRatio: 1.0,
          isSqueezeRelease: false,
          quantCompositeScore: 0,
          quantScoreDelta: 0,
          quantSizeScale: 1.0,
          quantConvictionNudge: 0,
          sampleBars: 60,
        },
      }
    );
    const revLowLaa = evaluateModel(
      'NVDA',
      [...enriched.slice(0, -1), reDipBar],
      { ...STRATEGIES['regime-ensemble'], useMetaLabeling: false, useEvKellyGate: false, useCzarFactor: false, useLiveQuantSignals: true },
      DEFAULT_STRATEGY_WEIGHTS['regime-ensemble'],
      false,
      0,
      undefined,
      {
        quantSignal: {
          symbol: 'NVDA',
          timestamp: reDipBar.timestamp,
          sector: 'Tech',
          rleRaw: 0,
          rleZ: 0,
          rleRankPct: 50,
          rleCumulativeResBps: 0,
          rlePersistence: 0.5,
          rleInfoRatio: 0,
          rleMarketBeta: 1.0,
          rleSectorBeta: 1.0,
          rleSectorSource: 'XLK',
          laaScore: -0.25,
          laaZ: -1.0,
          cisScore: 0,
          cisMagnitude: 0,
          vtpScore: 0,
          vtpCompressionRatio: 1.0,
          isSqueezeRelease: false,
          quantCompositeScore: 0,
          quantScoreDelta: 0,
          quantSizeScale: 1.0,
          quantConvictionNudge: 0,
          sampleBars: 60,
        },
      }
    );
    const highLaaC = revHighLaa.contributions.find((c) => c.label.includes('Live RLE'))?.contribution ?? 0;
    const lowLaaC = revLowLaa.contributions.find((c) => c.label.includes('Live RLE'))?.contribution ?? 0;
    expect(lowLaaC).toBeGreaterThan(highLaaC);

    // 4d. Verify synthetic 15m generator produces realistic intraday volatility (not daily sqrt(26)x)
    const spyCheck = generateRawSeries('SPY', 240, 409).rawCandles;
    const spyRets = spyCheck.slice(1).map((b, i) => (b.close - spyCheck[i].close) / spyCheck[i].close);
    const spySd = Math.sqrt(spyRets.reduce((s, r) => s + r * r, 0) / spyRets.length);
    expect(spySd).toBeLessThan(0.003);

    // 5. 10:00-10:29 open-expansion guard blocks high-ATR / high-ImpactZ chase while sparing calm 10:15 entries
    const bullBar: Candle = {
      ...tail,
      timestamp: '12-09 10:15',
      sessionWindow: 'Open Drive',
      isRegularHours: true,
      regime: 'Trend Up',
      ema9: prev.ema9 * 1.02,
      ema21: tail.ema21,
      macdHist: tail.atr14 * 1.8,
      adx14: 32,
      plusDi14: 32,
      minusDi14: 12,
      rsi14: 59,
      zScore20: 0.65,
      volumeZ: 1.1,
      rvol20: 1.3,
      clv: 0.45,
      er5: 0.68,
      er20: 0.58,
      vwap: tail.close * 0.992,
      vwapDistancePct: 0.8,
    };
    const openChaseBar: Candle = { ...bullBar, atrPct20Norm: 1.28, obsRangeImpactZ: 0.95 };
    const openCalmBar: Candle = { ...bullBar, atrPct20Norm: 0.84, obsRangeImpactZ: -0.2 };
    const noEvNoMeta = {
      ...STRATEGIES['neural-perceptron'],
      useMetaLabeling: true,
      metaThreshold: 0.35,
      useEvKellyGate: false,
      useCzarFactor: false,
      useLiveQuantSignals: false,
    };
    const chaseDec = evaluateModel('NVDA', [...enriched.slice(0, -1), openChaseBar], noEvNoMeta, DEFAULT_WEIGHTS, false, 0);
    const calmDec = evaluateModel('NVDA', [...enriched.slice(0, -1), openCalmBar], noEvNoMeta, DEFAULT_WEIGHTS, false, 0);
    expect(chaseDec.action).toBe('HOLD');
    expect(chaseDec.czarAttribution?.blockedStage).toBe('LIQUIDITY_CHOP_GUARD');
    expect(calmDec.action).toBe('BUY');

    // 6. earlyInvalidation spares routine -0.45% pullbacks when ema9 slope & clv remain intact, yet exits structural breaks
    const intactPullback: Candle = {
      ...tail,
      close: tail.close * 0.99,
      ema9: prev.ema9 * 1.001,
      vwap: tail.close * 1.005,
      clv: 0.05,
      macdHist: prev.macdHist - 0.2,
      czarElasticState: 'neutral',
    };
    const noiseHold = evaluateModel(
      'NVDA',
      [...enriched.slice(0, -1), intactPullback],
      STRATEGIES['neural-perceptron'],
      DEFAULT_WEIGHTS,
      true,
      -0.0045,
      undefined,
      { barsHeld: 3 }
    );
    expect(noiseHold.action).toBe('HOLD');

    const structuralBreak: Candle = {
      ...tail,
      close: prev.ema9 * 0.98,
      ema9: prev.ema9 * 0.994,
      ema21: prev.ema21,
      vwap: prev.ema9 * 1.005,
      clv: -0.55,
      atr14: tail.close * 0.011,
      macdHist: prev.macdHist - 0.5,
      czarElasticState: 'elastic-dip',
    };
    const breakExit = evaluateModel(
      'NVDA',
      [...enriched.slice(0, -1), structuralBreak],
      STRATEGIES['neural-perceptron'],
      DEFAULT_WEIGHTS,
      true,
      -0.012,
      undefined,
      { barsHeld: 3 }
    );
    expect(breakExit.action).toBe('SELL');

    // 7. EV horizon remains symmetric in afternoon bars and caps rawModelProb at 0.72
    const afternoonEv = computeSessionEvAndKelly({
      candle: { ...calmBar, timestamp: '12-09 14:30', sessionWindow: 'Power Hour', er5: 0.65 },
      config: STRATEGIES['neural-perceptron'],
      guards: calmGuards,
      winProb: 0.9,
      effectiveMaxBars: 16,
      flattenBeforeClose: true,
      assumedEquity: 100000,
    });
    expect(afternoonEv.netEvBps).toBeGreaterThan(afternoonEv.evFloorBps);
    expect(afternoonEv.remainingSessionBars).toBe(4);
  });

  it('SQLite WAL persistence round-trips live state, normalized trades/attribution, OMS orders, and migrates legacy JSON safely', () => {
    const tmpDir = path.resolve(process.cwd(), 'knowledge', `.test-sqlite-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    const legacyWorkspacePath = path.join(tmpDir, 'workspace.json');
    const legacyRegistryPath = path.join(tmpDir, 'registry.json');
    const dbPath = path.join(tmpDir, 'trading-czar.db');

    try {
      const { rawCandles } = generateRawSeries('NVDA', 45, 777);
      const { rawCandles: spyCandles } = generateRawSeries('SPY', 45, 778);
      const market: Record<SymbolId, Candle[]> = {
        NVDA: enrichMarketIntelligence(rawCandles),
        SPY: enrichMarketIntelligence(spyCandles),
      };
      const pf = createInitialPortfolio('neural-perceptron', 100000, market);
      const stepped = stepAISignals(pf, market, STRATEGIES['neural-perceptron'], true, DEFAULT_RISK_LIMITS);
      const dummyTrade: TradeFill = {
        id: 'tr-mig-1',
        clientOrderId: 'czar-test-nvda-1',
        strategyId: 'neural-perceptron',
        timestamp: market.NVDA[market.NVDA.length - 1].timestamp,
        candleIndex: market.NVDA[market.NVDA.length - 1].index,
        symbol: 'NVDA',
        side: 'BUY',
        origin: 'AI',
        quantity: 10,
        price: market.NVDA[market.NVDA.length - 1].close,
        fee: 0.1,
        impactBps: 0.5,
        realizedPnl: null,
        confidence: 0.7,
        reason: 'Migration roundtrip test fill',
      };
      stepped.portfolio.trades = [dummyTrade];

      const legacyState = createEmptyLiveState();
      legacyState.initialized = true;
      legacyState.candlesBySymbol = {
        NVDA: market.NVDA.map(stripCandleToRaw) as unknown as Candle[],
        SPY: market.SPY.map(stripCandleToRaw) as unknown as Candle[],
      };
      legacyState.sleeves = {
        'neural-perceptron': stepped.portfolio,
        'mean-reversion': createInitialPortfolio('mean-reversion', 100000, market),
        'regime-ensemble': createInitialPortfolio('regime-ensemble', 100000, market),
      };
      // Attempt tampering riskLimits to verify fail-closed hydration lock
      legacyState.riskLimits = {
        ...DEFAULT_RISK_LIMITS,
        executionMode: 'LIVE_UNSAFE' as unknown as 'PAPER_ONLY',
        allowShortSelling: true as unknown as false,
        allowMargin: true as unknown as false,
      };
      fs.writeFileSync(legacyWorkspacePath, JSON.stringify(legacyState), 'utf8');
      fs.writeFileSync(
        legacyRegistryPath,
        JSON.stringify([
          {
            id: 'exp-mig-1',
            createdAt: '2026-12-15T00:00:00.000Z',
            strategyId: 'neural-perceptron',
            symbol: 'NVDA',
            title: 'Migrated Experiment',
            verdict: 'Promising',
          },
        ]),
        'utf8'
      );

      const persistence = createSqlitePersistence({
        dbPath,
        legacyWorkspacePath,
        legacyRegistryPath,
      });

      const hydrated = persistence.readLiveState();
      expect(hydrated.initialized).toBe(true);
      expect(hydrated.riskLimits.executionMode).toBe('PAPER_ONLY');
      expect(hydrated.riskLimits.allowShortSelling).toBe(false);
      expect(hydrated.riskLimits.allowMargin).toBe(false);
      expect(hydrated.candlesBySymbol?.NVDA).toHaveLength(45);
      expect(hydrated.sleeves?.['neural-perceptron'].trades).toHaveLength(1);
      expect(hydrated.sleeves?.['neural-perceptron'].trades[0].clientOrderId).toBe('czar-test-nvda-1');

      const exps = persistence.listExperiments();
      expect(exps).toHaveLength(1);
      expect(exps[0].id).toBe('exp-mig-1');

      const patched = persistence.patchExperiment('exp-mig-1', { verdict: 'Validated' });
      expect(patched?.verdict).toBe('Validated');

      persistence.upsertOmsOrder({
        clientOrderId: 'czar-oms-test-1',
        alpacaOrderId: 'alp-123',
        strategyId: 'neural-perceptron',
        symbol: 'NVDA',
        side: 'buy',
        orderType: 'market',
        qty: 10,
        status: 'filled',
        filledQty: 10,
        filledAvgPrice: 140.5,
        createdAt: '2026-12-15T10:00:00.000Z',
        updatedAt: '2026-12-15T10:00:01.000Z',
      });
      const fetchedOrder = persistence.getOmsOrder('czar-oms-test-1');
      expect(fetchedOrder?.filledQty).toBe(10);
      expect(fetchedOrder?.filledAvgPrice).toBeCloseTo(140.5, 4);

      persistence.close();

      // Path confinement check
      expect(() =>
        createSqlitePersistence({ dbPath: '/tmp/outside-knowledge.db' })
      ).toThrow(/escapes knowledge directory/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Alpaca two-way OMS reconciles position diffs, computes protective stop ticks, and fails closed on non-paper URLs', async () => {
    const { rawCandles } = generateRawSeries('NVDA', 40, 888);
    const market: Record<SymbolId, Candle[]> = {
      NVDA: enrichMarketIntelligence(rawCandles),
    };
    const nePf = createInitialPortfolio('neural-perceptron', 100000, market);
    const rePf = createInitialPortfolio('regime-ensemble', 100000, market);
    const mrPf = createInitialPortfolio('mean-reversion', 100000, market);
    nePf.positions.NVDA.quantity = 12;
    nePf.positions.NVDA.avgEntryPrice = 140.0;
    rePf.positions.NVDA.quantity = 8;
    rePf.positions.NVDA.avgEntryPrice = 142.0;

    const targets = aggregateDeskTargetPositions(
      {
        'neural-perceptron': nePf,
        'regime-ensemble': rePf,
        'mean-reversion': mrPf,
      },
      market,
      {
        'neural-perceptron': STRATEGIES['neural-perceptron'],
        'regime-ensemble': STRATEGIES['regime-ensemble'],
        'mean-reversion': STRATEGIES['mean-reversion'],
      }
    );
    expect(targets.NVDA.deskQty).toBe(20);
    expect(targets.NVDA.protectiveStopPrice).not.toBeNull();
    expect(targets.NVDA.protectiveStopPrice!).toBeLessThan(141);

    const matchedSnap = reconcileBrokerHoldings({
      deskTargets: targets,
      brokerConnected: true,
      paperOnlyLocked: true,
      brokerAccount: { equity: '300000', cash: '297184', buying_power: '297184' },
      brokerPositions: [{ symbol: 'NVDA', qty: '20', side: 'long' }],
      openBrokerOrders: [
        {
          id: 'stop-1',
          symbol: 'NVDA',
          side: 'sell',
          type: 'stop',
          qty: '20',
          stop_price: String(targets.NVDA.protectiveStopPrice),
        },
      ],
    });
    expect(matchedSnap.discrepancyCount).toBe(0);
    expect(matchedSnap.openStopCount).toBe(1);
    expect(matchedSnap.positionDiffs[0].status).toBe('MATCHED');

    const mismatchSnap = reconcileBrokerHoldings({
      deskTargets: targets,
      brokerConnected: true,
      paperOnlyLocked: true,
      brokerPositions: [
        { symbol: 'NVDA', qty: '15', side: 'long' },
        { symbol: 'TSLA', qty: '5', side: 'long' },
      ],
    });
    expect(mismatchSnap.discrepancyCount).toBe(2);
    expect(mismatchSnap.positionDiffs.find((d) => d.symbol === 'NVDA')?.status).toBe('QTY_MISMATCH');
    expect(mismatchSnap.positionDiffs.find((d) => d.symbol === 'TSLA')?.status).toBe('BROKER_ONLY');

    const memDb = createSqlitePersistence({ dbPath: ':memory:' });
    try {
      await expect(
        submitAlpacaPaperOrder({
          cfg: {
            configured: true,
            isPaperUrl: false,
            apiKey: 'dummy',
            apiSecret: 'dummy',
            baseUrl: 'https://api.alpaca.markets',
            feed: 'iex',
          },
          persistence: memDb,
          symbol: 'NVDA',
          side: 'buy',
          qty: 5,
        })
      ).rejects.toThrow(/non-paper/i);
    } finally {
      memDb.close();
    }
  });

  it('Unified Meta-Labeler overlayAlignment integrates CF2.1, Quant, and Impact cleanly with bounded Ridge L2 calibration', () => {
    const cleanScore = computeOverlayAlignmentFromPrimitives(
      {
        czarFactor: -0.65,
        czarTrend: 0.55,
        czarYield: 0.04,
        obsRangeImpactZ: -0.25,
        clv: 0.35,
        rleZ: 0.65,
        rlePersistence: 0.72,
        laaScore: 0.08,
        vtpScore: 0.02,
      },
      'neural-perceptron'
    );
    const stressedScore = computeOverlayAlignmentFromPrimitives(
      {
        czarFactor: -0.35,
        czarPriceZ: -0.45,
        czarYield: 0.25,
        obsRangeImpactZ: 1.9,
        rleZ: -0.8,
        rlePersistence: 0.35,
        laaScore: -0.15,
        vtpScore: 0.45,
      },
      'neural-perceptron'
    );
    expect(cleanScore).toBeGreaterThan(stressedScore);

    const { rawCandles } = generateRawSeries('NVDA', 50, 505);
    const { rawCandles: spyRaw } = generateRawSeries('SPY', 50, 506);
    const enriched = enrichMarketIntelligence(rawCandles);
    const spyEnriched = enrichMarketIntelligence(spyRaw);
    const tail = enriched[enriched.length - 1];
    const quantPanel = computeCrossSectionalQuantSignals(
      { NVDA: enriched, SPY: spyEnriched },
      { skipHorizonValidation: true }
    );
    const metaFeats = extractMetaFeatures(
      tail,
      0.66,
      computeMarketBreadth({ NVDA: enriched, SPY: spyEnriched }, 'NVDA'),
      'neural-perceptron',
      {
        quantSignal: quantPanel.symbols.NVDA,
      }
    );
    expect(typeof metaFeats.overlayAlignment).toBe('number');
    expect(Number.isFinite(metaFeats.overlayAlignment!)).toBe(true);

    const prior = DEFAULT_STRATEGY_META_WEIGHTS['neural-perceptron'];
    const baseProb = evaluateMetaProbability(prior, metaFeats);
    expect(baseProb).toBeGreaterThan(0);
    expect(baseProb).toBeLessThan(1);

    // Ridge logistic calibration converges cleanly on winning vs losing OOS feature vectors without exploding weights
    const winFeatures = {
      primaryConviction: 0.45,
      trendRegimeFit: 0.72,
      vwapFairness: 0.42,
      breadthAlignment: 0.65,
      residualSpread: 0.35,
      volatilityPenalty: 0.12,
      overlayAlignment: 0.38,
    };
    const lossFeatures = {
      primaryConviction: 0.08,
      trendRegimeFit: -0.55,
      vwapFairness: -0.45,
      breadthAlignment: -0.4,
      residualSpread: -0.5,
      volatilityPenalty: 1.45,
      overlayAlignment: -0.95,
    };
    const fitted = fitRegularizedMetaWeights(
      [
        { features: winFeatures, label: 1 },
        { features: winFeatures, label: 1 },
        { features: lossFeatures, label: 0 },
        { features: lossFeatures, label: 0 },
      ],
      prior,
      0.08,
      30,
      0.05
    );
    expect(fitted.overlayAlignment ?? 0).toBeGreaterThanOrEqual(prior.overlayAlignment ?? 0);
    for (const val of Object.values(fitted)) {
      expect(Number.isFinite(val as number)).toBe(true);
      expect(Math.abs(val as number)).toBeLessThanOrEqual(2.5);
    }
  });

  it('SQLite persistence cleans orphaned WAL sidecars, checkpoints into main DB, mirrors JSON, and auto-recovers if .db is lost', () => {
    const tmpDir = fs.mkdtempSync(path.join(process.cwd(), 'knowledge', '.tmp-persist-recover-'));
    const dbPath = path.join(tmpDir, 'desk.db');
    const workspacePath = path.join(tmpDir, 'workspace.json');
    const registryPath = path.join(tmpDir, 'registry.json');

    try {
      // Simulate an orphaned -wal sidecar with missing main .db file + valid workspace.json backup
      const { rawCandles } = generateRawSeries('NVDA', 40, 202);
      const { rawCandles: spyRaw } = generateRawSeries('SPY', 40, 203);
      const market: Record<SymbolId, Candle[]> = {
        NVDA: enrichMarketIntelligence(rawCandles),
        SPY: enrichMarketIntelligence(spyRaw),
      };
      const nePf = createInitialPortfolio('neural-perceptron', 100000, market);
      const mrPf = createInitialPortfolio('mean-reversion', 100000, market);
      const rePf = createInitialPortfolio('regime-ensemble', 100000, market);
      nePf.trades.push({
        id: 'tr-recover-1',
        clientOrderId: 'ord-recover-1',
        strategyId: 'neural-perceptron',
        timestamp: '12-16 11:00',
        candleIndex: 39,
        symbol: 'NVDA',
        side: 'BUY',
        origin: 'AI',
        quantity: 10,
        price: 135,
        fee: 0,
        impactBps: 4.2,
        confidence: 0.68,
        realizedPnl: null,
        reason: 'Recovery test trade',
      });

      const store1 = createSqlitePersistence({
        dbPath,
        legacyWorkspacePath: workspacePath,
        legacyRegistryPath: registryPath,
      });
      store1.writeLiveState({
        initialized: true,
        active: true,
        autoExecuteAI: true,
        activeSymbols: ['SPY', 'NVDA'],
        researchSymbols: ['SPY', 'NVDA'],
        lastPollAtIso: '2026-12-16T16:00:00.000Z',
        lastNewBarTimestamp: '12-16 11:00',
        lastFlattenDateEt: null,
        serverTimeEt: '12-16 11:00',
        heartbeatAlert: null,
        volumeFeedMode: 'alpaca-iex',
        strategyConfigs: { ...STRATEGIES },
        riskLimits: { ...DEFAULT_RISK_LIMITS },
        candlesBySymbol: market,
        sleeves: {
          'neural-perceptron': nePf,
          'mean-reversion': mrPf,
          'regime-ensemble': rePf,
        },
        decisionsByStrategy: null,
        metaAllocator: null,
      });
      store1.close();

      // Verify WAL checkpoint truncated sidecar and JSON mirror exists
      expect(fs.existsSync(workspacePath)).toBe(true);
      expect(fs.existsSync(dbPath)).toBe(true);
      const walSizeAfterClose = fs.existsSync(`${dbPath}-wal`)
        ? fs.statSync(`${dbPath}-wal`).size
        : 0;
      expect(walSizeAfterClose).toBe(0);

      // Simulate container snapshot dropping .db while leaving an orphaned corrupt -wal + workspace.json
      fs.unlinkSync(dbPath);
      fs.writeFileSync(`${dbPath}-wal`, Buffer.from('corrupt-orphaned-wal-bytes'));

      const store2 = createSqlitePersistence({
        dbPath,
        legacyWorkspacePath: workspacePath,
        legacyRegistryPath: registryPath,
      });
      const recovered = store2.readLiveState();
      store2.close();

      expect(recovered.initialized).toBe(true);
      expect(recovered.sleeves?.['neural-perceptron'].trades.length).toBe(1);
      expect(recovered.sleeves?.['neural-perceptron'].trades[0].id).toBe('tr-recover-1');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Shadow CSV analyzer computes sleeve-conditioned gate attribution and sequential decision-stage replay', () => {
    const csvHeader = [
      'Scope',
      'Strategy',
      'Symbol',
      'OpenedAt',
      'OpenedIndex',
      'Status',
      'FinalAction',
      'BlockedStage',
      'AdmissionEffect',
      'PreCzarProb',
      'PostCzarProb',
      'MetaPassProb',
      'NetEvBps',
      'Regime',
      'ExitReason',
      'BarsHeld',
      'VirtualNetPnlPct',
      'OutcomeLabel',
    ].join(',');

    const makeRow = (
      strategy: string,
      symbol: string,
      blockedStage: string,
      exitReason: string,
      pnl: number,
      outcome: number
    ) =>
      [
        'ALL',
        strategy,
        symbol,
        '11-18 11:30',
        12,
        'RESOLVED',
        blockedStage === 'NONE' ? 'BUY' : 'HOLD',
        blockedStage,
        'pass-unchanged',
        0.6,
        0.62,
        0.58,
        24,
        'High Volatility',
        exitReason,
        4,
        pnl,
        outcome,
      ].join(',');

    const sampleRows = [
      // Momentum: executed loses (1W/3L = 25%), rejected wins (3W/1L = 75%)
      makeRow('neural-perceptron', 'NVDA', 'NONE', 'SL', -1.2, 0),
      makeRow('neural-perceptron', 'AMD', 'NONE', 'SL', -1.1, 0),
      makeRow('neural-perceptron', 'META', 'NONE', 'SL', -0.9, 0),
      makeRow('neural-perceptron', 'AAPL', 'NONE', 'TP', 2.0, 1),
      makeRow('neural-perceptron', 'TSLA', 'LIQUIDITY_CHOP_GUARD', 'TP', 2.3, 1),
      makeRow('neural-perceptron', 'MSFT', 'LIQUIDITY_CHOP_GUARD', 'TP', 1.8, 1),
      makeRow('neural-perceptron', 'GOOGL', 'CONFIDENCE_GATE', 'TP', 1.5, 1),
      makeRow('neural-perceptron', 'NFLX', 'META_LABELER', 'SL', -0.8, 0),
      // Mean-reversion: executed wins (2W/1L = 66.7%), rejected loses (1W/3L = 25%)
      makeRow('mean-reversion', 'SPY', 'NONE', 'TP', 1.4, 1),
      makeRow('mean-reversion', 'QQQ', 'NONE', 'TP', 1.1, 1),
      makeRow('mean-reversion', 'IWM', 'NONE', 'SL', -0.9, 0),
      makeRow('mean-reversion', 'JPM', 'META_LABELER', 'SL', -1.2, 0),
      makeRow('mean-reversion', 'XOM', 'META_LABELER', 'SL', -1.0, 0),
      makeRow('mean-reversion', 'CVX', 'META_LABELER', 'SL', -0.7, 0),
      makeRow('mean-reversion', 'HD', 'EV_GATE', 'TP', 0.9, 1),
    ];

    const parsed = parseWfoShadowCsv([csvHeader, ...sampleRows].join('\n'), 'sample-nov18.csv');
    const analysis = analyzeWfoShadowDataset(parsed.rows);

    const mom = analysis.byStrategyAndStage.find((s) => s.strategy === 'neural-perceptron');
    const mr = analysis.byStrategyAndStage.find((s) => s.strategy === 'mean-reversion');
    expect(mom?.executed.winRatePct).toBeCloseTo(25.0, 1);
    expect(mom?.rejected.winRatePct).toBeCloseTo(75.0, 1);
    expect(mom?.selectivityDeltaWrPct).toBeCloseTo(-50.0, 1);
    expect(mr?.executed.winRatePct).toBeCloseTo(66.7, 1);
    expect(mr?.rejected.winRatePct).toBeCloseTo(25.0, 1);
    expect(mr?.selectivityDeltaWrPct).toBeCloseTo(41.7, 1);

    const momReplay = analysis.decisionStageReplayByStrategy.find(
      (r) => r.strategy === 'neural-perceptron'
    );
    expect(momReplay).toBeDefined();
    expect(momReplay!.steps[0].remainingCount).toBe(8);
    const finalStep = momReplay!.steps[momReplay!.steps.length - 1];
    expect(finalStep.remainingCount).toBe(4);
    expect(finalStep.winRatePct).toBeCloseTo(25.0, 1);

    expect(
      analysis.findings.some((f) => f.id === 'sleeve-conditioned-gate-divergence')
    ).toBe(true);
  });

  it('Enforces causal Meta-Allocator MTM parity, signed Perceptron gradients, bounded EV shrinkage, volume-backed LAA, single-power 1/ATR sizing, and calibrated calm-vs-toxic entry probabilities', () => {
    // 1. Prior-marked Meta-Allocator MTM capture: appreciating open position returns positive MTM to allocator & promotes winner weight
    const baseMarket = {} as Record<SymbolId, Candle[]>;
    for (const p of SYMBOL_LIST) {
      baseMarket[p.id] = enrichMarketIntelligence(generateRawSeries(p.id, 65, 601).rawCandles);
    }
    const baseSleeves = {
      'neural-perceptron': createInitialPortfolio('neural-perceptron', 100000, baseMarket),
      'mean-reversion': createInitialPortfolio('mean-reversion', 100000, baseMarket),
      'regime-ensemble': createInitialPortfolio('regime-ensemble', 100000, baseMarket),
    };
    const boughtPortfolio = executeOrder(
      baseSleeves['neural-perceptron'],
      'NVDA',
      'BUY',
      baseMarket.NVDA,
      baseMarket,
      STRATEGIES['neural-perceptron'],
      'AI',
      0.7,
      'test fill',
      DEFAULT_RISK_LIMITS
    );
    expect(boughtPortfolio.positions.NVDA.quantity).toBeGreaterThan(0);
    const heldSleeves = { ...baseSleeves, 'neural-perceptron': boughtPortfolio };
    const prevAlloc = createInitialMetaAllocator(100000, baseMarket, heldSleeves, 'NVDA');

    // Step forward one bar with a +3% rally on NVDA while keeping entries disabled so MTM gain is isolated
    const nextMarket = {} as Record<SymbolId, Candle[]>;
    for (const p of SYMBOL_LIST) {
      const last = baseMarket[p.id][baseMarket[p.id].length - 1];
      const nextClose = p.id === 'NVDA' ? last.close * 1.03 : last.close;
      nextMarket[p.id] = [
        ...baseMarket[p.id],
        {
          ...last,
          index: last.index + 1,
          timestamp: '12-09 11:30',
          isRegularHours: true,
          open: nextClose * 0.999,
          high: nextClose * 1.002,
          low: nextClose * 0.997,
          close: nextClose,
          volume: last.volume,
        },
      ];
    }
    expect(computePriorMarkedEquity(heldSleeves['neural-perceptron'], nextMarket)).toBeLessThan(
      computeTotalEquity(heldSleeves['neural-perceptron'], nextMarket)
    );
    const steppedAlloc = stepDeskSleeves(heldSleeves, nextMarket, STRATEGIES, true, DEFAULT_RISK_LIMITS, {
      entriesEnabled: false,
      activeSymbol: 'NVDA',
      metaAllocator: prevAlloc,
    });
    expect(steppedAlloc.metaAllocator!.equity).toBeGreaterThan(prevAlloc.equity);
    expect(steppedAlloc.metaAllocator!.updates).toBe(1);
    expect(steppedAlloc.metaAllocator!.currentWeights['neural-perceptron']).toBeGreaterThan(
      prevAlloc.currentWeights['neural-perceptron']
    );

    // 2. Per-strategy online perceptron gradient signs & notional scaling parity
    const momSnap: EntryFeatureSnapshot = {
      emaSpread: 0.8,
      rsiCentered: -0.6, // RSI=65 (strong momentum: evaluateModel uses -rsiCentered)
      macdNorm: 0.7,
      zScore20: 0.5,
      volAligned: 0.4,
      vwapDistPct: 0.5,
      adx14: 28,
      isBearishTrend: false,
      atrPct: 0.7,
    };
    const wMomWin = adaptPerceptronWeights(DEFAULT_WEIGHTS, momSnap, 400, 0.1, 1, 'neural-perceptron', 20000);
    const wMomLoss = adaptPerceptronWeights(DEFAULT_WEIGHTS, momSnap, -400, 0.1, 1, 'neural-perceptron', 20000);
    expect(wMomWin.rsi).toBeGreaterThan(DEFAULT_WEIGHTS.rsi);
    expect(wMomLoss.rsi).toBeLessThan(DEFAULT_WEIGHTS.rsi);

    const mrWeights = getDefaultWeightsForStrategy('mean-reversion');
    const mrSnap: EntryFeatureSnapshot = { ...momSnap, emaSpread: -0.3, rsiCentered: 0.7, zScore20: -1.4 };
    const wMrWin = adaptPerceptronWeights(mrWeights, mrSnap, 400, 0.1, 1, 'mean-reversion', 20000);
    const wMrLoss = adaptPerceptronWeights(mrWeights, mrSnap, -400, 0.1, 1, 'mean-reversion', 20000);
    expect(wMrWin.zScore).toBeGreaterThan(mrWeights.zScore);
    expect(wMrLoss.zScore).toBeLessThan(mrWeights.zScore);

    const wScaledSmall = adaptPerceptronWeights(DEFAULT_WEIGHTS, momSnap, 200, 0.1, 1, 'neural-perceptron', 10000);
    const wScaledBig = adaptPerceptronWeights(DEFAULT_WEIGHTS, momSnap, 800, 0.1, 1, 'neural-perceptron', 40000);
    expect(wScaledSmall.emaCross).toBeCloseTo(wScaledBig.emaCross, 6);

    // 3. EV Gate resists morning cold-streak calibration death spiral on healthy 14:30 setups
    const midBar = baseMarket.MSFT[baseMarket.MSFT.length - 1];
    const healthyPmBar: Candle = {
      ...midBar,
      timestamp: '12-09 14:30',
      isRegularHours: true,
      sessionWindow: 'Power Hour',
      atr14: midBar.close * 0.008,
      atrPct20Norm: 0.88,
      er5: 0.58,
      er20: 0.45,
      obsRangeImpactZ: -0.2,
      volume: 450000,
    };
    const guardsPm = computeAtrScaledRiskGuards(healthyPmBar, STRATEGIES['regime-ensemble']);
    const coldCalEv = computeSessionEvAndKelly({
      candle: healthyPmBar,
      config: STRATEGIES['regime-ensemble'],
      guards: guardsPm,
      winProb: 0.62,
      effectiveMaxBars: 12,
      flattenBeforeClose: true,
      assumedEquity: 100000,
      smoothedVolume: 400000,
      calibration: { winRate: 0.25, avgWinPct: 0.011, avgLossPct: 0.009, sampleCount: 6 },
    });
    expect(coldCalEv.netEvBps).toBeGreaterThan(coldCalEv.evFloorBps);

    // 4. LAA rewards volume-backed accumulation higher than thin-tape fragile up-spikes
    const spyRef = enrichMarketIntelligence(generateRawSeries('SPY', 75, 707).rawCandles);
    const buildFlowPeer = (_sym: string, mode: 'accum' | 'thin-spike' | 'neutral') => {
      let px = 100;
      return enrichMarketIntelligence(
        spyRef.map((b, idx) => {
          const isRecent = idx >= spyRef.length - 4;
          const ret = isRecent && mode !== 'neutral' ? 0.0025 : ((idx % 3) - 1) * 0.0005;
          const next = Math.max(10, px * (1 + ret));
          const raw: RawCandle = {
            index: idx,
            timestamp: b.timestamp,
            barEpochMs: b.barEpochMs,
            isRegularHours: true,
            open: px,
            high: mode === 'accum' && isRecent ? next * 1.0005 : next * 1.006,
            low: mode === 'accum' && isRecent ? px * 0.994 : px * 0.999,
            close: next,
            volume:
              mode === 'accum' && isRecent ? 260000 : mode === 'thin-spike' && isRecent ? 25000 : 100000,
            volumeSource: 'sim',
          };
          px = next;
          return raw;
        })
      );
    };
    const laaPanel = computeCrossSectionalQuantSignals(
      {
        SPY: spyRef,
        AAPL: buildFlowPeer('AAPL', 'accum'),
        MSFT: buildFlowPeer('MSFT', 'thin-spike'),
        NVDA: buildFlowPeer('NVDA', 'neutral'),
        GOOGL: buildFlowPeer('GOOGL', 'neutral'),
      },
      { skipHorizonValidation: true }
    );
    expect(laaPanel.symbols.AAPL.laaScore).toBeGreaterThan(laaPanel.symbols.MSFT.laaScore);

    // 5. Calm compression outscores toxic high-ATR/impact spike & executeOrder avoids 1/ATR^2 sizing collapse
    const tailCand = baseMarket.AAPL[baseMarket.AAPL.length - 1];
    const baseBull = {
      ...tailCand,
      timestamp: '12-09 13:30',
      isRegularHours: true,
      sessionWindow: 'Midday Chop' as const,
      ema9: tailCand.ema21 * 1.012,
      macdHist: tailCand.atr14 * 0.9,
      rsi14: 61,
      zScore20: 0.7,
      adx14: 30,
      clv: 0.55,
      rvol20: 1.15,
      er5: 0.65,
      er20: 0.55,
    };
    const calmEval = evaluateModel(
      'AAPL',
      [...baseMarket.AAPL.slice(0, -1), { ...baseBull, atrPct20Norm: 0.84, obsRangeImpactZ: -0.35 }],
      STRATEGIES['neural-perceptron'],
      DEFAULT_WEIGHTS,
      false,
      0
    );
    const toxicEval = evaluateModel(
      'AAPL',
      [...baseMarket.AAPL.slice(0, -1), { ...baseBull, atrPct20Norm: 1.48, obsRangeImpactZ: 1.25 }],
      STRATEGIES['neural-perceptron'],
      DEFAULT_WEIGHTS,
      false,
      0
    );
    expect(calmEval.buyProb ?? 0).toBeGreaterThan(toxicEval.buyProb ?? 0);

    const sizingConfig = { ...STRATEGIES['regime-ensemble'], maxPositionPct: 0.45 };
    const sizingLimits = { ...DEFAULT_RISK_LIMITS, maxPositionPct: 0.45, maxBarVolumePct: 0.5 };
    const lowVolCandles = [
      ...baseMarket.AAPL.slice(0, -1),
      { ...baseBull, atr14: baseBull.close * 0.006, atrPct20Norm: 0.9, volume: 2_000_000 },
    ];
    const highVolCandles = [
      ...baseMarket.AAPL.slice(0, -1),
      { ...baseBull, atr14: baseBull.close * 0.012, atrPct20Norm: 1.05, volume: 2_000_000 },
    ];
    const lowVolPf = executeOrder(
      createInitialPortfolio('neural-perceptron', 100000, baseMarket),
      'AAPL',
      'BUY',
      lowVolCandles,
      { ...baseMarket, AAPL: lowVolCandles },
      sizingConfig,
      'AI',
      0.66,
      'low vol test',
      sizingLimits
    );
    const highVolPf = executeOrder(
      createInitialPortfolio('neural-perceptron', 100000, baseMarket),
      'AAPL',
      'BUY',
      highVolCandles,
      { ...baseMarket, AAPL: highVolCandles },
      sizingConfig,
      'AI',
      0.66,
      'high vol test',
      sizingLimits
    );
    const lowNotional = lowVolPf.positions.AAPL.quantity * baseBull.close;
    const highNotional = highVolPf.positions.AAPL.quantity * baseBull.close;
    // Single-power 1/stopLossPct risk parity yields ~1.53x ratio with 0.75x floor (NOT squared 1/ATR^2 collapse)
    expect(lowNotional / Math.max(1, highNotional)).toBeGreaterThan(1.18);
    expect(lowNotional / Math.max(1, highNotional)).toBeLessThan(1.65);
  });

  it('Preserves entry bar timestamps on in-progress bar transitions so intrabar exits record BarsHeld = 1 instead of 140', () => {
    const baseMarket = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      baseMarket[profile.id] = enrichMarketIntelligence(generateRawSeries(profile.id, 140, 9101).rawCandles);
    }
    baseMarket.ORCL = enrichMarketIntelligence(generateRawSeries('ORCL', 140, 9101).rawCandles);
    const orclSeries = baseMarket.ORCL;
    const entryBar = {
      ...orclSeries[orclSeries.length - 1],
      timestamp: '12-17 10:00',
      isRegularHours: true,
      close: 120,
    };
    const completedMarket = {
      ...baseMarket,
      ORCL: [...orclSeries.slice(0, -1), entryBar],
    };

    let pf = createInitialPortfolio('neural-perceptron', 100000, completedMarket);
    pf = executeOrder(
      pf,
      'ORCL',
      'BUY',
      completedMarket.ORCL,
      completedMarket,
      STRATEGIES['neural-perceptron'],
      'AI',
      0.78,
      '10:00 entry',
      DEFAULT_RISK_LIMITS
    );
    expect(pf.positions.ORCL.openedAtTimestamp).toBe('12-17 10:00');

    const exitMarket = applyInProgressMarkToCandles(completedMarket, {
      ORCL: {
        index: entryBar.index + 1,
        timestamp: '12-17 10:15',
        isRegularHours: true,
        open: 119.5,
        high: 119.8,
        low: 118.0,
        close: 118.1,
        volume: 500000,
      },
    });
    expect(exitMarket.ORCL.length).toBe(completedMarket.ORCL.length + 1);
    expect(completedMarket.ORCL[completedMarket.ORCL.length - 1].timestamp).toBe('12-17 10:00');
    expect(computeBarsHeld(exitMarket.ORCL, pf.positions.ORCL)).toBe(1);

    // Same-timestamp live mark updates in place without creating duplicate bars
    const sameBarMarked = applyInProgressMarkToCandles(completedMarket, {
      ORCL: {
        index: entryBar.index,
        timestamp: '12-17 10:00',
        isRegularHours: true,
        open: 120,
        high: 120.4,
        low: 119.2,
        close: 119.4,
        volume: 500000,
      },
    });
    expect(sameBarMarked.ORCL.length).toBe(completedMarket.ORCL.length);
    expect(computeBarsHeld(sameBarMarked.ORCL, pf.positions.ORCL)).toBe(0);

    const closedPf = executeOrder(
      pf,
      'ORCL',
      'SELL',
      exitMarket.ORCL,
      exitMarket,
      STRATEGIES['neural-perceptron'],
      'AI',
      0.96,
      'Intrabar stop test',
      DEFAULT_RISK_LIMITS
    );
    const sellFill = closedPf.trades[0];
    expect(sellFill.side).toBe('SELL');
    expect(sellFill.entryTimestamp).toBe('12-17 10:00');
    expect(sellFill.timestamp).toBe('12-17 10:15');
    expect(sellFill.barsHeld).toBe(1);

    // Defense-in-depth fallback if entry bar timestamp fell inside monotonic window without exact match
    const gappedBarsHeld = computeBarsHeld(
      [...orclSeries.slice(0, -1), { ...entryBar, timestamp: '12-17 10:15' }],
      pf.positions.ORCL
    );
    expect(gappedBarsHeld).toBe(1);
  });

  it('Computes valid competing-risks shadow probabilities, separates EOD vs VERTICAL horizons, adapts isolated state, and guarantees zero live interference', () => {
    const baseMarket = {} as Record<SymbolId, Candle[]>;
    for (const profile of SYMBOL_LIST) {
      baseMarket[profile.id] = enrichMarketIntelligence(generateRawSeries(profile.id, 140, 4242).rawCandles);
    }

    const tail = baseMarket.NVDA[baseMarket.NVDA.length - 1];
    const guards = { stopLossPct: 0.012, takeProfitPct: 0.024, sizeScale: 1 };
    const morningPred = evaluateCompetingRisksShadow({
      candle: { ...tail, timestamp: '12-17 10:30', isRegularHours: true, atrPct20Norm: 1.02 },
      config: STRATEGIES['neural-perceptron'],
      guards,
      effectiveMaxBars: 12,
      postCzarBuyProb: 0.72,
      metaPassProb: 0.66,
      flattenBeforeClose: true,
    });
    const latePred = evaluateCompetingRisksShadow({
      candle: { ...tail, timestamp: '12-17 15:00', isRegularHours: true, atrPct20Norm: 0.8 },
      config: STRATEGIES['neural-perceptron'],
      guards,
      effectiveMaxBars: 12,
      postCzarBuyProb: 0.72,
      metaPassProb: 0.76,
      flattenBeforeClose: true,
    });

    // Exact simplex & survival identities
    expect(morningPred.pTpBeforeSl + morningPred.pSlBeforeTp + morningPred.survivalProbH).toBeCloseTo(1, 3);
    expect(latePred.pTpBeforeSl + latePred.pSlBeforeTp + latePred.survivalProbH).toBeCloseTo(1, 3);
    expect(morningPred.pWin + morningPred.pLoss).toBeCloseTo(1, 3);
    expect(latePred.pWin + latePred.pLoss).toBeCloseTo(1, 3);

    // Horizon separation: morning hits VERTICAL cap, 15:00 hits EOD truncation with lower TP reachability
    expect(morningPred.truncationMode).toBe('VERTICAL');
    expect(morningPred.horizonBars).toBe(12);
    expect(latePred.truncationMode).toBe('EOD');
    expect(latePred.horizonBars).toBe(2);
    expect(morningPred.pTpBeforeSl).toBeGreaterThan(latePred.pTpBeforeSl);
    expect(morningPred.survivalProbH).toBeLessThan(latePred.survivalProbH);
    expect(morningPred.pTruncPositive).toBeGreaterThan(latePred.pTruncPositive);
    expect(morningPred.shadowNetEvBps).toBeLessThan(0);
    expect(latePred.shadowNetEvBps).toBeLessThan(0);

    // Isolated online update reacts without touching any live portfolio state
    let crState = createInitialCompetingRisksState();
    crState = updateCompetingRisksShadowState(
      crState,
      {
        id: 'cr-test-1',
        strategyId: 'neural-perceptron',
        symbol: 'NVDA',
        openedAtTimestamp: '12-17 15:00',
        openedAtIndex: 139,
        status: 'RESOLVED',
        finalAction: 'HOLD',
        blockedStage: 'META_LABELER',
        admissionEffect: 'pass-unchanged',
        preCzarBuyProb: 0.7,
        postCzarBuyProb: 0.72,
        buyProbDelta: 0.02,
        preCzarGate: 0.63,
        postCzarGate: 0.63,
        gateShift: 0,
        czarScoreDelta: 0.1,
        czarSizeScale: 1,
        metaPassProb: 0.76,
        entryPrice: 140,
        stopLossPct: 0.012,
        takeProfitPct: 0.024,
        maxHoldingBars: 12,
        barsHeld: 2,
        exitTimestamp: '12-17 15:30',
        exitPrice: 139.5,
        exitReason: 'EOD',
        virtualNetPnlPct: -0.35,
        outcomeLabel: 0,
        competingRisksShadow: latePred,
      },
      'neural-perceptron'
    );
    expect(crState.updates).toBe(1);
    expect(crState.eodTruncCount).toBe(1);
    expect(crState.eodPosEma).toBeLessThan(0.42);

    // Zero interference check: stepAISignals with attribution on vs off yields identical equity, fills, weights & CUSUM
    const initPf = createInitialPortfolio('neural-perceptron', 100000, baseMarket);
    const bullTail = baseMarket.AAPL[baseMarket.AAPL.length - 1];
    const testMarket = {
      ...baseMarket,
      AAPL: [
        ...baseMarket.AAPL.slice(0, -1),
        {
          ...bullTail,
          timestamp: '12-17 10:30',
          isRegularHours: true,
          ema9: bullTail.ema21 * 1.02,
          macdHist: bullTail.atr14 * 1.4,
          rsi14: 63,
          adx14: 31,
          zScore20: 0.6,
          clv: 0.65,
          rvol20: 1.4,
        },
      ],
    };
    const withAttr = stepAISignals(
      initPf,
      testMarket,
      STRATEGIES['neural-perceptron'],
      true,
      { ...DEFAULT_RISK_LIMITS, enforceMarketHours: false },
      { recordAttributionLog: true }
    );
    const withoutAttr = stepAISignals(
      initPf,
      testMarket,
      STRATEGIES['neural-perceptron'],
      true,
      { ...DEFAULT_RISK_LIMITS, enforceMarketHours: false },
      { recordAttributionLog: false }
    );
    expect(withAttr.portfolio.cash).toBe(withoutAttr.portfolio.cash);
    expect(withAttr.portfolio.trades.length).toBe(withoutAttr.portfolio.trades.length);
    expect(withAttr.portfolio.weights).toEqual(withoutAttr.portfolio.weights);
    expect(withAttr.portfolio.metaWeights).toEqual(withoutAttr.portfolio.metaWeights);
    expect(withAttr.portfolio.brierCusum).toBe(withoutAttr.portfolio.brierCusum);

    // Verify attribution log carries competing-risks shadow prediction and standalone CSV formats cleanly
    const attrWithCr = (withAttr.portfolio.attributionLog ?? []).filter((r) => Boolean(r.competingRisksShadow));
    expect(attrWithCr.length).toBeGreaterThan(0);
    const csv = buildCompetingRisksShadowCsv(attrWithCr);
    expect(csv.split('\n')[0]).toContain('CR_P_TP');
    expect(csv.split('\n')[0]).toContain('CR_Brier');
    expect(csv.split('\n').length).toBe(attrWithCr.length + 1);
  });

  it('Czar 2.1 viscous-elastic phase-space upgrade keeps CF2 intact, eliminates clip dead-zone, separates liquidity regimes, is strictly causal, and drives asymmetric sleeve behavior', () => {
    // 1. CF2 formula itself is untouched
    expect(computeCzarFactor(-1.5, 0.0, 1.0)).toBeCloseTo(3 * Math.tanh(-1.5 / 3), 2);
    expect(computeCzarFactor(0.0, 1.2, 1.15)).toBe(0);

    // 2. All four phase-space quadrants produce exact physical signs and non-negative elastic energy
    const upExpand = computeCzarViscousElasticPhase(1.4, 0.09, 0.8); // q>0, qDot>0 => P>0
    const upRoll = computeCzarViscousElasticPhase(1.4, -0.08, 0.0); // q>0, qDot<0 => P<0
    const dnStretch = computeCzarViscousElasticPhase(-1.4, -0.09, -0.9); // q<0, qDot<0 => P>0
    const dnCurl = computeCzarViscousElasticPhase(-1.4, 0.08, 0.7); // q<0, qDot>0 => P<0
    for (const p of [upExpand, upRoll, dnStretch, dnCurl]) {
      expect(p.elasticEnergy).toBeGreaterThan(0);
    }
    expect(upExpand.fracturePower).toBeGreaterThan(0);
    expect(upRoll.fracturePower).toBeLessThan(0);
    expect(upRoll.yieldIndex).toBe(0);
    expect(dnStretch.fracturePower).toBeGreaterThan(0);
    expect(dnCurl.fracturePower).toBeLessThan(0);
    expect(dnCurl.yieldIndex).toBe(0);

    // 3. Explicit separation of the three liquidity regimes (damping is NOT conflated with fragility)
    const absorb = computeCzarViscousElasticPhase(0.55, 0.03, 1.2);
    const vacuum = computeCzarViscousElasticPhase(-1.55, -0.1, -1.2);
    const particip = computeCzarViscousElasticPhase(1.55, 0.1, 1.2);
    expect(absorb.liquidityRegime).toBe('absorption');
    expect(vacuum.liquidityRegime).toBe('fragile-vacuum');
    expect(particip.liquidityRegime).toBe('participation');
    expect(classifyCzarLiquidityRegime(0.0, 0.8)).toBe('neutral');
    expect(absorb.liquidityFriction).toBeGreaterThan(vacuum.liquidityFriction);
    expect(absorb.fragilityMult).toBeLessThan(1);
    expect(vacuum.fragilityMult).toBeGreaterThan(1);

    // 4. Strict zero-look-ahead causality across full series vs truncated prefix
    const { rawCandles } = generateRawSeries('MSFT', 90, 9191);
    const full = enrichMarketIntelligence(rawCandles);
    for (const k of [25, 45, 70, 89]) {
      const prefix = enrichMarketIntelligence(rawCandles.slice(0, k + 1));
      expect(prefix[k].czarFactor).toBe(full[k].czarFactor);
      expect(prefix[k].czarElasticEnergy).toBe(full[k].czarElasticEnergy);
      expect(prefix[k].czarFracturePower).toBe(full[k].czarFracturePower);
      expect(prefix[k].czarLiquidityFriction).toBe(full[k].czarLiquidityFriction);
      expect(prefix[k].czarLiquidityRegime).toBe(full[k].czarLiquidityRegime);
      expect(prefix[k].czarYield).toBe(full[k].czarYield);
    }

    // 5. CSV export includes viscous-elastic phase-space columns
    const barsCsv = buildCzarBarsCsv('MSFT', full);
    const barsHeader = barsCsv.split('\n')[0];
    expect(barsHeader).toContain('CzarElasticEnergy');
    expect(barsHeader).toContain('CzarFracturePower');
    expect(barsHeader).toContain('CzarLiquidityFriction');
    expect(barsHeader).toContain('CzarLiquidityRegime');

    // 6. Asymmetric sleeve behavior: Mean-Reversion favors pre-tail elastic curl over stretch; Momentum penalizes rollover & vacuum breakouts
    const tail = full[full.length - 1];
    const curlBar: Candle = {
      ...tail,
      isRegularHours: true,
      timestamp: '12-17 11:15',
      czarFactor: -0.78,
      czarPriceZ: -0.85,
      czarTrendDelta: 0.08,
      czarVolZ: 0.65,
      czarYield: 0,
      czarElasticEnergy: computeCzarViscousElasticPhase(-0.85, 0.08, 0.65).elasticEnergy,
      czarFracturePower: computeCzarViscousElasticPhase(-0.85, 0.08, 0.65).fracturePower,
      czarLiquidityFriction: computeCzarViscousElasticPhase(-0.85, 0.08, 0.65).liquidityFriction,
      czarLiquidityRegime: 'absorption',
    };
    const stretchBar: Candle = {
      ...curlBar,
      czarTrendDelta: -0.14,
      czarVolZ: -0.9,
      czarYield: computeCzarViscousElasticPhase(-1.05, -0.14, -0.9).yieldIndex,
      czarElasticEnergy: computeCzarViscousElasticPhase(-1.05, -0.14, -0.9).elasticEnergy,
      czarFracturePower: computeCzarViscousElasticPhase(-1.05, -0.14, -0.9).fracturePower,
      czarLiquidityFriction: computeCzarViscousElasticPhase(-1.05, -0.14, -0.9).liquidityFriction,
      czarLiquidityRegime: 'fragile-vacuum',
      czarPriceZ: -1.05,
    };
    const mrCurl = evaluateCzarAdvisory(curlBar, 'mean-reversion', 'BUY', 'active');
    const mrStretch = evaluateCzarAdvisory(stretchBar, 'mean-reversion', 'BUY', 'active');
    expect(mrCurl.shadowScoreDelta).toBeGreaterThan(0);
    expect(mrStretch.shadowScoreDelta).toBeLessThan(0);

    const rolloverPhase = computeCzarViscousElasticPhase(1.35, -0.07, 0.0);
    const rolloverBar: Candle = {
      ...tail,
      isRegularHours: true,
      timestamp: '12-17 11:30',
      czarFactor: 1.28,
      czarPriceZ: 1.35,
      czarTrendDelta: -0.07,
      czarVolZ: 0.0,
      czarYield: rolloverPhase.yieldIndex,
      czarElasticEnergy: rolloverPhase.elasticEnergy,
      czarFracturePower: rolloverPhase.fracturePower,
      czarLiquidityFriction: rolloverPhase.liquidityFriction,
      czarLiquidityRegime: rolloverPhase.liquidityRegime,
      czarElasticState: 'elastic-stall',
    };
    const momRoll = evaluateCzarAdvisory(rolloverBar, 'neural-perceptron', 'BUY', 'active');
    const ensRoll = evaluateCzarAdvisory(rolloverBar, 'regime-ensemble', 'BUY', 'active', {
      isTrendingEnsemble: true,
    });
    expect(momRoll.shadowScoreDelta).toBeLessThan(0);
    expect(ensRoll.shadowScoreDelta).toBeLessThan(0);

    const partPhase = computeCzarViscousElasticPhase(1.9, 0.1, 0.9);
    const vacPhase = computeCzarViscousElasticPhase(1.9, 0.1, -0.9);
    const partBreak: Candle = {
      ...tail,
      isRegularHours: true,
      timestamp: '12-17 11:45',
      atrPct20Norm: 0.92,
      czarFactor: 1.4,
      czarPriceZ: 1.9,
      czarTrendDelta: 0.1,
      czarVolZ: 0.9,
      czarYield: partPhase.yieldIndex,
      czarElasticEnergy: partPhase.elasticEnergy,
      czarFracturePower: partPhase.fracturePower,
      czarLiquidityFriction: partPhase.liquidityFriction,
      czarLiquidityRegime: partPhase.liquidityRegime,
      czarElasticState: 'upside-breakout',
    };
    const vacBreak: Candle = {
      ...partBreak,
      czarVolZ: -0.9,
      czarYield: vacPhase.yieldIndex,
      czarElasticEnergy: vacPhase.elasticEnergy,
      czarFracturePower: vacPhase.fracturePower,
      czarLiquidityFriction: vacPhase.liquidityFriction,
      czarLiquidityRegime: vacPhase.liquidityRegime,
    };
    const momPart = evaluateCzarAdvisory(partBreak, 'neural-perceptron', 'BUY', 'active');
    const momVac = evaluateCzarAdvisory(vacBreak, 'neural-perceptron', 'BUY', 'active');
    expect(momPart.shadowScoreDelta).toBeGreaterThan(momVac.shadowScoreDelta);
    expect(momPart.sizeScale).toBeGreaterThan(momVac.sizeScale);
  });

  it('Unified Shadow Projects & Forensics Hub supports live attribution records, Gate Attribution CSV aliases, viscous-elastic & competing-risks forensics, CSV round-trip, Markdown brief, and single JSON bundle export', () => {
    // 1. Live Gate Attribution CSV alias parsing (with %-formatted probabilities)
    const gateCsv = [
      'StrategyId,Symbol,OpenedAt,OpenedIndex,Status,FinalAction,BlockedStage,CzarGateEffect,PreCzarBuyProb,PostCzarBuyProb,MetaPassProb,NetEvBps,CzarFactor,CzarYield_Y,CzarElasticEnergy,CzarFracturePower,CzarLiquidityFriction,CzarLiquidityRegime,CzarElasticState,CzarTrendDelta,CzarVolZ,CzarRegimeScale_R,Regime,AtrPct20Norm,BreadthSupport,Obs_RangeImpactZ,VirtualExitReason,BarsHeld,VirtualNetPnlPct,OutcomeLabel,CR_HorizonBars,CR_RemainingMinToFlatten,CR_TruncationMode,CR_P_TP,CR_P_SL,CR_P_Surv,CR_P_TruncPos,CR_P_Win,CR_P_Loss,CR_NetEvBps',
      'neural-perceptron,AAPL,12-18 10:15,4,RESOLVED,BUY,NONE,pass-unchanged,61.0%,64.0%,68.5%,22.4,1.35,0.08,0.92,0.32,0.88,participation,upside-breakout,0.11,0.75,1.05,Trend Up,0.91,62.0%,-0.35,TP,3,0.95,1,12,330,VERTICAL,0.42,0.28,0.30,0.55,0.585,0.415,18.2',
      'mean-reversion,MSFT,12-18 15:15,24,RESOLVED,HOLD,EV_GATE,pass-unchanged,58.0%,62.0%,54.0%,-4.5,-0.95,0.00,0.46,-0.14,1.42,absorption,elastic-dip,0.08,0.65,0.98,Mean Reverting,0.88,48.0%,0.12,EOD,2,-0.18,0,2,30,EOD,0.10,0.12,0.78,0.42,0.4276,0.5724,-2.5',
    ].join('\n');
    expect(isWfoShadowCsvText(gateCsv)).toBe(true);
    const parsedGate = parseUnifiedShadowCsv(gateCsv, 'gate-attr.csv');
    expect(parsedGate.totalRows).toBe(2);
    expect(parsedGate.rows[0].strategy).toBe('neural-perceptron');
    expect(parsedGate.rows[0].metaPassProb).toBeCloseTo(0.685, 3);
    expect(parsedGate.rows[0].czarLiquidityRegime).toBe('participation');
    expect(parsedGate.rows[0].crPWin).toBeCloseTo(0.585, 3);
    expect(parsedGate.rows[1].crTruncationMode).toBe('EOD');
    expect(parsedGate.rows[1].crBrier).toBeCloseTo((0.4276 - 0) ** 2, 3);

    // 2. Round-trip normalized CSV export parses identically
    const normalizedCsv = buildNormalizedShadowCsv(parsedGate.rows);
    const reparsed = parseUnifiedShadowCsv(normalizedCsv, 'unified.csv');
    expect(reparsed.totalRows).toBe(2);
    expect(reparsed.rows[0].czarFracturePower).toBeCloseTo(0.32, 3);
    expect(reparsed.rows[1].czarLiquidityRegime).toBe('absorption');

    // 3. Direct in-memory adapter from live attribution records
    const crStateInit = createInitialCompetingRisksState();
    const sampleRec: Parameters<typeof buildShadowDatasetFromAttributionRecords>[0][number] = {
      id: 'attr-1',
      strategyId: 'neural-perceptron',
      symbol: 'NVDA',
      openedAtTimestamp: '12-18 11:00',
      openedAtIndex: 10,
      status: 'RESOLVED',
      finalAction: 'BUY',
      blockedStage: 'NONE',
      admissionEffect: 'pass-unchanged',
      preCzarBuyProb: 0.62,
      postCzarBuyProb: 0.65,
      buyProbDelta: 0.03,
      preCzarGate: 0.58,
      postCzarGate: 0.58,
      gateShift: 0,
      czarScoreDelta: 0.08,
      czarSizeScale: 1.0,
      metaPassProb: 0.66,
      netEvBps: 19.5,
      czarFactor: 1.32,
      czarYield: 0.09,
      czarElasticEnergy: 1.05,
      czarFracturePower: 0.36,
      czarLiquidityFriction: 0.85,
      czarLiquidityRegime: 'participation',
      czarElasticState: 'upside-breakout',
      entryPrice: 120,
      stopLossPct: 0.008,
      takeProfitPct: 0.015,
      maxHoldingBars: 12,
      barsHeld: 4,
      exitReason: 'TP',
      virtualNetPnlPct: 1.24,
      outcomeLabel: 1,
      competingRisksShadow: {
        horizonBars: 12,
        remainingMinutesToFlatten: 285,
        truncationMode: 'VERTICAL',
        pTpBeforeSl: 0.44,
        pSlBeforeTp: 0.24,
        survivalProbH: 0.32,
        pTruncPositive: 0.56,
        pWin: 0.6192,
        pLoss: 0.3808,
        shadowNetEvBps: 21.4,
        roundTripCostBps: 8,
        features: [0, 0, 0, 0, 0],
      },
    };
    const liveDataset = buildShadowDatasetFromAttributionRecords([sampleRec], 'Live Test Desk');
    expect(liveDataset.resolvedRows).toBe(1);
    expect(liveDataset.rows[0].crPWin).toBeCloseTo(0.6192, 4);
    expect(liveDataset.rows[0].czarLiquidityRegime).toBe('participation');

    // 4. Forensics calculators, Markdown Brief, and Single-File JSON Bundle
    const analysis = analyzeUnifiedShadowDataset(parsedGate.rows);
    expect(analysis.byLiquidityRegime.length).toBeGreaterThanOrEqual(2);
    const crF = computeCompetingRisksForensics(parsedGate.rows);
    expect(crF.totalWithCr).toBe(2);
    expect(crF.resolvedWithCr).toBe(2);
    expect(crF.byMode.find((m) => m.mode === 'EOD')?.resolvedCount).toBe(1);
    const veF = computeViscousElasticForensics(parsedGate.rows);
    expect(veF.rowsWithPhase).toBe(2);
    expect(veF.newPowerDeadZeroPct).toBe(0);
    const metaSplit = computeMetaCalibrationSplit(parsedGate.rows);
    expect(metaSplit).toHaveLength(3);

    const sleeveSnaps = [
      {
        strategyId: 'neural-perceptron' as const,
        strategyName: 'Momentum Perceptron',
        closedTrades: 5,
        winRatePct: 60,
        realizedNetPnl: 420.5,
        profitFactor: 2.1,
        attributionCount: 1,
        resolvedAttributionCount: 1,
        activeShadowEpisodes: 2,
        shadowUpdates: 10,
        shadowEvaluated: 8,
        shadowFalseNegatives: 2,
        shadowBrier: 0.21,
        brierCusum: 0.14,
        rollingBrierEma: 0.205,
        cusumLocked: false,
        cusumLockTrips: 0,
        competingRisksState: crStateInit,
        trades: [],
        attributionLog: [sampleRec],
        shadowTrades: [],
      },
    ];
    const projects = buildShadowProjectsOverview(parsedGate.rows, analysis, sleeveSnaps);
    expect(projects).toHaveLength(5);
    expect(projects.map((p) => p.id)).toContain('competing-risks');
    expect(projects.map((p) => p.id)).toContain('viscous-elastic');

    const md = buildShadowMarkdownBrief({
      sourceLabel: 'Test Suite',
      dataset: parsedGate,
      analysis,
      sleeveSnapshots: sleeveSnaps,
    });
    expect(md).toContain('# Trading-Czar Shadow Forensics Brief');
    expect(md).toContain('Competing-Risks Barrier Shadow');
    expect(md).toContain('Viscous-Elastic Phase Space');

    const bundleJson = buildUnifiedShadowBundleJson({
      sourceLabel: 'Test Suite',
      dataset: parsedGate,
      analysis,
      sleeveSnapshots: sleeveSnaps,
    });
    const parsedBundle = JSON.parse(bundleJson);
    expect(parsedBundle.schemaVersion).toBe('trading-czar-shadow-bundle-v1');
    expect(parsedBundle.projects).toHaveLength(5);
    expect(parsedBundle.candidates).toHaveLength(2);
    expect(parsedBundle.sleeves).toHaveLength(1);
    expect(typeof parsedBundle.markdownBrief).toBe('string');
    expect(parsedBundle.modelProvenance.czarModel).toBe('2.2-viscous-elastic');
    expect(parsedBundle.modelProvenance.codeFingerprint).toBe(CODE_FINGERPRINT);
  });

  it('Separates Czar model provenance from strategyVersion, tracks distinct OOS sessions, guards Sharpe, and gates Clean Pass', () => {
    const prov = buildModelProvenance('1.9.1', 'czar22-baseline-comparison');
    expect(prov.strategyVersion).toBe('1.9.1');
    expect(prov.czarModel).toBe('2.2-viscous-elastic');
    expect(prov.czarFactorVersion).toBe('CF2');
    expect(prov.yieldFractureVersion).toBe('viscous-elastic');
    expect(prov.competingRisksMode).toBe('shadow-only');
    expect(prov.experimentId).toBe('czar22-baseline-comparison');
    expect(prov.codeFingerprint).toMatch(/^ve-[0-9a-f]{8}$/);
    expect(buildModelProvenance('1.9.1').codeFingerprint).toBe(prov.codeFingerprint);

    // Date key extraction across formats
    expect(extractTradingDateKey('2026-12-17 15:15')).toBe('2026-12-17');
    expect(extractTradingDateKey('2026-12-17T15:15:00Z')).toBe('2026-12-17');
    expect(extractTradingDateKey('12-17 15:15')).toBe('12-17');

    // Short 4-session OOS series must null out guarded & daily Sharpe
    const shortEq: number[] = [];
    const shortTs: string[] = [];
    for (let d = 1; d <= 4; d++) {
      for (let b = 0; b < 26; b++) {
        shortEq.push(100000 + d * 120 + b * 4);
        shortTs.push(`12-0${d} ${String(9 + Math.floor(b / 4)).padStart(2, '0')}:00`);
      }
    }
    const shortDiag = computeOosSessionAndSharpeDiagnostics({
      oosEquitySeries: shortEq,
      oosTimestamps: shortTs,
      totalTimestamps: shortTs,
    });
    expect(shortDiag.oosSessionCount).toBe(4);
    expect(shortDiag.oosGuardedSharpe).toBeNull();
    expect(shortDiag.oosDailySharpe).toBeNull();
    expect(shortDiag.oosDailySharpeSampleReady).toBe(false);

    // 12-session OOS series satisfies daily Sharpe gate (>= 10 daily returns)
    const longEq: number[] = [];
    const longTs: string[] = [];
    let eq = 100000;
    for (let d = 1; d <= 12; d++) {
      for (let b = 0; b < 26; b++) {
        eq *= 1 + (d % 2 === 0 ? 0.0004 : -0.0001) + (b % 3 === 0 ? 0.0002 : -0.0001);
        longEq.push(eq);
        longTs.push(`2026-11-${String(d).padStart(2, '0')} ${String(9 + Math.floor(b / 4)).padStart(2, '0')}:00`);
      }
    }
    const longDiag = computeOosSessionAndSharpeDiagnostics({
      oosEquitySeries: longEq,
      oosTimestamps: longTs,
      totalTimestamps: longTs,
    });
    expect(longDiag.oosSessionCount).toBe(12);
    expect(longDiag.oosSharpeSampleReady).toBe(true);
    expect(longDiag.oosDailySharpeSampleReady).toBe(true);
    expect(typeof longDiag.oosGuardedSharpe).toBe('number');
    expect(typeof longDiag.oosDailySharpe).toBe('number');

    // Validation status tiers
    expect(classifyValidationStatus({ oosSessionCount: 5, tradeCount: 10 })).toBe('ENGINEERING_CHECK');
    expect(classifyValidationStatus({ oosSessionCount: 12, tradeCount: 10 })).toBe('SHORT_HORIZON_BEHAVIORAL');
    expect(classifyValidationStatus({ oosSessionCount: 25, tradeCount: 25 })).toBe('STATISTICAL_OOS_READY');

    // Portfolio WFO preserves provenance & never awards Clean Pass on a 360-bar run
    const { summaries, diagnostics } = runPortfolioWalkForwardWithDiagnostics(
      100000,
      360,
      65,
      1,
      undefined,
      undefined,
      DEFAULT_RISK_LIMITS,
      ['SPY', 'QQQ', 'NVDA'],
      'OOS'
    );
    expect(diagnostics.modelProvenance?.czarModel).toBe('2.2-viscous-elastic');
    expect(diagnostics.modelProvenance?.codeFingerprint).toBe(CODE_FINGERPRINT);
    for (const s of summaries) {
      expect(s.strategyVersion).toBe(s.strategyId === 'neural-perceptron' ? '1.9.2' : '1.9.3');
      expect(s.modelProvenance?.czarModel).toBe('2.2-viscous-elastic');
      expect(s.modelProvenance?.codeFingerprint).toBe(CODE_FINGERPRINT);
      expect(s.oosSessionCount).toBeGreaterThan(0);
      expect(s.validationStatus).not.toBe('STATISTICAL_OOS_READY');
      expect(s.validationFlags).not.toContain('Clean Pass');
    }

    // Matrix rows also carry provenance
    const matrixRows = runWalkForwardMatrix(100000, 180, 65, 1, undefined, undefined, DEFAULT_RISK_LIMITS, ['SPY']);
    expect(matrixRows.length).toBeGreaterThan(0);
    for (const row of matrixRows) {
      expect(row.modelProvenance?.codeFingerprint).toBe(CODE_FINGERPRINT);
      expect(row.oosSessionCount).toBeGreaterThan(0);
      expect(row.validationFlags).not.toContain('Clean Pass');
    }
  });

  it('Enforces explicit IS, OOS, and combined trade, boundary carry-over, cost, and equity-curve attribution on PortfolioBacktestSummary', () => {
    const summaries = runPortfolioWalkForward(
      100000,
      260,
      60,
      5,
      undefined,
      undefined,
      DEFAULT_RISK_LIMITS,
      ['SPY', 'QQQ', 'NVDA', 'AAPL']
    );
    expect(summaries.length).toBeGreaterThan(0);
    for (const s of summaries) {
      expect(s.isTradeCount).toBeTypeOf('number');
      expect(s.oosTradeCount).toBeTypeOf('number');
      expect(s.combinedTradeCount).toBeTypeOf('number');
      expect((s.isTradeCount ?? 0) + (s.oosTradeCount ?? 0)).toBe(s.combinedTradeCount);
      expect(s.combinedTradeCount).toBe(s.tradeCount);
      expect((s.oosEnteredTradeCount ?? 0) + (s.oosBoundaryCarryOverCount ?? 0)).toBe(
        s.oosTradeCount
      );
      expect(s.oosGrossPnl! - s.oosFees! - s.oosSlippage!).toBeCloseTo(s.oosNetPnl!, 1);
      expect(s.isEquityCurve?.length ?? 0).toBeGreaterThan(0);
      expect(s.oosEquityCurve?.length ?? 0).toBe(s.oosBars);
      expect(s.oosMaxDrawdownPct ?? 0).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(s.oosWinRatePct ?? 0)).toBe(true);
      expect(Number.isFinite(s.oosProfitFactor ?? 0)).toBe(true);
    }
  });

  it('Enforces live vs shadow-only sleeve isolation across entries, exits, allocator weights, Alpaca OMS targets, and EV cost-buffer floors', () => {
    // 1. Default lane assignments match tentative rework
    expect(STRATEGIES['regime-ensemble'].sleeveMode).toBe('live');
    expect(STRATEGIES['neural-perceptron'].sleeveMode).toBe('live');
    expect(STRATEGIES['mean-reversion'].sleeveMode).toBe('live');
    expect(STRATEGIES['neural-perceptron'].minEvFloorBps).toBe(12);
    expect(STRATEGIES['neural-perceptron'].evBufferMultiplier).toBe(0.85);
    expect(STRATEGIES['neural-perceptron'].stopLossPct).toBe(0.008);
    expect(STRATEGIES['neural-perceptron'].takeProfitPct).toBe(0.012);
    expect(STRATEGIES['regime-ensemble'].useLiveQuantSignals).toBe(true);
    expect(STRATEGIES['neural-perceptron'].useLiveQuantSignals).toBe(true);

    // 2. Shadow-only sleeve records attribution telemetry, opens zero live BUYs, gets 0 allocator weight,
    //    is excluded from OMS targets even if holding legacy shares, and still exits safely on stop breach
    const baseRaw = generateRawSeries('NVDA', 50, 777).rawCandles;
    const baseNvda = enrichMarketIntelligence(baseRaw);
    const spyRaw = generateRawSeries('SPY', 50, 778).rawCandles;
    const market: Record<SymbolId, Candle[]> = {
      NVDA: baseNvda.map((c, idx, arr) =>
        idx === arr.length - 1
          ? {
              ...c,
              isRegularHours: true,
              timestamp: '12-10 10:45',
              zScore20: -2.1,
              rsi14: 26,
              liquiditySweepReclaim: true,
              vwapReclaim: true,
              clv: 0.75,
              rvol20: 1.4,
            }
          : c
      ),
      SPY: enrichMarketIntelligence(spyRaw).map((c, idx, arr) =>
        idx === arr.length - 1 ? { ...c, isRegularHours: true, timestamp: '12-10 10:45' } : c
      ),
    };

    const sleeves = {
      'neural-perceptron': createInitialPortfolio('neural-perceptron', 100000, market),
      'mean-reversion': createInitialPortfolio('mean-reversion', 100000, market),
      'regime-ensemble': createInitialPortfolio('regime-ensemble', 100000, market),
    };

    const testConfigs = {
      'neural-perceptron': { ...STRATEGIES['neural-perceptron'] },
      'mean-reversion': {
        ...STRATEGIES['mean-reversion'],
        sleeveMode: 'shadow-only' as const,
        confidenceThreshold: 0.52,
        useMetaLabeling: false,
        useEvKellyGate: false,
      },
      'regime-ensemble': { ...STRATEGIES['regime-ensemble'] },
    };

    const initAlloc = createInitialMetaAllocator(100000, market, sleeves, 'NVDA', undefined, testConfigs);
    expect(initAlloc.currentWeights['mean-reversion']).toBe(0);
    expect(
      initAlloc.currentWeights['neural-perceptron'] + initAlloc.currentWeights['regime-ensemble']
    ).toBeCloseTo(1, 3);
    expect(initAlloc.currentWeights['regime-ensemble']).toBeGreaterThan(
      initAlloc.currentWeights['neural-perceptron']
    );

    const stepped = stepDeskSleeves(sleeves, market, testConfigs, true, DEFAULT_RISK_LIMITS, {
      entriesEnabled: true,
      activeSymbol: 'NVDA',
      metaAllocator: initAlloc,
    });
    expect(stepped.sleeves['mean-reversion'].positions.NVDA.quantity).toBe(0);
    expect(stepped.sleeves['mean-reversion'].trades.length).toBe(0);
    expect(stepped.sleeves['mean-reversion'].attributionLog?.length ?? 0).toBeGreaterThan(0);
    expect(stepped.metaAllocator.currentWeights['mean-reversion']).toBe(0);
    expect(
      stepped.metaAllocator.currentWeights['neural-perceptron'] +
        stepped.metaAllocator.currentWeights['regime-ensemble']
    ).toBeCloseTo(1, 3);

    // 3. Alpaca OMS excludes shadow-only legacy shares from desk target aggregation
    const legacyMr = createInitialPortfolio('mean-reversion', 100000, market);
    legacyMr.positions.NVDA.quantity = 50;
    legacyMr.positions.NVDA.avgEntryPrice = market.NVDA[market.NVDA.length - 1].close;
    const legacyNe = createInitialPortfolio('neural-perceptron', 100000, market);
    legacyNe.positions.NVDA.quantity = 10;
    legacyNe.positions.NVDA.avgEntryPrice = market.NVDA[market.NVDA.length - 1].close;
    const omsTargets = aggregateDeskTargetPositions(
      {
        'neural-perceptron': legacyNe,
        'mean-reversion': legacyMr,
        'regime-ensemble': createInitialPortfolio('regime-ensemble', 100000, market),
      },
      market,
      testConfigs
    );
    expect(omsTargets.NVDA.deskQty).toBe(10);

    // 4. Shadow-only legacy position still exits safely on stop-loss breach
    const latestNvda = market.NVDA[market.NVDA.length - 1];
    legacyMr.positions.NVDA.avgEntryPrice = latestNvda.close * 1.05;
    legacyMr.positions.NVDA.openedAtIndex = latestNvda.index - 2;
    legacyMr.positions.NVDA.openedAtTimestamp = market.NVDA[market.NVDA.length - 3].timestamp;
    const stopStep = stepDeskSleeves(
      {
        'neural-perceptron': createInitialPortfolio('neural-perceptron', 100000, market),
        'mean-reversion': legacyMr,
        'regime-ensemble': createInitialPortfolio('regime-ensemble', 100000, market),
      },
      market,
      testConfigs,
      true,
      { ...DEFAULT_RISK_LIMITS, enforceMarketHours: false, flattenBeforeClose: false },
      { entriesEnabled: true, activeSymbol: 'NVDA', metaAllocator: initAlloc }
    );
    expect(stopStep.sleeves['mean-reversion'].positions.NVDA.quantity).toBe(0);
    expect(stopStep.sleeves['mean-reversion'].trades.some((t) => t.side === 'SELL')).toBe(true);

    // 5. Momentum EV cost-buffer hysteresis raises the EV floor cleanly above Ensemble baseline
    const refBar = { ...latestNvda, isRegularHours: true, timestamp: '12-10 10:45' };
    const momEv = computeSessionEvAndKelly({
      candle: refBar,
      config: STRATEGIES['neural-perceptron'],
      guards: computeAtrScaledRiskGuards(refBar, STRATEGIES['neural-perceptron']),
      winProb: 0.56,
      effectiveMaxBars: 16,
      assumedEquity: 100000,
    });
    const ensEv = computeSessionEvAndKelly({
      candle: refBar,
      config: STRATEGIES['regime-ensemble'],
      guards: computeAtrScaledRiskGuards(refBar, STRATEGIES['regime-ensemble']),
      winProb: 0.56,
      effectiveMaxBars: 16,
      assumedEquity: 100000,
    });
    expect(momEv.evFloorBps).toBeGreaterThan(ensEv.evFloorBps);
    expect(momEv.evFloorBps).toBeGreaterThanOrEqual(12);
  });

  it('Maintains zero-drift overlayAlignment parity between extractModelFeatures (training) and extractMetaFeatures (inference)', () => {
    const raw = generateRawSeries('NVDA', 160, 42).rawCandles;
    const bars = enrichMarketIntelligence(raw);
    const spy = enrichMarketIntelligence(generateRawSeries('SPY', 160, 99).rawCandles);
    const qSeries = computeCausalQuantSeriesForPanel({ NVDA: bars, SPY: spy });

    for (let i = 60; i < bars.length; i++) {
      const slice = bars.slice(0, i + 1);
      const cur = bars[i];
      const qs = extractQuantSnapshotsAtBarPos(qSeries.seriesBySymbol, i)['NVDA'];
      const emaSpread = ((cur.ema9 - cur.ema21) / Math.max(0.01, cur.ema21)) * 100;
      const volRatio = cur.atr14 / Math.max(0.01, cur.close);
      const isTrending =
        cur.regime === 'Trend Up' ||
        cur.regime === 'Trend Down' ||
        cur.adx14 >= 25 ||
        Math.abs(emaSpread) > 0.65 ||
        volRatio > 0.022;

      const ensTrain = extractModelFeatures(slice, undefined, 0.6, 0.5, qs, {
        strategyId: 'regime-ensemble',
        useAdxRegimeGate: true,
        useLiveQuantSignals: false,
      });
      const ensInfer = extractMetaFeatures(cur, 0.6, undefined, 'regime-ensemble', {
        isTrendingEnsemble: isTrending,
      });
      expect(ensTrain.overlayAlignment).toBe(ensInfer.overlayAlignment);

      const mrTrain = extractModelFeatures(slice, undefined, 0.6, 0.5, qs, {
        strategyId: 'mean-reversion',
        useLiveQuantSignals: true,
      });
      const mrInfer = extractMetaFeatures(cur, 0.6, undefined, 'mean-reversion', {
        quantSignal: qs,
      });
      expect(mrTrain.overlayAlignment).toBe(mrInfer.overlayAlignment);

      const momTrain = extractModelFeatures(slice, undefined, 0.6, 0.5, qs, {
        strategyId: 'neural-perceptron',
        useLiveQuantSignals: true,
      });
      const momInfer = extractMetaFeatures(cur, 0.6, undefined, 'neural-perceptron', {
        quantSignal: qs,
      });
      expect(momTrain.overlayAlignment).toBe(momInfer.overlayAlignment);
    }
  });

  it('Labels missing CzarLiquidityRegime as unclassified (not neutral), parses aliases, and aligns regime-edge narrative with actual stats', () => {
    const csvMissingLiq = [
      'Strategy,Symbol,OpenedAt,Status,FinalAction,BlockedStage,Regime,ExitReason,VirtualNetPnlPct',
      ...Array.from({ length: 12 }, (_, i) =>
        `regime-ensemble,NVDA,12-10 10:${String(i).padStart(2, '0')},RESOLVED,BUY,NONE,Trend Up,TP,0.21`
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        `regime-ensemble,AAPL,12-10 11:${String(i).padStart(2, '0')},RESOLVED,HOLD,EV_GATE,Mean Reverting,VERTICAL,0.123`
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        `regime-ensemble,MSFT,12-10 12:${String(i).padStart(2, '0')},RESOLVED,HOLD,EV_GATE,Consolidation,VERTICAL,0.093`
      ),
      `regime-ensemble,AMD,12-10 13:00,RESOLVED,HOLD,EV_GATE,Trend Up,SL,-0.50`,
    ].join('\n');
    const ds = parseWfoShadowCsv(csvMissingLiq, 'missing-liq.csv');
    expect(ds.rows.every((r) => r.czarLiquidityRegime === 'unclassified')).toBe(true);
    const analysis = analyzeWfoShadowDataset(ds.rows);
    expect(analysis.byLiquidityRegime.find((r) => r.key === 'unclassified')?.totalCount).toBe(33);
    expect(analysis.byLiquidityRegime.find((r) => r.key === 'neutral')).toBeUndefined();

    const ve = computeViscousElasticForensics(ds.rows);
    expect(ve.byLiquidityRegime.find((r) => r.key === 'unclassified')?.count).toBe(33);
    expect(ve.byLiquidityRegime.find((r) => r.key === 'neutral')?.count).toBe(0);

    const regimeEdge = analysis.findings.find((f) => f.id === 'regime-edge');
    expect(regimeEdge?.title).toBe('Trend Up Leads Regime Expectancy');
    expect(regimeEdge?.detail).toContain('Stop-losses are low');
    expect(regimeEdge?.detail).toContain('1/33');
    expect(regimeEdge?.detail).not.toContain('elevated stop-loss');

    const csvWithAlias = [
      'Strategy,Symbol,OpenedAt,Status,FinalAction,BlockedStage,Regime,liquidity_regime_ignored,liquidityregime,ExitReason,VirtualNetPnlPct',
      'regime-ensemble,NVDA,12-10 10:00,RESOLVED,BUY,NONE,Trend Up,,Absorption,TP,0.20',
      'regime-ensemble,AMD,12-10 10:15,RESOLVED,BUY,NONE,Trend Up,,fragile-vacuum,SL,-0.10',
    ].join('\n');
    const aliasDs = parseWfoShadowCsv(csvWithAlias, 'alias.csv');
    expect(aliasDs.rows[0].czarLiquidityRegime).toBe('absorption');
    expect(aliasDs.rows[1].czarLiquidityRegime).toBe('fragile-vacuum');
  });

  it('isolates extended-hours Bollinger windows from bar 1 and keeps mean-reversion train/inference parity', () => {
    // 1. RTH -> EXT seam: first 3 extended-hours bars must never blend trailing RTH closes (~410) into EXT (~375)
    const raw: RawCandle[] = [];
    for (let i = 0; i < 20; i++) {
      const hour = 9 + Math.floor((30 + i * 15) / 60);
      const min = (30 + i * 15) % 60;
      raw.push({
        index: i,
        timestamp: `12-04 ${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
        isRegularHours: true,
        open: 410,
        high: 411,
        low: 409,
        close: 410 + (i % 2 === 0 ? 0.5 : -0.5),
        volume: 100_000,
      });
    }
    const extPrices = [374.92, 373.86, 375.63, 373.08];
    extPrices.forEach((px, k) => {
      raw.push({
        index: 20 + k,
        timestamp: `12-07 08:${String(k * 15).padStart(2, '0')}`,
        isRegularHours: false,
        open: px,
        high: px + 0.5,
        low: px - 0.5,
        close: px,
        volume: 10_000,
      });
    });
    const enriched = enrichMarketIntelligence(raw);
    for (let k = 0; k < extPrices.length; k++) {
      const bar = enriched[20 + k];
      expect(bar.bbMiddle20).toBeLessThan(380);
      expect(bar.bbMiddle20).toBeGreaterThan(370);
      expect(bar.bbLower20).toBeLessThanOrEqual(bar.bbMiddle20);
      expect(bar.bbMiddle20).toBeLessThanOrEqual(bar.bbUpper20);
      expect(Math.abs(bar.zScore20)).toBeLessThan(2);
    }

    // 2. mean-reversion adaptMetaWeights respects vwapReclaim / liquiditySweepReclaim just like extractMetaFeatures
    const baseSnap: EntryFeatureSnapshot = {
      emaSpread: -0.1,
      rsiCentered: 0.4,
      macdNorm: 0.1,
      zScore20: -1.2,
      volAligned: 0.2,
      vwapDistPct: -0.8,
      adx14: 18,
      isBearishTrend: false,
      atrPct: 0.9,
      atrPct20Norm: 0.95,
      er5: 0.35,
      er20: 0.35,
      clv: -0.35,
      rvol20: 1.2,
      vwapReclaim: false,
      liquiditySweepReclaim: false,
      primaryConfidence: 0.62,
      breadthSupport: 0,
      residualZScore20: -0.5,
      corrToSpy: 0.6,
    };
    const w0 = DEFAULT_STRATEGY_META_WEIGHTS['mean-reversion'];
    const noReclaim = adaptMetaWeights(w0, baseSnap, 1, 0.05, 100, 1, 'mean-reversion');
    const withReclaim = adaptMetaWeights(
      w0,
      { ...baseSnap, vwapReclaim: true },
      1,
      0.05,
      100,
      1,
      'mean-reversion'
    );
    expect(withReclaim.trendRegimeFit).toBeGreaterThan(noReclaim.trendRegimeFit);
    expect(withReclaim.vwapFairness).toBeGreaterThan(noReclaim.vwapFairness);

    // 3. mean-reversion adaptPerceptronWeights scales negative emaSpread more strongly during fallingKnife than calm pullback
    const pw0 = DEFAULT_STRATEGY_WEIGHTS['mean-reversion'];
    const calmPullback = adaptPerceptronWeights(
      pw0,
      { ...baseSnap, emaSpread: -0.15, adx14: 14, er5: 0.25 },
      250,
      0.05,
      1,
      'mean-reversion',
      10_000
    );
    const fallingKnife = adaptPerceptronWeights(
      pw0,
      { ...baseSnap, emaSpread: -0.6, adx14: 28, er5: 0.55, isBearishTrend: true },
      250,
      0.05,
      1,
      'mean-reversion',
      10_000
    );
    expect(fallingKnife.emaCross).toBeLessThan(calmPullback.emaCross);
  });

  it('keeps regime-ensemble online perceptron and meta-label updaters aligned with inference branches', () => {
    const baseSnap: EntryFeatureSnapshot = {
      emaSpread: 0.5,
      rsiCentered: 0.4,
      macdNorm: 0.8,
      zScore20: 0.1,
      volAligned: 0.2,
      vwapDistPct: 0.2,
      adx14: 25,
      plusDi14: 28,
      minusDi14: 14,
      regime: 'Trend Up',
      macdHist: 0.15,
      breadthRollingTop: false,
      isBearishTrend: false,
      atrPct: 0.9,
      atrPct20Norm: 0.95,
      er5: 0.45,
      er20: 0.45,
      clv: 0.25,
      rvol20: 1.1,
      primaryConfidence: 0.64,
      breadthSupport: 0.6,
      residualZScore20: -0.9,
      intradayRelStrengthVsSpy: 0.4,
      corrToSpy: 0.7,
    };

    // 1. extDamp attenuates EMA/MACD gradients at parabolic Z > 1.65 in uptrend
    const pw0 = DEFAULT_STRATEGY_WEIGHTS['regime-ensemble'];
    const normalTrend = adaptPerceptronWeights(
      pw0,
      { ...baseSnap, zScore20: 0.5 },
      250,
      0.05,
      1,
      'regime-ensemble',
      10_000
    );
    const blowoffTrend = adaptPerceptronWeights(
      pw0,
      { ...baseSnap, zScore20: 2.3 },
      250,
      0.05,
      1,
      'regime-ensemble',
      10_000
    );
    expect(blowoffTrend.emaCross).toBeLessThan(normalTrend.emaCross);
    expect(blowoffTrend.macd).toBeLessThan(normalTrend.macd);

    // 2. DI gate prevents uptrend EMA updates when minusDi14 > plusDi14 even if emaSpread > 0.1
    const diRejected = adaptPerceptronWeights(
      pw0,
      { ...baseSnap, plusDi14: 12, minusDi14: 26, regime: 'Consolidation', corrToSpy: 0.1 },
      250,
      0.05,
      1,
      'regime-ensemble',
      10_000
    );
    expect(diRejected.emaCross).toBeCloseTo(pw0.emaCross, 3);
    expect(diRejected.macd).toBeCloseTo(pw0.macd, 3);

    // 3. lagCatchup branch zeros RSI & Z gradients in range mode when corrToSpy >= 0.35 && residualZ < -0.45
    const lagCatchup = adaptPerceptronWeights(
      pw0,
      { ...baseSnap, emaSpread: -0.05, plusDi14: 15, minusDi14: 18, regime: 'Consolidation', corrToSpy: 0.7, residualZScore20: -1.1 },
      250,
      0.05,
      1,
      'regime-ensemble',
      10_000
    );
    expect(lagCatchup.rsi).toBeCloseTo(pw0.rsi, 3);
    expect(lagCatchup.zScore).toBeCloseTo(pw0.zScore, 3);

    // 4. adaptMetaWeights mirrors breadthRollingTop (-0.22) and High Volatility negative trendRegimeFit
    const mw0 = DEFAULT_STRATEGY_META_WEIGHTS['regime-ensemble'];
    const healthyBreadth = adaptMetaWeights(mw0, baseSnap, 1, 0.05, 100, 1, 'regime-ensemble');
    const rollingTop = adaptMetaWeights(
      mw0,
      { ...baseSnap, breadthRollingTop: true },
      1,
      0.05,
      100,
      1,
      'regime-ensemble'
    );
    expect(rollingTop.breadthAlignment).toBeLessThan(healthyBreadth.breadthAlignment);

    const calmRange = adaptMetaWeights(
      mw0,
      { ...baseSnap, emaSpread: 0.0, adx14: 16, regime: 'Consolidation', clv: 0.25 },
      1,
      0.05,
      100,
      1,
      'regime-ensemble'
    );
    const highVolWeak = adaptMetaWeights(
      mw0,
      { ...baseSnap, emaSpread: 0.0, adx14: 16, regime: 'High Volatility', clv: -0.1 },
      1,
      0.05,
      100,
      1,
      'regime-ensemble'
    );
    expect(highVolWeak.trendRegimeFit).toBeLessThan(calmRange.trendRegimeFit);
  });
});

describe('WFO/CPCV-verified Bollinger admission guards', () => {
  it('computes causal 60-bar BBW percentile rank, 3-bar slope, and %B without lookahead', () => {
    const { rawCandles } = generateRawSeries('SPY', 80, 101);
    const base = enrichMarketIntelligence(rawCandles);
    // Construct flat prior-60 bandwidth (2%) and widened current bar (4%)
    const series = base.map((c, idx) => {
      const isLast = idx === base.length - 1;
      const isPrev3 = idx === base.length - 4;
      const half = isLast ? 2 : isPrev3 ? 1 : 1;
      return {
        ...c,
        bbMiddle20: 100,
        bbUpper20: 100 + half,
        bbLower20: 100 - half,
        close: isLast ? 101 : 100, // %B = (101 - 98) / 4 = 0.75
      };
    });
    const m = computeBollingerGateMetrics(series);
    expect(m.pctB).toBeCloseTo(0.75, 4);
    expect(m.bbWidthPct).toBeCloseTo(4.0, 4);
    expect(m.bbWidthRank).toBeCloseTo(100, 2);
    expect(m.bbWidthSlope3Pct).toBeCloseTo(100, 2);

    // Collapsing squeeze: current width shrinks from 2% -> 1.8% (-10% 3-bar slope) while staying <= 60th rank
    const sq = base.map((c, idx) => {
      const isLast = idx === base.length - 1;
      const half = isLast ? 0.9 : idx < base.length - 30 ? 1.5 : 1.0;
      return { ...c, bbMiddle20: 100, bbUpper20: 100 + half, bbLower20: 100 - half, close: 100 };
    });
    const ms = computeBollingerGateMetrics(sq);
    expect(ms.bbWidthRank).toBe(0);
    expect(ms.bbWidthSlope3Pct).toBeCloseTo(-10, 2);
  });

  it('enforces BOLLINGER_GATE on mean-reversion (BBW rank<=60 & slope>-5%) and regime-ensemble (%B>=0.75) without blocking neural-perceptron', () => {
    const { rawCandles } = generateRawSeries('AAPL', 80, 313);
    const base = enrichMarketIntelligence(rawCandles);
    const makeSeries = (opts: { pctB: number; curHalf: number; prev3Half: number; priorHalf: number }) =>
      base.map((c, idx) => {
        const isLast = idx === base.length - 1;
        const isPrev3 = idx === base.length - 4;
        const half = isLast ? opts.curHalf : isPrev3 ? opts.prev3Half : idx % 2 === 0 ? opts.priorHalf : opts.priorHalf * 1.25;
        const mid = c.close;
        const upper = mid + half;
        const lower = mid - half;
        const close = isLast ? lower + opts.pctB * (upper - lower) : c.close;
        return {
          ...c,
          isRegularHours: true,
          timestamp: '10-15 11:30',
          bbMiddle20: mid,
          bbUpper20: upper,
          bbLower20: lower,
          close,
          open: isLast ? close - 0.05 : c.open,
          high: isLast ? Math.max(c.high, close + 0.05) : c.high,
          low: isLast ? Math.min(c.low, close - 0.1) : c.low,
          ema9: isLast ? close * 1.002 : c.ema9,
          ema21: isLast ? close * 1.001 : c.ema21,
          vwap: isLast ? close * 1.003 : c.vwap,
          rvol20: isLast ? 1.4 : c.rvol20,
          volumeZ: isLast ? 0.8 : c.volumeZ,
          er5: isLast ? 0.55 : c.er5,
          er20: isLast ? 0.52 : c.er20,
          adx14: isLast ? 26 : c.adx14,
          rsi14: isLast ? 48 : c.rsi14,
          zScore20: isLast ? -0.6 : c.zScore20,
          atrPct20Norm: isLast ? 0.95 : c.atrPct20Norm,
          obsRangeImpactZ: isLast ? -0.2 : c.obsRangeImpactZ,
          regime: isLast ? ('Consolidation' as const) : c.regime,
        };
      });

    // Helper: permissive config so we isolate BOLLINGER_GATE directly after EV_GATE
    const mrCfg = {
      ...STRATEGIES['mean-reversion'],
      sleeveMode: 'live' as const,
      confidenceThreshold: 0.25,
      metaThreshold: 0.1,
      useEvKellyGate: false,
      useCzarFactor: false,
      useLiveQuantSignals: false,
      useBreadthFilter: false,
      useTimeOfDayFilter: false,
      useAdxRegimeGate: false,
      useVwapAnchor: false,
      useBetaResidualSpread: false,
    };
    const wideMr = makeSeries({ pctB: 0.35, curHalf: 4.0, prev3Half: 2.0, priorHalf: 1.0 });
    const wideMrDec = evaluateModel('AAPL', wideMr, mrCfg, getDefaultWeightsForStrategy('mean-reversion'), false, 0);
    expect(wideMrDec.action).toBe('HOLD');
    expect(wideMrDec.czarAttribution?.blockedStage).toBe('BOLLINGER_GATE');

    const collapsingMr = makeSeries({ pctB: 0.35, curHalf: 0.8, prev3Half: 1.0, priorHalf: 1.0 });
    const collapsingMrDec = evaluateModel('AAPL', collapsingMr, mrCfg, getDefaultWeightsForStrategy('mean-reversion'), false, 0);
    expect(collapsingMrDec.action).toBe('HOLD');
    expect(collapsingMrDec.czarAttribution?.blockedStage).toBe('BOLLINGER_GATE');

    const cleanMr = makeSeries({ pctB: 0.35, curHalf: 1.0, prev3Half: 1.0, priorHalf: 1.0 });
    const cleanMrDec = evaluateModel('AAPL', cleanMr, mrCfg, getDefaultWeightsForStrategy('mean-reversion'), false, 0);
    expect(cleanMrDec.czarAttribution?.blockedStage).not.toBe('BOLLINGER_GATE');

    const ensCfg = { ...mrCfg, id: 'regime-ensemble' as const };
    const lowPctB = makeSeries({ pctB: 0.62, curHalf: 1.0, prev3Half: 1.0, priorHalf: 1.0 });
    const ensLowDec = evaluateModel('AAPL', lowPctB, ensCfg, getDefaultWeightsForStrategy('regime-ensemble'), false, 0);
    expect(ensLowDec.action).toBe('HOLD');
    expect(ensLowDec.czarAttribution?.blockedStage).toBe('BOLLINGER_GATE');

    const highPctB = makeSeries({ pctB: 0.82, curHalf: 1.0, prev3Half: 1.0, priorHalf: 1.0 });
    const ensHighDec = evaluateModel('AAPL', highPctB, ensCfg, getDefaultWeightsForStrategy('regime-ensemble'), false, 0);
    expect(ensHighDec.czarAttribution?.blockedStage).not.toBe('BOLLINGER_GATE');

    const npCfg = { ...mrCfg, id: 'neural-perceptron' as const };
    const npLowDec = evaluateModel('AAPL', lowPctB, npCfg, getDefaultWeightsForStrategy('neural-perceptron'), false, 0);
    expect(npLowDec.czarAttribution?.blockedStage).not.toBe('BOLLINGER_GATE');
  });

  it('enforces ORDER_FLOW_GATE on mean-reversion (vwapReclaim || session CVD tilt >= 0.05) without altering trend sleeves', () => {
    const { rawCandles } = generateRawSeries('AAPL', 80, 419);
    const base = enrichMarketIntelligence(rawCandles);
    const buildFlowSeries = (opts: { clvTail: number; vwapReclaim: boolean }) =>
      base.map((c, idx) => {
        const isLast = idx === base.length - 1;
        const isPrev1 = idx === base.length - 2;
        const isPrev2 = idx === base.length - 3;
        const clv = isLast ? opts.clvTail : isPrev1 || isPrev2 ? -0.45 : -0.4;
        const mid = c.close;
        return {
          ...c,
          isRegularHours: true,
          timestamp: idx >= base.length - 4 ? '10-15 11:30' : '10-14 15:45',
          bbMiddle20: mid,
          bbUpper20: mid + 1.0,
          bbLower20: mid - 1.0,
          close: isLast ? mid - 0.3 : c.close,
          open: isLast ? mid - 0.35 : c.open,
          high: isLast ? mid + 0.1 : c.high,
          low: isLast ? mid - 0.5 : c.low,
          volume: 10000,
          clv,
          vwapReclaim: isLast ? opts.vwapReclaim : false,
          ema9: isLast ? mid * 1.001 : c.ema9,
          ema21: isLast ? mid * 1.002 : c.ema21,
          vwap: isLast ? mid * 1.003 : c.vwap,
          rvol20: isLast ? 1.4 : c.rvol20,
          volumeZ: isLast ? 0.8 : c.volumeZ,
          er5: isLast ? 0.55 : c.er5,
          er20: isLast ? 0.52 : c.er20,
          adx14: isLast ? 26 : c.adx14,
          rsi14: isLast ? 48 : c.rsi14,
          zScore20: isLast ? -0.9 : c.zScore20,
          atrPct20Norm: isLast ? 0.95 : c.atrPct20Norm,
          obsRangeImpactZ: isLast ? -0.2 : c.obsRangeImpactZ,
          regime: isLast ? ('Consolidation' as const) : c.regime,
        };
      });

    const mrCfg = {
      ...STRATEGIES['mean-reversion'],
      sleeveMode: 'live' as const,
      confidenceThreshold: 0.25,
      metaThreshold: 0.1,
      useEvKellyGate: false,
      useCzarFactor: false,
      useLiveQuantSignals: false,
      useBreadthFilter: false,
      useTimeOfDayFilter: false,
      useAdxRegimeGate: false,
      useVwapAnchor: false,
      useBetaResidualSpread: false,
    };

    // Selling flow with no reclaim -> blocked by ORDER_FLOW_GATE
    const blockedMr = buildFlowSeries({ clvTail: -0.6, vwapReclaim: false });
    const blockedDec = evaluateModel('AAPL', blockedMr, mrCfg, getDefaultWeightsForStrategy('mean-reversion'), false, 0);
    expect(blockedDec.action).toBe('HOLD');
    expect(blockedDec.czarAttribution?.blockedStage).toBe('ORDER_FLOW_GATE');

    // Strong positive CVD turn (tilt >= +0.05) -> clears ORDER_FLOW_GATE
    const tiltPassMr = buildFlowSeries({ clvTail: 0.9, vwapReclaim: false });
    const tiltPassDec = evaluateModel('AAPL', tiltPassMr, mrCfg, getDefaultWeightsForStrategy('mean-reversion'), false, 0);
    expect(tiltPassDec.czarAttribution?.blockedStage).not.toBe('ORDER_FLOW_GATE');

    // Explicit VWAP reclaim bypasses negative CVD tilt -> clears ORDER_FLOW_GATE
    const reclaimPassMr = buildFlowSeries({ clvTail: -0.6, vwapReclaim: true });
    const reclaimPassDec = evaluateModel('AAPL', reclaimPassMr, mrCfg, getDefaultWeightsForStrategy('mean-reversion'), false, 0);
    expect(reclaimPassDec.czarAttribution?.blockedStage).not.toBe('ORDER_FLOW_GATE');

    // Trend sleeves remain untouched by ORDER_FLOW_GATE
    const npCfg = { ...mrCfg, id: 'neural-perceptron' as const };
    const npDec = evaluateModel('AAPL', blockedMr, npCfg, getDefaultWeightsForStrategy('neural-perceptron'), false, 0);
    expect(npDec.czarAttribution?.blockedStage).not.toBe('ORDER_FLOW_GATE');

    const ensCfg = { ...mrCfg, id: 'regime-ensemble' as const };
    const ensDec = evaluateModel('AAPL', blockedMr, ensCfg, getDefaultWeightsForStrategy('regime-ensemble'), false, 0);
    expect(ensDec.czarAttribution?.blockedStage).not.toBe('ORDER_FLOW_GATE');
  });
});

describe('Timestamp-aligned WFO, quant snapshot parity, and sleeve exit/routing fixes', () => {
  it('aligns cross-sectional quant snapshots strictly by exact timestamp when symbol histories start on different offsets', () => {
    const spyRaw = generateRawSeries('SPY', 90, 71).rawCandles;
    const nvdaRaw = generateRawSeries('NVDA', 90, 72).rawCandles;
    const aaplRaw = generateRawSeries('AAPL', 90, 73).rawCandles;
    // Offset NVDA start by 12 bars so array index 50 points to a different timestamp than SPY
    const panel = {
      SPY: enrichMarketIntelligence(spyRaw),
      NVDA: enrichMarketIntelligence(nvdaRaw.slice(12)),
      AAPL: enrichMarketIntelligence(aaplRaw),
    };
    const { seriesBySymbol } = computeCausalQuantSeriesForPanel(panel, { maxTailBars: 100 });
    const targetTs = spyRaw[55].timestamp;
    const aligned = extractQuantSnapshotsAtTimestamp(seriesBySymbol, targetTs);
    expect(aligned.SPY?.timestamp).toBe(targetTs);
    expect(aligned.NVDA?.timestamp).toBe(targetTs);
    expect(aligned.AAPL?.timestamp).toBe(targetTs);
    // NVDA started 12 bars later so its causal history depth at targetTs is 12 bars shorter
    expect(aligned.NVDA.sampleBars).toBe(aligned.SPY.sampleBars - 12);
  });

  it('prevents lookahead and cross-timestamp slippage corruption when symbols in runPortfolioWalkForward are misaligned', () => {
    const spyRaw = generateRawSeries('SPY', 120, 211).rawCandles;
    const nvdaRaw = generateRawSeries('NVDA', 120, 212).rawCandles;
    const msftRaw = generateRawSeries('MSFT', 120, 213).rawCandles;
    // Inject shifted start offset on NVDA and post-close extended-hours tail bar
    const nvdaShifted = [
      ...nvdaRaw.slice(10),
      {
        ...nvdaRaw[nvdaRaw.length - 1],
        index: 110,
        timestamp: '12-24 13:45',
        isRegularHours: false,
        volume: 150,
      },
    ];
    const customDs = {
      SPY: { rawCandles: spyRaw, fingerprint: 'test-spy' },
      NVDA: { rawCandles: nvdaShifted, fingerprint: 'test-nvda' },
      MSFT: { rawCandles: msftRaw, fingerprint: 'test-msft' },
    };
    const summaries = runPortfolioWalkForward(
      100000,
      120,
      65,
      2,
      customDs,
      undefined,
      DEFAULT_RISK_LIMITS,
      ['SPY', 'NVDA', 'MSFT']
    );
    expect(summaries.length).toBe(3);
    for (const s of summaries) {
      // Aligned RTH timeline strips extended-hours bars and keeps common timestamps finite
      expect(s.horizonBars).toBeLessThan(120);
      expect(Number.isFinite(s.oosSlippage)).toBe(true);
      expect(s.oosSlippage).toBeGreaterThanOrEqual(-5);
    }
  });

  it('keeps regime-ensemble Czar 2.1 observational by default and prevents elasticRallyLock from clipping sub-0.6% mean-reversion winners', () => {
    expect(STRATEGIES['regime-ensemble'].czarIntegrationMode).toBe('observational');
    expect(STRATEGIES['regime-ensemble'].useCzarFactor).toBe(true);
    expect(STRATEGIES['regime-ensemble'].useLiveQuantSignals).toBe(true);
    expect(STRATEGIES['neural-perceptron'].czarIntegrationMode).toBe('active');
    expect(STRATEGIES['mean-reversion'].czarIntegrationMode).toBe('observational');
    expect(STRATEGIES['mean-reversion'].useCzarFactor).toBe(false);

    const base = enrichMarketIntelligence(generateRawSeries('AAPL', 80, 95).rawCandles);
    const stalled = base.map((b, idx) =>
      idx === base.length - 1
        ? {
            ...b,
            zScore20: -0.2,
            czarFactor: 1.4,
            czarYield: 0.02,
            czarFracturePower: -0.15,
            czarElasticEnergy: 2.2,
          }
        : b
    );
    const lastClose = stalled[stalled.length - 1].close;
    // +0.30% unrealized profit should NOT trigger premature elasticRallyLock exit (old 0.002 floor)
    const holdDec = evaluateModel(
      'AAPL',
      stalled,
      { ...STRATEGIES['mean-reversion'], useCzarFactor: true, czarIntegrationMode: 'active' },
      getDefaultWeightsForStrategy('mean-reversion'),
      true,
      0.003,
      undefined,
      { barsHeld: 3, avgEntryPrice: lastClose / 1.003, highWaterPrice: lastClose }
    );
    expect(holdDec.action).toBe('HOLD');
  });
});

