import { getUsMarketCloseScheduleForTimestamp } from './data/marketCalendar';
import { resolveSymbolProfile } from './data/marketData';
import type { Candle, PortfolioState, RiskEvent, RiskLimits, SymbolId } from './types';

export const DEFAULT_RISK_LIMITS: RiskLimits = {
  executionMode: 'PAPER_ONLY',
  maxPortfolioExposurePct: 0.85,
  maxSinglePositionPct: 0.35,
  maxCorrelatedExposurePct: 0.55,
  maxSectorExposurePct: 0.45,
  enableSpectralControl: true,
  maxSpectralClusterExposurePct: 0.50,
  maxDailyLossPct: 0.025,
  enableMacroRegimeThrottle: true,
  maxDeskAggregateExposurePct: 2.1,
  maxDeskSymbolStackPct: 0.75,
  maxOrderNotional: 35000,
  maxBarVolumePct: 0.05,
  enforceMarketHours: true,
  flattenBeforeClose: true,
  maxBarAgeMinutes: 45,
  allowShortSelling: false,
  allowMargin: false,
  halted: false,
};

export type NaiveTimestampTimezone = 'America/New_York' | 'UTC';

export interface EtTimestampParseOptions {
  /**
   * Required when parsing naive full-date timestamps lacking a timezone marker
   * (e.g. "2026-09-30 13:30" or "2026-09-30T13:30:00").
   * Without this option, naive full-date timestamps return null rather than
   * silently assuming Eastern Time.
   */
  assumeNaiveTimezone?: NaiveTimestampTimezone;
}

const ET_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour12: false,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

// Case 1: Explicit UTC ("Z") or numeric offset ("+05:30", "-0400", "+00")
const EXPLICIT_TZ_ISO_REGEX =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

// Case 2a: Canonical live/synthetic ET feed string ("MM-DD HH:mm" or "MM-DD HH:mm:ss")
const CANONICAL_ET_FEED_REGEX = /^(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::\d{2})?$/;

// Case 2b: Explicit ET / EDT / EST tag
const EXPLICIT_ET_TAG_REGEX =
  /^(?:(\d{4})-)?(\d{2})-(\d{2})[T\s]+(\d{2}):(\d{2})(?::\d{2})?\s+(?:ET|EDT|EST)$/i;

