import { resolveSymbolProfile } from '../data/marketData';
import type { RawCandle } from '../types';

export type DiscoveryStrategyFit = 'Momentum' | 'Mean-Revert' | 'Avoid';

export interface ExternalMoverSnapshot {
  symbol: string;
  price: number;
  prevClose: number;
  changePct: number;
  volume: number;
  prevVolume: number;
  rvol: number;
  rawRvol?: number;
  rangePct: number;
  closeInRangePct?: number;
  spreadBps?: number;
  dollarVolume: number;
  sector?: string;
  sourceLabel: string;
  passedLiquidityGate: boolean;
  filterReason: string;
}

export interface RankedDiscoveryMover extends ExternalMoverSnapshot {
  discoveryScore: number;
  strategyFit: DiscoveryStrategyFit;
}

/**
 * Computes time-of-day U-curve session-normalized Relative Volume (RVOL).
 * Prevents early-morning breakouts (e.g., 10:00 ET) from reading 0.20x RVOL
 * when comparing partial intraday volume against yesterday's full-session total.
 */
export function computeSessionNormalizedRvol(
  volume: number,
  prevVolume: number,
  etMinutesSinceMidnight: number,
  isWeekday: boolean,
  dailyBarDateKey?: string,
  currentEtDateKey?: string
): number {
  if (!Number.isFinite(volume) || !Number.isFinite(prevVolume) || prevVolume <= 0) {
    return 1;
  }

  // Settled prior-day bar (e.g. weekend/holiday or before today's session resets dailyBar)
  if (dailyBarDateKey && currentEtDateKey && dailyBarDateKey !== currentEtDateKey) {
    return Number(Math.max(0, volume / prevVolume).toFixed(2));
  }

  let expectedFraction = 1.0;

  if (isWeekday && etMinutesSinceMidnight >= 570 && etMinutesSinceMidnight < 960) {
    // 09:30 ET (570) to 16:00 ET (960) = 390 regular minutes; clamp >= 15m floor to curb open noise
    const elapsed = Math.max(15, Math.min(390, etMinutesSinceMidnight - 570));
    const openMins = Math.min(60, elapsed);
    const midMins = Math.max(0, Math.min(240, elapsed - 60));
    const closeMins = Math.max(0, elapsed - 300);

    // Matches U-shaped intraday volume profile (open 1.45x, midday 0.78x, power hour 1.30x)
    const totalWeight = 60 * 1.45 + 240 * 0.78 + 90 * 1.3; // 391.2
    const elapsedWeight = openMins * 1.45 + midMins * 0.78 + closeMins * 1.3;
    expectedFraction = Math.max(0.05, Math.min(1.0, elapsedWeight / totalWeight));
  } else if (
    isWeekday &&
    etMinutesSinceMidnight < 570 &&
    dailyBarDateKey &&
    currentEtDateKey &&
    dailyBarDateKey === currentEtDateKey
  ) {
    // Pre-market partial volume on current trading date
    expectedFraction = 0.08;
  }

  return Number(Math.max(0, volume / (prevVolume * expectedFraction)).toFixed(2));
}

/**
 * Classifies long-only strategy fit using return direction, intraday close-in-range
 * location ((close - low) / (high - low) * 100), and relative volume expansion.
 */
export function classifyLongOnlyStrategyFit(item: ExternalMoverSnapshot): DiscoveryStrategyFit {
  const cir = Math.max(0, Math.min(100, item.closeInRangePct ?? 50));

  // Avoid severe breakdowns & falling knives pinned near session lows
  if ((item.changePct <= -3.5 && cir < 32) || item.changePct < -9.5) {
    return 'Avoid';
  }

  // Constructive upside expansion closing in the upper 40% of today's range
  if (item.changePct >= 0.4 && cir >= 60 && item.rvol >= 1.1) {
    return 'Momentum';
  }
  if (item.changePct >= 0.6 && cir >= 48) {
    return 'Momentum';
  }

  // Controlled pullback / oversold bounce stabilizing off session lows
  if (item.changePct <= -1.0 && item.changePct >= -9.5 && cir >= 32) {
    return 'Mean-Revert';
  }
  if (item.changePct < 0 && cir >= 45 && item.rvol >= 1.0) {
    return 'Mean-Revert';
  }

  return 'Avoid';
}

