import { describe, expect, it } from 'vitest';
import {
  computeCompetingRisksSessionSplit,
  computeCzarVetoOnlyShadow,
  computeLiquidityImpactShadowLab,
  computeMetaCalibrationShadowLab,
} from '../src/engine/intelligence/shadowLabs';
import type { WfoShadowRow } from '../src/engine/intelligence/shadowCsvAnalyzer';
import { reconcileBrokerHoldings } from '../src/server/alpacaOms';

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
});
