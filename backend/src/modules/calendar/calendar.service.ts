import { and, asc, eq, gte, inArray, lt, lte, ne, or, gt, isNull } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import type { ActiveSchoolMember } from "../../middleware/auth.js";
import {
  academicSessions,
  attendanceSessions,
  enrollments,
  schoolCalendarDays,
  schools,
  sectionCalendarOverrides,
  sections,
  students,
  teacherAssignments,
  teachers,
} from "../../models/index.js";
import {
  buildMasterCalendarDays,
  getSchoolLocalDateTime,
} from "../../utils/dates.js";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../utils/errors.js";
import type {
  SetMasterCalendarDayInput,
  SetMasterCalendarRangeInput,
  SetSectionHolidayInput,
  UpdateSessionDatesInput,
} from "../../validators/calendar.validator.js";
import { type DbExecutor, recordAuditLog } from "../audit/audit.service.js";
import {
  buildEffectiveCalendarSummary,
  type MasterCalendarDayEntry,
  type SectionOverrideEntry,
} from "./calendar.logic.js";

const CALENDAR_INSERT_BATCH_SIZE = 400;

async function findSchoolSessionOrThrow(
  executor: DbExecutor,
  schoolId: string,
  sessionId: string,
) {
  const [session] = await executor
    .select()
    .from(academicSessions)
    .where(
      and(
        eq(academicSessions.id, sessionId),
        eq(academicSessions.schoolId, schoolId),
      ),
    )
    .limit(1);

  if (!session) {
    throw new NotFoundError("Academic session not found");
  }
  return session;
}

async function findSchoolSectionWithSessionOrThrow(
  executor: DbExecutor,
  schoolId: string,
  sectionId: string,
) {
  const [record] = await executor
    .select({
      section: sections,
      session: academicSessions,
    })
    .from(sections)
    .innerJoin(
      academicSessions,
      eq(sections.academicSessionId, academicSessions.id),
    )
    .where(and(eq(sections.id, sectionId), eq(sections.schoolId, schoolId)))
    .limit(1);

  if (!record) {
    throw new NotFoundError("Section not found");
  }
  return record;
}

function assertMutableSession(status: string): void {
  if (status !== "DRAFT" && status !== "ACTIVE") {
    throw new ConflictError(
      `Calendar cannot be modified on a ${status} academic session`,
    );
  }
}

async function assertTeacherHolidayPermission(
  executor: DbExecutor,
  teacherMember: ActiveSchoolMember,
  sectionId: string,
  targetDate: string,
): Promise<void> {
  const [teacher] = await executor
    .select({ id: teachers.id, employmentStatus: teachers.employmentStatus })
    .from(teachers)
    .where(
      and(
        eq(teachers.schoolMemberId, teacherMember.id),
        eq(teachers.schoolId, teacherMember.schoolId),
      ),
    )
    .limit(1);

  if (!teacher || teacher.employmentStatus !== "ACTIVE") {
    throw new ForbiddenError("Active teacher profile required for this action");
  }

  const [assignment] = await executor
    .select({ id: teacherAssignments.id })
    .from(teacherAssignments)
    .where(
      and(
        eq(teacherAssignments.schoolId, teacherMember.schoolId),
        eq(teacherAssignments.teacherId, teacher.id),
        eq(teacherAssignments.sectionId, sectionId),
        eq(teacherAssignments.isActive, true),
        eq(teacherAssignments.canMarkHoliday, true),
        lte(teacherAssignments.startDate, targetDate),
        or(
          isNull(teacherAssignments.endDate),
          gte(teacherAssignments.endDate, targetDate),
        ),
      ),
    )
    .limit(1);

  if (!assignment) {
    throw new ForbiddenError(
      "You are not authorized to mark section holidays for this section on this date",
    );
  }
}

