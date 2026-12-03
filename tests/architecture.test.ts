import { describe, expect, it } from 'vitest';
import {
  generateRawSeries,
  generateSampleScenarioSeries,
  parseHistoricalOhlcvCsv,
  SYMBOL_LIST,
} from '../src/engine/data/marketData';
import { computeMarketBreadth } from '../src/engine/intelligence/breadth';
import {
  buildSimulatedDiscoveredBars,
  buildSimulatedDiscoverySnapshots,
  rankDiscoveryMovers,
} from '../src/engine/intelligence/discovery';
import { enrichMarketIntelligence } from '../src/engine/intelligence/indicators';
import { rankMarketOpportunities } from '../src/engine/intelligence/scanner';
import {
  computePortfolioStats,
  computeTotalEquity,
  createInitialPortfolio,
  executeOrder,
  markToMarketAndRecord,
  runDiscoveredSymbolWalkForward,
  runPortfolioWalkForward,
  runWalkForwardMatrix,
  stepAISignals,
} from '../src/engine/portfolio';
import { DEFAULT_RISK_LIMITS } from '../src/engine/risk';
import {
  adaptMetaWeights,
  adaptPerceptronWeights,
  computeAtrScaledRiskGuards,
  DEFAULT_META_WEIGHTS,
  DEFAULT_WEIGHTS,
  evaluateModel,
  STRATEGIES,
} from '../src/engine/strategies';
import type { Candle, SymbolId } from '../src/engine/types';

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

    const parsed = parseHistoricalOhlcvCsv(rows.join('\n'), 'nvda_real.csv');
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

    expect(run1).toHaveLength(18);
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
      { metaWeights: DEFAULT_META_WEIGHTS, barsHeld: 10 }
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
      avgEntryPrice: openedBar.close,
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
});


