import { hashPassword } from "better-auth/crypto";
import { and, desc, eq, ilike, inArray, or } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { getDb } from "../../db/index.js";
import type { ActiveSchoolMember, AuthenticatedUser } from "../../middleware/auth.js";
import {
  account,
  schoolMembers,
  schools,
  user,
} from "../../models/index.js";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../utils/errors.js";
import { recordAuditLog } from "../audit/audit.service.js";
import type {
  adminCreateTeacherSchema,
  joinSchoolSchema,
  listJoinRequestsQuerySchema,
  registerSchoolSchema,
  searchSchoolsQuerySchema,
  updateSchoolSettingsSchema,
} from "../../validators/school.validator.js";

function isPgUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "23505"
  );
}

/**
 * Registers a new School tenant and creates the initial ACTIVE ADMIN membership
 * for the authenticated user in a single transaction.
 */
export async function registerSchool(
  authUser: AuthenticatedUser,
  input: z.infer<typeof registerSchoolSchema>,
) {
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const existingActiveOrPending = await tx
        .select({ id: schoolMembers.id })
        .from(schoolMembers)
        .where(
          and(
            eq(schoolMembers.userId, authUser.id),
            inArray(schoolMembers.status, ["ACTIVE", "PENDING"]),
          ),
        )
        .limit(1);

      if (existingActiveOrPending.length > 0) {
        throw new ConflictError(
          "Your account already has an active or pending school membership",
        );
      }

      const [school] = await tx
        .insert(schools)
        .values({
          name: input.name,
          schoolCode: input.schoolCode,
          email: input.email,
          phone: input.phone,
          address: input.address,
          city: input.city,
          state: input.state,
          board: input.board,
          logoUrl: input.logoUrl ?? null,
          timezone: input.timezone,
          schoolStartTime: input.schoolStartTime,
          schoolEndTime: input.schoolEndTime,
          status: "ACTIVE",
        })
        .returning();

      if (!school) {
        throw new Error("Failed to create school");
      }

      const now = new Date();
      const [membership] = await tx
        .insert(schoolMembers)
        .values({
          schoolId: school.id,
          userId: authUser.id,
          role: "ADMIN",
          status: "ACTIVE",
          verifiedAt: now,
        })
        .returning();

      if (!membership) {
        throw new Error("Failed to create initial admin membership");
      }

      await recordAuditLog(tx, {
        schoolId: school.id,
        performedBy: membership.id,
        action: "SCHOOL_REGISTERED",
        entityType: "School",
        entityId: school.id,
        newValue: {
          name: school.name,
          schoolCode: school.schoolCode,
          timezone: school.timezone,
          schoolStartTime: school.schoolStartTime,
          schoolEndTime: school.schoolEndTime,
        },
      });

      return { school, membership };
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError("A school with this schoolCode already exists");
    }
    throw err;
  }
}

/**
 * Public-safe school discovery for authenticated users looking to join a school.
 */
export async function searchSchools(
  query: z.infer<typeof searchSchoolsQuerySchema>,
) {
  const db = getDb();
  const conditions = [eq(schools.status, "ACTIVE")];

  if (query.schoolCode) {
    conditions.push(eq(schools.schoolCode, query.schoolCode));
  } else if (query.q && query.q.length > 0) {
    const pattern = `%${query.q}%`;
    const searchExpr = or(
      ilike(schools.name, pattern),
      ilike(schools.schoolCode, pattern),
      ilike(schools.city, pattern),
    );
    if (searchExpr) {
      conditions.push(searchExpr);
    }
  }

  return db
    .select({
      id: schools.id,
      name: schools.name,
      schoolCode: schools.schoolCode,
      city: schools.city,
      state: schools.state,
      board: schools.board,
      timezone: schools.timezone,
    })
    .from(schools)
    .where(and(...conditions))
    .orderBy(schools.name)
    .limit(query.limit)
    .offset(query.offset);
}

/**
 * Creates a PENDING STUDENT join request for the specified active school.
 * Teachers cannot self-register for a school; only ADMIN can create teachers.
 */