async function assertSectionReadAccess(
  executor: DbExecutor,
  member: ActiveSchoolMember,
  sectionId: string,
): Promise<void> {
  if (member.role === "ADMIN") {
    return;
  }

  if (member.role === "TEACHER") {
    const [teacher] = await executor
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
      throw new ForbiddenError("Teacher profile not configured");
    }

    const [assignment] = await executor
      .select({ id: teacherAssignments.id })
      .from(teacherAssignments)
      .where(
        and(
          eq(teacherAssignments.schoolId, member.schoolId),
          eq(teacherAssignments.teacherId, teacher.id),
          eq(teacherAssignments.sectionId, sectionId),
          eq(teacherAssignments.isActive, true),
        ),
      )
      .limit(1);

    if (!assignment) {
      throw new ForbiddenError("You are not assigned to this section");
    }
    return;
  }

  // STUDENT must have an enrollment in the requested section
  const [student] = await executor
    .select({ id: students.id })
    .from(students)
    .where(
      and(
        eq(students.schoolMemberId, member.id),
        eq(students.schoolId, member.schoolId),
      ),
    )
    .limit(1);

  if (!student) {
    throw new ForbiddenError("Student profile is not linked to an enrollment yet");
  }

  const [enrollment] = await executor
    .select({ id: enrollments.id })
    .from(enrollments)
    .where(
      and(
        eq(enrollments.schoolId, member.schoolId),
        eq(enrollments.studentId, student.id),
        eq(enrollments.sectionId, sectionId),
      ),
    )
    .limit(1);

  if (!enrollment) {
    throw new ForbiddenError("You are not enrolled in this section");
  }
}

/**
 * Sets a single date on the school's master calendar as HOLIDAY or WORKING_DAY.
 * Blocks turning a date with finalized attendance into a HOLIDAY.
 */
export async function setMasterCalendarDay(
  admin: ActiveSchoolMember,
  sessionId: string,
  date: string,
  input: SetMasterCalendarDayInput,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const session = await findSchoolSessionOrThrow(tx, admin.schoolId, sessionId);
    assertMutableSession(session.status);

    if (date < session.startDate || date > session.endDate) {
      throw new BadRequestError(
        `Date ${date} falls outside session range (${session.startDate} to ${session.endDate})`,
      );
    }

    const [existingDay] = await tx
      .select()
      .from(schoolCalendarDays)
      .where(
        and(
          eq(schoolCalendarDays.academicSessionId, sessionId),
          eq(schoolCalendarDays.date, date),
        ),
      )
      .limit(1);

    if (!existingDay) {
      throw new NotFoundError("Calendar day not found in academic session");
    }

    if (input.dayType === "HOLIDAY") {
      const finalized = await tx
        .select({ id: attendanceSessions.id, sectionId: attendanceSessions.sectionId })
        .from(attendanceSessions)
        .where(
          and(
            eq(attendanceSessions.schoolId, admin.schoolId),
            eq(attendanceSessions.academicSessionId, sessionId),
            eq(attendanceSessions.attendanceDate, date),
            inArray(attendanceSessions.status, ["SUBMITTED", "LOCKED"]),
          ),
        )
        .limit(1);

      if (finalized.length > 0) {
        throw new ConflictError(
          `Cannot mark ${date} as a holiday while finalized attendance exists; void affected attendance submissions first`,
        );
      }
    }

    const [updated] = await tx
      .update(schoolCalendarDays)
      .set({
        dayType: input.dayType,
        source: "ADMIN_OVERRIDE",
        reason: input.reason ?? null,
        updatedBy: admin.id,
        updatedAt: new Date(),
      })
      .where(eq(schoolCalendarDays.id, existingDay.id))
      .returning();

    await recordAuditLog(tx, {
      schoolId: admin.schoolId,
      performedBy: admin.id,
      action: "MASTER_CALENDAR_DAY_UPDATED",
      entityType: "SchoolCalendarDay",
      entityId: existingDay.id,
      oldValue: {
        date,
        dayType: existingDay.dayType,
        source: existingDay.source,
        reason: existingDay.reason,
      },
      newValue: {
        date,
        dayType: updated?.dayType,
        source: updated?.source,
        reason: updated?.reason,
      },
      reason: input.reason ?? null,
    });

    return updated;
  });
}

/**
 * Sets an inclusive date range on the master calendar as HOLIDAY or WORKING_DAY atomically.
 */