/**
 * Long-Only Market-Wide Discovery Scoring:
 * Ranks external US equities & ETFs by session-normalized RVOL, directional move +
 * close-in-range quality (rewarding Momentum breakouts & stabilizing Mean-Revert bounces
 * while penalizing falling knives near lows), spread cost, and liquidity gate compliance.
 * Strictly read-only: never reads portfolio state or submits orders.
 */
export function rankDiscoveryMovers(
  movers: ExternalMoverSnapshot[]
): RankedDiscoveryMover[] {
  const scored: RankedDiscoveryMover[] = movers.map((item) => {
    const strategyFit = classifyLongOnlyStrategyFit(item);
    const cir = Math.max(0, Math.min(100, item.closeInRangePct ?? 50));

    const rvolComponent = Math.min(32, Math.max(0, item.rvol) * 12.5);
    const rangeComponent = Math.min(16, Math.max(0, item.rangePct) * 2.8);

    let directionalComponent = 0;
    if (item.changePct >= 0) {
      const movePts = Math.min(10, item.changePct) * 3.0;
      const strengthBonus = cir >= 55 ? ((cir - 50) / 50) * 14 : -4;
      directionalComponent = movePts + strengthBonus;
    } else if (strategyFit === 'Mean-Revert') {
      const dipPts = Math.min(7, Math.abs(item.changePct)) * 2.4;
      const stabilizationBonus = ((cir - 30) / 70) * 10;
      directionalComponent = dipPts + stabilizationBonus;
    } else {
      // Heavy penalty for collapsing falling knives pinned near daily lows
      directionalComponent = -24;
    }

    const sourceBonus =
      item.sourceLabel.includes('Most Active') && item.sourceLabel.includes('Gainer')
        ? 8
        : item.sourceLabel.includes('Top Gainer') || item.sourceLabel.includes('Most Active')
          ? 4
          : 0;

    const spreadPenalty =
      item.spreadBps !== undefined && item.spreadBps > 20
        ? -Math.min(18, (item.spreadBps - 20) * 0.65)
        : 0;

    const gatePenalty = item.passedLiquidityGate ? 0 : -45;

    const rawScore =
      rvolComponent +
      rangeComponent +
      directionalComponent +
      sourceBonus +
      spreadPenalty +
      gatePenalty;
    const discoveryScore = Number(Math.max(0, Math.min(100, rawScore)).toFixed(1));

    return {
      ...item,
      sector: item.sector ?? resolveSymbolProfile(item.symbol).sector,
      closeInRangePct: item.closeInRangePct ?? 50,
      strategyFit,
      discoveryScore,
    };
  });

  return scored.sort((a, b) => {
    if (a.passedLiquidityGate !== b.passedLiquidityGate) {
      return a.passedLiquidityGate ? -1 : 1;
    }
    return b.discoveryScore - a.discoveryScore;
  });
}

const SIMULATED_EXTERNAL_POOL: Array<{
  symbol: string;
  basePrice: number;
  baseVol: number;
  tag: string;
}> = [
  { symbol: 'PLTR', basePrice: 64.8, baseVol: 58000000, tag: 'Most Active + Top Gainer' },
  { symbol: 'COIN', basePrice: 298.4, baseVol: 16200000, tag: 'Top Gainer' },
  { symbol: 'ARM', basePrice: 139.8, baseVol: 9800000, tag: 'Top Mover' },
  { symbol: 'NFLX', basePrice: 878.5, baseVol: 5200000, tag: 'Watchpool Snapshot' },
  { symbol: 'ORCL', basePrice: 184.2, baseVol: 11800000, tag: 'Most Active' },
  { symbol: 'UBER', basePrice: 72.4, baseVol: 19400000, tag: 'Most Active' },
  { symbol: 'MRVL', basePrice: 95.3, baseVol: 17500000, tag: 'Top Gainer' },
  { symbol: 'CRWD', basePrice: 356.2, baseVol: 4800000, tag: 'Top Mover' },
  { symbol: 'PANW', basePrice: 382.6, baseVol: 4200000, tag: 'Watchpool Snapshot' },
  { symbol: 'ANET', basePrice: 406.9, baseVol: 5600000, tag: 'Most Active' },
  { symbol: 'MU', basePrice: 102.7, baseVol: 24500000, tag: 'Most Active' },
  { symbol: 'UNH', basePrice: 604.5, baseVol: 4100000, tag: 'Watchpool Snapshot' },
  { symbol: 'V', basePrice: 312.4, baseVol: 6800000, tag: 'Watchpool Snapshot' },
  { symbol: 'XLV', basePrice: 147.8, baseVol: 9400000, tag: 'Watchpool Snapshot' },
  { symbol: 'XLK', basePrice: 234.6, baseVol: 7200000, tag: 'Watchpool Snapshot' },
];