export async function requestJoinSchool(
  authUser: AuthenticatedUser,
  schoolId: string,
  input: z.infer<typeof joinSchoolSchema>,
) {
  if (input.role !== "STUDENT") {
    throw new ForbiddenError(
      "Only STUDENT join requests are allowed; teachers are added directly by a School Admin",
    );
  }

  const db = getDb();

  return db.transaction(async (tx) => {
    const [school] = await tx
      .select({ id: schools.id, status: schools.status, name: schools.name })
      .from(schools)
      .where(eq(schools.id, schoolId))
      .limit(1);

    if (!school || school.status !== "ACTIVE") {
      throw new NotFoundError("School not found");
    }

    const activeOrPending = await tx
      .select({ id: schoolMembers.id, schoolId: schoolMembers.schoolId })
      .from(schoolMembers)
      .where(
        and(
          eq(schoolMembers.userId, authUser.id),
          inArray(schoolMembers.status, ["ACTIVE", "PENDING"]),
        ),
      )
      .limit(1);

    if (activeOrPending.length > 0) {
      throw new ConflictError(
        "You already have an active or pending school membership",
      );
    }

    const [existingInSameSchool] = await tx
      .select()
      .from(schoolMembers)
      .where(
        and(
          eq(schoolMembers.schoolId, schoolId),
          eq(schoolMembers.userId, authUser.id),
        ),
      )
      .limit(1);

    let membership;
    if (existingInSameSchool) {
      const [updated] = await tx
        .update(schoolMembers)
        .set({
          role: "STUDENT",
          status: "PENDING",
          requestedAdmissionNumber: input.admissionNumber,
          requestedFirstName: input.firstName,
          requestedLastName: input.lastName,
          requestedDob: input.dateOfBirth ?? null,
          requestedGrade: input.grade ?? null,
          requestedSectionName: input.sectionName ?? null,
          verifiedBy: null,
          verifiedAt: null,
          rejectionReason: null,
          updatedAt: new Date(),
        })
        .where(eq(schoolMembers.id, existingInSameSchool.id))
        .returning();
      membership = updated;
    } else {
      const [inserted] = await tx
        .insert(schoolMembers)
        .values({
          schoolId,
          userId: authUser.id,
          role: "STUDENT",
          status: "PENDING",
          requestedAdmissionNumber: input.admissionNumber,
          requestedFirstName: input.firstName,
          requestedLastName: input.lastName,
          requestedDob: input.dateOfBirth ?? null,
          requestedGrade: input.grade ?? null,
          requestedSectionName: input.sectionName ?? null,
        })
        .returning();
      membership = inserted;
    }

    if (!membership) {
      throw new Error("Failed to submit join request");
    }

    await recordAuditLog(tx, {
      schoolId,
      performedBy: membership.id,
      action: "JOIN_REQUEST_SUBMITTED",
      entityType: "SchoolMember",
      entityId: membership.id,
      newValue: {
        role: "STUDENT",
        status: "PENDING",
        requestedAdmissionNumber: input.admissionNumber,
      },
    });

    return membership;
  });
}

/**
 * Returns the authenticated user's profile and current school membership state.
 */
export async function getMyProfile(authUser: AuthenticatedUser) {
  const db = getDb();

  const rows = await db
    .select({
      membership: schoolMembers,
      school: {
        id: schools.id,
        name: schools.name,
        schoolCode: schools.schoolCode,
        timezone: schools.timezone,
        schoolStartTime: schools.schoolStartTime,
        schoolEndTime: schools.schoolEndTime,
        status: schools.status,
      },
    })
    .from(schoolMembers)
    .innerJoin(schools, eq(schoolMembers.schoolId, schools.id))
    .where(eq(schoolMembers.userId, authUser.id))
    .orderBy(desc(schoolMembers.updatedAt))
    .limit(5);

  const active = rows.find((r) => r.membership.status === "ACTIVE");
  const pending = rows.find((r) => r.membership.status === "PENDING");
  const current = active ?? pending ?? rows[0] ?? null;

  // Security invariant: if membership is SUSPENDED (e.g. transferred out / left),
  // do not expose old school details.
  if (current && current.membership.status === "SUSPENDED") {
    return {
      user: authUser,
      membershipStatus: "SUSPENDED" as const,
      membership: {
        id: current.membership.id,
        role: current.membership.role,
        status: current.membership.status,
        updatedAt: current.membership.updatedAt,
      },
      school: null,
    };
  }

  return {
    user: authUser,
    membershipStatus: current ? current.membership.status : ("NONE" as const),
    membership: current ? current.membership : null,
    school: current ? current.school : null,
  };
}

/**
 * Lists join requests scoped strictly to the Admin's school.
 */
