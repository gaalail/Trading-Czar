import { resolveSymbolProfile } from '../data/marketData';
import type {
  RawCandle,
  SymbolId,
  UniverseEligibilityRecord,
  UniverseEligibilitySummary,
} from '../types';

export interface EligibilityFilterConfig {
  minTotalBars: number;
  minRthBars: number;
  minPrice: number;
  minMedianBarDollarVol: number;
  minIexMedianBarDollarVol: number;
  maxZeroRangeRatio: number;
  maxSingleBarJumpPct: number;
  allowBenchmarksInTradable: boolean;
}

export const DEFAULT_ELIGIBILITY_CONFIG: EligibilityFilterConfig = {
  minTotalBars: 60,
  minRthBars: 40,
  minPrice: 10,
  minMedianBarDollarVol: 500_000,
  minIexMedianBarDollarVol: 45_000,
  maxZeroRangeRatio: 0.25,
  maxSingleBarJumpPct: 25,
  allowBenchmarksInTradable: false,
};

function computeMedian(values: ReadonlyArray<number>): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Evaluates a cross-sectional research universe strictly causally using only
 * completed bars to determine which US equities qualify for live trading.
 * Benchmarks (Index/Sector ETFs) remain in the research set for residualization
 * and breadth tracking unless explicitly allowed in tradable execution.
 */
