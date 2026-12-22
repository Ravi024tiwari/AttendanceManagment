export type EffectiveDayState = "NOT_APPLICABLE" | "HOLIDAY" | "WORKING_DAY";

export type EffectiveDaySource =
  | "OUTSIDE_SESSION"
  | "MASTER_WEEKLY"
  | "MASTER_OVERRIDE"
  | "SECTION_OVERRIDE"
  | "WORKING_DAY";

export interface MasterCalendarDayEntry {
  date: string;
  dayType: "WORKING_DAY" | "HOLIDAY";
  source: "WEEKLY_SCHEDULE" | "ADMIN_OVERRIDE";
  reason: string | null;
}

export interface SectionOverrideEntry {
  date: string;
  reason: string;
  status: "APPROVED" | "CANCELLED";
}

export interface ResolvedCalendarDay {
  date: string;
  effectiveState: EffectiveDayState;
  effectiveSource: EffectiveDaySource;
  masterDayType: "WORKING_DAY" | "HOLIDAY" | null;
  sectionOverrideApplied: boolean;
  reason: string | null;
}

export interface CalendarSummaryStats {
  totalCalendarDays: number;
  scheduledWorkingDays: number;
  holidays: number;
  sectionHolidays: number;
  elapsedWorkingDays: number;
  remainingWorkingDays: number;
}

/**
 * Resolves a single date using locked precedence:
 * NOT_APPLICABLE (outside session) > Master HOLIDAY > Approved Section Override > WORKING_DAY.
 * Section overrides can never reopen a master holiday.
 */
export function resolveEffectiveCalendarDay(params: {
  date: string;
  sessionStartDate: string;
  sessionEndDate: string;
  masterDay: MasterCalendarDayEntry | undefined;
  sectionOverride?: SectionOverrideEntry | undefined;
}): ResolvedCalendarDay {
  const { date, sessionStartDate, sessionEndDate, masterDay, sectionOverride } =
    params;

  if (date < sessionStartDate || date > sessionEndDate || !masterDay) {
    return {
      date,
      effectiveState: "NOT_APPLICABLE",
      effectiveSource: "OUTSIDE_SESSION",
      masterDayType: null,
      sectionOverrideApplied: false,
      reason: null,
    };
  }

  if (masterDay.dayType === "HOLIDAY") {
    return {
      date,
      effectiveState: "HOLIDAY",
      effectiveSource:
        masterDay.source === "ADMIN_OVERRIDE"
          ? "MASTER_OVERRIDE"
          : "MASTER_WEEKLY",
      masterDayType: "HOLIDAY",
      sectionOverrideApplied: false,
      reason: masterDay.reason,
    };
  }

  if (sectionOverride && sectionOverride.status === "APPROVED") {
    return {
      date,
      effectiveState: "HOLIDAY",
      effectiveSource: "SECTION_OVERRIDE",
      masterDayType: "WORKING_DAY",
      sectionOverrideApplied: true,
      reason: sectionOverride.reason,
    };
  }

  return {
    date,
    effectiveState: "WORKING_DAY",
    effectiveSource: "WORKING_DAY",
    masterDayType: "WORKING_DAY",
    sectionOverrideApplied: false,
    reason: masterDay.reason,
  };
}

/**
 * Builds resolved effective calendar days and derives all statistics dynamically.
 * Duplicate or overlapping holidays always count at most once per date.
 */
export function buildEffectiveCalendarSummary(params: {
  sessionStartDate: string;
  sessionEndDate: string;
  localDate: string;
  masterDays: MasterCalendarDayEntry[];
  sectionOverrides?: SectionOverrideEntry[];
  monthFilter?: string;
}): {
  stats: CalendarSummaryStats;
  upcomingHolidays: ResolvedCalendarDay[];
  days: ResolvedCalendarDay[];
} {
  const overrideByDate = new Map<string, SectionOverrideEntry>();
  for (const override of params.sectionOverrides ?? []) {
    if (override.status === "APPROVED") {
      overrideByDate.set(override.date, override);
    }
  }

  const resolvedAll = params.masterDays
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((masterDay) =>
      resolveEffectiveCalendarDay({
        date: masterDay.date,
        sessionStartDate: params.sessionStartDate,
        sessionEndDate: params.sessionEndDate,
        masterDay,
        sectionOverride: overrideByDate.get(masterDay.date),
      }),
    );

  let scheduledWorkingDays = 0;
  let holidays = 0;
  let sectionHolidays = 0;
  let elapsedWorkingDays = 0;
  let remainingWorkingDays = 0;

  for (const day of resolvedAll) {
    if (day.effectiveState === "WORKING_DAY") {
      scheduledWorkingDays += 1;
      if (day.date <= params.localDate) {
        elapsedWorkingDays += 1;
      } else {
        remainingWorkingDays += 1;
      }
    } else if (day.effectiveState === "HOLIDAY") {
      holidays += 1;
      if (day.sectionOverrideApplied) {
        sectionHolidays += 1;
      }
    }
  }

  const upcomingHolidays = resolvedAll
    .filter(
      (day) => day.effectiveState === "HOLIDAY" && day.date >= params.localDate,
    )
    .slice(0, 10);

  const days = params.monthFilter
    ? resolvedAll.filter((day) => day.date.startsWith(params.monthFilter!))
    : resolvedAll;

  return {
    stats: {
      totalCalendarDays: resolvedAll.length,
      scheduledWorkingDays,
      holidays,
      sectionHolidays,
      elapsedWorkingDays,
      remainingWorkingDays,
    },
    upcomingHolidays,
    days,
  };
}
