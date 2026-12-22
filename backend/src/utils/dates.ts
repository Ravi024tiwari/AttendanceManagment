import type { WeeklyWorkingDaysConfig } from "../models/academic.model.js";

export type WeekdayKey = keyof WeeklyWorkingDaysConfig;

const WEEKDAY_KEYS: readonly WeekdayKey[] = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/**
 * Parses a YYYY-MM-DD string into a UTC timestamp at midnight, rejecting invalid calendar dates
 * such as 2027-02-29 or 2027-04-31.
 */
export function parseDateOnlyUtc(dateStr: string): number {
  const match = DATE_ONLY_PATTERN.exec(dateStr);
  if (!match) {
    throw new Error(`Invalid date format "${dateStr}", expected YYYY-MM-DD`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMs = Date.UTC(year, month - 1, day);
  const dt = new Date(utcMs);

  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    throw new Error(`Non-existent calendar date "${dateStr}"`);
  }

  return utcMs;
}

/**
 * Validates whether a YYYY-MM-DD string represents a real calendar date.
 */
export function isValidDateOnly(dateStr: string): boolean {
  try {
    parseDateOnlyUtc(dateStr);
    return true;
  } catch {
    return false;
  }
}

/**
 * Formats a UTC midnight timestamp back to YYYY-MM-DD.
 */
export function formatDateOnlyUtc(utcMs: number): string {
  return new Date(utcMs).toISOString().slice(0, 10);
}

/**
 * Returns the lowercase weekday name for a YYYY-MM-DD date.
 */
export function getWeekdayKey(dateStr: string): WeekdayKey {
  const utcMs = parseDateOnlyUtc(dateStr);
  const dayIndex = new Date(utcMs).getUTCDay();
  return WEEKDAY_KEYS[dayIndex]!;
}

/**
 * Counts inclusive days between startDate and endDate (YYYY-MM-DD).
 */
export function countInclusiveDays(startDate: string, endDate: string): number {
  const startMs = parseDateOnlyUtc(startDate);
  const endMs = parseDateOnlyUtc(endDate);
  if (startMs > endMs) {
    throw new Error("startDate must be on or before endDate");
  }
  return Math.floor((endMs - startMs) / MS_PER_DAY) + 1;
}

/**
 * Generates every YYYY-MM-DD date from startDate through endDate (inclusive).
 */
export function enumerateDateRange(startDate: string, endDate: string): string[] {
  const startMs = parseDateOnlyUtc(startDate);
  const endMs = parseDateOnlyUtc(endDate);
  if (startMs > endMs) {
    throw new Error("startDate must be on or before endDate");
  }

  const dates: string[] = [];
  for (let current = startMs; current <= endMs; current += MS_PER_DAY) {
    dates.push(formatDateOnlyUtc(current));
  }
  return dates;
}

export interface GeneratedCalendarDayRow {
  schoolId: string;
  academicSessionId: string;
  date: string;
  dayType: "WORKING_DAY" | "HOLIDAY";
  source: "WEEKLY_SCHEDULE";
  reason: string | null;
}

/**
 * Builds SchoolCalendarDay rows for an inclusive session date range using the
 * school's weekly working-day configuration (Sunday holiday by default).
 */
export function buildMasterCalendarDays(
  schoolId: string,
  academicSessionId: string,
  startDate: string,
  endDate: string,
  workingDays: WeeklyWorkingDaysConfig,
): GeneratedCalendarDayRow[] {
  const dates = enumerateDateRange(startDate, endDate);
  return dates.map((date) => {
    const weekday = getWeekdayKey(date);
    const isWorking = workingDays[weekday];
    return {
      schoolId,
      academicSessionId,
      date,
      dayType: isWorking ? "WORKING_DAY" : "HOLIDAY",
      source: "WEEKLY_SCHEDULE",
      reason: isWorking ? null : `Weekly off (${weekday})`,
    };
  });
}

/**
 * Validates YYYY-MM month filter strings.
 */
export function isValidYearMonth(monthStr: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(monthStr);
}

/**
 * Resolves the current YYYY-MM-DD date and HH:MM time in the school's IANA timezone,
 * ensuring midnight rollover follows the school's local clock.
 */
export function getSchoolLocalDateTime(
  timezone: string,
  now: Date = new Date(),
): { date: string; time: string } {
  try {
    const dateFormatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const timeFormatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

    const date = dateFormatter.format(now);
    const rawTime = timeFormatter.format(now);
    // Normalize 24:xx edge case in some ICU implementations to 00:xx
    const time = rawTime.startsWith("24:") ? `00:${rawTime.slice(3)}` : rawTime;

    return { date, time };
  } catch {
    // Fallback to UTC if an invalid timezone string was somehow stored
    const iso = now.toISOString();
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
  }
}

/**
 * Shifts a YYYY-MM-DD date string by offsetDays using UTC date arithmetic.
 */
export function addDaysToDateOnly(dateStr: string, offsetDays: number): string {
  const utcMs = parseDateOnlyUtc(dateStr);
  return formatDateOnlyUtc(utcMs + offsetDays * MS_PER_DAY);
}

/**
 * Checks whether two inclusive date ranges [startA, endA] and [startB, endB] overlap.
 * A null end date means open-ended (unbounded future).
 */
export function doDateRangesOverlap(
  startA: string,
  endA: string | null,
  startB: string,
  endB: string | null,
): boolean {
  if (endA !== null && endA < startB) {
    return false;
  }
  if (endB !== null && endB < startA) {
    return false;
  }
  return true;
}
