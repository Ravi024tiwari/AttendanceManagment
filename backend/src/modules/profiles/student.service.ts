import { and, asc, desc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import type { ActiveSchoolMember } from "../../middleware/auth.js";
import {
  academicSessions,
  attendanceRecords,
  attendanceSessions,
  classes,
  enrollments,
  schoolMembers,
  schools,
  sections,
  students,
  teacherAssignments,
  teachers,
} from "../../models/index.js";
import {
  addDaysToDateOnly,
  doDateRangesOverlap,
  getSchoolLocalDateTime,
} from "../../utils/dates.js";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  isPgUniqueViolation,
} from "../../utils/errors.js";
import type {
  AdminCreateStudentInput,
  ApproveStudentJoinInput,
  LeaveSchoolInput,
  ListEnrollmentsQuery,
  PromoteEnrollmentsInput,
  TransferSectionInput,
} from "../../validators/profiles.validator.js";
import { type DbExecutor, recordAuditLog } from "../audit/audit.service.js";
import { provisionActiveSchoolMemberAccount } from "../school/account.helper.js";
import { findPendingJoinRequestOrThrow } from "../school/school.service.js";

interface LockedSectionRow {
  id: string;
  school_id: string;
  academic_session_id: string;
  capacity: number | null;
  next_roll_number: number;
  status: string;
}

/**
 * Locks a Section row with FOR UPDATE, validates capacity/session/date bounds and
 * non-overlapping enrollments, increments next_roll_number atomically, and inserts Enrollment.
 */
async function allocateRollAndCreateEnrollment(params: {
  tx: DbExecutor;
  schoolId: string;
  studentId: string;
  sectionId: string;
  startDate: string;
}) {
  const { tx, schoolId, studentId, sectionId, startDate } = params;

  const lockResult = await tx.execute(
    sql`SELECT id, school_id, academic_session_id, capacity, next_roll_number, status
        FROM sections
        WHERE id = ${sectionId} AND school_id = ${schoolId}
        FOR UPDATE`,
  );

  const lockedSection = lockResult.rows[0] as unknown as
    | LockedSectionRow
    | undefined;
  if (!lockedSection) {
    throw new NotFoundError("Target section not found in this school");
  }
  if (lockedSection.status !== "ACTIVE") {
    throw new ConflictError("Target section is not ACTIVE");
  }

  const [session] = await tx
    .select()
    .from(academicSessions)
    .where(
      and(
        eq(academicSessions.id, lockedSection.academic_session_id),
        eq(academicSessions.schoolId, schoolId),
      ),
    )
    .limit(1);

  if (!session) {
    throw new NotFoundError("Academic session not found");
  }
  if (session.status !== "DRAFT" && session.status !== "ACTIVE") {
    throw new ConflictError(
      `Cannot enroll students into a ${session.status} academic session`,
    );
  }
  if (startDate < session.startDate || startDate > session.endDate) {
    throw new BadRequestError(
      `Enrollment startDate ${startDate} must fall within session bounds (${session.startDate} to ${session.endDate})`,
    );
  }

  if (lockedSection.capacity !== null) {
    const activeInSection = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(enrollments)
      .where(
        and(
          eq(enrollments.sectionId, sectionId),
          eq(enrollments.status, "ACTIVE"),
        ),
      );
    const currentCount = activeInSection[0]?.count ?? 0;
    if (currentCount >= lockedSection.capacity) {
      throw new ConflictError("Target section has reached maximum capacity");
    }
  }

  const existingEnrollments = await tx
    .select()
    .from(enrollments)
    .where(eq(enrollments.studentId, studentId));

  for (const existing of existingEnrollments) {
    if (existing.status === "ACTIVE") {
      throw new ConflictError(
        "Student already has an ACTIVE enrollment; close or transfer it first",
      );
    }
    if (
      doDateRangesOverlap(
        existing.startDate,
        existing.endDate,
        startDate,
        null,
      )
    ) {
      throw new ConflictError(
        `Enrollment startDate ${startDate} overlaps an existing enrollment period`,
      );
    }
  }

  const assignedRoll = lockedSection.next_roll_number;
  await tx
    .update(sections)
    .set({
      nextRollNumber: assignedRoll + 1,
      updatedAt: new Date(),
    })
    .where(eq(sections.id, sectionId));

  const [enrollment] = await tx
    .insert(enrollments)
    .values({
      schoolId,
      studentId,
      academicSessionId: session.id,
      sectionId,
      rollNumber: assignedRoll,
      startDate,
      status: "ACTIVE",
    })
    .returning();

  if (!enrollment) {
    throw new Error("Failed to create enrollment");
  }

  return { enrollment, session };
}

