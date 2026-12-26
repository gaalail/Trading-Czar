/**
 * Pure NYSE Regular-Session Calendar & Early-Close Helper.
 * Covers standard US equity market holidays and 13:00 ET early-close sessions
 * (July 3, Black Friday, Christmas Eve) so session flags, pre-close flatten guards,
 * entry cutoffs, and censoring horizons stay aligned across full and half days.
 */

export interface UsMarketSessionSchedule {
  isTradingDay: boolean;
  isWeekend: boolean;
  isHoliday: boolean;
  isEarlyClose: boolean;
  openMins: number;
  closeMins: number;
  flattenMins: number;
  entryCutoffMins: number;
}

const FULL_OPEN_MINS = 9 * 60 + 30;
const FULL_CLOSE_MINS = 16 * 60;
const EARLY_CLOSE_MINS = 13 * 60;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function fmtMmDd(month: number, day: number): string {
  return `${pad2(month)}-${pad2(day)}`;
}

function observedDate(year: number, month: number, day: number): string {
  const dt = new Date(Date.UTC(year, month - 1, day));
  const dow = dt.getUTCDay();
  if (dow === 6) {
    // Saturday holiday observed on Friday
    dt.setUTCDate(dt.getUTCDate() - 1);
  } else if (dow === 0) {
    // Sunday holiday observed on Monday
    dt.setUTCDate(dt.getUTCDate() + 1);
  }
  return fmtMmDd(dt.getUTCMonth() + 1, dt.getUTCDate());
}

function nthWeekdayOfMonth(year: number, month: number, weekday: number, nth: number): number {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (weekday - first + 7) % 7;
  return 1 + offset + (nth - 1) * 7;
}

function lastWeekdayOfMonth(year: number, month: number, weekday: number): number {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lastDow = new Date(Date.UTC(year, month - 1, lastDay)).getUTCDay();
  const offset = (lastDow - weekday + 7) % 7;
  return lastDay - offset;
}

// Anonymous Gregorian Computus for Easter Sunday (month 1-12, day 1-31)
function easterSundayUtc(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

const yearCache = new Map<number, { holidays: Set<string>; earlyCloses: Set<string> }>();

function getYearCalendar(year: number): { holidays: Set<string>; earlyCloses: Set<string> } {
  const cached = yearCache.get(year);
  if (cached) return cached;

  const holidays = new Set<string>();
  const earlyCloses = new Set<string>();

  // New Year's Day (only observed in `year` if Jan 1 falls Mon-Fri or Sun->Mon; Sat Dec 31 belongs to prior year)
  const jan1Dow = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  if (jan1Dow !== 6) {
    holidays.add(observedDate(year, 1, 1));
  }
  // MLK Day (3rd Mon Jan)
  holidays.add(fmtMmDd(1, nthWeekdayOfMonth(year, 1, 1, 3)));
  // Presidents' Day (3rd Mon Feb)
  holidays.add(fmtMmDd(2, nthWeekdayOfMonth(year, 2, 1, 3)));
  // Good Friday (Easter - 2 days)
  const goodFriday = easterSundayUtc(year);
  goodFriday.setUTCDate(goodFriday.getUTCDate() - 2);
  holidays.add(fmtMmDd(goodFriday.getUTCMonth() + 1, goodFriday.getUTCDate()));
  // Memorial Day (last Mon May)
  holidays.add(fmtMmDd(5, lastWeekdayOfMonth(year, 5, 1)));
  // Juneteenth (June 19)
  holidays.add(observedDate(year, 6, 19));
  // Independence Day (July 4)
  const jul4Dow = new Date(Date.UTC(year, 6, 4)).getUTCDay();
  holidays.add(observedDate(year, 7, 4));
  // Labor Day (1st Mon Sep)
  holidays.add(fmtMmDd(9, nthWeekdayOfMonth(year, 9, 1, 1)));
  // Thanksgiving Day (4th Thu Nov)
  const thanksgivingDay = nthWeekdayOfMonth(year, 11, 4, 4);
  holidays.add(fmtMmDd(11, thanksgivingDay));
  // Christmas Day (Dec 25)
  const dec25Dow = new Date(Date.UTC(year, 11, 25)).getUTCDay();
  holidays.add(observedDate(year, 12, 25));

  // Early closes at 13:00 ET:
  // July 3 when July 4 is Tue..Fri
  if (jul4Dow >= 2 && jul4Dow <= 5 && !holidays.has('07-03')) {
    earlyCloses.add('07-03');
  }
  // Black Friday (day after Thanksgiving)
  earlyCloses.add(fmtMmDd(11, thanksgivingDay + 1));
  // Christmas Eve when Dec 25 is Tue..Fri
  if (dec25Dow >= 2 && dec25Dow <= 5 && !holidays.has('12-24')) {
    earlyCloses.add('12-24');
  }

  const entry = { holidays, earlyCloses };
  yearCache.set(year, entry);
  return entry;
}

const MM_DD_REGEX = /(?:^|\D)(\d{2})-(\d{2})(?:\D|$)/;
const YYYY_MM_DD_REGEX = /(\d{4})-(\d{2})-(\d{2})/;

export function parseCalendarDateFromTimestamp(
  timestamp: string | undefined,
  fallbackYear: number = new Date().getUTCFullYear()
): { year: number; dateKey: string } | null {
  if (!timestamp) return null;
  const full = timestamp.match(YYYY_MM_DD_REGEX);
  if (full) {
    return { year: Number(full[1]), dateKey: `${full[2]}-${full[3]}` };
  }
  const short = timestamp.match(MM_DD_REGEX);
  if (short) {
    const mm = Number(short[1]);
    const dd = Number(short[2]);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return { year: fallbackYear, dateKey: `${short[1]}-${short[2]}` };
    }
  }
  return null;
}

