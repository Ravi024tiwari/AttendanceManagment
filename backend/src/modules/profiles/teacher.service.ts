import { and, asc, desc, eq, ne } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import type { ActiveSchoolMember } from "../../middleware/auth.js";
import {
  academicSessions,
  classes,
  schoolMembers,
  sections,
  teacherAssignments,
  teachers,
  user,
} from "../../models/index.js";
import { doDateRangesOverlap } from "../../utils/dates.js";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  isPgUniqueViolation,
} from "../../utils/errors.js";
import type {
  CreateTeacherAssignmentInput,
  CreateTeacherProfileInput,
  UpdateMyTeacherProfileInput,
  UpdateTeacherAssignmentInput,
  UpdateTeacherByAdminInput,
} from "../../validators/profiles.validator.js";
import { recordAuditLog } from "../audit/audit.service.js";

/**
 * Lists all teachers in the Admin's school with user account info.
 */
export async function listSchoolTeachers(admin: ActiveSchoolMember) {
  const db = getDb();
  return db
    .select({
      teacher: teachers,
      memberStatus: schoolMembers.status,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
      },
    })
    .from(teachers)
    .innerJoin(schoolMembers, eq(teachers.schoolMemberId, schoolMembers.id))
    .innerJoin(user, eq(schoolMembers.userId, user.id))
    .where(eq(teachers.schoolId, admin.schoolId))
    .orderBy(asc(teachers.employeeCode));
}

/**
 * Creates a Teacher domain profile for an existing ACTIVE TEACHER SchoolMember
 * if profile details were omitted during initial account creation.
 */
export async function createTeacherProfile(
  admin: ActiveSchoolMember,
  memberId: string,
  input: CreateTeacherProfileInput,
) {
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const [member] = await tx
        .select()
        .from(schoolMembers)
        .where(
          and(
            eq(schoolMembers.id, memberId),
            eq(schoolMembers.schoolId, admin.schoolId),
          ),
        )
        .limit(1);

      if (!member) {
        throw new NotFoundError("Teacher membership not found");
      }
      if (member.role !== "TEACHER" || member.status !== "ACTIVE") {
        throw new ConflictError("Membership must be an ACTIVE TEACHER");
      }

      const [teacher] = await tx
        .insert(teachers)
        .values({
          schoolId: admin.schoolId,
          schoolMemberId: member.id,
          employeeCode: input.employeeCode,
          designation: input.designation,
          joiningDate: input.joiningDate,
          phone: input.phone ?? null,
          qualification: input.qualification ?? null,
          specialization: input.specialization ?? null,
          employmentStatus: "ACTIVE",
        })
        .returning();

      if (!teacher) {
        throw new Error("Failed to create teacher profile");
      }

      await recordAuditLog(tx, {
        schoolId: admin.schoolId,
        performedBy: admin.id,
        action: "TEACHER_PROFILE_CREATED",
        entityType: "Teacher",
        entityId: teacher.id,
        newValue: {
          employeeCode: teacher.employeeCode,
          designation: teacher.designation,
        },
      });

      return teacher;
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError(
        "Teacher profile or employeeCode already exists in this school",
      );
    }
    throw err;
  }
}

/**
 * Admin update for a teacher's employment/domain details.
 */