/**
 * Approves a PENDING student join request, creates the verified Student profile,
 * allocates an atomic roll number, and activates the initial Enrollment in one transaction.
 */
export async function approveStudentJoinAndEnroll(
  admin: ActiveSchoolMember,
  memberId: string,
  input: ApproveStudentJoinInput,
) {
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const target = await findPendingJoinRequestOrThrow(
        tx,
        admin.schoolId,
        memberId,
      );

      if (target.role !== "STUDENT") {
        throw new BadRequestError("Only student join requests can be approved here");
      }

      const admissionNumber =
        input.admissionNumber ?? target.requestedAdmissionNumber;
      const firstName = input.firstName ?? target.requestedFirstName;
      const lastName = input.lastName ?? target.requestedLastName;
      const dateOfBirth = input.dateOfBirth ?? target.requestedDob ?? null;

      if (!admissionNumber || !firstName || !lastName) {
        throw new BadRequestError(
          "admissionNumber, firstName, and lastName are required to activate student",
        );
      }

      const [school] = await tx
        .select({ timezone: schools.timezone })
        .from(schools)
        .where(eq(schools.id, admin.schoolId))
        .limit(1);

      const todayLocal = getSchoolLocalDateTime(
        school?.timezone ?? "Asia/Kolkata",
      ).date;
      const startDate = input.startDate ?? todayLocal;
      const admissionDate = input.admissionDate ?? startDate;

      const now = new Date();
      const [membership] = await tx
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

      const [student] = await tx
        .insert(students)
        .values({
          schoolId: admin.schoolId,
          schoolMemberId: target.id,
          admissionNumber,
          firstName,
          lastName,
          dateOfBirth,
          admissionDate,
          status: "ACTIVE",
        })
        .returning();

      if (!student) {
        throw new Error("Failed to create student profile");
      }

      const { enrollment } = await allocateRollAndCreateEnrollment({
        tx,
        schoolId: admin.schoolId,
        studentId: student.id,
        sectionId: input.sectionId,
        startDate,
      });

      await recordAuditLog(tx, {
        schoolId: admin.schoolId,
        performedBy: admin.id,
        action: "JOIN_REQUEST_APPROVED_AND_ENROLLED",
        entityType: "Student",
        entityId: student.id,
        newValue: {
          memberId: target.id,
          admissionNumber: student.admissionNumber,
          sectionId: enrollment.sectionId,
          rollNumber: enrollment.rollNumber,
          startDate: enrollment.startDate,
        },
      });

      return { membership, student, enrollment };
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError(
        "Admission number or roll number conflicts with an existing record",
      );
    }
    throw err;
  }
}

/**
 * Admin-initiated student onboarding (strictly requires student email/account).
 * Atomically provisions User + credential Account + ACTIVE SchoolMember + Student + Enrollment.
 */
export async function adminCreateStudentWithAccount(
  admin: ActiveSchoolMember,
  input: AdminCreateStudentInput,
) {
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const fullName = `${input.firstName} ${input.lastName}`.trim();
      const provisioned = await provisionActiveSchoolMemberAccount({
        tx,
        schoolId: admin.schoolId,
        verifiedByMemberId: admin.id,
        role: "STUDENT",
        name: fullName,
        email: input.email,
        password: input.password,
      });

      const [student] = await tx
        .insert(students)
        .values({
          schoolId: admin.schoolId,
          schoolMemberId: provisioned.membership.id,
          admissionNumber: input.admissionNumber,
          firstName: input.firstName,
          lastName: input.lastName,
          dateOfBirth: input.dateOfBirth ?? null,
          admissionDate: input.admissionDate,
          status: "ACTIVE",
        })
        .returning();

      if (!student) {
        throw new Error("Failed to create student");
      }

      const startDate = input.startDate ?? input.admissionDate;
      const { enrollment } = await allocateRollAndCreateEnrollment({
        tx,
        schoolId: admin.schoolId,
        studentId: student.id,
        sectionId: input.sectionId,
        startDate,
      });

      await recordAuditLog(tx, {
        schoolId: admin.schoolId,
        performedBy: admin.id,
        action: "STUDENT_CREATED_BY_ADMIN",
        entityType: "Student",
        entityId: student.id,
        newValue: {
          userId: provisioned.user.id,
          email: input.email,
          admissionNumber: student.admissionNumber,
          sectionId: enrollment.sectionId,
          rollNumber: enrollment.rollNumber,
        },
      });

      return {
        user: provisioned.user,
        membership: provisioned.membership,
        student,
        enrollment,
      };
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError(
        "Student email, admissionNumber, or roll number already exists",
      );
    }
    throw err;
  }
}