// Case 3: Naive full-date timestamp with time and no timezone marker
const NAIVE_DATETIME_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})[T\s]+(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?$/;

function formatInstantAsEtParts(ms: number): {
  month: string;
  day: string;
  hour: number;
  minute: number;
} | null {
  if (!Number.isFinite(ms)) return null;
  const parts = ET_FORMATTER.formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value;
  const month = get('month');
  const day = get('day');
  const hourRaw = Number(get('hour'));
  const minuteRaw = Number(get('minute'));
  if (!month || !day || !Number.isFinite(hourRaw) || !Number.isFinite(minuteRaw)) return null;
  return {
    month,
    day,
    hour: hourRaw % 24,
    minute: minuteRaw,
  };
}

function isValidClockAndDate(month: number, day: number, hour: number, minute: number): boolean {
  return (
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= 31 &&
    hour >= 0 &&
    hour <= 23 &&
    minute >= 0 &&
    minute <= 59
  );
}

export function parseEtTimestamp(
  timestamp: string,
  options?: EtTimestampParseOptions
): { minutesEt: number; normalizedEt: string; kind: 'explicit-offset' | 'et-native' | 'naive-assumed' } | null {
  const raw = typeof timestamp === 'string' ? timestamp.trim() : '';
  if (!raw) return null;

  // Case 1: Explicit UTC ("Z") or numeric offset -> convert instant to America/New_York
  if (EXPLICIT_TZ_ISO_REGEX.test(raw)) {
    const isoReady = raw.replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
    const ms = Date.parse(isoReady);
    const parts = formatInstantAsEtParts(ms);
    if (!parts) return null;
    const hh = String(parts.hour).padStart(2, '0');
    const mm = String(parts.minute).padStart(2, '0');
    return {
      minutesEt: parts.hour * 60 + parts.minute,
      normalizedEt: `${parts.month}-${parts.day} ${hh}:${mm}`,
      kind: 'explicit-offset',
    };
  }

  // Case 2a: Canonical live/app ET feed format ("MM-DD HH:mm") -> preserve verbatim
  const canonicalMatch = raw.match(CANONICAL_ET_FEED_REGEX);
  if (canonicalMatch) {
    const month = Number(canonicalMatch[1]);
    const day = Number(canonicalMatch[2]);
    const hour = Number(canonicalMatch[3]);
    const minute = Number(canonicalMatch[4]);
    if (!isValidClockAndDate(month, day, hour, minute)) return null;
    return {
      minutesEt: hour * 60 + minute,
      normalizedEt: `${canonicalMatch[1]}-${canonicalMatch[2]} ${canonicalMatch[3]}:${canonicalMatch[4]}`,
      kind: 'et-native',
    };
  }

  // Case 2b: Explicit ET/EDT/EST tagged string -> preserve verbatim
  const etTagMatch = raw.match(EXPLICIT_ET_TAG_REGEX);
  if (etTagMatch) {
    const month = Number(etTagMatch[2]);
    const day = Number(etTagMatch[3]);
    const hour = Number(etTagMatch[4]);
    const minute = Number(etTagMatch[5]);
    if (!isValidClockAndDate(month, day, hour, minute)) return null;
    return {
      minutesEt: hour * 60 + minute,
      normalizedEt: `${etTagMatch[2]}-${etTagMatch[3]} ${etTagMatch[4]}:${etTagMatch[5]}`,
      kind: 'et-native',
    };
  }

  // Case 3: Naive full-date timestamp with no timezone -> reject unless explicit assumption provided
  const naiveMatch = raw.match(NAIVE_DATETIME_REGEX);
  if (naiveMatch) {
    const assume = options?.assumeNaiveTimezone;
    if (!assume) return null;
    const year = Number(naiveMatch[1]);
    const month = Number(naiveMatch[2]);
    const day = Number(naiveMatch[3]);
    const hour = Number(naiveMatch[4]);
    const minute = Number(naiveMatch[5]);
    const second = Number(naiveMatch[6] || '0');
    if (!isValidClockAndDate(month, day, hour, minute) || second > 59) return null;
    if (assume === 'UTC') {
      const ms = Date.UTC(year, month - 1, day, hour, minute, second);
      const parts = formatInstantAsEtParts(ms);
      if (!parts) return null;
      const hh = String(parts.hour).padStart(2, '0');
      const mm = String(parts.minute).padStart(2, '0');
      return {
        minutesEt: parts.hour * 60 + parts.minute,
        normalizedEt: `${parts.month}-${parts.day} ${hh}:${mm}`,
        kind: 'naive-assumed',
      };
    }
    return {
      minutesEt: hour * 60 + minute,
      normalizedEt: `${naiveMatch[2]}-${naiveMatch[3]} ${naiveMatch[4]}:${naiveMatch[5]}`,
      kind: 'naive-assumed',
    };
  }

  return null;
}

export function normalizeBarTimestampToEt(
  timestamp: string,
  options?: EtTimestampParseOptions
): string | null {
  return parseEtTimestamp(timestamp, options)?.normalizedEt ?? null;
}

export function getEtMinutesFromTimestamp(
  timestamp: string,
  options?: EtTimestampParseOptions
): number | null {
  return parseEtTimestamp(timestamp, options)?.minutesEt ?? null;
}

export function isPreCloseFlattenWindow(candle: Candle): boolean {
  if (!candle.isRegularHours) return false;
  const mins = getEtMinutesFromTimestamp(candle.timestamp);
  if (mins === null) return false;
  const fallbackYear =
    typeof candle.barEpochMs === 'number' && Number.isFinite(candle.barEpochMs)
      ? new Date(candle.barEpochMs).getUTCFullYear()
      : undefined;
  const sched = getUsMarketCloseScheduleForTimestamp(candle.timestamp, fallbackYear);
  return mins >= sched.flattenMins && mins < sched.closeMins;
}

export interface RiskCheckResult {
  approved: boolean;
  rule: string;
  detail: string;
}

export function evaluateRiskGate(params: {
  portfolio: PortfolioState;
  symbol: SymbolId;
  side: 'BUY' | 'SELL';
  quantity: number;
  price: number;
  fee: number;
  totalEquity: number;
  limits: RiskLimits;
  latestCandle: Candle;
  symbolCorrToSpy?: number;
  correlatedOpenValue?: number;
  sectorOpenValue?: number;
  spectralClusterId?: number | null;
  spectralClusterLabel?: string;
  spectralClusterOpenValue?: number;
  deskAggregateInvestedRatio?: number;
  deskSymbolStackRatio?: number;
  forceExit?: boolean;
  nowMs?: number;
}): RiskCheckResult {
  const {
    portfolio,
    symbol,
    side,
    quantity,
    price,
    fee,
    totalEquity,
    limits,
    latestCandle,
    symbolCorrToSpy = 0,
    correlatedOpenValue = 0,
    sectorOpenValue = 0,
    spectralClusterId = null,
    spectralClusterLabel,
    spectralClusterOpenValue = 0,
    deskAggregateInvestedRatio,
    deskSymbolStackRatio,
    forceExit = false,
    nowMs = Date.now(),
  } = params;

  if (limits.executionMode !== 'PAPER_ONLY') {
    return {
      approved: false,
      rule: 'FAIL_CLOSED_PAPER_ONLY',
      detail: 'Order rejected: execution mode must be verified as PAPER_ONLY.',
    };
  }

  if (
    !Number.isFinite(latestCandle.close) ||
    latestCandle.close <= 0 ||
    latestCandle.high < latestCandle.low
  ) {
    return {
      approved: false,
      rule: 'STALE_OR_INVALID_DATA',
      detail: `Order rejected: invalid market bar for ${symbol}.`,
    };
  }

  if (quantity <= 0) {
    return {
      approved: false,
      rule: 'INVALID_QUANTITY',
      detail: `Order rejected: computed quantity (${quantity}) must be positive.`,
    };
  }

  const pos = portfolio.positions[symbol] ?? {
    symbol,
    quantity: 0,
    avgEntryPrice: 0,
    marketPrice: price,
    openedAtIndex: 0,
    unrealizedPnl: 0,
    unrealizedPnlPct: 0,
  };
  const notional = quantity * price;

  // Position-Reduction / Exit Authority: closing existing longs is never trapped by BUY entry gates
  if (side === 'SELL') {
    if (limits.halted && !forceExit) {
      return {
        approved: false,
        rule: 'EMERGENCY_CIRCUIT_BREAKER',
        detail: 'Order rejected: Risk Gateway emergency halt is active (use Emergency Flatten to reduce open longs).',
      };
    }
    if (!limits.allowShortSelling && quantity > pos.quantity) {
      return {
        approved: false,
        rule: 'NO_SHORT_SELLING',
        detail: `Sell quantity (${quantity}) exceeds held shares (${pos.quantity}); short selling is prohibited.`,
      };
    }
    return {
      approved: true,
      rule: forceExit ? 'EMERGENCY_EXIT_APPROVED' : 'LONG_EXIT_APPROVED',
      detail: `${forceExit ? 'Emergency flatten approved' : 'Approved'} closing ${quantity} shares of ${symbol} at $${price.toFixed(2)}.`,
    };
  }

  // Normal Entry Authority (BUY)
  if (limits.halted) {
    return {
      approved: false,
      rule: 'EMERGENCY_CIRCUIT_BREAKER',
      detail: 'Order rejected: Risk Gateway emergency halt is active.',
    };
  }

  if (
    typeof limits.maxDailyLossPct === 'number' &&
    limits.maxDailyLossPct > 0 &&
    typeof portfolio.sessionStartEquity === 'number' &&
    portfolio.sessionStartEquity > 0
  ) {
    const dailyReturnPct =
      (totalEquity - portfolio.sessionStartEquity) / portfolio.sessionStartEquity;
    if (dailyReturnPct <= -limits.maxDailyLossPct) {
      return {
        approved: false,
        rule: 'DAILY_DRAWDOWN_THROTTLE',
        detail: `Order rejected: sleeve intraday return ${(dailyReturnPct * 100).toFixed(2)}% breached -${(limits.maxDailyLossPct * 100).toFixed(2)}% daily drawdown limit (exits remain open).`,
      };
    }
  }

  if (limits.maxBarAgeMinutes > 0 && typeof latestCandle.barEpochMs === 'number') {
    const ageMinutes = (nowMs - latestCandle.barEpochMs) / 60000;
    if (ageMinutes > limits.maxBarAgeMinutes) {
      return {
        approved: false,
        rule: 'STALE_OR_INVALID_DATA',
        detail: `Order rejected: latest ${symbol} bar is ${Math.round(ageMinutes)}m old (stale-data limit ${limits.maxBarAgeMinutes}m).`,
      };
    }
  }

  if (limits.enforceMarketHours && !latestCandle.isRegularHours) {
    return {
      approved: false,
      rule: 'OUTSIDE_REGULAR_MARKET_HOURS',
      detail: `Order rejected at ${latestCandle.timestamp} ET: regular US session (09:30-16:00 ET) enforcement active.`,
    };
  }

  if (limits.flattenBeforeClose) {
    const mins = getEtMinutesFromTimestamp(latestCandle.timestamp);
    const fallbackYear =
      typeof latestCandle.barEpochMs === 'number' && Number.isFinite(latestCandle.barEpochMs)
        ? new Date(latestCandle.barEpochMs).getUTCFullYear()
        : undefined;
    const sched = getUsMarketCloseScheduleForTimestamp(latestCandle.timestamp, fallbackYear);
    const effectiveMins =
      mins !== null && typeof latestCandle.barEpochMs === 'number' ? mins + 15 : mins;
    if (
      mins !== null &&
      effectiveMins !== null &&
      ((mins >= sched.entryCutoffMins && mins < sched.closeMins) ||
        (effectiveMins >= sched.entryCutoffMins && mins < sched.closeMins))
    ) {
      const hh = String(Math.floor(sched.entryCutoffMins / 60)).padStart(2, '0');
      const mm = String(sched.entryCutoffMins % 60).padStart(2, '0');
      return {
        approved: false,
        rule: 'PRE_CLOSE_ENTRY_CUTOFF',
        detail: `Order rejected at ${latestCandle.timestamp} ET: pre-close flatten guard blocks new entries once bar close reaches ${hh}:${mm} ET.`,
      };
    }
  }

  const barParticipation = latestCandle.volume > 0 ? quantity / latestCandle.volume : 1;
  if (barParticipation > limits.maxBarVolumePct) {
    return {
      approved: false,
      rule: 'LIQUIDITY_PARTICIPATION_CAP',
      detail: `Order (${quantity} sh) is ${(barParticipation * 100).toFixed(2)}% of bar volume (limit ${(limits.maxBarVolumePct * 100).toFixed(1)}%).`,
    };
  }

  if (!limits.allowMargin && notional + fee > portfolio.cash) {
    return {
      approved: false,
      rule: 'NO_MARGIN_BORROWING',
      detail: `Order cost ($${(notional + fee).toFixed(2)}) exceeds available cash ($${portfolio.cash.toFixed(2)}).`,
    };
  }

  if (notional > limits.maxOrderNotional) {
    return {
      approved: false,
      rule: 'MAX_ORDER_NOTIONAL',
      detail: `Order notional ($${notional.toFixed(2)}) exceeds $${limits.maxOrderNotional.toLocaleString()} cap.`,
    };
  }

  const projectedSymbolValue = (pos.quantity + quantity) * price;
  if (totalEquity > 0 && projectedSymbolValue / totalEquity > limits.maxSinglePositionPct) {
    return {
      approved: false,
      rule: 'MAX_POSITION_CONCENTRATION',
      detail: `${symbol} exposure would reach ${((projectedSymbolValue / totalEquity) * 100).toFixed(1)}% (limit ${(limits.maxSinglePositionPct * 100).toFixed(0)}%).`,
    };
  }

  const currentInvested = totalEquity - portfolio.cash;
  const projectedExposure = (currentInvested + notional) / Math.max(1, totalEquity);
  if (projectedExposure > limits.maxPortfolioExposurePct) {
    return {
      approved: false,
      rule: 'MAX_PORTFOLIO_EXPOSURE',
      detail: `Gross invested exposure would reach ${(projectedExposure * 100).toFixed(1)}% (limit ${(limits.maxPortfolioExposurePct * 100).toFixed(0)}%).`,
    };
  }

  if (symbolCorrToSpy >= 0.65 && totalEquity > 0) {
    const projectedCorrelatedPct = (correlatedOpenValue + notional) / totalEquity;
    if (projectedCorrelatedPct > limits.maxCorrelatedExposurePct) {
      return {
        approved: false,
        rule: 'CORRELATION_CONCENTRATION_CAP',
        detail: `High-SPY-beta cluster (${symbol} corr +${symbolCorrToSpy.toFixed(2)}) would reach ${(projectedCorrelatedPct * 100).toFixed(1)}% of equity (limit ${(limits.maxCorrelatedExposurePct * 100).toFixed(0)}%).`,
      };
    }
  }

  const targetSector = resolveSymbolProfile(symbol).sector;
  if (
    targetSector !== 'Custom / Discovery' &&
    typeof limits.maxSectorExposurePct === 'number' &&
    limits.maxSectorExposurePct > 0 &&
    totalEquity > 0
  ) {
    const projectedSectorPct = (sectorOpenValue + notional) / totalEquity;
    if (projectedSectorPct > limits.maxSectorExposurePct) {
      return {
        approved: false,
        rule: 'SECTOR_CONCENTRATION_CAP',
        detail: `${targetSector} sector exposure would reach ${(projectedSectorPct * 100).toFixed(1)}% of equity (limit ${(limits.maxSectorExposurePct * 100).toFixed(0)}%).`,
      };
    }
  }

  if (
    limits.enableSpectralControl !== false &&
    typeof spectralClusterId === 'number' &&
    typeof limits.maxSpectralClusterExposurePct === 'number' &&
    limits.maxSpectralClusterExposurePct > 0 &&
    totalEquity > 0
  ) {
    const projectedClusterPct = (spectralClusterOpenValue + notional) / totalEquity;
    if (projectedClusterPct > limits.maxSpectralClusterExposurePct) {
      return {
        approved: false,
        rule: 'SPECTRAL_CLUSTER_CAP',
        detail: `Spectral cluster ${spectralClusterLabel ?? `#${spectralClusterId + 1}`} exposure would reach ${(projectedClusterPct * 100).toFixed(1)}% of equity (limit ${(limits.maxSpectralClusterExposurePct * 100).toFixed(0)}%).`,
      };
    }
  }

  const orderWeight = totalEquity > 0 ? notional / totalEquity : 0;
  if (
    typeof deskAggregateInvestedRatio === 'number' &&
    typeof limits.maxDeskAggregateExposurePct === 'number' &&
    deskAggregateInvestedRatio + orderWeight > limits.maxDeskAggregateExposurePct
  ) {
    return {
      approved: false,
      rule: 'DESK_AGGREGATE_EXPOSURE_CAP',
      detail: `Cross-sleeve aggregate exposure would reach ${((deskAggregateInvestedRatio + orderWeight) * 100).toFixed(0)}% (limit ${(limits.maxDeskAggregateExposurePct * 100).toFixed(0)}% across 3 sleeves).`,
    };
  }

  if (
    typeof deskSymbolStackRatio === 'number' &&
    typeof limits.maxDeskSymbolStackPct === 'number' &&
    deskSymbolStackRatio + orderWeight > limits.maxDeskSymbolStackPct
  ) {
    return {
      approved: false,
      rule: 'DESK_SYMBOL_STACK_CAP',
      detail: `Cross-sleeve ${symbol} concentration would reach ${((deskSymbolStackRatio + orderWeight) * 100).toFixed(0)}% (limit ${(limits.maxDeskSymbolStackPct * 100).toFixed(0)}% across 3 sleeves).`,
    };
  }

  return {
    approved: true,
    rule: 'RISK_GATE_PASSED',
    detail: `Approved buying ${quantity} shares of ${symbol} ($${notional.toFixed(2)}) under paper limits.`,
  };
}

export function createRiskEvent(params: {
  timestamp: string;
  symbol: SymbolId;
  side: 'BUY' | 'SELL';
  origin: 'AI' | 'MANUAL';
  result: RiskCheckResult;
  seq: number;
}): RiskEvent {
  return {
    id: `risk-${params.symbol}-${params.seq}`,
    timestamp: params.timestamp,
    symbol: params.symbol,
    side: params.side,
    origin: params.origin,
    status: params.result.approved ? 'APPROVED' : 'BLOCKED',
    rule: params.result.rule,
    detail: params.result.detail,
  };
}
