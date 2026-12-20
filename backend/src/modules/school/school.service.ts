import { hashPassword } from "better-auth/crypto";
import { and, desc, eq, ilike, inArray, or } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { getDb } from "../../db/index.js";
import type { ActiveSchoolMember, AuthenticatedUser } from "../../middleware/auth.js";
import { account, schoolMembers, schools, user } from "../../models/index.js";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  isPgUniqueViolation,
} from "../../utils/errors.js";
import type {
  CreateTeacherAccountInput,
  JoinSchoolInput,
  ListJoinRequestsQuery,
  RegisterSchoolInput,
  SearchSchoolsQuery,
  UpdateSchoolSettingsInput,
} from "../../validators/school.validator.js";
import { type DbExecutor, recordAuditLog } from "../audit/audit.service.js";

/**
 * Prevents one user from holding multiple simultaneous ACTIVE or PENDING school memberships.
 */
async function assertNoActiveOrPendingMembership(
  executor: DbExecutor,
  userId: string,
  errorMessage: string,
): Promise<void> {
  const existing = await executor
    .select({ id: schoolMembers.id })
    .from(schoolMembers)
    .where(
      and(
        eq(schoolMembers.userId, userId),
        inArray(schoolMembers.status, ["ACTIVE", "PENDING"]),
      ),
    )
    .limit(1);

  if (existing.length > 0) {
    throw new ConflictError(errorMessage);
  }
}

/**
 * Fetches a PENDING join request scoped to the admin's school, or throws 404/409.
 */
async function findPendingJoinRequestOrThrow(
  executor: DbExecutor,
  schoolId: string,
  memberId: string,
) {
  const [target] = await executor
    .select()
    .from(schoolMembers)
    .where(
      and(eq(schoolMembers.id, memberId), eq(schoolMembers.schoolId, schoolId)),
    )
    .limit(1);

  if (!target) {
    throw new NotFoundError("Join request not found");
  }
  if (target.status !== "PENDING") {
    throw new ConflictError(`Join request is already ${target.status}`);
  }
  return target;
}

function buildPendingStudentFields(input: JoinSchoolInput) {
  return {
    role: "STUDENT" as const,
    status: "PENDING" as const,
    requestedAdmissionNumber: input.admissionNumber,
    requestedFirstName: input.firstName,
    requestedLastName: input.lastName,
    requestedDob: input.dateOfBirth ?? null,
    requestedGrade: input.grade ?? null,
    requestedSectionName: input.sectionName ?? null,
  };
}

/**
 * Registers a new School tenant and creates the initial ACTIVE ADMIN membership
 * for the authenticated user in one transaction.
 */