export async function updateTeacherByAdmin(
  admin: ActiveSchoolMember,
  teacherId: string,
  input: UpdateTeacherByAdminInput,
) {
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(teachers)
        .where(
          and(
            eq(teachers.id, teacherId),
            eq(teachers.schoolId, admin.schoolId),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new NotFoundError("Teacher not found");
      }

      const [updated] = await tx
        .update(teachers)
        .set({
          ...(input.employeeCode !== undefined
            ? { employeeCode: input.employeeCode }
            : {}),
          ...(input.designation !== undefined
            ? { designation: input.designation }
            : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.qualification !== undefined
            ? { qualification: input.qualification }
            : {}),
          ...(input.specialization !== undefined
            ? { specialization: input.specialization }
            : {}),
          ...(input.employmentStatus !== undefined
            ? { employmentStatus: input.employmentStatus }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(teachers.id, teacherId))
        .returning();

      await recordAuditLog(tx, {
        schoolId: admin.schoolId,
        performedBy: admin.id,
        action: "TEACHER_UPDATED_BY_ADMIN",
        entityType: "Teacher",
        entityId: teacherId,
        oldValue: {
          employeeCode: existing.employeeCode,
          designation: existing.designation,
          employmentStatus: existing.employmentStatus,
        },
        newValue: {
          employeeCode: updated?.employeeCode,
          designation: updated?.designation,
          employmentStatus: updated?.employmentStatus,
        },
      });

      return updated;
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError("employeeCode already exists in this school");
    }
    throw err;
  }
}

/**
 * Returns the logged-in teacher's own profile and account details.
 */
export async function getMyTeacherProfile(teacherMember: ActiveSchoolMember) {
  const db = getDb();

  const [record] = await db
    .select({
      teacher: teachers,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
      },
    })
    .from(teachers)
    .innerJoin(schoolMembers, eq(teachers.schoolMemberId, schoolMembers.id))
    .innerJoin(user, eq(schoolMembers.userId, user.id))
    .where(
      and(
        eq(teachers.schoolMemberId, teacherMember.id),
        eq(teachers.schoolId, teacherMember.schoolId),
      ),
    )
    .limit(1);

  if (!record) {
    throw new NotFoundError("Teacher profile not found");
  }
  return record;
}

/**
 * Allows a logged-in teacher to update their own safe personal/professional profile fields.
 */