/**
 * Promotes one or more ACTIVE enrollments to a target section in a newer/different session
 * without creating duplicate Student records or altering historical attendance.
 */
export async function promoteEnrollments(
  admin: ActiveSchoolMember,
  input: PromoteEnrollmentsInput,
) {
  const uniqueEnrollmentIds = Array.from(new Set(input.enrollmentIds));
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const lockResult = await tx.execute(
        sql`SELECT id, school_id, academic_session_id, capacity, next_roll_number, status
            FROM sections
            WHERE id = ${input.targetSectionId} AND school_id = ${admin.schoolId}
            FOR UPDATE`,
      );

      const targetSection = lockResult.rows[0] as unknown as
        | LockedSectionRow
        | undefined;
      if (!targetSection) {
        throw new NotFoundError("Target section not found in this school");
      }
      if (targetSection.academic_session_id !== input.targetSessionId) {
        throw new BadRequestError(
          "targetSectionId does not belong to targetSessionId",
        );
      }
      if (targetSection.status !== "ACTIVE") {
        throw new ConflictError("Target section is not ACTIVE");
      }

      const [targetSession] = await tx
        .select()
        .from(academicSessions)
        .where(
          and(
            eq(academicSessions.id, input.targetSessionId),
            eq(academicSessions.schoolId, admin.schoolId),
          ),
        )
        .limit(1);

      if (!targetSession) {
        throw new NotFoundError("Target academic session not found");
      }
      if (
        targetSession.status !== "DRAFT" &&
        targetSession.status !== "ACTIVE"
      ) {
        throw new ConflictError(
          `Cannot promote students into a ${targetSession.status} session`,
        );
      }
      if (
        input.startDate < targetSession.startDate ||
        input.startDate > targetSession.endDate
      ) {
        throw new BadRequestError(
          `Promotion startDate ${input.startDate} must fall within target session bounds`,
        );
      }

      if (targetSection.capacity !== null) {
        const activeInTarget = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(enrollments)
          .where(
            and(
              eq(enrollments.sectionId, input.targetSectionId),
              eq(enrollments.status, "ACTIVE"),
            ),
          );
        const currentCount = activeInTarget[0]?.count ?? 0;
        if (currentCount + uniqueEnrollmentIds.length > targetSection.capacity) {
          throw new ConflictError(
            "Target section does not have enough remaining capacity for this promotion batch",
          );
        }
      }

      const sourceEnrollments = await tx
        .select({
          enrollment: enrollments,
          sessionEndDate: academicSessions.endDate,
        })
        .from(enrollments)
        .innerJoin(
          academicSessions,
          eq(enrollments.academicSessionId, academicSessions.id),
        )
        .where(
          and(
            eq(enrollments.schoolId, admin.schoolId),
            inArray(enrollments.id, uniqueEnrollmentIds),
          ),
        );

      if (sourceEnrollments.length !== uniqueEnrollmentIds.length) {
        throw new NotFoundError("One or more source enrollments were not found");
      }

      const seenStudentIds = new Set<string>();
      let nextRoll = targetSection.next_roll_number;
      const promotedResults = [];

      for (const item of sourceEnrollments) {
        const src = item.enrollment;
        if (src.status !== "ACTIVE") {
          throw new ConflictError(
            `Enrollment ${src.id} has status ${src.status} and cannot be promoted`,
          );
        }
        if (src.academicSessionId === input.targetSessionId) {
          throw new BadRequestError(
            "Cannot promote within the same session; use section transfer instead",
          );
        }
        if (seenStudentIds.has(src.studentId)) {
          throw new BadRequestError("Duplicate student in promotion batch");
        }
        seenStudentIds.add(src.studentId);

        const defaultClose =
          item.sessionEndDate < input.startDate
            ? item.sessionEndDate
            : addDaysToDateOnly(input.startDate, -1);
        const effectiveCloseDate = input.closeDate ?? defaultClose;

        if (effectiveCloseDate < src.startDate) {
          throw new BadRequestError(
            `Close date ${effectiveCloseDate} cannot precede source enrollment startDate ${src.startDate}`,
          );
        }
        if (effectiveCloseDate >= input.startDate) {
          throw new BadRequestError(
            `Close date ${effectiveCloseDate} must be strictly before new session startDate ${input.startDate} to avoid overlap`,
          );
        }

        await tx
          .update(enrollments)
          .set({
            status: "COMPLETED",
            endDate: effectiveCloseDate,
            updatedAt: new Date(),
          })
          .where(eq(enrollments.id, src.id));

        const [created] = await tx
          .insert(enrollments)
          .values({
            schoolId: admin.schoolId,
            studentId: src.studentId,
            academicSessionId: input.targetSessionId,
            sectionId: input.targetSectionId,
            rollNumber: nextRoll,
            startDate: input.startDate,
            status: "ACTIVE",
          })
          .returning();

        nextRoll += 1;
        promotedResults.push({
          previousEnrollmentId: src.id,
          newEnrollment: created,
        });
      }

      await tx
        .update(sections)
        .set({
          nextRollNumber: nextRoll,
          updatedAt: new Date(),
        })
        .where(eq(sections.id, input.targetSectionId));

      await recordAuditLog(tx, {
        schoolId: admin.schoolId,
        performedBy: admin.id,
        action: "ENROLLMENTS_PROMOTED",
        entityType: "Section",
        entityId: input.targetSectionId,
        newValue: {
          targetSessionId: input.targetSessionId,
          promotedCount: promotedResults.length,
          startDate: input.startDate,
        },
      });

      return {
        promotedCount: promotedResults.length,
        promotions: promotedResults,
      };
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError(
        "Promotion conflicts with an existing active enrollment or roll number",
      );
    }
    throw err;
  }
}