export async function registerSchool(
  currentUser: AuthenticatedUser,
  input: RegisterSchoolInput,
) {
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      await assertNoActiveOrPendingMembership(
        tx,
        currentUser.id,
        "Your account already has an active or pending school membership",
      );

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

      const [membership] = await tx
        .insert(schoolMembers)
        .values({
          schoolId: school.id,
          userId: currentUser.id,
          role: "ADMIN",
          status: "ACTIVE",
          verifiedAt: new Date(),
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
export async function searchSchools(query: SearchSchoolsQuery) {
  const db = getDb();
  const filters = [eq(schools.status, "ACTIVE")];

  if (query.schoolCode) {
    filters.push(eq(schools.schoolCode, query.schoolCode));
  } else if (query.q && query.q.length > 0) {
    const searchPattern = `%${query.q}%`;
    const searchFilter = or(
      ilike(schools.name, searchPattern),
      ilike(schools.schoolCode, searchPattern),
      ilike(schools.city, searchPattern),
    );
    if (searchFilter) {
      filters.push(searchFilter);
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
    .where(and(...filters))
    .orderBy(schools.name)
    .limit(query.limit)
    .offset(query.offset);
}

/**
 * Submits a PENDING STUDENT join request for an active school.
 * Teachers cannot self-join; they are created directly by a School Admin.
 */
export async function requestJoinSchool(
  currentUser: AuthenticatedUser,
  schoolId: string,
  input: JoinSchoolInput,
) {
  if (input.role !== "STUDENT") {
    throw new ForbiddenError(
      "Only STUDENT join requests are allowed; teachers are added directly by a School Admin",
    );
  }

  const db = getDb();

  return db.transaction(async (tx) => {
    const [school] = await tx
      .select({ id: schools.id, status: schools.status })
      .from(schools)
      .where(eq(schools.id, schoolId))
      .limit(1);

    if (!school || school.status !== "ACTIVE") {
      throw new NotFoundError("School not found");
    }

    await assertNoActiveOrPendingMembership(
      tx,
      currentUser.id,
      "You already have an active or pending school membership",
    );

    const [previousMembership] = await tx
      .select()
      .from(schoolMembers)
      .where(
        and(
          eq(schoolMembers.schoolId, schoolId),
          eq(schoolMembers.userId, currentUser.id),
        ),
      )
      .limit(1);

    const pendingFields = buildPendingStudentFields(input);

    const [membership] = previousMembership
      ? await tx
          .update(schoolMembers)
          .set({
            ...pendingFields,
            verifiedBy: null,
            verifiedAt: null,
            rejectionReason: null,
            updatedAt: new Date(),
          })
          .where(eq(schoolMembers.id, previousMembership.id))
          .returning()
      : await tx
          .insert(schoolMembers)
          .values({
            schoolId,
            userId: currentUser.id,
            ...pendingFields,
          })
          .returning();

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
export async function getMyProfile(currentUser: AuthenticatedUser) {
  const db = getDb();

  const records = await db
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
    .where(eq(schoolMembers.userId, currentUser.id))
    .orderBy(desc(schoolMembers.updatedAt))
    .limit(5);

  const active = records.find((r) => r.membership.status === "ACTIVE");
  const pending = records.find((r) => r.membership.status === "PENDING");
  const current = active ?? pending ?? records[0] ?? null;

  // Hide school details when membership is SUSPENDED (transferred out / left school)
  if (current && current.membership.status === "SUSPENDED") {
    return {
      user: currentUser,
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
    user: currentUser,
    membershipStatus: current ? current.membership.status : ("NONE" as const),
    membership: current ? current.membership : null,
    school: current ? current.school : null,
  };
}

/**
 * Lists join requests scoped strictly to the Admin's school.
 */
export async function listJoinRequests(
  admin: ActiveSchoolMember,
  query: ListJoinRequestsQuery,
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
        eq(schoolMembers.schoolId, admin.schoolId),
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
  admin: ActiveSchoolMember,
  memberId: string,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const target = await findPendingJoinRequestOrThrow(
      tx,
      admin.schoolId,
      memberId,
    );

    if (target.role !== "STUDENT") {
      throw new BadRequestError("Only student join requests can be approved here");
    }

    const now = new Date();
    const [updated] = await tx
      .update(schoolMembers)
      .set({
        status: "ACTIVE",
        verifiedBy: admin.id,
        verifiedAt: now,
        rejectionReason: null,
        updatedAt: now,
      })
      .where(eq(schoolMembers.id, target.id))
      .returning();

    await recordAuditLog(tx, {
      schoolId: admin.schoolId,
      performedBy: admin.id,
      action: "JOIN_REQUEST_APPROVED",
      entityType: "SchoolMember",
      entityId: target.id,
      oldValue: { status: target.status },
      newValue: { status: "ACTIVE", verifiedBy: admin.id },
    });

    return updated;
  });
}

/**
 * Rejects a PENDING student join request within the Admin's school.
 */
export async function rejectJoinRequest(
  admin: ActiveSchoolMember,
  memberId: string,
  reason: string,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const target = await findPendingJoinRequestOrThrow(
      tx,
      admin.schoolId,
      memberId,
    );

    const now = new Date();
    const [updated] = await tx
      .update(schoolMembers)
      .set({
        status: "REJECTED",
        verifiedBy: admin.id,
        verifiedAt: now,
        rejectionReason: reason,
        updatedAt: now,
      })
      .where(eq(schoolMembers.id, target.id))
      .returning();

    await recordAuditLog(tx, {
      schoolId: admin.schoolId,
      performedBy: admin.id,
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
 * Creates a verified ACTIVE TEACHER account directly from the School Admin portal
 * using email + initial password inside a single transaction.
 */
export async function adminCreateTeacherAccount(
  admin: ActiveSchoolMember,
  input: CreateTeacherAccountInput,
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
        await assertNoActiveOrPendingMembership(
          tx,
          existingUser.id,
          "An active or pending account with this email already exists in a school",
        );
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
      const [previousInSchool] = await tx
        .select()
        .from(schoolMembers)
        .where(
          and(
            eq(schoolMembers.schoolId, admin.schoolId),
            eq(schoolMembers.userId, userId),
          ),
        )
        .limit(1);

      const [membership] = previousInSchool
        ? await tx
            .update(schoolMembers)
            .set({
              role: "TEACHER",
              status: "ACTIVE",
              verifiedBy: admin.id,
              verifiedAt: now,
              rejectionReason: null,
              updatedAt: now,
            })
            .where(eq(schoolMembers.id, previousInSchool.id))
            .returning()
        : await tx
            .insert(schoolMembers)
            .values({
              schoolId: admin.schoolId,
              userId,
              role: "TEACHER",
              status: "ACTIVE",
              verifiedBy: admin.id,
              verifiedAt: now,
            })
            .returning();

      if (!membership) {
        throw new Error("Failed to create teacher membership");
      }

      await recordAuditLog(tx, {
        schoolId: admin.schoolId,
        performedBy: admin.id,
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
export async function getOwnSchool(admin: ActiveSchoolMember) {
  const db = getDb();
  const [school] = await db
    .select()
    .from(schools)
    .where(eq(schools.id, admin.schoolId))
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
  admin: ActiveSchoolMember,
  input: UpdateSchoolSettingsInput,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(schools)
      .where(eq(schools.id, admin.schoolId))
      .limit(1);

    if (!existing) {
      throw new NotFoundError("School not found");
    }

    const nextStartTime = input.schoolStartTime ?? existing.schoolStartTime;
    const nextEndTime = input.schoolEndTime ?? existing.schoolEndTime;
    if (nextStartTime >= nextEndTime) {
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
        schoolStartTime: nextStartTime,
        schoolEndTime: nextEndTime,
        updatedAt: new Date(),
      })
      .where(eq(schools.id, admin.schoolId))
      .returning();

    await recordAuditLog(tx, {
      schoolId: admin.schoolId,
      performedBy: admin.id,
      action: "SCHOOL_SETTINGS_UPDATED",
      entityType: "School",
      entityId: admin.schoolId,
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
