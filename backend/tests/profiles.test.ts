import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import * as dbModule from "../src/db/index.js";
import * as authModule from "../src/modules/auth/auth.js";
import {
  addDaysToDateOnly,
  doDateRangesOverlap,
} from "../src/utils/dates.js";
import {
  adminCreateStudentSchema,
  approveStudentJoinSchema,
  createTeacherAssignmentSchema,
  leaveSchoolSchema,
  promoteEnrollmentsSchema,
  transferSectionSchema,
  updateMyTeacherProfileSchema,
} from "../src/validators/profiles.validator.js";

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

describe("Phase 5 Profiles, Enrollments, Promotion & Transfers", () => {
  beforeEach(() => {
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.BETTER_AUTH_SECRET = "a".repeat(32);
    vi.restoreAllMocks();
  });

  it("detects overlapping and adjacent non-overlapping date ranges accurately", () => {
    // Adjacent boundary (ends 2027-07-31, next starts 2027-08-01) does NOT overlap
    const nextStart = "2027-08-01";
    const closedEnd = addDaysToDateOnly(nextStart, -1);
    expect(closedEnd).toBe("2027-07-31");
    expect(
      doDateRangesOverlap("2027-04-01", closedEnd, nextStart, null),
    ).toBe(false);

    // Same-day boundary or open-ended range overlaps
    expect(
      doDateRangesOverlap("2027-04-01", "2027-08-01", "2027-08-01", null),
    ).toBe(true);
    expect(doDateRangesOverlap("2027-04-01", null, "2027-09-01", "2027-10-01")).toBe(
      true,
    );
  });

  it("validates teacher assignment, student onboarding, promotion, transfer, and leave payloads", () => {
    const assignment = createTeacherAssignmentSchema.parse({
      academicSessionId: "11111111-1111-4111-8111-111111111111",
      teacherId: "22222222-2222-4222-8222-222222222222",
      sectionId: "33333333-3333-4333-8333-333333333333",
      startDate: "2027-04-01",
    });
    expect(assignment.assignmentType).toBe("CLASS_TEACHER");
    expect(assignment.canMarkAttendance).toBe(true);
    expect(assignment.canMarkHoliday).toBe(false);

    expect(() =>
      createTeacherAssignmentSchema.parse({
        academicSessionId: "11111111-1111-4111-8111-111111111111",
        teacherId: "22222222-2222-4222-8222-222222222222",
        sectionId: "33333333-3333-4333-8333-333333333333",
        startDate: "2027-05-01",
        endDate: "2027-04-01",
      }),
    ).toThrow(/startDate must be on or before endDate/);

    // Admin student creation strictly requires email
    expect(() =>
      adminCreateStudentSchema.parse({
        password: "Password123",
        admissionNumber: "ADM-01",
        firstName: "Aman",
        lastName: "Verma",
        admissionDate: "2027-04-01",
        sectionId: "33333333-3333-4333-8333-333333333333",
      }),
    ).toThrow();

    const adminStudent = adminCreateStudentSchema.parse({
      email: "AMAN@EXAMPLE.COM",
      password: "Password123",
      admissionNumber: "ADM-01",
      firstName: "Aman",
      lastName: "Verma",
      admissionDate: "2027-04-01",
      sectionId: "33333333-3333-4333-8333-333333333333",
    });
    expect(adminStudent.email).toBe("aman@example.com");

    expect(
      approveStudentJoinSchema.parse({
        sectionId: "33333333-3333-4333-8333-333333333333",
      }).sectionId,
    ).toBe("33333333-3333-4333-8333-333333333333");

    expect(
      promoteEnrollmentsSchema.parse({
        targetSessionId: "11111111-1111-4111-8111-111111111111",
        targetSectionId: "33333333-3333-4333-8333-333333333333",
        startDate: "2028-04-01",
        enrollmentIds: ["44444444-4444-4444-8444-444444444444"],
      }).enrollmentIds,
    ).toHaveLength(1);

    expect(
      transferSectionSchema.parse({
        targetSectionId: "33333333-3333-4333-8333-333333333333",
        effectiveDate: "2027-08-01",
      }).effectiveDate,
    ).toBe("2027-08-01");

    expect(
      leaveSchoolSchema.parse({
        status: "TRANSFERRED_OUT",
        effectiveDate: "2027-09-15",
        reason: "Family relocated to another city",
      }).status,
    ).toBe("TRANSFERRED_OUT");

    expect(() => updateMyTeacherProfileSchema.parse({})).toThrow();
  });

  it("enforces RBAC on teacher assignments, student promotion, section transfer, and school leave", async () => {
    mockActiveMember("TEACHER");
    const teacherApp = createApp({ mountAuthRoutes: false });

    const assignRes = await request(teacherApp)
      .post("/api/teacher-assignments")
      .send({
        academicSessionId: "11111111-1111-4111-8111-111111111111",
        teacherId: "22222222-2222-4222-8222-222222222222",
        sectionId: "33333333-3333-4333-8333-333333333333",
        startDate: "2027-04-01",
      });
    expect(assignRes.status).toBe(403);

    const promoteRes = await request(teacherApp)
      .post("/api/enrollments/promote")
      .send({});
    expect(promoteRes.status).toBe(403);

    const leaveRes = await request(teacherApp)
      .post("/api/students/11111111-1111-4111-8111-111111111111/leave")
      .send({});
    expect(leaveRes.status).toBe(403);

    mockActiveMember("STUDENT");
    const studentApp = createApp({ mountAuthRoutes: false });

    const teacherMeRes = await request(studentApp).get("/api/teachers/me/profile");
    expect(teacherMeRes.status).toBe(403);

    const enrollmentsRes = await request(studentApp).get("/api/enrollments");
    expect(enrollmentsRes.status).toBe(403);
  });

  it("requires sectionId (422) when Admin approves a student join request", async () => {
    mockActiveMember("ADMIN");
    const adminApp = createApp({ mountAuthRoutes: false });

    const res = await request(adminApp)
      .patch("/api/admin/join-requests/11111111-1111-4111-8111-111111111111/approve")
      .send({});

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});
