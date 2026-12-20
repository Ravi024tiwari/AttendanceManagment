import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import * as dbModule from "../src/db/index.js";
import * as authModule from "../src/modules/auth/auth.js";
import {
  buildMasterCalendarDays,
  countInclusiveDays,
  enumerateDateRange,
  isValidDateOnly,
} from "../src/utils/dates.js";
import {
  createAcademicSessionSchema,
  createClassSchema,
  createSectionSchema,
} from "../src/validators/academic.validator.js";

function mockSessionWithRole(role: "ADMIN" | "TEACHER" | "STUDENT") {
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

describe("Phase 3 Academic Structure & Calendar Generation", () => {
  beforeEach(() => {
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.BETTER_AUTH_SECRET = "a".repeat(32);
    vi.restoreAllMocks();
  });

  it("matches PDF specification calendar example: 1 Apr 2027 to 1 May 2028 = 397 days, 57 Sundays, 340 working", () => {
    const days = buildMasterCalendarDays(
      "school-1",
      "session-1",
      "2027-04-01",
      "2028-05-01",
      {
        sunday: false,
        monday: true,
        tuesday: true,
        wednesday: true,
        thursday: true,
        friday: true,
        saturday: true,
      },
    );

    const holidays = days.filter((d) => d.dayType === "HOLIDAY").length;
    const working = days.filter((d) => d.dayType === "WORKING_DAY").length;

    expect(days.length).toBe(397);
    expect(holidays).toBe(57);
    expect(working).toBe(340);
  });

  it("handles leap day 2028-02-29 accurately and rejects invalid 2027-02-29", () => {
    expect(isValidDateOnly("2028-02-29")).toBe(true);
    expect(isValidDateOnly("2027-02-29")).toBe(false);
    expect(isValidDateOnly("2027-04-31")).toBe(false);

    const range = enumerateDateRange("2028-02-28", "2028-03-01");
    expect(range).toEqual(["2028-02-28", "2028-02-29", "2028-03-01"]);
    expect(countInclusiveDays("2028-02-28", "2028-03-01")).toBe(3);
  });

  it("validates academic session dates and grade 1-12 bounds", () => {
    const validSession = createAcademicSessionSchema.parse({
      name: "2027-28",
      startDate: "2027-04-01",
      endDate: "2028-05-01",
    });
    expect(validSession.status).toBe("DRAFT");
    expect(validSession.workingDays.sunday).toBe(false);

    expect(() =>
      createAcademicSessionSchema.parse({
        name: "Invalid",
        startDate: "2027-05-01",
        endDate: "2027-04-01",
      }),
    ).toThrow(/startDate must be on or before endDate/);

    const cls = createClassSchema.parse({
      academicSessionId: "11111111-1111-4111-8111-111111111111",
      grade: 8,
      sectionNames: ["A", "B"],
    });
    expect(cls.grade).toBe(8);

    expect(() =>
      createClassSchema.parse({
        academicSessionId: "11111111-1111-4111-8111-111111111111",
        grade: 13,
      }),
    ).toThrow();

    const sec = createSectionSchema.parse({
      classId: "22222222-2222-4222-8222-222222222222",
      name: "A",
      capacity: 40,
    });
    expect(sec.capacity).toBe(40);
  });

  it("denies non-ADMIN roles (TEACHER and STUDENT) from creating sessions, classes, or sections", async () => {
    for (const role of ["TEACHER", "STUDENT"] as const) {
      mockSessionWithRole(role);
      const app = createApp({ mountAuthRoutes: false });

      const sRes = await request(app).post("/api/academic-sessions").send({
        name: "2027-28",
        startDate: "2027-04-01",
        endDate: "2028-05-01",
      });
      expect(sRes.status).toBe(403);

      const cRes = await request(app).post("/api/classes").send({
        academicSessionId: "11111111-1111-4111-8111-111111111111",
        grade: 8,
      });
      expect(cRes.status).toBe(403);

      const secRes = await request(app).post("/api/sections").send({
        classId: "22222222-2222-4222-8222-222222222222",
        name: "A",
      });
      expect(secRes.status).toBe(403);
    }
  });
});
