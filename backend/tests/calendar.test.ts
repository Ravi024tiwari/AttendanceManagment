import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import * as dbModule from "../src/db/index.js";
import * as authModule from "../src/modules/auth/auth.js";
import {
  buildEffectiveCalendarSummary,
  resolveEffectiveCalendarDay,
} from "../src/modules/calendar/calendar.logic.js";
import { DEFAULT_WORKING_DAYS } from "../src/utils/constants.js";
import {
  buildMasterCalendarDays,
  getSchoolLocalDateTime,
} from "../src/utils/dates.js";
import {
  setMasterCalendarDaySchema,
  setMasterCalendarRangeSchema,
  updateSessionDatesSchema,
} from "../src/validators/calendar.validator.js";

function mockActiveMember(role: "ADMIN" | "TEACHER" | "STUDENT") {
  vi.spyOn(authModule, "getSessionFromRequest").mockResolvedValue({
    user: {
      id: "user-1",
      name: "Test User",
      email: "user@example.com",
      emailVerified: true,
      image: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    session: {
      id: "sess-1",
      userId: "user-1",
      token: "tok",
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });

  const fakeDb = {
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () => [
              {
                id: "member-1",
                schoolId: "11111111-1111-4111-8111-111111111111",
                userId: "user-1",
                role,
                status: "ACTIVE",
              },
            ],
          }),
        }),
      }),
    }),
  };

  vi.spyOn(dbModule, "getDb").mockReturnValue(fakeDb as never);
}

describe("Phase 4 Master Calendar & Section Holiday Overrides", () => {
  beforeEach(() => {
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.BETTER_AUTH_SECRET = "a".repeat(32);
    vi.restoreAllMocks();
  });

  it("matches PDF Page 6 counts: 397 total, 57 Sundays, 340 working -> 320 working, 77 holidays after 20 holidays", () => {
    const masterDays = buildMasterCalendarDays(
      "school-1",
      "session-1",
      "2027-04-01",
      "2028-05-01",
      DEFAULT_WORKING_DAYS,
    );

    // Convert 20 distinct working days into admin holidays
    let converted = 0;
    for (const day of masterDays) {
      if (day.dayType === "WORKING_DAY" && converted < 20) {
        day.dayType = "HOLIDAY";
        day.reason = "Festival";
        converted += 1;
      }
    }

    const summary = buildEffectiveCalendarSummary({
      sessionStartDate: "2027-04-01",
      sessionEndDate: "2028-05-01",
      localDate: "2027-04-10",
      masterDays: masterDays.map((d) => ({
        date: d.date,
        dayType: d.dayType,
        source: d.source,
        reason: d.reason,
      })),
    });

    expect(summary.stats.totalCalendarDays).toBe(397);
    expect(summary.stats.scheduledWorkingDays).toBe(320);
    expect(summary.stats.holidays).toBe(77);
  });

  it("enforces calendar precedence and never double-counts overlapping holidays or reopens master holidays", () => {
    const masterDays = buildMasterCalendarDays(
      "school-1",
      "session-1",
      "2027-04-01",
      "2027-04-30",
      DEFAULT_WORKING_DAYS,
    ).map((d) => ({
      date: d.date,
      dayType: d.dayType,
      source: d.source,
      reason: d.reason,
    }));

    // Outside session returns NOT_APPLICABLE
    const outside = resolveEffectiveCalendarDay({
      date: "2027-03-31",
      sessionStartDate: "2027-04-01",
      sessionEndDate: "2027-04-30",
      masterDay: undefined,
    });
    expect(outside.effectiveState).toBe("NOT_APPLICABLE");

    // 2027-04-04 is Sunday (master holiday); section override cannot reopen or double count
    const summary = buildEffectiveCalendarSummary({
      sessionStartDate: "2027-04-01",
      sessionEndDate: "2027-04-30",
      localDate: "2027-04-15",
      masterDays,
      sectionOverrides: [
        { date: "2027-04-04", reason: "Duplicate on Sunday", status: "APPROVED" },
        { date: "2027-04-20", reason: "Class 8-A field trip", status: "APPROVED" },
        { date: "2027-04-21", reason: "Cancelled trip", status: "CANCELLED" },
      ],
    });

    // April 2027 has 30 days, 4 Sundays (4, 11, 18, 25) + 1 section holiday (20) = 5 holidays, 25 working
    expect(summary.stats.totalCalendarDays).toBe(30);
    expect(summary.stats.holidays).toBe(5);
    expect(summary.stats.sectionHolidays).toBe(1);
    expect(summary.stats.scheduledWorkingDays).toBe(25);
    expect(
      summary.stats.elapsedWorkingDays + summary.stats.remainingWorkingDays,
    ).toBe(25);
  });

  it("computes school local date in IANA timezone around UTC midnight boundaries", () => {
    // 2027-04-01T19:00:00Z is already 2027-04-02 00:30 in Asia/Kolkata (+05:30)
    const instant = new Date("2027-04-01T19:00:00.000Z");
    const ist = getSchoolLocalDateTime("Asia/Kolkata", instant);
    expect(ist.date).toBe("2027-04-02");
    expect(ist.time).toBe("00:30");
  });

  it("validates master holiday reasons, ranges, and session date updates", () => {
    expect(() =>
      setMasterCalendarDaySchema.parse({ dayType: "HOLIDAY" }),
    ).toThrow(/holiday reason/i);

    const validRange = setMasterCalendarRangeSchema.parse({
      startDate: "2027-05-01",
      endDate: "2027-05-10",
      dayType: "HOLIDAY",
      reason: "Summer Vacation",
    });
    expect(validRange.reason).toBe("Summer Vacation");

    expect(() =>
      updateSessionDatesSchema.parse({
        startDate: "2027-06-01",
        endDate: "2027-05-01",
        reason: "Bad dates",
      }),
    ).toThrow(/startDate must be on or before endDate/);
  });

  it("blocks TEACHER and STUDENT from mutating master calendar and blocks STUDENT from section holidays", async () => {
    mockActiveMember("TEACHER");
    const teacherApp = createApp({ mountAuthRoutes: false });
    const masterEditRes = await request(teacherApp)
      .put("/api/calendar/11111111-1111-4111-8111-111111111111/days/2027-04-15")
      .send({ dayType: "HOLIDAY", reason: "Unauthorized" });
    expect(masterEditRes.status).toBe(403);

    mockActiveMember("STUDENT");
    const studentApp = createApp({ mountAuthRoutes: false });
    const sectionEditRes = await request(studentApp)
      .put("/api/sections/11111111-1111-4111-8111-111111111111/calendar/2027-04-20")
      .send({ reason: "Student cannot mark holiday" });
    expect(sectionEditRes.status).toBe(403);
  });
});
