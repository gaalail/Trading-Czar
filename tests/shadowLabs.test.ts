import { describe, expect, it } from 'vitest';
import {
  createInitialCompetingRisksState,
  evaluateCompetingRisksShadow,
} from '../src/engine/intelligence/competingRisks';
import {
  computeCompetingRisksSessionSplit,
  computeCzarVetoOnlyShadow,
  computeLiquidityImpactShadowLab,
  computeMetaCalibrationShadowLab,
} from '../src/engine/intelligence/shadowLabs';
import {
  computeCpcvShadowReport,
  computeImpactHawkesShadowReport,
  computeNcoShadowReport,
} from '../src/engine/intelligence/advancedShadowLabs';
import type { WfoShadowRow } from '../src/engine/intelligence/shadowCsvAnalyzer';
import { STRATEGIES } from '../src/engine/strategies';
import {
  parseOriginStrategyFromClientOrderId,
  reconcileBrokerHoldings,
} from '../src/server/alpacaOms';

function makeRow(overrides: Partial<WfoShadowRow> = {}): WfoShadowRow {
  return {
    rowNumber: 1,
    scope: 'LIVE',
    strategy: 'regime-ensemble',
    symbol: 'AAPL',
    openedAt: '12-21 12:15',
    openedDate: '12-21',
    openedTime: '12:15',
    openedIndex: 100,
    status: 'RESOLVED',
    finalAction: 'HOLD',
    blockedStage: 'META_LABELER',
    admissionEffect: 'pass-unchanged',
    preCzarProb: 0.62,
    postCzarProb: 0.63,
    czarScoreDelta: 0.05,
    czarSizeScale: 1.0,
    metaPassProb: 0.35,
    metaUncensoredProb: null,
    metaSessionCensoring: null,
    czarVetoOnlyAction: 'PASS',
    netEvBps: 12,
    czarFactor: 0.5,
    czarYield: 0.01,
    czarElasticEnergy: 0.6,
    czarFracturePower: 0.02,
    czarLiquidityFriction: 1.2,
    czarLiquidityRegime: 'neutral',
    czarElasticState: 'neutral',
    czarTrendDelta: 0.01,
    czarVolZ: 0.1,
    czarRegimeScale: 1.0,
    regime: 'Trend Up',
    atrNorm: 0.9,
    breadthSupport: 0.55,
    volumeSource: 'yahoo-consolidated',
    obsRangeImpactZ: 0.1,
    obsReturnImpactZ: 0.1,
    obsSectorBench: 'XLK',
    obsSectorRes4Bps: 5,
    rle: 0.02,
    rleZ: 0.1,
    rleRankPct: 50,
    rlePersistence: 0.1,
    rleInfoRatio: 0.2,
    laa: 0.1,
    cis: 0.1,
    vtp: 0,
    preQuantProb: 0.62,
    postQuantProb: 0.63,
    quantScoreDelta: 0,
    quantSizeScale: 1,
    quantAdmissionEffect: 'pass-unchanged',
    crHorizonBars: 8,
    crRemainingMin: 120,
    crTruncationMode: 'EOD',
    crPTp: 0.2,
    crPSl: 0.1,
    crPSurv: 0.7,
    crPTruncPos: 0.5,
    crPWin: 0.45,
    crPLoss: 0.55,
    crNetEvBps: 10,
    crBrier: 0.25,
    exitReason: 'EOD',
    barsHeld: 6,
    virtualNetPnlPct: 0.15,
    outcomeLabel: 1,
    ...overrides,
  };
}