export async function updateMyTeacherProfile(
  teacherMember: ActiveSchoolMember,
  input: UpdateMyTeacherProfileInput,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(teachers)
      .where(
        and(
          eq(teachers.schoolMemberId, teacherMember.id),
          eq(teachers.schoolId, teacherMember.schoolId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new NotFoundError("Teacher profile not found");
    }

    if (input.name !== undefined) {
      await tx
        .update(user)
        .set({ name: input.name, updatedAt: new Date() })
        .where(eq(user.id, teacherMember.userId));
    }

    const [updated] = await tx
      .update(teachers)
      .set({
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.qualification !== undefined
          ? { qualification: input.qualification }
          : {}),
        ...(input.specialization !== undefined
          ? { specialization: input.specialization }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(teachers.id, existing.id))
      .returning();

    await recordAuditLog(tx, {
      schoolId: teacherMember.schoolId,
      performedBy: teacherMember.id,
      action: "TEACHER_SELF_PROFILE_UPDATED",
      entityType: "Teacher",
      entityId: existing.id,
      newValue: {
        nameUpdated: input.name !== undefined,
        phone: updated?.phone,
        qualification: updated?.qualification,
        specialization: updated?.specialization,
      },
    });

    return updated;
  });
}

/**
 * Assigns an ACTIVE same-school teacher to one section.
 * Locked rule: One teacher can only be actively assigned to ONE section at a time
 * (no overlapping active assignments across sections in the school).
 */
export async function createTeacherAssignment(
  admin: ActiveSchoolMember,
  input: CreateTeacherAssignmentInput,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [teacher] = await tx
      .select()
      .from(teachers)
      .where(
        and(
          eq(teachers.id, input.teacherId),
          eq(teachers.schoolId, admin.schoolId),
        ),
      )
      .limit(1);

    if (!teacher) {
      throw new NotFoundError("Teacher not found in this school");
    }
    if (teacher.employmentStatus !== "ACTIVE") {
      throw new ConflictError(
        `Cannot assign teacher with employmentStatus ${teacher.employmentStatus}`,
      );
    }

    const [sectionRecord] = await tx
      .select({
        section: sections,
        session: academicSessions,
      })
      .from(sections)
      .innerJoin(
        academicSessions,
        eq(sections.academicSessionId, academicSessions.id),
      )
      .where(
        and(
          eq(sections.id, input.sectionId),
          eq(sections.schoolId, admin.schoolId),
        ),
      )
      .limit(1);

    if (!sectionRecord) {
      throw new NotFoundError("Section not found in this school");
    }

    const { section, session } = sectionRecord;
    if (section.academicSessionId !== input.academicSessionId) {
      throw new BadRequestError(
        "Section does not belong to the specified academicSessionId",
      );
    }
    if (section.status !== "ACTIVE") {
      throw new ConflictError("Cannot assign teacher to an INACTIVE section");
    }
    if (session.status !== "DRAFT" && session.status !== "ACTIVE") {
      throw new ConflictError(
        `Cannot create assignments in a ${session.status} session`,
      );
    }

    const effectiveEnd = input.endDate ?? session.endDate;
    if (
      input.startDate < session.startDate ||
      effectiveEnd > session.endDate
    ) {
      throw new BadRequestError(
        `Assignment dates must fall within session bounds (${session.startDate} to ${session.endDate})`,
      );
    }

    // Strict 1-to-1 rule: teacher cannot hold any overlapping active assignment in the school
    const activeTeacherAssignments = await tx
      .select()
      .from(teacherAssignments)
      .where(
        and(
          eq(teacherAssignments.schoolId, admin.schoolId),
          eq(teacherAssignments.teacherId, teacher.id),
          eq(teacherAssignments.isActive, true),
        ),
      );

    for (const existing of activeTeacherAssignments) {
      if (
        doDateRangesOverlap(
          existing.startDate,
          existing.endDate,
          input.startDate,
          input.endDate ?? null,
        )
      ) {
        throw new ConflictError(
          "Teacher is already actively assigned to a section during these dates",
        );
      }
    }

    // Prevent two active CLASS_TEACHER assignments on the same section at the same time
    if (input.assignmentType === "CLASS_TEACHER") {
      const sectionClassTeachers = await tx
        .select()
        .from(teacherAssignments)
        .where(
          and(
            eq(teacherAssignments.schoolId, admin.schoolId),
            eq(teacherAssignments.sectionId, section.id),
            eq(teacherAssignments.assignmentType, "CLASS_TEACHER"),
            eq(teacherAssignments.isActive, true),
          ),
        );

      for (const existing of sectionClassTeachers) {
        if (
          doDateRangesOverlap(
            existing.startDate,
            existing.endDate,
            input.startDate,
            input.endDate ?? null,
          )
        ) {
          throw new ConflictError(
            "This section already has an active CLASS_TEACHER during these dates",
          );
        }
      }
    }

    const [assignment] = await tx
      .insert(teacherAssignments)
      .values({
        schoolId: admin.schoolId,
        academicSessionId: session.id,
        teacherId: teacher.id,
        sectionId: section.id,
        assignmentType: input.assignmentType,
        startDate: input.startDate,
        endDate: input.endDate ?? null,
        canMarkAttendance: input.canMarkAttendance,
        canMarkHoliday: input.canMarkHoliday,
        isActive: true,
      })
      .returning();

    if (!assignment) {
      throw new Error("Failed to create teacher assignment");
    }

    await recordAuditLog(tx, {
      schoolId: admin.schoolId,
      performedBy: admin.id,
      action: "TEACHER_ASSIGNED",
      entityType: "TeacherAssignment",
      entityId: assignment.id,
      newValue: {
        teacherId: teacher.id,
        sectionId: section.id,
        assignmentType: assignment.assignmentType,
        startDate: assignment.startDate,
        endDate: assignment.endDate,
        canMarkAttendance: assignment.canMarkAttendance,
        canMarkHoliday: assignment.canMarkHoliday,
      },
    });

    return assignment;
  });
}

/**
 * Updates or ends an existing TeacherAssignment (preserving history rather than deleting).
 */
