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