describe('Shadow Labs Analytics', () => {
  it('computes Murphy decomposition, uncensored counterfactual, and target benchmarks', () => {
    const rows: WfoShadowRow[] = [
      makeRow({ openedAt: '12-21 15:00', openedTime: '15:00', metaPassProb: 0.25, outcomeLabel: 0, virtualNetPnlPct: -0.2 }),
      makeRow({ openedAt: '12-21 15:00', openedTime: '15:00', symbol: 'MSFT', metaPassProb: 0.28, outcomeLabel: 0, virtualNetPnlPct: -0.05 }),
      makeRow({ openedAt: '12-21 13:00', openedTime: '13:00', symbol: 'XOM', metaPassProb: 0.42, outcomeLabel: 1, virtualNetPnlPct: 0.08 }),
      makeRow({ openedAt: '12-21 12:15', openedTime: '12:15', symbol: 'CVX', metaPassProb: 0.48, outcomeLabel: 1, virtualNetPnlPct: 0.35 }),
      makeRow({ openedAt: '12-21 12:15', openedTime: '12:15', symbol: 'GE', metaPassProb: 0.52, outcomeLabel: 1, virtualNetPnlPct: 0.42 }),
    ];
    const [all] = computeMetaCalibrationShadowLab(rows);
    expect(all.strategy).toBe('ALL');
    expect(all.auc).toBe(1);
    expect(all.uncensoredAvgPredPct!).toBeGreaterThan(all.avgPredPct);
    expect(all.recenteredBrier).toBeLessThan(all.brier);
    expect(all.plattBrier).toBeLessThanOrEqual(all.brier);
    expect(all.metaCorrPnl).toBeGreaterThan(0.8);
    expect(all.targets.find((t) => t.thresholdPct === 0.2)?.ratePct).toBe(40);
    expect(all.uniqueBars).toBe(3);
  });

  it('isolates Czar veto-only decisions and avoids double-counting Czar x Quant overlaps', () => {
    const rows: WfoShadowRow[] = [
      makeRow({ admissionEffect: 'admitted-by-czar', quantAdmissionEffect: 'admitted-by-quant', virtualNetPnlPct: 0.2, outcomeLabel: 1 }),
      makeRow({ admissionEffect: 'pass-unchanged', quantAdmissionEffect: 'admitted-by-quant', virtualNetPnlPct: 0.3, outcomeLabel: 1 }),
      makeRow({ admissionEffect: 'rejected-by-czar-score', quantAdmissionEffect: 'fail-unchanged', virtualNetPnlPct: 0.05, outcomeLabel: 1 }),
      makeRow({ blockedStage: 'CZAR_HARD_VETO', czarVetoOnlyAction: 'HOLD', admissionEffect: 'pass-unchanged', virtualNetPnlPct: -0.4, outcomeLabel: 0 }),
    ];
    const report = computeCzarVetoOnlyShadow(rows);
    expect(report.isolatedCrossTab.find((b) => b.key === 'both-admitted')?.count).toBe(1);
    expect(report.isolatedCrossTab.find((b) => b.key === 'czar-only-admitted')).toBeUndefined();
    expect(report.isolatedCrossTab.find((b) => b.key === 'quant-only-admitted')?.count).toBe(1);
    expect(report.vetoOnlySummary.find((b) => b.key === 'veto-only-hold')?.count).toBe(1);
  });

  it('demeans liquidity regimes to catch sleeve-mix confounding and splits participation by window', () => {
    const rows: WfoShadowRow[] = [
      // Momentum averages negative, holds participation in morning SL
      makeRow({ strategy: 'neural-perceptron', openedAt: '12-21 10:15', openedTime: '10:15', czarLiquidityRegime: 'participation', exitReason: 'SL', virtualNetPnlPct: -0.5, outcomeLabel: 0 }),
      makeRow({ strategy: 'neural-perceptron', openedAt: '12-21 12:30', openedTime: '12:30', czarLiquidityRegime: 'participation', virtualNetPnlPct: 0.2, outcomeLabel: 1 }),
      makeRow({ strategy: 'neural-perceptron', openedAt: '12-21 13:00', openedTime: '13:00', czarLiquidityRegime: 'fragile-vacuum', virtualNetPnlPct: -0.3, outcomeLabel: 0 }),
      // Mean-reversion holds absorption
      makeRow({ strategy: 'mean-reversion', symbol: 'JNJ', openedAt: '12-21 12:30', openedTime: '12:30', czarLiquidityRegime: 'absorption', virtualNetPnlPct: 0.25, outcomeLabel: 1 }),
      makeRow({ strategy: 'mean-reversion', symbol: 'PG', openedAt: '12-21 13:00', openedTime: '13:00', czarLiquidityRegime: 'fragile-vacuum', virtualNetPnlPct: -0.1, outcomeLabel: 0 }),
    ];
    const report = computeLiquidityImpactShadowLab(rows);
    const part = report.byRegime.find((r) => r.regime === 'participation')!;
    const fv = report.byRegime.find((r) => r.regime === 'fragile-vacuum')!;
    expect(part.slHits).toBe(1);
    expect(fv.rawAvgPct!).toBeLessThan(0);
    expect(report.participationByWindow.find((w) => w.key === 'part-morning')?.count).toBe(1);
    expect(report.participationByWindow.find((w) => w.key === 'part-midday')?.count).toBe(1);
  });

  it('splits Competing-Risks metrics into Morning, Midday, and Late windows', () => {
    const rows: WfoShadowRow[] = [
      makeRow({ strategy: 'neural-perceptron', openedTime: '10:30', crNetEvBps: 25, crPWin: 0.7, virtualNetPnlPct: -0.4, outcomeLabel: 0 }),
      makeRow({ strategy: 'neural-perceptron', openedTime: '12:30', crNetEvBps: 25, crPWin: 0.7, virtualNetPnlPct: 0.4, outcomeLabel: 1 }),
      makeRow({ strategy: 'neural-perceptron', openedTime: '15:00', crNetEvBps: -10, crPWin: 0.3, virtualNetPnlPct: -0.1, outcomeLabel: 0 }),
    ];
    const split = computeCompetingRisksSessionSplit(rows);
    const momMorning = split.find((r) => r.strategy === 'neural-perceptron' && r.windowKey === 'MORNING');
    const momMidday = split.find((r) => r.strategy === 'neural-perceptron' && r.windowKey === 'MIDDAY');
    expect(momMorning?.evPosAvgPct).toBe(-0.4);
    expect(momMidday?.evPosAvgPct).toBe(0.4);
  });

  it('surfaces Alpaca broker day P&L, latest order date, and position unrealized P&L in reconciliation', () => {
    const snap = reconcileBrokerHoldings({
      deskTargets: {},
      brokerConnected: true,
      paperOnlyLocked: true,
      brokerAccount: {
        equity: '104830.84',
        last_equity: '105250.00',
        long_market_value: '204939.10',
        short_market_value: '0',
        cash: '-100108.26',
        buying_power: '4722.58',
      },
      brokerPositions: [
        {
          symbol: 'AMD',
          qty: '49',
          side: 'long',
          avg_entry_price: '120.00',
          current_price: '118.50',
          market_value: '5806.50',
          unrealized_pl: '-73.50',
          unrealized_intraday_pl: '-49.00',
        },
      ],
      allRecentOrders: [
        { symbol: 'AMD', side: 'buy', type: 'market', created_at: '2026-12-17T15:30:00Z' },
      ],
    });
    expect(snap.brokerDayPnl).toBe(-419.16);
    expect(snap.latestBrokerOrderDate).toBe('2026-12-17');
    expect(snap.positionDiffs[0]?.status).toBe('BROKER_ONLY');
    expect(snap.positionDiffs[0]?.unrealizedIntradayPl).toBe(-49);
  });

  it('respects asymmetric TP > SL barrier geometry in marginal Competing-Risks first-passage hazard', () => {
    const cr = evaluateCompetingRisksShadow({
      candle: {
        index: 139,
        timestamp: '12-21 10:15',
        isRegularHours: true,
        open: 100,
        high: 100.5,
        low: 99.6,
        close: 100,
        volume: 100000,
        regime: 'Trend Up',
        sessionWindow: 'Open Drive',
        ema9: 99.8,
        ema21: 99.5,
        rsi14: 58,
        macdHist: 0.05,
        zScore20: 0.6,
        bbUpper20: 101,
        bbMiddle20: 100,
        bbLower20: 99,
        atr14: 0.45,
        volumeZ: 0.5,
        vwap: 99.9,
        vwapDistancePct: 0.001,
        adx14: 25,
        plusDi14: 28,
        minusDi14: 14,
        er5: 0.5,
        er20: 0.5,
        atrPct20Norm: 1.0,
        czarTrendDelta: 0.02,
      },
      config: STRATEGIES['neural-perceptron'],
      guards: { stopLossPct: 0.0147, takeProfitPct: 0.0258, sizeScale: 1 },
      effectiveMaxBars: 16,
      postCzarBuyProb: 0.7,
      state: createInitialCompetingRisksState(),
    });
    expect(cr.pSlBeforeTp).toBeGreaterThan(cr.pTpBeforeSl);
    expect(cr.pTpBeforeSl + cr.pSlBeforeTp + cr.survivalProbH).toBeCloseTo(1, 3);
    expect(cr.pTpBeforeSl).toBeLessThan(0.2);
  });

  it('parses originating sleeve IDs and reconciles adopted broker positions cleanly', () => {
    expect(parseOriginStrategyFromClientOrderId('paper-mean-reversion-DHI-139-BUY-21')).toBe('mean-reversion');
    expect(parseOriginStrategyFromClientOrderId('paper-neural-perceptron-AMD-139-BUY-1')).toBe('neural-perceptron');
    expect(parseOriginStrategyFromClientOrderId('czar-stop-AMD-49-49304-abc')).toBeNull();

    const snap = reconcileBrokerHoldings({
      deskTargets: {},
      adoptedBrokerPositions: [
        {
          symbol: 'AMD',
          qty: 49,
          avgEntryPrice: 488.06,
          originStrategyId: 'neural-perceptron',
          originClientOrderId: 'paper-neural-perceptron-AMD-139-BUY-1',
          priorStopPrice: 493.04,
          protectiveStopPrice: 484.92,
          belowPriorStop: true,
          adoptedAtIso: '2026-12-22T05:00:00Z',
        },
      ],
      brokerConnected: true,
      paperOnlyLocked: true,
      brokerPositions: [
        { symbol: 'AMD', qty: '49', side: 'long', avg_entry_price: '488.06', current_price: '492.30' },
      ],
      openBrokerOrders: [
        { id: 'st-1', symbol: 'AMD', side: 'sell', type: 'stop', qty: '49', stop_price: '484.92' },
      ],
    });
    expect(snap.discrepancyCount).toBe(0);
    expect(snap.adoptedCount).toBe(1);
    expect(snap.positionDiffs[0]?.status).toBe('ADOPTED');
    expect(snap.positionDiffs[0]?.originStrategyId).toBe('neural-perceptron');
    expect(snap.positionDiffs[0]?.belowPriorStop).toBe(true);
    expect(snap.positionDiffs[0]?.protectiveStopOrderId).toBe('st-1');
  });

  it('computes CPCV on openedAt timestamp axis with purging, embargo, and label uniqueness when openedIndex is constant', () => {
    const times = [
      '09:30', '09:45', '10:00', '10:15', '10:30', '10:45',
      '11:00', '11:15', '11:30', '11:45', '12:00', '12:15',
      '12:30', '12:45', '13:00', '13:15', '13:30', '13:45',
    ];
    const rows: WfoShadowRow[] = [];
    for (let i = 0; i < times.length; i++) {
      // Constant openedIndex=139 simulates live CSV snapshot; overlapping barsHeld=2 forces purging & U<1
      const t = times[i];
      rows.push(
        makeRow({
          symbol: 'AAPL',
          openedAt: `12-21 ${t}`,
          openedDate: '12-21',
          openedTime: t,
          openedIndex: 139,
          barsHeld: 2,
          metaPassProb: i % 2 === 0 ? 0.62 : 0.34,
          virtualNetPnlPct: i % 2 === 0 ? 0.25 : -0.22,
          outcomeLabel: i % 2 === 0 ? 1 : 0,
        }),
        makeRow({
          symbol: 'MSFT',
          openedAt: `12-21 ${t}`,
          openedDate: '12-21',
          openedTime: t,
          openedIndex: 139,
          barsHeld: 2,
          metaPassProb: i % 2 === 0 ? 0.58 : 0.31,
          virtualNetPnlPct: i % 2 === 0 ? 0.18 : -0.19,
          outcomeLabel: i % 2 === 0 ? 1 : 0,
        })
      );
    }

    const report = computeCpcvShadowReport(rows, { numGroups: 6, testGroups: 2, embargoBars: 2 });
    expect(report.usedTimestampAxis).toBe(true);
    expect(report.totalBars).toBe(19);
    expect(report.globalMeanUniqueness).toBeLessThan(0.5);
    const all = report.byStrategy.find((s) => s.strategy === 'ALL')!;
    expect(all).toBeDefined();
    expect(all.splitCount).toBe(15);
    expect(all.avgPurgedCount).toBeGreaterThan(0);
    expect(all.avgEmbargoedCount).toBeGreaterThan(0);
    expect(all.purgedOosBrier).toBeGreaterThanOrEqual(0);
    expect(all.purgedOosBrier).toBeLessThanOrEqual(1);
    expect(all.deltaBrierVsCausalBaseline).toBeCloseTo(
      all.purgedOosBrier - all.causalBaseRateOosBrier,
      3
    );
    expect(all.dependenceLevels.uniqueSymbols).toBe(2);
    expect(all.dependenceLevels.uniqueTradingDays).toBe(1);
    expect(all.dependenceLevels.uniqueBars).toBe(18);
    expect(report.provenance.datasetFingerprint).toMatch(/^cv-[0-9a-f]{8}$/);
    expect(report.provenance.tier).toBe('TIER_1_SCREENING');
    expect(report.signalComparison.some((s) => s.signal === 'CF2')).toBe(true);
    expect(report.signalComparison.some((s) => s.signal === 'MetaPassProb')).toBe(true);
    expect(all.effectiveSamples).toBeLessThan(all.sampleCount);
  });

  it('clusters correlated symbols in NCO with weights summing to 100% and tilts toward lower-vol defensive names', () => {
    const times = ['09:30', '09:45', '10:00', '10:15', '10:30', '10:45', '11:00', '11:15'];
    const wave = [-0.8, 0.9, -0.7, 0.85, -0.6, 0.75, -0.9, 0.8];
    const calm = [0.08, 0.05, 0.09, 0.04, 0.07, 0.06, 0.05, 0.08];
    const alt = [0.12, -0.10, 0.11, -0.08, 0.09, -0.07, 0.10, -0.09];
    const rows: WfoShadowRow[] = [];
    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      rows.push(
        makeRow({ symbol: 'AMD', openedAt: `12-21 ${t}`, openedTime: t, openedIndex: 139, virtualNetPnlPct: wave[i], outcomeLabel: wave[i] > 0 ? 1 : 0, exitReason: wave[i] < 0 ? 'SL' : 'EOD' }),
        makeRow({ symbol: 'NVDA', openedAt: `12-21 ${t}`, openedTime: t, openedIndex: 139, virtualNetPnlPct: wave[i] * 1.05, outcomeLabel: wave[i] > 0 ? 1 : 0, exitReason: wave[i] < 0 ? 'SL' : 'EOD' }),
        makeRow({ symbol: 'JNJ', openedAt: `12-21 ${t}`, openedTime: t, openedIndex: 139, virtualNetPnlPct: calm[i], outcomeLabel: 1 }),
        makeRow({ symbol: 'PG', openedAt: `12-21 ${t}`, openedTime: t, openedIndex: 139, virtualNetPnlPct: alt[i], outcomeLabel: alt[i] > 0 ? 1 : 0 })
      );
    }

    const nco = computeNcoShadowReport(rows, { minBarsPerSymbol: 3 });
    expect(nco).not.toBeNull();
    expect(nco!.symbolCount).toBe(4);
    expect(nco!.clusters.length).toBeGreaterThanOrEqual(2);
    const totalOuterWt = nco!.clusters.reduce((s, c) => s + c.outerWeightPct, 0);
    expect(totalOuterWt).toBeCloseTo(100, 0);
    const ncoScheme = nco!.comparisons.find((c) => c.scheme === 'NCO')!;
    const eqScheme = nco!.comparisons.find((c) => c.scheme === 'Equal-Weight')!;
    expect(ncoScheme.barVolPct).toBeLessThan(eqScheme.barVolPct);
  });

  it('fits causal discrete Hawkes without future-exit leakage and conserves excitation bucket counts', () => {
    const times = [
      '09:30', '09:45', '10:00', '10:15', '10:30',
      '11:45', '12:00', '12:15', '13:30', '14:45',
    ];
    const rows: WfoShadowRow[] = times.map((t, i) =>
      makeRow({
        symbol: 'GOOGL',
        strategy: 'neural-perceptron',
        openedAt: `12-21 ${t}`,
        openedTime: t,
        openedIndex: 139,
        barsHeld: i === 0 ? 6 : 1,
        czarVolZ: i < 5 ? 1.4 : -0.3,
        obsReturnImpactZ: i < 5 ? 0.9 : -0.2,
        czarLiquidityFriction: i < 5 ? 0.5 : 1.8,
        exitReason: i < 4 ? 'SL' : 'EOD',
        virtualNetPnlPct: i < 4 ? -0.45 : 0.25,
        outcomeLabel: i < 4 ? 0 : 1,
      })
    );

    const report = computeImpactHawkesShadowReport(rows);
    expect(report).not.toBeNull();
    expect(report!.empiricalImpactExponent).not.toBeNull();
    expect(report!.hawkesEntryFit.branchingRatio).toBeGreaterThanOrEqual(0);
    expect(report!.hawkesEntryFit.llGainVsPoisson).toBeGreaterThanOrEqual(0);
    expect(report!.hawkesLossFit.llGainVsPoisson).toBeGreaterThanOrEqual(0);
    expect(report!.entryExcitationBuckets.reduce((s, b) => s + b.count, 0)).toBe(report!.sampleCount);
    expect(report!.lossExcitationBuckets.reduce((s, b) => s + b.count, 0)).toBe(report!.sampleCount);

    // Mutating the LAST trade into a huge SL cannot alter the first isolated trade's excitation bucket
    const mutatedRows = rows.map((r, i) =>
      i === rows.length - 1 ? { ...r, exitReason: 'SL', virtualNetPnlPct: -1.5, outcomeLabel: 0 } : r
    );
    const mutated = computeImpactHawkesShadowReport(mutatedRows)!;
    // Both runs have >= 1 isolated entry (the very first trade always has zero prior loss/entry excitation)
    expect(mutated.entryExcitationBuckets.find((b) => b.key === 'entry-isolated')!.count).toBe(
      report!.entryExcitationBuckets.find((b) => b.key === 'entry-isolated')!.count
    );
  });
});