export async function setMasterCalendarRange(
  admin: ActiveSchoolMember,
  sessionId: string,
  input: SetMasterCalendarRangeInput,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const session = await findSchoolSessionOrThrow(tx, admin.schoolId, sessionId);
    assertMutableSession(session.status);

    if (
      input.startDate < session.startDate ||
      input.endDate > session.endDate
    ) {
      throw new BadRequestError(
        `Range (${input.startDate} to ${input.endDate}) falls outside session bounds (${session.startDate} to ${session.endDate})`,
      );
    }

    if (input.dayType === "HOLIDAY") {
      const conflicts = await tx
        .select({ attendanceDate: attendanceSessions.attendanceDate })
        .from(attendanceSessions)
        .where(
          and(
            eq(attendanceSessions.schoolId, admin.schoolId),
            eq(attendanceSessions.academicSessionId, sessionId),
            gte(attendanceSessions.attendanceDate, input.startDate),
            lte(attendanceSessions.attendanceDate, input.endDate),
            inArray(attendanceSessions.status, ["SUBMITTED", "LOCKED"]),
          ),
        )
        .limit(5);

      if (conflicts.length > 0) {
        const dates = conflicts.map((c) => c.attendanceDate).join(", ");
        throw new ConflictError(
          `Cannot mark range as holiday; finalized attendance exists on: ${dates}`,
        );
      }
    }

    const updatedRows = await tx
      .update(schoolCalendarDays)
      .set({
        dayType: input.dayType,
        source: "ADMIN_OVERRIDE",
        reason: input.reason ?? null,
        updatedBy: admin.id,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schoolCalendarDays.academicSessionId, sessionId),
          gte(schoolCalendarDays.date, input.startDate),
          lte(schoolCalendarDays.date, input.endDate),
        ),
      )
      .returning({ id: schoolCalendarDays.id });

    await recordAuditLog(tx, {
      schoolId: admin.schoolId,
      performedBy: admin.id,
      action: "MASTER_CALENDAR_RANGE_UPDATED",
      entityType: "AcademicSession",
      entityId: sessionId,
      newValue: {
        startDate: input.startDate,
        endDate: input.endDate,
        dayType: input.dayType,
        updatedDaysCount: updatedRows.length,
      },
      reason: input.reason ?? null,
    });

    return {
      sessionId,
      startDate: input.startDate,
      endDate: input.endDate,
      dayType: input.dayType,
      updatedDaysCount: updatedRows.length,
    };
  });
}

/**
 * Safely extends or shortens an AcademicSession's date range.
 * Extension appends only newly added dates without touching existing calendar days or holidays.
 * Shortening is rejected if finalized attendance or enrollments fall outside the new bounds.
 */