export async function listJoinRequests(
  adminMember: ActiveSchoolMember,
  query: z.infer<typeof listJoinRequestsQuerySchema>,
) {
  const db = getDb();

  return db
    .select({
      id: schoolMembers.id,
      schoolId: schoolMembers.schoolId,
      userId: schoolMembers.userId,
      role: schoolMembers.role,
      status: schoolMembers.status,
      requestedAdmissionNumber: schoolMembers.requestedAdmissionNumber,
      requestedFirstName: schoolMembers.requestedFirstName,
      requestedLastName: schoolMembers.requestedLastName,
      requestedDob: schoolMembers.requestedDob,
      requestedGrade: schoolMembers.requestedGrade,
      requestedSectionName: schoolMembers.requestedSectionName,
      rejectionReason: schoolMembers.rejectionReason,
      joinedAt: schoolMembers.joinedAt,
      verifiedAt: schoolMembers.verifiedAt,
      userName: user.name,
      userEmail: user.email,
    })
    .from(schoolMembers)
    .innerJoin(user, eq(schoolMembers.userId, user.id))
    .where(
      and(
        eq(schoolMembers.schoolId, adminMember.schoolId),
        eq(schoolMembers.status, query.status),
      ),
    )
    .orderBy(desc(schoolMembers.joinedAt))
    .limit(query.limit)
    .offset(query.offset);
}

/**
 * Approves a PENDING student join request within the Admin's school.
 */
export async function approveJoinRequest(
  adminMember: ActiveSchoolMember,
  targetMemberId: string,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [target] = await tx
      .select()
      .from(schoolMembers)
      .where(
        and(
          eq(schoolMembers.id, targetMemberId),
          eq(schoolMembers.schoolId, adminMember.schoolId),
        ),
      )
      .limit(1);

    if (!target) {
      throw new NotFoundError("Join request not found");
    }
    if (target.status !== "PENDING") {
      throw new ConflictError(`Join request is already ${target.status}`);
    }
    if (target.role !== "STUDENT") {
      throw new BadRequestError("Only student join requests can be approved here");
    }

    const now = new Date();
    const [updated] = await tx
      .update(schoolMembers)
      .set({
        status: "ACTIVE",
        verifiedBy: adminMember.id,
        verifiedAt: now,
        rejectionReason: null,
        updatedAt: now,
      })
      .where(eq(schoolMembers.id, target.id))
      .returning();

    await recordAuditLog(tx, {
      schoolId: adminMember.schoolId,
      performedBy: adminMember.id,
      action: "JOIN_REQUEST_APPROVED",
      entityType: "SchoolMember",
      entityId: target.id,
      oldValue: { status: target.status },
      newValue: { status: "ACTIVE", verifiedBy: adminMember.id },
    });

    return updated;
  });
}

/**
 * Rejects a PENDING student join request within the Admin's school.
 */
export async function rejectJoinRequest(
  adminMember: ActiveSchoolMember,
  targetMemberId: string,
  reason: string,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [target] = await tx
      .select()
      .from(schoolMembers)
      .where(
        and(
          eq(schoolMembers.id, targetMemberId),
          eq(schoolMembers.schoolId, adminMember.schoolId),
        ),
      )
      .limit(1);

    if (!target) {
      throw new NotFoundError("Join request not found");
    }
    if (target.status !== "PENDING") {
      throw new ConflictError(`Join request is already ${target.status}`);
    }

    const now = new Date();
    const [updated] = await tx
      .update(schoolMembers)
      .set({
        status: "REJECTED",
        verifiedBy: adminMember.id,
        verifiedAt: now,
        rejectionReason: reason,
        updatedAt: now,
      })
      .where(eq(schoolMembers.id, target.id))
      .returning();

    await recordAuditLog(tx, {
      schoolId: adminMember.schoolId,
      performedBy: adminMember.id,
      action: "JOIN_REQUEST_REJECTED",
      entityType: "SchoolMember",
      entityId: target.id,
      oldValue: { status: target.status },
      newValue: { status: "REJECTED" },
      reason,
    });

    return updated;
  });
}

/**
 * Locked workflow: Only a School Admin can register/add a Teacher directly
 * with email + initial password, immediately marking them ACTIVE & verified.
 */