/**
 * Mid-session section transfer: closes old enrollment cleanly the day before effectiveDate
 * and creates a new ACTIVE enrollment in targetSection with an atomic roll number.
 */
export async function transferSectionMidSession(
  admin: ActiveSchoolMember,
  enrollmentId: string,
  input: TransferSectionInput,
) {
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const [source] = await tx
        .select()
        .from(enrollments)
        .where(
          and(
            eq(enrollments.id, enrollmentId),
            eq(enrollments.schoolId, admin.schoolId),
          ),
        )
        .limit(1);

      if (!source) {
        throw new NotFoundError("Enrollment not found");
      }
      if (source.status !== "ACTIVE") {
        throw new ConflictError(
          `Only ACTIVE enrollments can be transferred (current status: ${source.status})`,
        );
      }
      if (source.sectionId === input.targetSectionId) {
        throw new BadRequestError("Student is already enrolled in this section");
      }
      if (input.effectiveDate <= source.startDate) {
        throw new BadRequestError(
          `effectiveDate ${input.effectiveDate} must be after current enrollment startDate ${source.startDate}`,
        );
      }

      const [targetSection] = await tx
        .select()
        .from(sections)
        .where(
          and(
            eq(sections.id, input.targetSectionId),
            eq(sections.schoolId, admin.schoolId),
          ),
        )
        .limit(1);

      if (!targetSection) {
        throw new NotFoundError("Target section not found in this school");
      }
      if (targetSection.academicSessionId !== source.academicSessionId) {
        throw new BadRequestError(
          "Section transfer must be within the same academic session; use promote for a new session",
        );
      }

      // Guard: reject transfer if attendance already exists for this enrollment on/after effectiveDate
      const conflictingRecords = await tx
        .select({ attendanceDate: attendanceSessions.attendanceDate })
        .from(attendanceRecords)
        .innerJoin(
          attendanceSessions,
          eq(attendanceRecords.attendanceSessionId, attendanceSessions.id),
        )
        .where(
          and(
            eq(attendanceRecords.enrollmentId, source.id),
            ne(attendanceSessions.status, "VOIDED"),
            gte(attendanceSessions.attendanceDate, input.effectiveDate),
          ),
        )
        .limit(1);

      if (conflictingRecords.length > 0) {
        throw new ConflictError(
          `Cannot transfer effective ${input.effectiveDate}; attendance already recorded on ${conflictingRecords[0]?.attendanceDate}`,
        );
      }

      const closeDate = addDaysToDateOnly(input.effectiveDate, -1);
      const [closedEnrollment] = await tx
        .update(enrollments)
        .set({
          status: "TRANSFERRED",
          endDate: closeDate,
          updatedAt: new Date(),
        })
        .where(eq(enrollments.id, source.id))
        .returning();

      const { enrollment: newEnrollment } = await allocateRollAndCreateEnrollment({
        tx,
        schoolId: admin.schoolId,
        studentId: source.studentId,
        sectionId: input.targetSectionId,
        startDate: input.effectiveDate,
      });

      await recordAuditLog(tx, {
        schoolId: admin.schoolId,
        performedBy: admin.id,
        action: "SECTION_TRANSFER_COMPLETED",
        entityType: "Student",
        entityId: source.studentId,
        oldValue: {
          enrollmentId: source.id,
          sectionId: source.sectionId,
          endDate: closeDate,
        },
        newValue: {
          enrollmentId: newEnrollment.id,
          sectionId: newEnrollment.sectionId,
          rollNumber: newEnrollment.rollNumber,
          startDate: newEnrollment.startDate,
        },
      });

      return { closedEnrollment, newEnrollment };
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError("Section transfer conflicts with an existing record");
    }
    throw err;
  }
}