export async function updateAcademicSessionDates(
  admin: ActiveSchoolMember,
  sessionId: string,
  input: UpdateSessionDatesInput,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const session = await findSchoolSessionOrThrow(tx, admin.schoolId, sessionId);
    assertMutableSession(session.status);

    const oldStart = session.startDate;
    const oldEnd = session.endDate;
    const newStart = input.startDate;
    const newEnd = input.endDate;

    if (newStart === oldStart && newEnd === oldEnd) {
      return { session, addedDays: 0, removedDays: 0 };
    }

    const isShorteningStart = newStart > oldStart;
    const isShorteningEnd = newEnd < oldEnd;

    if (isShorteningStart || isShorteningEnd) {
      const outsideFilter = or(
        lt(attendanceSessions.attendanceDate, newStart),
        gt(attendanceSessions.attendanceDate, newEnd),
      );
      const conflictingAttendance = await tx
        .select({ id: attendanceSessions.id })
        .from(attendanceSessions)
        .where(
          and(
            eq(attendanceSessions.academicSessionId, sessionId),
            ne(attendanceSessions.status, "VOIDED"),
            outsideFilter,
          ),
        )
        .limit(1);

      if (conflictingAttendance.length > 0) {
        throw new ConflictError(
          "Cannot shorten session dates because attendance records exist outside the new range",
        );
      }

      const conflictingEnrollment = await tx
        .select({ id: enrollments.id })
        .from(enrollments)
        .where(
          and(
            eq(enrollments.academicSessionId, sessionId),
            or(
              lt(enrollments.startDate, newStart),
              gt(enrollments.endDate, newEnd),
            ),
          ),
        )
        .limit(1);

      if (conflictingEnrollment.length > 0) {
        throw new ConflictError(
          "Cannot shorten session dates because student enrollments fall outside the new range",
        );
      }

      const conflictingOverride = await tx
        .select({ id: sectionCalendarOverrides.id })
        .from(sectionCalendarOverrides)
        .where(
          and(
            eq(sectionCalendarOverrides.academicSessionId, sessionId),
            eq(sectionCalendarOverrides.status, "APPROVED"),
            or(
              lt(sectionCalendarOverrides.date, newStart),
              gt(sectionCalendarOverrides.date, newEnd),
            ),
          ),
        )
        .limit(1);

      if (conflictingOverride.length > 0) {
        throw new ConflictError(
          "Cannot shorten session dates because approved section holidays fall outside the new range",
        );
      }
    }

    // Delete days outside new bounds (if shortened/shifted)
    let removedDays = 0;
    if (isShorteningStart || isShorteningEnd) {
      const deleted = await tx
        .delete(schoolCalendarDays)
        .where(
          and(
            eq(schoolCalendarDays.academicSessionId, sessionId),
            or(
              lt(schoolCalendarDays.date, newStart),
              gt(schoolCalendarDays.date, newEnd),
            ),
          ),
        )
        .returning({ id: schoolCalendarDays.id });
      removedDays = deleted.length;
    }

    // Build rows only for newly added prefix and/or suffix dates (never regenerate existing rows)
    const rowsToInsert = [];
    if (newStart < oldStart) {
      const prefixEnd = addDays(oldStart, -1);
      const effectivePrefixEnd = prefixEnd < newEnd ? prefixEnd : newEnd;
      if (newStart <= effectivePrefixEnd) {
        rowsToInsert.push(
          ...buildMasterCalendarDays(
            admin.schoolId,
            sessionId,
            newStart,
            effectivePrefixEnd,
            session.workingDays,
          ),
        );
      }
    }

    if (newEnd > oldEnd) {
      const suffixStart = addDays(oldEnd, 1);
      const effectiveSuffixStart = suffixStart > newStart ? suffixStart : newStart;
      if (effectiveSuffixStart <= newEnd) {
        rowsToInsert.push(
          ...buildMasterCalendarDays(
            admin.schoolId,
            sessionId,
            effectiveSuffixStart,
            newEnd,
            session.workingDays,
          ),
        );
      }
    }

    for (let i = 0; i < rowsToInsert.length; i += CALENDAR_INSERT_BATCH_SIZE) {
      await tx
        .insert(schoolCalendarDays)
        .values(rowsToInsert.slice(i, i + CALENDAR_INSERT_BATCH_SIZE));
    }

    const [updatedSession] = await tx
      .update(academicSessions)
      .set({
        startDate: newStart,
        endDate: newEnd,
        updatedAt: new Date(),
      })
      .where(eq(academicSessions.id, sessionId))
      .returning();

    await recordAuditLog(tx, {
      schoolId: admin.schoolId,
      performedBy: admin.id,
      action: "ACADEMIC_SESSION_DATES_UPDATED",
      entityType: "AcademicSession",
      entityId: sessionId,
      oldValue: { startDate: oldStart, endDate: oldEnd },
      newValue: {
        startDate: newStart,
        endDate: newEnd,
        addedDays: rowsToInsert.length,
        removedDays,
      },
      reason: input.reason,
    });

    return {
      session: updatedSession,
      addedDays: rowsToInsert.length,
      removedDays,
    };
  });
}

function addDays(dateStr: string, offsetDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const utc = Date.UTC(y!, m! - 1, d! + offsetDays);
  return new Date(utc).toISOString().slice(0, 10);
}

/**
 * Marks a section-only holiday directly as APPROVED.
 * Authorized for assigned Teachers (canMarkHoliday = true) without waiting for Admin approval,
 * or for School Admins. Never overrides or reopens a master holiday.
 */
