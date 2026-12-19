import type { ModelProvenance, ValidationStatus } from '../types';
import { CZAR_PHASE_VELOCITY_KAPPA, CZAR_PHASE_YIELD_SCALE } from './indicators';

export const CZAR_MODEL_ID = '2.2-viscous-elastic' as const;
export const CZAR_FACTOR_VERSION = 'CF2' as const;
export const YIELD_FRACTURE_VERSION = 'viscous-elastic' as const;
export const COMPETING_RISKS_MODE = 'shadow-only' as const;

export const BARS_PER_DAY_15M = 26;
export const TRADING_DAYS_PER_YEAR = 252;
export const BARS_PER_YEAR_15M = TRADING_DAYS_PER_YEAR * BARS_PER_DAY_15M;
export const DEFAULT_RF_ANNUAL = 0.045;

export const GUARDED_SHARPE_MIN_BARS = 52;
export const GUARDED_SHARPE_MIN_ACTIVE_BARS = 16;
export const GUARDED_SHARPE_MIN_SESSIONS = 5;
export const GUARDED_SHARPE_STD_FLOOR = 0.00025;

export const DAILY_SHARPE_MIN_RETURNS = 10; // >= 11 distinct OOS sessions
export const DAILY_SHARPE_STD_FLOOR = 0.0005;

export const VALIDATION_SHORT_HORIZON_MIN_SESSIONS = 10;
export const VALIDATION_STATISTICAL_MIN_SESSIONS = 20;
export const VALIDATION_STATISTICAL_MIN_TRADES = 20;

/**
 * Deterministic 32-bit FNV-1a hash suitable for both browser and Node runtimes.
 */