/**
 * Closes a student's enrollment and revokes their SchoolMember access (SUSPENDED)
 * when leaving or graduating from the school. Old attendance records remain safely isolated
 * in the school's database, and the student's platform User can later join another school.
 */
export async function leaveSchool(
  admin: ActiveSchoolMember,
  studentId: string,
  input: LeaveSchoolInput,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [student] = await tx
      .select()
      .from(students)
      .where(
        and(eq(students.id, studentId), eq(students.schoolId, admin.schoolId)),
      )
      .limit(1);

    if (!student) {
      throw new NotFoundError("Student not found in this school");
    }
    if (student.status !== "ACTIVE") {
      throw new ConflictError(
        `Student already has status ${student.status}`,
      );
    }

    const [activeEnrollment] = await tx
      .select()
      .from(enrollments)
      .where(
        and(
          eq(enrollments.studentId, student.id),
          eq(enrollments.status, "ACTIVE"),
        ),
      )
      .limit(1);

    let closedEnrollment = null;
    if (activeEnrollment) {
      if (input.effectiveDate < activeEnrollment.startDate) {
        throw new BadRequestError(
          `effectiveDate ${input.effectiveDate} cannot precede active enrollment startDate ${activeEnrollment.startDate}`,
        );
      }
      const nextEnrollmentStatus =
        input.status === "GRADUATED" ? "COMPLETED" : "DROPPED";
      const [updatedEnrollment] = await tx
        .update(enrollments)
        .set({
          status: nextEnrollmentStatus,
          endDate: input.effectiveDate,
          updatedAt: new Date(),
        })
        .where(eq(enrollments.id, activeEnrollment.id))
        .returning();
      closedEnrollment = updatedEnrollment ?? null;
    }

    const [updatedStudent] = await tx
      .update(students)
      .set({
        status: input.status,
        updatedAt: new Date(),
      })
      .where(eq(students.id, student.id))
      .returning();

    if (student.schoolMemberId) {
      await tx
        .update(schoolMembers)
        .set({
          status: "SUSPENDED",
          updatedAt: new Date(),
        })
        .where(eq(schoolMembers.id, student.schoolMemberId));
    }

    await recordAuditLog(tx, {
      schoolId: admin.schoolId,
      performedBy: admin.id,
      action: "STUDENT_LEFT_SCHOOL",
      entityType: "Student",
      entityId: student.id,
      oldValue: { status: student.status },
      newValue: {
        status: input.status,
        membershipStatus: "SUSPENDED",
        effectiveDate: input.effectiveDate,
      },
      reason: input.reason,
    });

    return {
      student: updatedStudent,
      closedEnrollment,
      membershipStatus: "SUSPENDED" as const,
    };
  });
}