export async function setSectionHoliday(
  actor: ActiveSchoolMember,
  sectionId: string,
  date: string,
  input: SetSectionHolidayInput,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const { section, session } = await findSchoolSectionWithSessionOrThrow(
      tx,
      actor.schoolId,
      sectionId,
    );
    assertMutableSession(session.status);

    if (date < session.startDate || date > session.endDate) {
      throw new BadRequestError(
        `Date ${date} falls outside academic session bounds`,
      );
    }

    if (actor.role === "TEACHER") {
      await assertTeacherHolidayPermission(tx, actor, sectionId, date);
    } else if (actor.role !== "ADMIN") {
      throw new ForbiddenError("Only Admin or assigned Teacher can mark section holidays");
    }

    const [masterDay] = await tx
      .select()
      .from(schoolCalendarDays)
      .where(
        and(
          eq(schoolCalendarDays.academicSessionId, session.id),
          eq(schoolCalendarDays.date, date),
        ),
      )
      .limit(1);

    if (!masterDay) {
      throw new NotFoundError("Master calendar day not found");
    }
    if (masterDay.dayType === "HOLIDAY") {
      throw new ConflictError(
        `Date ${date} is already a school-wide holiday on the master calendar`,
      );
    }

    const finalized = await tx
      .select({ id: attendanceSessions.id })
      .from(attendanceSessions)
      .where(
        and(
          eq(attendanceSessions.sectionId, sectionId),
          eq(attendanceSessions.attendanceDate, date),
          inArray(attendanceSessions.status, ["SUBMITTED", "LOCKED"]),
        ),
      )
      .limit(1);

    if (finalized.length > 0) {
      throw new ConflictError(
        `Finalized attendance already exists for section ${section.name} on ${date}`,
      );
    }

    const [existingOverride] = await tx
      .select()
      .from(sectionCalendarOverrides)
      .where(
        and(
          eq(sectionCalendarOverrides.sectionId, sectionId),
          eq(sectionCalendarOverrides.date, date),
        ),
      )
      .limit(1);

    const now = new Date();
    const [saved] = existingOverride
      ? await tx
          .update(sectionCalendarOverrides)
          .set({
            reason: input.reason,
            markedBy: actor.id,
            approvedBy: actor.id,
            status: "APPROVED",
            updatedAt: now,
          })
          .where(eq(sectionCalendarOverrides.id, existingOverride.id))
          .returning()
      : await tx
          .insert(sectionCalendarOverrides)
          .values({
            schoolId: actor.schoolId,
            academicSessionId: session.id,
            sectionId,
            date,
            reason: input.reason,
            markedBy: actor.id,
            approvedBy: actor.id,
            status: "APPROVED",
          })
          .returning();

    if (!saved) {
      throw new Error("Failed to save section holiday override");
    }

    await recordAuditLog(tx, {
      schoolId: actor.schoolId,
      performedBy: actor.id,
      action: "SECTION_HOLIDAY_MARKED",
      entityType: "SectionCalendarOverride",
      entityId: saved.id,
      oldValue: existingOverride
        ? { status: existingOverride.status, reason: existingOverride.reason }
        : null,
      newValue: {
        sectionId,
        date,
        status: "APPROVED",
        reason: input.reason,
      },
      reason: input.reason,
    });

    return saved;
  });
}

/**
 * Cancels an existing section-only holiday (cannot reopen a master holiday).
 */
export async function cancelSectionHoliday(
  actor: ActiveSchoolMember,
  sectionId: string,
  date: string,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const { session } = await findSchoolSectionWithSessionOrThrow(
      tx,
      actor.schoolId,
      sectionId,
    );
    assertMutableSession(session.status);

    if (actor.role === "TEACHER") {
      await assertTeacherHolidayPermission(tx, actor, sectionId, date);
    } else if (actor.role !== "ADMIN") {
      throw new ForbiddenError("Only Admin or assigned Teacher can cancel section holidays");
    }

    const [override] = await tx
      .select()
      .from(sectionCalendarOverrides)
      .where(
        and(
          eq(sectionCalendarOverrides.sectionId, sectionId),
          eq(sectionCalendarOverrides.date, date),
        ),
      )
      .limit(1);

    if (!override || override.status === "CANCELLED") {
      throw new NotFoundError("Active section holiday override not found");
    }

    const [updated] = await tx
      .update(sectionCalendarOverrides)
      .set({
        status: "CANCELLED",
        updatedAt: new Date(),
      })
      .where(eq(sectionCalendarOverrides.id, override.id))
      .returning();

    await recordAuditLog(tx, {
      schoolId: actor.schoolId,
      performedBy: actor.id,
      action: "SECTION_HOLIDAY_CANCELLED",
      entityType: "SectionCalendarOverride",
      entityId: override.id,
      oldValue: { status: override.status, reason: override.reason },
      newValue: { status: "CANCELLED" },
    });

    return updated;
  });
}