export function buildSimulatedDiscoverySnapshots(
  salt = 101,
  excludeSymbols?: Iterable<string>
): ExternalMoverSnapshot[] {
  const excluded = new Set(
    excludeSymbols ? Array.from(excludeSymbols, (s) => s.toUpperCase()) : []
  );

  return SIMULATED_EXTERNAL_POOL.filter((entry) => !excluded.has(entry.symbol)).map(
    (entry, idx) => {
      const phase = ((salt * 13 + idx * 37) % 100) / 100;
      const changePct = Number(((phase - 0.35) * 8.4).toFixed(2));
      const rvol = Number((0.85 + phase * 1.95).toFixed(2));
      const rangePct = Number((1.1 + Math.abs(changePct) * 0.65).toFixed(2));
      const closeInRangePct =
        changePct >= 0
          ? Number(Math.min(96, 56 + phase * 38).toFixed(1))
          : Number(Math.max(18, 22 + ((idx * 29 + salt) % 48)).toFixed(1));
      const spreadBps = Number((3.2 + ((idx * 7 + salt) % 12) * 0.9).toFixed(1));
      const prevClose = entry.basePrice;
      const price = Number((prevClose * (1 + changePct / 100)).toFixed(2));
      const volume = Math.round(entry.baseVol * rvol);
      const dollarVolume = price * volume;

      return {
        symbol: entry.symbol,
        price,
        prevClose,
        changePct,
        volume,
        prevVolume: entry.baseVol,
        rvol,
        rawRvol: rvol,
        rangePct,
        closeInRangePct,
        spreadBps,
        dollarVolume,
        sector: resolveSymbolProfile(entry.symbol).sector,
        sourceLabel: `${entry.tag} (Simulated)`,
        passedLiquidityGate: true,
        filterReason: `Simulated liquid US equity/ETF (${spreadBps.toFixed(1)} bps spread)`,
      };
    }
  );
}

export function buildSimulatedDiscoveredBars(symbol: string, length = 120): RawCandle[] {
  const clean = symbol.trim().toUpperCase() || 'PLTR';
  const entry = SIMULATED_EXTERNAL_POOL.find((item) => item.symbol === clean);
  let seed = clean.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 73);
  let price = entry?.basePrice ?? 120;
  const bars: RawCandle[] = [];

  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const u1 = Math.max(1e-7, seed / 4294967296);
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const u2 = seed / 4294967296;
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);

    const slot = i % 28;
    const totalMins = 9 * 60 + 15 + slot * 15;
    const hh = String(Math.floor(totalMins / 60)).padStart(2, '0');
    const mm = String(totalMins % 60).padStart(2, '0');
    const day = String(16 + Math.floor(i / 28)).padStart(2, '0');
    const isRegularHours = totalMins >= 9 * 60 + 30 && totalMins < 16 * 60;

    const open = price;
    const close = Math.max(5, Number((open * Math.exp(0.0005 + 0.0095 * z)).toFixed(2)));
    const high = Number((Math.max(open, close) * (1 + 0.004 * Math.abs(z))).toFixed(2));
    const low = Number((Math.min(open, close) * (1 - 0.004 * Math.abs(z))).toFixed(2));
    const volume = Math.round(950000 * (0.7 + Math.abs(z) * 0.8));

    bars.push({
      index: i,
      timestamp: `11-${day} ${hh}:${mm}`,
      isRegularHours,
      open,
      high,
      low,
      close,
      volume,
    });
    price = close;
  }

  return bars;
}