/**
 * Lists enrollments in the school (Admins see any section; Teachers see assigned sections only).
 */
export async function listEnrollments(
  member: ActiveSchoolMember,
  query: ListEnrollmentsQuery,
) {
  const db = getDb();
  const conditions = [eq(enrollments.schoolId, member.schoolId)];

  if (member.role === "TEACHER") {
    const [teacher] = await db
      .select({ id: teachers.id })
      .from(teachers)
      .where(
        and(
          eq(teachers.schoolMemberId, member.id),
          eq(teachers.schoolId, member.schoolId),
        ),
      )
      .limit(1);

    if (!teacher) {
      throw new ForbiddenError("Teacher profile not found");
    }

    const assignedRows = await db
      .select({ sectionId: teacherAssignments.sectionId })
      .from(teacherAssignments)
      .where(
        and(
          eq(teacherAssignments.teacherId, teacher.id),
          eq(teacherAssignments.schoolId, member.schoolId),
          eq(teacherAssignments.isActive, true),
        ),
      );

    const assignedSectionIds = assignedRows.map((r) => r.sectionId);
    if (assignedSectionIds.length === 0) {
      return [];
    }
    if (query.sectionId && !assignedSectionIds.includes(query.sectionId)) {
      throw new ForbiddenError("You are not assigned to this section");
    }
    conditions.push(inArray(enrollments.sectionId, assignedSectionIds));
  } else if (member.role !== "ADMIN") {
    throw new ForbiddenError("Only Admin or assigned Teacher can list enrollments");
  }

  if (query.sectionId) {
    conditions.push(eq(enrollments.sectionId, query.sectionId));
  }
  if (query.academicSessionId) {
    conditions.push(eq(enrollments.academicSessionId, query.academicSessionId));
  }
  if (query.status) {
    conditions.push(eq(enrollments.status, query.status));
  }

  return db
    .select({
      enrollment: enrollments,
      student: {
        id: students.id,
        admissionNumber: students.admissionNumber,
        firstName: students.firstName,
        lastName: students.lastName,
        status: students.status,
      },
      sectionName: sections.name,
      className: classes.name,
      grade: classes.grade,
      sessionName: academicSessions.name,
    })
    .from(enrollments)
    .innerJoin(students, eq(enrollments.studentId, students.id))
    .innerJoin(sections, eq(enrollments.sectionId, sections.id))
    .innerJoin(classes, eq(sections.classId, classes.id))
    .innerJoin(
      academicSessions,
      eq(enrollments.academicSessionId, academicSessions.id),
    )
    .where(and(...conditions))
    .orderBy(asc(classes.grade), asc(sections.name), asc(enrollments.rollNumber))
    .limit(query.limit)
    .offset(query.offset);
}

/**
 * Returns the logged-in student's profile and enrollment history within their active school.
 */
export async function getMyStudentOverview(studentMember: ActiveSchoolMember) {
  const db = getDb();

  const [student] = await db
    .select()
    .from(students)
    .where(
      and(
        eq(students.schoolMemberId, studentMember.id),
        eq(students.schoolId, studentMember.schoolId),
      ),
    )
    .limit(1);

  if (!student) {
    throw new NotFoundError("Student profile not found");
  }

  const history = await db
    .select({
      enrollment: enrollments,
      sectionName: sections.name,
      className: classes.name,
      grade: classes.grade,
      sessionName: academicSessions.name,
      sessionStatus: academicSessions.status,
    })
    .from(enrollments)
    .innerJoin(sections, eq(enrollments.sectionId, sections.id))
    .innerJoin(classes, eq(sections.classId, classes.id))
    .innerJoin(
      academicSessions,
      eq(enrollments.academicSessionId, academicSessions.id),
    )
    .where(
      and(
        eq(enrollments.studentId, student.id),
        eq(enrollments.schoolId, studentMember.schoolId),
      ),
    )
    .orderBy(desc(enrollments.startDate));

  return { student, enrollments: history };
}