export function evaluateUniverseEligibility(
  marketBySymbol: Record<SymbolId, ReadonlyArray<RawCandle>>,
  configOverride?: Partial<EligibilityFilterConfig>
): UniverseEligibilitySummary {
  const cfg: EligibilityFilterConfig = {
    ...DEFAULT_ELIGIBILITY_CONFIG,
    ...configOverride,
  };

  const symbols = Object.keys(marketBySymbol).sort();
  const records: UniverseEligibilityRecord[] = [];
  let latestTs = '--';

  const sectorBuckets = new Map<string, { researchCount: number; eligibleCount: number }>();
  const capTierDistribution: Record<'Mega' | 'Large' | 'Mid', number> = {
    Mega: 0,
    Large: 0,
    Mid: 0,
  };
  const volatilityTierDistribution: Record<'Low' | 'Moderate' | 'High', number> = {
    Low: 0,
    Moderate: 0,
    High: 0,
  };

  for (const sym of symbols) {
    const bars = marketBySymbol[sym] ?? [];
    const profile = resolveSymbolProfile(sym);
    const isBenchmark = profile.assetClass !== 'Equity';
    const rthBars = bars.filter((b) => b && b.isRegularHours && Number.isFinite(b.close) && b.close > 0);
    const lastBar = bars[bars.length - 1];
    if (lastBar?.timestamp && (latestTs === '--' || lastBar.timestamp > latestTs)) {
      latestTs = lastBar.timestamp;
    }

    const latestClose = lastBar && Number.isFinite(lastBar.close) ? lastBar.close : 0;
    const dollarVols = rthBars.map((b) => b.close * Math.max(0, b.volume));
    const medianBarDollarVol = Number(computeMedian(dollarVols).toFixed(0));

    let zeroBars = 0;
    let maxBarJumpPct = 0;
    const sameSessionRets: number[] = [];
    for (let i = 0; i < rthBars.length; i++) {
      const b = rthBars[i];
      if (b.volume <= 0 || b.high <= b.low) {
        zeroBars += 1;
      }
      if (i > 0) {
        const prev = rthBars[i - 1];
        const prevDay = prev.timestamp.trim().split(/[\sT]+/)[0] ?? '';
        const currDay = b.timestamp.trim().split(/[\sT]+/)[0] ?? '';
        if (prev.close > 0 && prevDay === currDay) {
          const ret = (b.close - prev.close) / prev.close;
          sameSessionRets.push(ret);
          const absPct = Math.abs(ret) * 100;
          if (absPct > maxBarJumpPct) maxBarJumpPct = absPct;
        }
      }
    }

    const zeroRangePct = rthBars.length > 0 ? Number(((zeroBars / rthBars.length) * 100).toFixed(1)) : 100;
    const meanRet =
      sameSessionRets.length > 0
        ? sameSessionRets.reduce((s, v) => s + v, 0) / sameSessionRets.length
        : 0;
    const barVar =
      sameSessionRets.length > 1
        ? sameSessionRets.reduce((s, v) => s + (v - meanRet) ** 2, 0) / (sameSessionRets.length - 1)
        : 0;
    const realizedBarVolBps = Number((Math.sqrt(barVar) * 10000).toFixed(1));

    const exclusionReasons: string[] = [];
    if (isBenchmark && !cfg.allowBenchmarksInTradable) {
      exclusionReasons.push('Reference ETF benchmark (equity-only tradable filter)');
    }
    if (bars.length < cfg.minTotalBars) {
      exclusionReasons.push(`History ${bars.length} < ${cfg.minTotalBars} bars`);
    }
    if (rthBars.length < cfg.minRthBars) {
      exclusionReasons.push(`RTH bars ${rthBars.length} < ${cfg.minRthBars}`);
    }
    if (latestClose < cfg.minPrice) {
      exclusionReasons.push(`Price $${latestClose.toFixed(2)} < $${cfg.minPrice.toFixed(2)}`);
    }

    const isRawIex = lastBar?.volumeSource === 'alpaca-iex';
    const dvFloor = isRawIex ? cfg.minIexMedianBarDollarVol : cfg.minMedianBarDollarVol;
    if (medianBarDollarVol < dvFloor) {
      exclusionReasons.push(
        `Median 15m $Vol $${Math.round(medianBarDollarVol).toLocaleString()} < $${dvFloor.toLocaleString()}`
      );
    }
    if (zeroRangePct / 100 > cfg.maxZeroRangeRatio) {
      exclusionReasons.push(`Flat/zero bars ${zeroRangePct.toFixed(1)}% > ${(cfg.maxZeroRangeRatio * 100).toFixed(0)}%`);
    }
    if (maxBarJumpPct > cfg.maxSingleBarJumpPct) {
      exclusionReasons.push(`Abnormal bar jump ${maxBarJumpPct.toFixed(1)}% > ${cfg.maxSingleBarJumpPct}%`);
    }

    const eligibleForTrading = exclusionReasons.length === 0;
    const capTier = profile.marketCapTier ?? 'Large';
    const volTier = profile.volatilityTier ?? 'Moderate';
    const liqTier = profile.liquidityTier ?? 'Standard';
    const industry = profile.industry ?? profile.sector;

    if (!isBenchmark) {
      const sEntry = sectorBuckets.get(profile.sector) ?? { researchCount: 0, eligibleCount: 0 };
      sEntry.researchCount += 1;
      if (eligibleForTrading) sEntry.eligibleCount += 1;
      sectorBuckets.set(profile.sector, sEntry);

      capTierDistribution[capTier] += 1;
      volatilityTierDistribution[volTier] += 1;
    }

    records.push({
      symbol: sym,
      name: profile.name,
      assetClass: profile.assetClass,
      sector: profile.sector,
      industry,
      marketCapTier: capTier,
      volatilityTier: volTier,
      liquidityTier: liqTier,
      inResearchUniverse: true,
      eligibleForTrading,
      isBenchmark,
      exclusionReasons,
      barCount: bars.length,
      rthBarCount: rthBars.length,
      latestClose: Number(latestClose.toFixed(2)),
      medianBarDollarVol,
      realizedBarVolBps,
      zeroRangePct,
    });
  }

  const eligibleRecords = records.filter((r) => r.eligibleForTrading);
  const researchEquities = records.filter((r) => !r.isBenchmark);
  const eligibleEquities = eligibleRecords.filter((r) => !r.isBenchmark);

  return {
    evaluatedAtTimestamp: latestTs,
    researchCount: records.length,
    researchEquityCount: researchEquities.length,
    eligibleCount: eligibleRecords.length,
    eligibleEquityCount: eligibleEquities.length,
    excludedCount: records.length - eligibleRecords.length,
    eligibleSymbols: eligibleRecords.map((r) => r.symbol),
    tradableEquitySymbols: eligibleEquities.map((r) => r.symbol),
    sectorDistribution: Array.from(sectorBuckets.entries())
      .map(([sector, counts]) => ({ sector, ...counts }))
      .sort((a, b) => b.researchCount - a.researchCount),
    capTierDistribution,
    volatilityTierDistribution,
    records,
  };
}