export async function updateTeacherAssignment(
  admin: ActiveSchoolMember,
  assignmentId: string,
  input: UpdateTeacherAssignmentInput,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(teacherAssignments)
      .where(
        and(
          eq(teacherAssignments.id, assignmentId),
          eq(teacherAssignments.schoolId, admin.schoolId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new NotFoundError("Teacher assignment not found");
    }

    if (input.endDate !== undefined && input.endDate !== null) {
      if (input.endDate < existing.startDate) {
        throw new BadRequestError("endDate cannot be earlier than startDate");
      }
    }

    const nextIsActive = input.isActive ?? existing.isActive;
    const nextEndDate =
      input.endDate !== undefined ? input.endDate : existing.endDate;

    // If re-activating an inactive assignment, enforce 1-to-1 non-overlap again
    if (!existing.isActive && nextIsActive) {
      const otherActives = await tx
        .select()
        .from(teacherAssignments)
        .where(
          and(
            eq(teacherAssignments.schoolId, admin.schoolId),
            eq(teacherAssignments.teacherId, existing.teacherId),
            eq(teacherAssignments.isActive, true),
            ne(teacherAssignments.id, existing.id),
          ),
        );

      for (const other of otherActives) {
        if (
          doDateRangesOverlap(
            other.startDate,
            other.endDate,
            existing.startDate,
            nextEndDate,
          )
        ) {
          throw new ConflictError(
            "Cannot reactivate assignment: teacher already has an overlapping active assignment",
          );
        }
      }
    }

    const [updated] = await tx
      .update(teacherAssignments)
      .set({
        endDate: nextEndDate,
        canMarkAttendance: input.canMarkAttendance ?? existing.canMarkAttendance,
        canMarkHoliday: input.canMarkHoliday ?? existing.canMarkHoliday,
        isActive: nextIsActive,
        updatedAt: new Date(),
      })
      .where(eq(teacherAssignments.id, assignmentId))
      .returning();

    await recordAuditLog(tx, {
      schoolId: admin.schoolId,
      performedBy: admin.id,
      action: "TEACHER_ASSIGNMENT_UPDATED",
      entityType: "TeacherAssignment",
      entityId: assignmentId,
      oldValue: {
        endDate: existing.endDate,
        canMarkAttendance: existing.canMarkAttendance,
        canMarkHoliday: existing.canMarkHoliday,
        isActive: existing.isActive,
      },
      newValue: {
        endDate: updated?.endDate,
        canMarkAttendance: updated?.canMarkAttendance,
        canMarkHoliday: updated?.canMarkHoliday,
        isActive: updated?.isActive,
      },
    });

    return updated;
  });
}

/**
 * Lists assignments for a teacher (self) or across the school (admin).
 */
export async function listMyTeacherAssignments(teacherMember: ActiveSchoolMember) {
  const db = getDb();

  const [teacher] = await db
    .select({ id: teachers.id })
    .from(teachers)
    .where(
      and(
        eq(teachers.schoolMemberId, teacherMember.id),
        eq(teachers.schoolId, teacherMember.schoolId),
      ),
    )
    .limit(1);

  if (!teacher) {
    return [];
  }

  return db
    .select({
      assignment: teacherAssignments,
      section: {
        id: sections.id,
        name: sections.name,
        classId: sections.classId,
      },
      class: {
        id: classes.id,
        name: classes.name,
        grade: classes.grade,
      },
      session: {
        id: academicSessions.id,
        name: academicSessions.name,
        status: academicSessions.status,
      },
    })
    .from(teacherAssignments)
    .innerJoin(sections, eq(teacherAssignments.sectionId, sections.id))
    .innerJoin(classes, eq(sections.classId, classes.id))
    .innerJoin(
      academicSessions,
      eq(teacherAssignments.academicSessionId, academicSessions.id),
    )
    .where(
      and(
        eq(teacherAssignments.teacherId, teacher.id),
        eq(teacherAssignments.schoolId, teacherMember.schoolId),
      ),
    )
    .orderBy(desc(teacherAssignments.isActive), desc(teacherAssignments.startDate));
}

export async function listSchoolTeacherAssignments(admin: ActiveSchoolMember) {
  const db = getDb();
  return db
    .select({
      assignment: teacherAssignments,
      teacher: {
        id: teachers.id,
        employeeCode: teachers.employeeCode,
        designation: teachers.designation,
      },
      teacherName: user.name,
      sectionName: sections.name,
      className: classes.name,
      grade: classes.grade,
    })
    .from(teacherAssignments)
    .innerJoin(teachers, eq(teacherAssignments.teacherId, teachers.id))
    .innerJoin(schoolMembers, eq(teachers.schoolMemberId, schoolMembers.id))
    .innerJoin(user, eq(schoolMembers.userId, user.id))
    .innerJoin(sections, eq(teacherAssignments.sectionId, sections.id))
    .innerJoin(classes, eq(sections.classId, classes.id))
    .where(eq(teacherAssignments.schoolId, admin.schoolId))
    .orderBy(desc(teacherAssignments.isActive), asc(classes.grade), asc(sections.name));
}