export function computeDeterministicFingerprint(spec: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < spec.length; i++) {
    hash ^= spec.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export const MODEL_IMPLEMENTATION_SPEC = [
  `czarModel=${CZAR_MODEL_ID}`,
  `cf=${CZAR_FACTOR_VERSION}`,
  `yf=${YIELD_FRACTURE_VERSION}`,
  `kappa=${CZAR_PHASE_VELOCITY_KAPPA}`,
  `yieldScale=${CZAR_PHASE_YIELD_SCALE}`,
  `rFloor=0.35`,
  `frictionClamp=[0.64,1.56]`,
  `cr=${COMPETING_RISKS_MODE}`,
  `barsPerYear=${BARS_PER_YEAR_15M}`,
  `rf=${DEFAULT_RF_ANNUAL}`,
  `guardedMin=[${GUARDED_SHARPE_MIN_BARS},${GUARDED_SHARPE_MIN_ACTIVE_BARS},${GUARDED_SHARPE_MIN_SESSIONS}]`,
  `dailyMinReturns=${DAILY_SHARPE_MIN_RETURNS}`,
].join('|');

export const CODE_FINGERPRINT = `ve-${computeDeterministicFingerprint(MODEL_IMPLEMENTATION_SPEC)}`;

export function buildModelProvenance(
  strategyVersion: string,
  experimentId?: string
): ModelProvenance {
  const provenance: ModelProvenance = {
    strategyVersion,
    czarModel: CZAR_MODEL_ID,
    czarFactorVersion: CZAR_FACTOR_VERSION,
    yieldFractureVersion: YIELD_FRACTURE_VERSION,
    competingRisksMode: COMPETING_RISKS_MODE,
    codeFingerprint: CODE_FINGERPRINT,
  };
  if (experimentId) {
    provenance.experimentId = experimentId;
  }
  return provenance;
}

/**
 * Extracts a normalized trading-session date key from bar timestamps such as:
 *   - "2026-12-17 15:15" -> "2026-12-17"
 *   - "2026-12-17T15:15:00Z" -> "2026-12-17"
 *   - "12-17 15:15" -> "12-17"
 */
export function extractTradingDateKey(timestamp: string | undefined | null): string {
  if (!timestamp) return '';
  const trimmed = String(timestamp).trim();
  if (!trimmed) return '';
  if (trimmed.includes('T')) return trimmed.split('T')[0];
  return trimmed.split(/\s+/)[0] ?? trimmed;
}

export interface OosSessionAndSharpeDiagnostics {
  oosBars: number;
  oosActiveBars: number;
  oosSessionCount: number;
  totalSessionCount: number;
  oosRawSharpe: number;
  oosRawSortino: number;
  oosSharpeSampleReady: boolean;
  oosGuardedSharpe: number | null;
  oosDailySharpeSampleReady: boolean;
  oosDailySharpe: number | null;
}

/**
 * Computes bar-level raw Sharpe/Sortino (for baseline A/B continuity) alongside
 * sample-guarded 15m Sharpe, session-end daily Sharpe, and distinct trading session counts.
 */
export function computeOosSessionAndSharpeDiagnostics(params: {
  oosEquitySeries: ReadonlyArray<number>;
  oosTimestamps: ReadonlyArray<string>;
  totalTimestamps: ReadonlyArray<string>;
  rfAnnual?: number;
}): OosSessionAndSharpeDiagnostics {
  const { oosEquitySeries, oosTimestamps, totalTimestamps } = params;
  const rfAnnual = params.rfAnnual ?? DEFAULT_RF_ANNUAL;
  const rfPerBar = rfAnnual / BARS_PER_YEAR_15M;
  const rfPerDay = rfAnnual / TRADING_DAYS_PER_YEAR;

  const totalDays = new Set<string>();
  for (const ts of totalTimestamps) {
    const key = extractTradingDateKey(ts);
    if (key) totalDays.add(key);
  }

  const oosDays = new Set<string>();
  const sessionCloseEquity = new Map<string, number>();
  const sessionOrder: string[] = [];

  for (let i = 0; i < oosEquitySeries.length; i++) {
    const key = extractTradingDateKey(oosTimestamps[i]);
    if (!key) continue;
    if (!oosDays.has(key)) {
      oosDays.add(key);
      sessionOrder.push(key);
    }
    sessionCloseEquity.set(key, oosEquitySeries[i]);
  }

  const barReturns: number[] = [];
  for (let i = 1; i < oosEquitySeries.length; i++) {
    const prev = oosEquitySeries[i - 1];
    if (prev > 0) {
      barReturns.push((oosEquitySeries[i] - prev) / prev);
    }
  }

  const oosActiveBars = barReturns.filter((r) => Math.abs(r) > 1e-8).length;
  const oosSessionCount = oosDays.size;
  const totalSessionCount = totalDays.size;

  // Raw bar-level Sharpe/Sortino (preserved for baseline comparison)
  let oosRawSharpe = 0;
  let oosRawSortino = 0;
  if (barReturns.length >= 4) {
    const excess = barReturns.map((r) => r - rfPerBar);
    const mean = excess.reduce((s, r) => s + r, 0) / excess.length;
    const variance =
      excess.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, excess.length - 1);
    const rawStd = Math.sqrt(variance);
    oosRawSharpe = rawStd > 1e-8 ? (mean / rawStd) * Math.sqrt(BARS_PER_YEAR_15M) : 0;

    if (!barReturns.every((r) => Math.abs(r) <= 1e-8)) {
      const downsideSq =
        excess.reduce((s, r) => s + (r < 0 ? r * r : 0), 0) / Math.max(1, excess.length - 1);
      const downsideDev = Math.sqrt(downsideSq);
      oosRawSortino =
        downsideDev > 1e-8 ? (mean / downsideDev) * Math.sqrt(BARS_PER_YEAR_15M) : oosRawSharpe;
    }
  }

  // Sample-guarded 15m Sharpe matching live computePortfolioStats conventions + min sessions
  const oosSharpeSampleReady =
    barReturns.length >= GUARDED_SHARPE_MIN_BARS &&
    oosActiveBars >= GUARDED_SHARPE_MIN_ACTIVE_BARS &&
    oosSessionCount >= GUARDED_SHARPE_MIN_SESSIONS;

  let oosGuardedSharpe: number | null = null;
  if (oosSharpeSampleReady) {
    const excess = barReturns.map((r) => r - rfPerBar);
    const mean = excess.reduce((s, r) => s + r, 0) / excess.length;
    const variance =
      excess.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, excess.length - 1);
    const std = Math.max(Math.sqrt(variance), GUARDED_SHARPE_STD_FLOOR);
    oosGuardedSharpe = Number(((mean / std) * Math.sqrt(BARS_PER_YEAR_15M)).toFixed(4));
  }

  // Daily session-close equity Sharpe (eliminates intraday autocorrelation scaling inflation)
  const dailyReturns: number[] = [];
  for (let i = 1; i < sessionOrder.length; i++) {
    const prevEq = sessionCloseEquity.get(sessionOrder[i - 1]) ?? 0;
    const currEq = sessionCloseEquity.get(sessionOrder[i]) ?? 0;
    if (prevEq > 0) {
      dailyReturns.push((currEq - prevEq) / prevEq);
    }
  }

  const oosDailySharpeSampleReady = dailyReturns.length >= DAILY_SHARPE_MIN_RETURNS;
  let oosDailySharpe: number | null = null;
  if (oosDailySharpeSampleReady) {
    const excess = dailyReturns.map((r) => r - rfPerDay);
    const mean = excess.reduce((s, r) => s + r, 0) / excess.length;
    const variance =
      excess.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, excess.length - 1);
    const std = Math.max(Math.sqrt(variance), DAILY_SHARPE_STD_FLOOR);
    oosDailySharpe = Number(((mean / std) * Math.sqrt(TRADING_DAYS_PER_YEAR)).toFixed(4));
  }

  return {
    oosBars: oosEquitySeries.length,
    oosActiveBars,
    oosSessionCount,
    totalSessionCount,
    oosRawSharpe,
    oosRawSortino,
    oosSharpeSampleReady,
    oosGuardedSharpe,
    oosDailySharpeSampleReady,
    oosDailySharpe,
  };
}

export function classifyValidationStatus(params: {
  oosSessionCount: number;
  tradeCount: number;
}): ValidationStatus {
  if (
    params.oosSessionCount >= VALIDATION_STATISTICAL_MIN_SESSIONS &&
    params.tradeCount >= VALIDATION_STATISTICAL_MIN_TRADES
  ) {
    return 'STATISTICAL_OOS_READY';
  }
  if (
    params.oosSessionCount >= VALIDATION_SHORT_HORIZON_MIN_SESSIONS &&
    params.tradeCount >= 4
  ) {
    return 'SHORT_HORIZON_BEHAVIORAL';
  }
  return 'ENGINEERING_CHECK';
}

export function formatValidationStatusLabel(status?: ValidationStatus): string {
  switch (status) {
    case 'STATISTICAL_OOS_READY':
      return 'Statistical OOS';
    case 'SHORT_HORIZON_BEHAVIORAL':
      return 'Short-Horizon Behavioral';
    case 'ENGINEERING_CHECK':
    default:
      return 'Engineering Check';
  }
}
