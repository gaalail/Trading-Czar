import { describe, expect, it } from 'vitest';
import { computeCpcvShadowReport } from '../src/engine/intelligence/advancedShadowLabs';
import {
  createInitialCompetingRisksState,
  evaluateCompetingRisksShadow,
} from '../src/engine/intelligence/competingRisks';
import { parseWfoShadowCsv, type WfoShadowRow } from '../src/engine/intelligence/shadowCsvAnalyzer';
import { computeMetaCalibrationShadowLab } from '../src/engine/intelligence/shadowLabs';
import {
  computeCpcvPboDiagnostics,
  computeDeflatedSharpeRatio,
  computeExpectedMaxSharpe,
  computeProbabilisticSharpeRatio,
  computeReturnMoments,
  inverseNormalCdf,
  normalCdf,
} from '../src/engine/intelligence/statisticalValidation';
import { evaluateUniverseEligibility } from '../src/engine/intelligence/universe';
import {
  computeSessionCensoring,
  computeSessionOrderFlowMetrics,
  STRATEGY_LIST,
} from '../src/engine/strategies';
import type { Candle, RawCandle } from '../src/engine/types';

function makeSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return Math.max(1e-7, s / 4294967296);
  };
}

function sampleNormal(rng: () => number): number {
  const u1 = rng();
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function makeShadowRow(overrides: Partial<WfoShadowRow> & { rowNumber: number; openedAt: string }): WfoShadowRow {
  const [d, t] = overrides.openedAt.split(' ');
  return {
    scope: 'OOS',
    strategy: 'regime-ensemble',
    symbol: 'NVDA',
    openedDate: d ?? '',
    openedTime: t ?? '',
    openedIndex: 10,
    status: 'RESOLVED',
    finalAction: 'BUY',
    blockedStage: 'NONE',
    admissionEffect: 'pass',
    preCzarProb: 0.55,
    postCzarProb: 0.56,
    czarScoreDelta: 0.01,
    czarSizeScale: 1,
    metaPassProb: 0.58,
    netEvBps: 5,
    czarFactor: 0.4,
    czarYield: 0.02,
    czarElasticEnergy: 0.8,
    czarFracturePower: 0.01,
    czarLiquidityFriction: 1.0,
    czarLiquidityRegime: 'neutral',
    czarElasticState: 'neutral',
    czarTrendDelta: 0.02,
    czarVolZ: 0.1,
    czarRegimeScale: 1.0,
    regime: 'Trend Up',
    atrNorm: 1.0,
    breadthSupport: 0.2,
    volumeSource: 'alpaca-iex+yahoo',
    obsRangeImpactZ: 0.1,
    obsSectorBench: 'XLK',
    obsSectorRes4Bps: 4,
    rle: 0.2,
    rleZ: 0.5,
    rleRankPct: 70,
    rlePersistence: 0.6,
    rleInfoRatio: 0.4,
    laa: 0.1,
    cis: 0.2,
    vtp: 0.3,
    preQuantProb: 0.55,
    postQuantProb: 0.56,
    quantScoreDelta: 0.01,
    quantSizeScale: 1,
    quantAdmissionEffect: 'pass',
    crHorizonBars: 4,
    crRemainingMin: 120,
    crTruncationMode: 'VERTICAL',
    crPTp: 0.4,
    crPSl: 0.3,
    crPSurv: 0.3,
    crPTruncPos: 0.15,
    crPWin: 0.55,
    crPLoss: 0.45,
    crNetEvBps: 5,
    crBrier: 0.22,
    exitReason: 'TP',
    barsHeld: 1,
    virtualNetPnlPct: 0.4,
    outcomeLabel: 1,
    ...overrides,
  };
}

describe('statisticalValidation (PSR, DSR, CPCV/PBO)', () => {
  it('computes accurate normal CDF and inverse CDF round-trips', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.959964)).toBeCloseTo(0.975, 5);
    expect(normalCdf(-1.644854)).toBeCloseTo(0.05, 5);
    for (const p of [0.001, 0.025, 0.1, 0.5, 0.9, 0.975, 0.999]) {
      const z = inverseNormalCdf(p);
      expect(normalCdf(z)).toBeCloseTo(p, 6);
    }
  });

  it('computes skewness and Pearson kurtosis accurately and handles zero variance', () => {
    const rng = makeSeededRng(42);
    const gaussian = Array.from({ length: 4000 }, () => sampleNormal(rng) * 0.01);
    const moments = computeReturnMoments(gaussian);
    expect(moments).not.toBeNull();
    expect(Math.abs(moments!.skewness)).toBeLessThan(0.15);
    expect(moments!.pearsonKurtosis).toBeGreaterThan(2.7);
    expect(moments!.pearsonKurtosis).toBeLessThan(3.3);
    expect(Math.abs(moments!.excessKurtosis)).toBeLessThan(0.3);

    const flat = computeReturnMoments([0.001, 0.001, 0.001, 0.001]);
    expect(flat?.stdDev).toBe(0);
    expect(flat?.pearsonKurtosis).toBe(3);
  });

  it('reduces DSR to PSR at N=1 and strictly deflates Sharpe as trial count N grows', () => {
    const rng = makeSeededRng(7);
    const returns = Array.from({ length: 200 }, () => 0.002 + 0.01 * sampleNormal(rng));
    const psr = computeProbabilisticSharpeRatio({
      returns,
      periodsPerYear: 252,
      rfAnnual: 0,
    });
    const dsr1 = computeDeflatedSharpeRatio({
      returns,
      periodsPerYear: 252,
      rfAnnual: 0,
      numTrials: 1,
      variancePeriodSr: 0.01,
    });
    const dsr25 = computeDeflatedSharpeRatio({
      returns,
      periodsPerYear: 252,
      rfAnnual: 0,
      numTrials: 25,
      variancePeriodSr: 0.01,
    });
    expect(psr).not.toBeNull();
    expect(dsr1).not.toBeNull();
    expect(dsr25).not.toBeNull();
    expect(dsr1!.dsr).toBeCloseTo(psr!.psr, 8);
    expect(computeExpectedMaxSharpe(25, 0.01)).toBeGreaterThan(computeExpectedMaxSharpe(5, 0.01));
    expect(dsr25!.expectedMaxPeriodSr).toBeGreaterThan(0);
    expect(dsr25!.dsr).toBeLessThan(dsr1!.dsr);
  });

  it('distinguishes planted edge (low PBO) from pure noise (high PBO) and applies purge+embargo', () => {
    const rng = makeSeededRng(99);
    const T = 180;
    const planted: Record<string, number[]> = {
      strong: Array.from({ length: T }, () => 0.006 + 0.005 * sampleNormal(rng)),
      weakA: Array.from({ length: T }, () => -0.002 + 0.008 * sampleNormal(rng)),
      weakB: Array.from({ length: T }, () => -0.003 + 0.008 * sampleNormal(rng)),
      weakC: Array.from({ length: T }, () => -0.001 + 0.008 * sampleNormal(rng)),
    };
    const resPlanted = computeCpcvPboDiagnostics({
      returnsByStrategy: planted,
      periodsPerYear: 252,
      numGroups: 6,
      purgeBars: 3,
      embargoBars: 2,
    });
    expect(resPlanted).not.toBeNull();
    expect(resPlanted!.splitCount).toBe(20);
    expect(resPlanted!.pbo).toBeLessThan(0.15);
    expect(resPlanted!.probNegativeOosSr).toBe(0);
    expect(resPlanted!.splits.some((s) => s.purgedCount > 0)).toBe(true);
    expect(resPlanted!.splits.some((s) => s.embargoedCount > 0)).toBe(true);
    expect(resPlanted!.strategyDsr.strong!.verdict).toBe('ROBUST');
  });
});