export async function adminCreateTeacherAccount(
  adminMember: ActiveSchoolMember,
  input: z.infer<typeof adminCreateTeacherSchema>,
) {
  const db = getDb();
  const passwordHash = await hashPassword(input.password);

  try {
    return await db.transaction(async (tx) => {
      const [existingUser] = await tx
        .select()
        .from(user)
        .where(eq(user.email, input.email))
        .limit(1);

      let userId: string;
      let createdNewUser = false;

      if (existingUser) {
        const activeOrPending = await tx
          .select({ id: schoolMembers.id })
          .from(schoolMembers)
          .where(
            and(
              eq(schoolMembers.userId, existingUser.id),
              inArray(schoolMembers.status, ["ACTIVE", "PENDING"]),
            ),
          )
          .limit(1);

        if (activeOrPending.length > 0) {
          throw new ConflictError(
            "An active or pending account with this email already exists in a school",
          );
        }
        userId = existingUser.id;
      } else {
        userId = randomUUID();
        createdNewUser = true;
        await tx.insert(user).values({
          id: userId,
          name: input.name,
          email: input.email,
          emailVerified: true,
        });

        await tx.insert(account).values({
          id: randomUUID(),
          accountId: userId,
          providerId: "credential",
          userId,
          password: passwordHash,
        });
      }

      const now = new Date();
      const [existingInThisSchool] = await tx
        .select()
        .from(schoolMembers)
        .where(
          and(
            eq(schoolMembers.schoolId, adminMember.schoolId),
            eq(schoolMembers.userId, userId),
          ),
        )
        .limit(1);

      let membership;
      if (existingInThisSchool) {
        const [reactivated] = await tx
          .update(schoolMembers)
          .set({
            role: "TEACHER",
            status: "ACTIVE",
            verifiedBy: adminMember.id,
            verifiedAt: now,
            rejectionReason: null,
            updatedAt: now,
          })
          .where(eq(schoolMembers.id, existingInThisSchool.id))
          .returning();
        membership = reactivated;
      } else {
        const [inserted] = await tx
          .insert(schoolMembers)
          .values({
            schoolId: adminMember.schoolId,
            userId,
            role: "TEACHER",
            status: "ACTIVE",
            verifiedBy: adminMember.id,
            verifiedAt: now,
          })
          .returning();
        membership = inserted;
      }

      if (!membership) {
        throw new Error("Failed to create teacher membership");
      }

      await recordAuditLog(tx, {
        schoolId: adminMember.schoolId,
        performedBy: adminMember.id,
        action: "TEACHER_ACCOUNT_CREATED",
        entityType: "SchoolMember",
        entityId: membership.id,
        newValue: {
          userId,
          email: input.email,
          role: "TEACHER",
          status: "ACTIVE",
          createdNewUser,
        },
      });

      return {
        user: {
          id: userId,
          name: existingUser ? existingUser.name : input.name,
          email: input.email,
        },
        membership,
      };
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError("Teacher account conflicts with an existing record");
    }
    throw err;
  }
}

/**
 * Returns the Admin's own school settings.
 */
export async function getOwnSchool(adminMember: ActiveSchoolMember) {
  const db = getDb();
  const [school] = await db
    .select()
    .from(schools)
    .where(eq(schools.id, adminMember.schoolId))
    .limit(1);

  if (!school) {
    throw new NotFoundError("School not found");
  }
  return school;
}

/**
 * Updates the Admin's own school settings (timings, timezone, contact details).
 */
export async function updateOwnSchool(
  adminMember: ActiveSchoolMember,
  input: z.infer<typeof updateSchoolSettingsSchema>,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(schools)
      .where(eq(schools.id, adminMember.schoolId))
      .limit(1);

    if (!existing) {
      throw new NotFoundError("School not found");
    }

    const nextStart = input.schoolStartTime ?? existing.schoolStartTime;
    const nextEnd = input.schoolEndTime ?? existing.schoolEndTime;
    if (nextStart >= nextEnd) {
      throw new BadRequestError(
        "schoolStartTime must be earlier than schoolEndTime",
      );
    }

    const [updated] = await tx
      .update(schools)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.city !== undefined ? { city: input.city } : {}),
        ...(input.state !== undefined ? { state: input.state } : {}),
        ...(input.board !== undefined ? { board: input.board } : {}),
        ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
        schoolStartTime: nextStart,
        schoolEndTime: nextEnd,
        updatedAt: new Date(),
      })
      .where(eq(schools.id, adminMember.schoolId))
      .returning();

    await recordAuditLog(tx, {
      schoolId: adminMember.schoolId,
      performedBy: adminMember.id,
      action: "SCHOOL_SETTINGS_UPDATED",
      entityType: "School",
      entityId: adminMember.schoolId,
      oldValue: {
        timezone: existing.timezone,
        schoolStartTime: existing.schoolStartTime,
        schoolEndTime: existing.schoolEndTime,
      },
      newValue: {
        timezone: updated?.timezone,
        schoolStartTime: updated?.schoolStartTime,
        schoolEndTime: updated?.schoolEndTime,
      },
    });

    return updated;
  });
}