export function getUsMarketSessionSchedule(
  dateKey: string,
  year: number = new Date().getUTCFullYear()
): UsMarketSessionSchedule {
  const match = dateKey.match(/^(\d{2})-(\d{2})$/);
  if (!match) {
    return {
      isTradingDay: true,
      isWeekend: false,
      isHoliday: false,
      isEarlyClose: false,
      openMins: FULL_OPEN_MINS,
      closeMins: FULL_CLOSE_MINS,
      flattenMins: FULL_CLOSE_MINS - 15,
      entryCutoffMins: FULL_CLOSE_MINS - 20,
    };
  }
  const month = Number(match[1]);
  const day = Number(match[2]);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const isWeekend = dow === 0 || dow === 6;
  const { holidays, earlyCloses } = getYearCalendar(year);
  const isHoliday = !isWeekend && holidays.has(dateKey);
  const isEarlyClose = !isWeekend && !isHoliday && earlyCloses.has(dateKey);
  const closeMins = isEarlyClose ? EARLY_CLOSE_MINS : FULL_CLOSE_MINS;

  return {
    isTradingDay: !isWeekend && !isHoliday,
    isWeekend,
    isHoliday,
    isEarlyClose,
    openMins: FULL_OPEN_MINS,
    closeMins,
    flattenMins: closeMins - 15,
    entryCutoffMins: closeMins - 20,
  };
}

export function isUsRegularSessionMinute(
  dateKey: string,
  minsEt: number,
  year?: number
): boolean {
  const sched = getUsMarketSessionSchedule(dateKey, year);
  return sched.isTradingDay && minsEt >= sched.openMins && minsEt < sched.closeMins;
}

export function getUsMarketCloseScheduleForTimestamp(
  timestamp: string | undefined,
  explicitYear?: number
): { closeMins: number; flattenMins: number; entryCutoffMins: number; isEarlyClose: boolean } {
  const fullDay = {
    closeMins: FULL_CLOSE_MINS,
    flattenMins: FULL_CLOSE_MINS - 15,
    entryCutoffMins: FULL_CLOSE_MINS - 20,
    isEarlyClose: false,
  };
  if (!timestamp) return fullDay;
  const hasFullYear = YYYY_MM_DD_REGEX.test(timestamp);
  if (!hasFullYear && (explicitYear === undefined || !Number.isFinite(explicitYear))) {
    return fullDay;
  }
  const parsed = parseCalendarDateFromTimestamp(timestamp, explicitYear);
  if (!parsed) return fullDay;
  const sched = getUsMarketSessionSchedule(parsed.dateKey, parsed.year);
  return {
    closeMins: sched.closeMins,
    flattenMins: sched.flattenMins,
    entryCutoffMins: sched.entryCutoffMins,
    isEarlyClose: sched.isEarlyClose,
  };
}