describe('CPCV embargo endSeq, early-close censoring, and YYYY-MM-DD session boundaries', () => {
  it('embargoes training bars after a test trade endSeq rather than only its entry barSeq', () => {
    const rows: WfoShadowRow[] = [];
    // 24 distinct chronological bars (0..23), 4 groups -> group size 6
    // In test group 0 (bars 0..5), bar 5 holds for 5 bars (endSeq = 9).
    // With embargoBars = 2, bars 10 and 11 must be embargoed (not just bars 6 and 7).
    for (let i = 0; i < 24; i++) {
      const hh = String(9 + Math.floor((30 + i * 15) / 60)).padStart(2, '0');
      const mm = String((30 + i * 15) % 60).padStart(2, '0');
      const isLongHold = i === 5;
      rows.push(
        makeShadowRow({
          rowNumber: i + 1,
          openedAt: `2026-12-18 ${hh}:${mm}`,
          openedIndex: i,
          barsHeld: isLongHold ? 5 : 1,
          metaPassProb: i % 2 === 0 ? 0.66 : 0.42,
          virtualNetPnlPct: i % 2 === 0 ? 0.5 : -0.35,
          outcomeLabel: i % 2 === 0 ? 1 : 0,
          exitReason: i % 2 === 0 ? 'TP' : 'SL',
        })
      );
    }
    const report = computeCpcvShadowReport(rows, { numGroups: 4, testGroups: 1, embargoBars: 2 });
    const all = report.byStrategy.find((s) => s.strategy === 'ALL');
    expect(all).toBeDefined();
    expect(all!.avgEmbargoedCount).toBeGreaterThan(0);
    // Across 4 single-group test splits, bar 5's extended endSeq=9 adds embargo pressure on bars 10..11
    expect(all!.avgPurgedCount).toBeGreaterThan(0);
  });

  it('uses explicitYear in computeSessionCensoring so Dec 24 early close censors correctly', () => {
    // 2026-12-24 closes at 13:00 ET (flatten 12:45 ET). Bar 12:30 closes at 12:45 ET -> 0 bars left -> censoring = 1.0
    expect(computeSessionCensoring('12-24 12:30', true, 12, 2026)).toBe(1);
    // Without explicitYear, synthetic MM-DD stays on full-day 16:00 ET schedule (12 bars left -> censoring = 0)
    expect(computeSessionCensoring('12-24 12:30', true, 12)).toBe(0);
    // Full date with explicit ET timezone tag carries its own year even without explicitYear
    expect(computeSessionCensoring('2026-12-24 12:30 ET', true, 12)).toBe(1);
    // Naive full-date timestamp without timezone tag fails closed to 0 per risk.ts contract
    expect(computeSessionCensoring('2026-12-24 12:30', true, 12)).toBe(0);
  });

  it('resets computeSessionOrderFlowMetrics cleanly between YYYY-MM-DD sessions', () => {
    const base = {
      open: 100,
      high: 102,
      low: 100,
      close: 102,
      volume: 1000,
      isRegularHours: true,
    };
    const mk = (index: number, timestamp: string, close: number, high: number, low: number, clv: number) =>
      ({ ...base, index, timestamp, close, high, low, clv }) as unknown as Candle;
    const candles: Candle[] = [
      mk(0, '2026-12-23 15:30', 100, 100, 99, -1),
      mk(1, '2026-12-23 15:45', 99, 100, 98, -1),
      mk(2, '2026-12-24 09:30', 102, 102, 100, 1),
    ];
    const flow = computeSessionOrderFlowMetrics(candles);
    expect(flow.sessionBars).toBe(1);
    expect(flow.sessionCvd).toBeCloseTo(1, 5);
  });

  it('does not treat overnight gaps on YYYY-MM-DD bars as intraday bar jumps in eligibility checks', () => {
    const mkRaw = (index: number, timestamp: string, close: number): RawCandle => ({
      index,
      timestamp,
      isRegularHours: true,
      open: close,
      high: close + 0.5,
      low: close - 0.5,
      close,
      volume: 100_000,
      volumeSource: 'yahoo-consolidated',
    });
    const bars: RawCandle[] = [];
    for (let i = 0; i < 35; i++) {
      const hh = String(9 + Math.floor((30 + i * 15) / 60)).padStart(2, '0');
      const mm = String((30 + i * 15) % 60).padStart(2, '0');
      bars.push(mkRaw(i, `2026-12-23 ${hh}:${mm}`, 100));
    }
    // 40% overnight gap on next date — must NOT trigger abnormal intraday jump exclusion
    for (let i = 0; i < 35; i++) {
      const hh = String(9 + Math.floor((30 + i * 15) / 60)).padStart(2, '0');
      const mm = String((30 + i * 15) % 60).padStart(2, '0');
      bars.push(mkRaw(35 + i, `2026-12-24 ${hh}:${mm}`, 140));
    }
    const summary = evaluateUniverseEligibility({ AAPL: bars });
    const rec = summary.records.find((r) => r.symbol === 'AAPL');
    expect(rec).toBeDefined();
    expect(rec!.exclusionReasons.some((e) => e.includes('Abnormal bar jump'))).toBe(false);
    expect(rec!.eligibleForTrading).toBe(true);
  });

  it('parses ET-tagged timestamps properly in evaluateCompetingRisksShadow on early-close days', () => {
    const cfg = STRATEGY_LIST[0];
    const baseCandle = {
      index: 10,
      timestamp: '2026-12-24 12:30 ET',
      open: 100,
      high: 100.5,
      low: 99.5,
      close: 100.1,
      volume: 100000,
      isRegularHours: true,
      atr14: 0.45,
      atrPct20Norm: 1.0,
    } as unknown as Candle;
    const res = evaluateCompetingRisksShadow({
      candle: baseCandle,
      config: cfg,
      guards: { stopLossPct: 0.008, takeProfitPct: 0.014, sizeScale: 1 },
      effectiveMaxBars: 12,
      postCzarBuyProb: 0.55,
      state: createInitialCompetingRisksState(),
    });
    expect(res.truncationMode).toBe('EOD');
    expect(res.remainingMinutesToFlatten).toBe(0);
    expect(res.horizonBars).toBe(1);
  });

  it('splits ISO T-separated OpenedAt timestamps cleanly in parseWfoShadowCsv', () => {
    const csv = [
      'Strategy,Symbol,OpenedAt,Status,FinalAction,BlockedStage,VirtualNetPnlPct',
      'neural-perceptron,AAPL,2026-12-24T14:30,RESOLVED,BUY,NONE,0.25',
    ].join('\n');
    const ds = parseWfoShadowCsv(csv, 'iso-test.csv');
    expect(ds.rows[0].openedDate).toBe('2026-12-24');
    expect(ds.rows[0].openedTime).toBe('14:30');
  });

  it('recovers offline session censoring for naive YYYY-MM-DD CSV timestamps in computeMetaCalibrationShadowLab', () => {
    const rows: WfoShadowRow[] = Array.from({ length: 6 }, (_, i) =>
      makeShadowRow({
        rowNumber: i + 1,
        openedAt: '2026-12-24 12:30',
        openedDate: '2026-12-24',
        openedTime: '12:30',
        openedIndex: i,
        metaPassProb: 0.4,
        metaSessionCensoring: undefined,
        metaUncensoredProb: undefined,
        virtualNetPnlPct: i % 2 === 0 ? 0.2 : -0.15,
        outcomeLabel: i % 2 === 0 ? 1 : 0,
      })
    );
    const [all] = computeMetaCalibrationShadowLab(rows);
    expect(all.censoredRowsCount).toBe(6);
    expect(all.uncensoredAvgPredPct).toBeGreaterThan(all.avgPredPct);
  });
});
