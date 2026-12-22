import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import * as dbModule from "../src/db/index.js";
import {
  areAttendanceSubmissionsEqual,
  findPendingSubmissionDates,
  validateSubmissionRoster,
} from "../src/modules/attendance/attendance.logic.js";
import * as authModule from "../src/modules/auth/auth.js";
import {
  correctAttendanceRecordSchema,
  submitAttendanceSchema,
} from "../src/validators/attendance.validator.js";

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

describe("Phase 6 Daily Attendance Engine", () => {
  beforeEach(() => {
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.BETTER_AUTH_SECRET = "a".repeat(32);
    vi.restoreAllMocks();
  });

  it("enforces complete eligible roster on SUBMITTED and rejects duplicate or foreign enrollments", () => {
    const eligible = ["e1", "e2", "e3"];

    // Incomplete roster throws on SUBMITTED
    expect(() =>
      validateSubmissionRoster({
        eligibleEnrollmentIds: eligible,
        submittedRecords: [
          { enrollmentId: "e1", status: "PRESENT" },
          { enrollmentId: "e2", status: "ABSENT" },
        ],
        mode: "SUBMITTED",
      }),
    ).toThrow(/Incomplete roster/);

    // Partial roster is valid in DRAFT mode
    expect(() =>
      validateSubmissionRoster({
        eligibleEnrollmentIds: eligible,
        submittedRecords: [{ enrollmentId: "e1", status: "PRESENT" }],
        mode: "DRAFT",
      }),
    ).not.toThrow();

    // Duplicate enrollment rejected
    expect(() =>
      validateSubmissionRoster({
        eligibleEnrollmentIds: eligible,
        submittedRecords: [
          { enrollmentId: "e1", status: "PRESENT" },
          { enrollmentId: "e1", status: "ABSENT" },
          { enrollmentId: "e2", status: "PRESENT" },
        ],
        mode: "SUBMITTED",
      }),
    ).toThrow(/Duplicate enrollmentId/);

    // Foreign enrollment rejected
    expect(() =>
      validateSubmissionRoster({
        eligibleEnrollmentIds: eligible,
        submittedRecords: [
          { enrollmentId: "e1", status: "PRESENT" },
          { enrollmentId: "e2", status: "PRESENT" },
          { enrollmentId: "foreign-id", status: "ABSENT" },
        ],
        mode: "SUBMITTED",
      }),
    ).toThrow(/not eligible/);
  });

  it("detects identical idempotent retries vs conflicting resubmissions", () => {
    const existing = [
      { enrollmentId: "e1", status: "PRESENT" as const, remarks: null },
      { enrollmentId: "e2", status: "ABSENT" as const, remarks: "Fever" },
    ];

    expect(
      areAttendanceSubmissionsEqual(existing, [
        { enrollmentId: "e2", status: "ABSENT", remarks: "Fever" },
        { enrollmentId: "e1", status: "PRESENT" },
      ]),
    ).toBe(true);

    expect(
      areAttendanceSubmissionsEqual(existing, [
        { enrollmentId: "e1", status: "PRESENT" },
        { enrollmentId: "e2", status: "PRESENT" },
      ]),
    ).toBe(false);
  });

  it("flags missing, DRAFT, and VOIDED working dates as PENDING while excluding SUBMITTED/LOCKED", () => {
    const pending = findPendingSubmissionDates({
      elapsedWorkingDates: [
        "2027-04-01",
        "2027-04-02",
        "2027-04-03",
        "2027-04-05",
        "2027-04-06",
      ],
      sessionStatusByDate: new Map([
        ["2027-04-01", "SUBMITTED"],
        ["2027-04-02", "LOCKED"],
        ["2027-04-03", "DRAFT"],
        ["2027-04-06", "VOIDED"],
      ]),
    });

    expect(pending).toEqual([
      { date: "2027-04-03", reason: "DRAFT" },
      { date: "2027-04-05", reason: "MISSING" },
      { date: "2027-04-06", reason: "VOIDED" },
    ]);
  });

  it("restricts outcomes strictly to PRESENT/ABSENT and requires reason on corrections", () => {
    expect(() =>
      submitAttendanceSchema.parse({
        sectionId: "11111111-1111-4111-8111-111111111111",
        attendanceDate: "2027-04-01",
        records: [
          {
            enrollmentId: "22222222-2222-4222-8222-222222222222",
            status: "LATE",
          },
        ],
      }),
    ).toThrow();

    expect(() =>
      correctAttendanceRecordSchema.parse({
        status: "PRESENT",
        reason: "ok",
      }),
    ).toThrow();

    const validCorrection = correctAttendanceRecordSchema.parse({
      status: "PRESENT",
      reason: "Student was in medical room during roll call",
    });
    expect(validCorrection.status).toBe("PRESENT");
  });

  it("enforces RBAC: blocks STUDENT from attendance endpoints and TEACHER from void/lock", async () => {
    mockActiveMember("STUDENT");
    const studentApp = createApp({ mountAuthRoutes: false });

    const rosterRes = await request(studentApp).get(
      "/api/sections/11111111-1111-4111-8111-111111111111/students?date=2027-04-01",
    );
    expect(rosterRes.status).toBe(403);

    const submitRes = await request(studentApp)
      .post("/api/attendance/submit")
      .send({});
    expect(submitRes.status).toBe(403);

    const pendingRes = await request(studentApp).get("/api/attendance/pending");
    expect(pendingRes.status).toBe(403);

    mockActiveMember("TEACHER");
    const teacherApp = createApp({ mountAuthRoutes: false });

    const voidRes = await request(teacherApp)
      .post("/api/attendance/sessions/11111111-1111-4111-8111-111111111111/void")
      .send({ reason: "Teacher cannot void" });
    expect(voidRes.status).toBe(403);

    const lockRes = await request(teacherApp)
      .post("/api/attendance/sessions/11111111-1111-4111-8111-111111111111/lock")
      .send({});
    expect(lockRes.status).toBe(403);
  });
});
