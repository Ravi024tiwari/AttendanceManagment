import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { assertSameTenant } from "../src/middleware/auth.js";
import * as authModule from "../src/modules/auth/auth.js";
import {
  adminCreateTeacherSchema,
  joinSchoolSchema,
  registerSchoolSchema,
} from "../src/validators/school.validator.js";
import * as schoolService from "../src/modules/school/school.service.js";
import { ForbiddenError } from "../src/utils/errors.js";

describe("Phase 2 Auth, School Onboarding & Tenant Isolation", () => {
  beforeEach(() => {
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.BETTER_AUTH_SECRET = "a".repeat(32);
    vi.restoreAllMocks();
  });

  it("validates school registration timings and normalizes schoolCode", () => {
    const parsed = registerSchoolSchema.parse({
      name: "Sunrise Public School",
      schoolCode: "sps-01",
      email: "admin@sunrise.edu",
      phone: "9876543210",
      address: "12 Main Road",
      city: "Jaipur",
      state: "Rajasthan",
      board: "CBSE",
      schoolStartTime: "08:00",
      schoolEndTime: "14:30",
    });

    expect(parsed.schoolCode).toBe("SPS-01");

    expect(() =>
      registerSchoolSchema.parse({
        name: "Invalid Timing School",
        schoolCode: "ITS-01",
        email: "admin@its.edu",
        phone: "9876543210",
        address: "12 Main Road",
        city: "Jaipur",
        state: "Rajasthan",
        board: "CBSE",
        schoolStartTime: "15:00",
        schoolEndTime: "08:00",
      }),
    ).toThrow(/schoolStartTime must be earlier than schoolEndTime/);
  });

  it("blocks unauthenticated access to protected school endpoints with 401", async () => {
    vi.spyOn(authModule, "getSessionFromRequest").mockResolvedValue(null);

    const app = createApp({ mountAuthRoutes: false });
    const res = await request(app).get("/api/profile/me");

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHORIZED");
  });

  it("blocks self-joining as TEACHER or ADMIN with 403", async () => {
    vi.spyOn(authModule, "getSessionFromRequest").mockResolvedValue({
      user: {
        id: "user-1",
        name: "Priya",
        email: "priya@example.com",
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

    const app = createApp({ mountAuthRoutes: false });
    const res = await request(app)
      .post("/api/schools/11111111-1111-4111-8111-111111111111/join")
      .send({
        role: "TEACHER",
        admissionNumber: "EMP001",
        firstName: "Priya",
        lastName: "Sharma",
      });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("enforces same-tenant check returning 404 for cross-school resource IDs", () => {
    expect(() =>
      assertSameTenant("school-a", "school-b", "Join request"),
    ).toThrow(/Join request not found/);
  });

  it("validates admin teacher creation payload and student join schema", () => {
    const teacher = adminCreateTeacherSchema.parse({
      name: "Priya Sharma",
      email: "PRIYA@SUNRISE.EDU",
      password: "StrongPassword123",
    });
    expect(teacher.email).toBe("priya@sunrise.edu");

    const studentJoin = joinSchoolSchema.parse({
      admissionNumber: "ADM-101",
      firstName: "Aman",
      lastName: "Verma",
    });
    expect(studentJoin.role).toBe("STUDENT");
  });

  it("propagates service ForbiddenError cleanly on /api/schools/:id/join", async () => {
    vi.spyOn(authModule, "getSessionFromRequest").mockResolvedValue({
      user: {
        id: "user-2",
        name: "Aman",
        email: "aman@example.com",
        emailVerified: true,
        image: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      session: {
        id: "sess-2",
        userId: "user-2",
        token: "tok2",
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    vi.spyOn(schoolService, "requestJoinSchool").mockRejectedValue(
      new ForbiddenError("Only STUDENT join requests are allowed"),
    );

    const app = createApp({ mountAuthRoutes: false });
    const res = await request(app)
      .post("/api/schools/11111111-1111-4111-8111-111111111111/join")
      .send({
        role: "STUDENT",
        admissionNumber: "ADM-101",
        firstName: "Aman",
        lastName: "Verma",
      });

    expect(res.status).toBe(403);
  });
});