/**
 * Returns master calendar statistics, upcoming holidays, and days (optional YYYY-MM filter).
 */
export async function getMasterCalendarSummary(
  member: ActiveSchoolMember,
  sessionId: string,
  monthFilter?: string,
) {
  const db = getDb();

  const [school] = await db
    .select({
      timezone: schools.timezone,
      schoolStartTime: schools.schoolStartTime,
      schoolEndTime: schools.schoolEndTime,
    })
    .from(schools)
    .where(eq(schools.id, member.schoolId))
    .limit(1);

  if (!school) {
    throw new NotFoundError("School not found");
  }

  const session = await findSchoolSessionOrThrow(db, member.schoolId, sessionId);
  const masterRows = await db
    .select({
      date: schoolCalendarDays.date,
      dayType: schoolCalendarDays.dayType,
      source: schoolCalendarDays.source,
      reason: schoolCalendarDays.reason,
    })
    .from(schoolCalendarDays)
    .where(eq(schoolCalendarDays.academicSessionId, sessionId))
    .orderBy(asc(schoolCalendarDays.date));

  const localNow = getSchoolLocalDateTime(school.timezone);
  const summary = buildEffectiveCalendarSummary({
    sessionStartDate: session.startDate,
    sessionEndDate: session.endDate,
    localDate: localNow.date,
    masterDays: masterRows as MasterCalendarDayEntry[],
    monthFilter,
  });

  return {
    session: {
      id: session.id,
      name: session.name,
      startDate: session.startDate,
      endDate: session.endDate,
      status: session.status,
    },
    schoolTiming: {
      timezone: school.timezone,
      schoolStartTime: school.schoolStartTime,
      schoolEndTime: school.schoolEndTime,
      localDate: localNow.date,
      localTime: localNow.time,
    },
    ...summary,
  };
}

/**
 * Returns the effective calendar for a section (combining master calendar + approved section overrides).
 */
export async function getSectionEffectiveCalendar(
  member: ActiveSchoolMember,
  sectionId: string,
  monthFilter?: string,
) {
  const db = getDb();

  const { section, session } = await findSchoolSectionWithSessionOrThrow(
    db,
    member.schoolId,
    sectionId,
  );
  await assertSectionReadAccess(db, member, sectionId);

  const [school] = await db
    .select({
      timezone: schools.timezone,
      schoolStartTime: schools.schoolStartTime,
      schoolEndTime: schools.schoolEndTime,
    })
    .from(schools)
    .where(eq(schools.id, member.schoolId))
    .limit(1);

  if (!school) {
    throw new NotFoundError("School not found");
  }

  const masterRows = await db
    .select({
      date: schoolCalendarDays.date,
      dayType: schoolCalendarDays.dayType,
      source: schoolCalendarDays.source,
      reason: schoolCalendarDays.reason,
    })
    .from(schoolCalendarDays)
    .where(eq(schoolCalendarDays.academicSessionId, session.id))
    .orderBy(asc(schoolCalendarDays.date));

  const overrideRows = await db
    .select({
      date: sectionCalendarOverrides.date,
      reason: sectionCalendarOverrides.reason,
      status: sectionCalendarOverrides.status,
    })
    .from(sectionCalendarOverrides)
    .where(
      and(
        eq(sectionCalendarOverrides.sectionId, sectionId),
        eq(sectionCalendarOverrides.status, "APPROVED"),
      ),
    );

  const localNow = getSchoolLocalDateTime(school.timezone);
  const summary = buildEffectiveCalendarSummary({
    sessionStartDate: session.startDate,
    sessionEndDate: session.endDate,
    localDate: localNow.date,
    masterDays: masterRows as MasterCalendarDayEntry[],
    sectionOverrides: overrideRows as SectionOverrideEntry[],
    monthFilter,
  });

  return {
    section: {
      id: section.id,
      name: section.name,
      classId: section.classId,
      academicSessionId: section.academicSessionId,
    },
    session: {
      id: session.id,
      name: session.name,
      startDate: session.startDate,
      endDate: session.endDate,
      status: session.status,
    },
    schoolTiming: {
      timezone: school.timezone,
      schoolStartTime: school.schoolStartTime,
      schoolEndTime: school.schoolEndTime,
      localDate: localNow.date,
      localTime: localNow.time,
    },
    ...summary,
  };
}
