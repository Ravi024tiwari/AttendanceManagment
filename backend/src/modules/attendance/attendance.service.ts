import { and, asc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import type { ActiveSchoolMember } from "../../middleware/auth.js";
import {
  academicSessions,
  attendanceRecords,
  attendanceSessions,
  classes,
  enrollments,
  schoolCalendarDays,
  schools,
  sectionCalendarOverrides,
  sections,
  students,
  teacherAssignments,
  teachers,
} from "../../models/index.js";
import { getSchoolLocalDateTime } from "../../utils/dates.js";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../utils/errors.js";
import type {
  CorrectAttendanceRecordInput,
  PendingAttendanceQuery,
  SubmitAttendanceInput,
} from "../../validators/attendance.validator.js";
import { type DbExecutor, recordAuditLog } from "../audit/audit.service.js";
import {
  buildEffectiveCalendarSummary,
  resolveEffectiveCalendarDay,
  type MasterCalendarDayEntry,
  type SectionOverrideEntry,
} from "../calendar/calendar.logic.js";
import {
  areAttendanceSubmissionsEqual,
  findPendingSubmissionDates,
  validateSubmissionRoster,
} from "./attendance.logic.js";

async function assertTeacherAttendancePermission(
  executor: DbExecutor,
  member: ActiveSchoolMember,
  sectionId: string,
  targetDate: string,
): Promise<void> {
  if (member.role === "ADMIN") {
    return;
  }
  if (member.role !== "TEACHER") {
    throw new ForbiddenError("Only Admin or assigned Teacher can manage attendance");
  }

  const [teacher] = await executor
    .select({ id: teachers.id, employmentStatus: teachers.employmentStatus })
    .from(teachers)
    .where(
      and(
        eq(teachers.schoolMemberId, member.id),
        eq(teachers.schoolId, member.schoolId),
      ),
    )
    .limit(1);

  if (!teacher || teacher.employmentStatus !== "ACTIVE") {
    throw new ForbiddenError("Active teacher profile required for attendance");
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
        eq(teacherAssignments.canMarkAttendance, true),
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
      "You are not assigned with attendance permission for this section on this date",
    );
  }
}

async function getEligibleRosterForDate(
  executor: DbExecutor,
  schoolId: string,
  sectionId: string,
  attendanceDate: string,
) {
  return executor
    .select({
      enrollmentId: enrollments.id,
      studentId: students.id,
      admissionNumber: students.admissionNumber,
      firstName: students.firstName,
      lastName: students.lastName,
      rollNumber: enrollments.rollNumber,
      enrollmentStatus: enrollments.status,
      startDate: enrollments.startDate,
      endDate: enrollments.endDate,
    })
    .from(enrollments)
    .innerJoin(students, eq(enrollments.studentId, students.id))
    .where(
      and(
        eq(enrollments.schoolId, schoolId),
        eq(enrollments.sectionId, sectionId),
        lte(enrollments.startDate, attendanceDate),
        or(
          isNull(enrollments.endDate),
          gte(enrollments.endDate, attendanceDate),
        ),
      ),
    )
    .orderBy(asc(enrollments.rollNumber));
}

async function resolveSectionCalendarForDate(
  executor: DbExecutor,
  schoolId: string,
  sessionStartDate: string,
  sessionEndDate: string,
  academicSessionId: string,
  sectionId: string,
  date: string,
) {
  const [masterDay] = await executor
    .select({
      date: schoolCalendarDays.date,
      dayType: schoolCalendarDays.dayType,
      source: schoolCalendarDays.source,
      reason: schoolCalendarDays.reason,
    })
    .from(schoolCalendarDays)
    .where(
      and(
        eq(schoolCalendarDays.academicSessionId, academicSessionId),
        eq(schoolCalendarDays.date, date),
      ),
    )
    .limit(1);

  const [sectionOverride] = await executor
    .select({
      date: sectionCalendarOverrides.date,
      reason: sectionCalendarOverrides.reason,
      status: sectionCalendarOverrides.status,
    })
    .from(sectionCalendarOverrides)
    .where(
      and(
        eq(sectionCalendarOverrides.sectionId, sectionId),
        eq(sectionCalendarOverrides.date, date),
        eq(sectionCalendarOverrides.status, "APPROVED"),
      ),
    )
    .limit(1);

  return resolveEffectiveCalendarDay({
    date,
    sessionStartDate,
    sessionEndDate,
    masterDay: masterDay as MasterCalendarDayEntry | undefined,
    sectionOverride: sectionOverride as SectionOverrideEntry | undefined,
  });
}

/**
 * Fetches the eligible student roster for a section on a given date,
 * along with effective calendar state and any existing draft/submitted attendance.
 */
export async function getSectionAttendanceRoster(
  actor: ActiveSchoolMember,
  sectionId: string,
  date: string,
) {
  const db = getDb();

  const [sectionRecord] = await db
    .select({
      section: sections,
      session: academicSessions,
      schoolTimezone: schools.timezone,
    })
    .from(sections)
    .innerJoin(
      academicSessions,
      eq(sections.academicSessionId, academicSessions.id),
    )
    .innerJoin(schools, eq(sections.schoolId, schools.id))
    .where(
      and(eq(sections.id, sectionId), eq(sections.schoolId, actor.schoolId)),
    )
    .limit(1);

  if (!sectionRecord) {
    throw new NotFoundError("Section not found");
  }

  await assertTeacherAttendancePermission(db, actor, sectionId, date);

  const { section, session, schoolTimezone } = sectionRecord;
  const schoolLocalDate = getSchoolLocalDateTime(schoolTimezone).date;
  const isFutureDate = date > schoolLocalDate;

  const effectiveCalendar = await resolveSectionCalendarForDate(
    db,
    actor.schoolId,
    session.startDate,
    session.endDate,
    session.id,
    section.id,
    date,
  );

  const roster = await getEligibleRosterForDate(
    db,
    actor.schoolId,
    sectionId,
    date,
  );

  const [existingSession] = await db
    .select()
    .from(attendanceSessions)
    .where(
      and(
        eq(attendanceSessions.sectionId, sectionId),
        eq(attendanceSessions.attendanceDate, date),
      ),
    )
    .limit(1);

  const existingRecordMap = new Map<
    string,
    { id: string; status: "PRESENT" | "ABSENT"; remarks: string | null }
  >();
  if (existingSession && existingSession.status !== "VOIDED") {
    const rows = await db
      .select()
      .from(attendanceRecords)
      .where(eq(attendanceRecords.attendanceSessionId, existingSession.id));
    for (const row of rows) {
      existingRecordMap.set(row.enrollmentId, {
        id: row.id,
        status: row.status,
        remarks: row.remarks,
      });
    }
  }

  const canMarkAttendance =
    !isFutureDate &&
    session.status === "ACTIVE" &&
    section.status === "ACTIVE" &&
    effectiveCalendar.effectiveState === "WORKING_DAY";

  return {
    section: {
      id: section.id,
      name: section.name,
      academicSessionId: session.id,
      sessionStatus: session.status,
    },
    date,
    schoolLocalDate,
    isFutureDate,
    canMarkAttendance,
    effectiveCalendar,
    attendanceSession: existingSession
      ? {
          id: existingSession.id,
          status: existingSession.status,
          version: existingSession.version,
          submittedAt: existingSession.submittedAt,
          lockedAt: existingSession.lockedAt,
        }
      : null,
    students: roster.map((student) => {
      const existing = existingRecordMap.get(student.enrollmentId);
      return {
        ...student,
        recordId: existing?.id ?? null,
        currentStatus: existing?.status ?? null,
        remarks: existing?.remarks ?? null,
      };
    }),
  };
}

/**
 * Atomically submits or saves a draft daily attendance sheet for a section/date.
 * Guarantees idempotent retries, complete roster enforcement on SUBMITTED,
 * holiday/future-date rejection, and full rollback on failure.
 */
export async function submitDailyAttendance(
  actor: ActiveSchoolMember,
  input: SubmitAttendanceInput,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    // Serialize concurrent submissions/edits on this section row
    const lockRes = await tx.execute(
      sql`SELECT id, school_id, academic_session_id, status
          FROM sections
          WHERE id = ${input.sectionId} AND school_id = ${actor.schoolId}
          FOR UPDATE`,
    );
    const lockedSection = lockRes.rows[0] as
      | {
          id: string;
          school_id: string;
          academic_session_id: string;
          status: string;
        }
      | undefined;

    if (!lockedSection) {
      throw new NotFoundError("Section not found");
    }
    if (lockedSection.status !== "ACTIVE") {
      throw new ConflictError("Cannot mark attendance on an INACTIVE section");
    }

    const [session] = await tx
      .select()
      .from(academicSessions)
      .where(
        and(
          eq(academicSessions.id, lockedSection.academic_session_id),
          eq(academicSessions.schoolId, actor.schoolId),
        ),
      )
      .limit(1);

    if (!session) {
      throw new NotFoundError("Academic session not found");
    }
    if (session.status !== "ACTIVE") {
      throw new ConflictError(
        `Attendance can only be submitted on an ACTIVE session (current: ${session.status})`,
      );
    }

    await assertTeacherAttendancePermission(
      tx,
      actor,
      input.sectionId,
      input.attendanceDate,
    );

    const [school] = await tx
      .select({ timezone: schools.timezone })
      .from(schools)
      .where(eq(schools.id, actor.schoolId))
      .limit(1);

    const schoolLocalDate = getSchoolLocalDateTime(
      school?.timezone ?? "Asia/Kolkata",
    ).date;

    if (input.attendanceDate > schoolLocalDate) {
      throw new BadRequestError(
        `Cannot mark attendance for future date ${input.attendanceDate} (school local date: ${schoolLocalDate})`,
      );
    }

    if (
      input.attendanceDate < session.startDate ||
      input.attendanceDate > session.endDate
    ) {
      throw new BadRequestError(
        `Date ${input.attendanceDate} falls outside academic session bounds`,
      );
    }

    const effectiveCalendar = await resolveSectionCalendarForDate(
      tx,
      actor.schoolId,
      session.startDate,
      session.endDate,
      session.id,
      input.sectionId,
      input.attendanceDate,
    );

    if (effectiveCalendar.effectiveState !== "WORKING_DAY") {
      throw new ConflictError(
        `Cannot submit attendance on ${input.attendanceDate}: ${effectiveCalendar.effectiveState} (${effectiveCalendar.reason ?? "Holiday"})`,
      );
    }

    const roster = await getEligibleRosterForDate(
      tx,
      actor.schoolId,
      input.sectionId,
      input.attendanceDate,
    );

    validateSubmissionRoster({
      eligibleEnrollmentIds: roster.map((r) => r.enrollmentId),
      submittedRecords: input.records,
      mode: input.mode,
    });

    const [existingSession] = await tx
      .select()
      .from(attendanceSessions)
      .where(
        and(
          eq(attendanceSessions.sectionId, input.sectionId),
          eq(attendanceSessions.attendanceDate, input.attendanceDate),
        ),
      )
      .limit(1);

    if (existingSession) {
      if (
        input.expectedVersion !== undefined &&
        input.expectedVersion !== existingSession.version
      ) {
        throw new ConflictError(
          `Attendance version mismatch: expected ${input.expectedVersion}, found ${existingSession.version}`,
        );
      }

      if (
        existingSession.status === "SUBMITTED" ||
        existingSession.status === "LOCKED"
      ) {
        const existingRecords = await tx
          .select()
          .from(attendanceRecords)
          .where(eq(attendanceRecords.attendanceSessionId, existingSession.id));

        if (
          input.mode === "SUBMITTED" &&
          areAttendanceSubmissionsEqual(
            existingRecords.map((r) => ({
              enrollmentId: r.enrollmentId,
              status: r.status,
              remarks: r.remarks,
            })),
            input.records,
          )
        ) {
          return {
            attendanceSession: existingSession,
            records: existingRecords,
            idempotentRetry: true,
          };
        }

        throw new ConflictError(
          `Attendance for ${input.attendanceDate} is already ${existingSession.status}; use the audited correction endpoint`,
        );
      }
    }

    const now = new Date();
    const submittedAt = input.mode === "SUBMITTED" ? now : null;

    let savedSession;
    if (existingSession) {
      const [updated] = await tx
        .update(attendanceSessions)
        .set({
          markedBy: actor.id,
          status: input.mode,
          submittedAt,
          lockedAt: null,
          version: existingSession.version + 1,
          updatedAt: now,
        })
        .where(eq(attendanceSessions.id, existingSession.id))
        .returning();
      savedSession = updated;

      await tx
        .delete(attendanceRecords)
        .where(eq(attendanceRecords.attendanceSessionId, existingSession.id));
    } else {
      const [inserted] = await tx
        .insert(attendanceSessions)
        .values({
          schoolId: actor.schoolId,
          academicSessionId: session.id,
          sectionId: input.sectionId,
          attendanceDate: input.attendanceDate,
          markedBy: actor.id,
          status: input.mode,
          submittedAt,
          version: 1,
        })
        .returning();
      savedSession = inserted;
    }

    if (!savedSession) {
      throw new Error("Failed to persist attendance session");
    }

    const insertedRecords = await tx
      .insert(attendanceRecords)
      .values(
        input.records.map((rec) => ({
          attendanceSessionId: savedSession.id,
          enrollmentId: rec.enrollmentId,
          status: rec.status,
          remarks: rec.remarks ?? null,
        })),
      )
      .returning();

    await recordAuditLog(tx, {
      schoolId: actor.schoolId,
      performedBy: actor.id,
      action:
        input.mode === "SUBMITTED"
          ? "ATTENDANCE_SUBMITTED"
          : "ATTENDANCE_DRAFT_SAVED",
      entityType: "AttendanceSession",
      entityId: savedSession.id,
      newValue: {
        sectionId: input.sectionId,
        attendanceDate: input.attendanceDate,
        status: savedSession.status,
        version: savedSession.version,
        recordCount: insertedRecords.length,
      },
    });

    return {
      attendanceSession: savedSession,
      records: insertedRecords,
      idempotentRetry: false,
    };
  });
}

/**
 * Performs an audited correction on a single finalized AttendanceRecord,
 * incrementing the session version and logging old/new values + reason.
 */
export async function correctAttendanceRecord(
  actor: ActiveSchoolMember,
  recordId: string,
  input: CorrectAttendanceRecordInput,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        record: attendanceRecords,
        session: attendanceSessions,
      })
      .from(attendanceRecords)
      .innerJoin(
        attendanceSessions,
        eq(attendanceRecords.attendanceSessionId, attendanceSessions.id),
      )
      .where(eq(attendanceRecords.id, recordId))
      .limit(1);

    if (!row || row.session.schoolId !== actor.schoolId) {
      throw new NotFoundError("Attendance record not found");
    }

    const { record, session } = row;
    if (session.status === "VOIDED") {
      throw new ConflictError("Cannot correct a VOIDED attendance session");
    }
    if (session.status === "DRAFT") {
      throw new ConflictError(
        "Attendance session is still in DRAFT; submit or update via /attendance/submit",
      );
    }
    if (session.status === "LOCKED" && actor.role !== "ADMIN") {
      throw new ForbiddenError(
        "Locked attendance can only be corrected by a School Admin",
      );
    }

    await assertTeacherAttendancePermission(
      tx,
      actor,
      session.sectionId,
      session.attendanceDate,
    );

    const now = new Date();
    const [updatedRecord] = await tx
      .update(attendanceRecords)
      .set({
        status: input.status,
        remarks:
          input.remarks !== undefined ? input.remarks : record.remarks,
        updatedAt: now,
      })
      .where(eq(attendanceRecords.id, record.id))
      .returning();

    const [updatedSession] = await tx
      .update(attendanceSessions)
      .set({
        version: session.version + 1,
        updatedAt: now,
      })
      .where(eq(attendanceSessions.id, session.id))
      .returning();

    await recordAuditLog(tx, {
      schoolId: actor.schoolId,
      performedBy: actor.id,
      action: "ATTENDANCE_RECORD_CORRECTED",
      entityType: "AttendanceRecord",
      entityId: record.id,
      oldValue: {
        status: record.status,
        remarks: record.remarks,
        sessionVersion: session.version,
      },
      newValue: {
        status: updatedRecord?.status,
        remarks: updatedRecord?.remarks,
        sessionVersion: updatedSession?.version,
      },
      reason: input.reason,
    });

    return {
      record: updatedRecord,
      attendanceSession: updatedSession,
    };
  });
}

/**
 * Admin-only: voids a submitted/locked AttendanceSession while preserving original
 * records and writing an audit log entry (required before converting date to holiday).
 */
export async function voidAttendanceSession(
  admin: ActiveSchoolMember,
  sessionId: string,
  reason: string,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [session] = await tx
      .select()
      .from(attendanceSessions)
      .where(
        and(
          eq(attendanceSessions.id, sessionId),
          eq(attendanceSessions.schoolId, admin.schoolId),
        ),
      )
      .limit(1);

    if (!session) {
      throw new NotFoundError("Attendance session not found");
    }
    if (session.status === "VOIDED") {
      throw new ConflictError("Attendance session is already VOIDED");
    }

    const [updated] = await tx
      .update(attendanceSessions)
      .set({
        status: "VOIDED",
        version: session.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(attendanceSessions.id, session.id))
      .returning();

    await recordAuditLog(tx, {
      schoolId: admin.schoolId,
      performedBy: admin.id,
      action: "ATTENDANCE_SESSION_VOIDED",
      entityType: "AttendanceSession",
      entityId: session.id,
      oldValue: { status: session.status, version: session.version },
      newValue: { status: "VOIDED", version: updated?.version },
      reason,
    });

    return updated;
  });
}

/**
 * Admin-only: locks a SUBMITTED AttendanceSession to prevent teacher edits.
 */
export async function lockAttendanceSession(
  admin: ActiveSchoolMember,
  sessionId: string,
  reason?: string,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [session] = await tx
      .select()
      .from(attendanceSessions)
      .where(
        and(
          eq(attendanceSessions.id, sessionId),
          eq(attendanceSessions.schoolId, admin.schoolId),
        ),
      )
      .limit(1);

    if (!session) {
      throw new NotFoundError("Attendance session not found");
    }
    if (session.status !== "SUBMITTED") {
      throw new ConflictError(
        `Only SUBMITTED sessions can be locked (current: ${session.status})`,
      );
    }

    const now = new Date();
    const [updated] = await tx
      .update(attendanceSessions)
      .set({
        status: "LOCKED",
        lockedAt: now,
        version: session.version + 1,
        updatedAt: now,
      })
      .where(eq(attendanceSessions.id, session.id))
      .returning();

    await recordAuditLog(tx, {
      schoolId: admin.schoolId,
      performedBy: admin.id,
      action: "ATTENDANCE_SESSION_LOCKED",
      entityType: "AttendanceSession",
      entityId: session.id,
      oldValue: { status: session.status, version: session.version },
      newValue: { status: "LOCKED", version: updated?.version },
      reason: reason ?? null,
    });

    return updated;
  });
}

/**
 * Lists elapsed working dates with missing, DRAFT, or VOIDED attendance submissions
 * (derived dynamically from the master calendar and approved section overrides).
 */
export async function getPendingAttendanceSubmissions(
  actor: ActiveSchoolMember,
  query: PendingAttendanceQuery,
) {
  const db = getDb();

  const [school] = await db
    .select({ timezone: schools.timezone })
    .from(schools)
    .where(eq(schools.id, actor.schoolId))
    .limit(1);

  if (!school) {
    throw new NotFoundError("School not found");
  }

  const localDate = getSchoolLocalDateTime(school.timezone).date;

  const [academicSession] = query.academicSessionId
    ? await db
        .select()
        .from(academicSessions)
        .where(
          and(
            eq(academicSessions.id, query.academicSessionId),
            eq(academicSessions.schoolId, actor.schoolId),
          ),
        )
        .limit(1)
    : await db
        .select()
        .from(academicSessions)
        .where(
          and(
            eq(academicSessions.schoolId, actor.schoolId),
            eq(academicSessions.status, "ACTIVE"),
          ),
        )
        .limit(1);

  if (!academicSession) {
    throw new NotFoundError("Academic session not found");
  }

  let targetSections: Array<{
    sectionId: string;
    sectionName: string;
    className: string;
    grade: number;
    windowStart: string;
    windowEnd: string;
  }> = [];

  if (actor.role === "TEACHER") {
    const [teacher] = await db
      .select({ id: teachers.id })
      .from(teachers)
      .where(
        and(
          eq(teachers.schoolMemberId, actor.id),
          eq(teachers.schoolId, actor.schoolId),
        ),
      )
      .limit(1);

    if (!teacher) {
      throw new ForbiddenError("Teacher profile not found");
    }

    const assigned = await db
      .select({
        sectionId: sections.id,
        sectionName: sections.name,
        className: classes.name,
        grade: classes.grade,
        assignmentStart: teacherAssignments.startDate,
        assignmentEnd: teacherAssignments.endDate,
      })
      .from(teacherAssignments)
      .innerJoin(sections, eq(teacherAssignments.sectionId, sections.id))
      .innerJoin(classes, eq(sections.classId, classes.id))
      .where(
        and(
          eq(teacherAssignments.schoolId, actor.schoolId),
          eq(teacherAssignments.academicSessionId, academicSession.id),
          eq(teacherAssignments.teacherId, teacher.id),
          eq(teacherAssignments.isActive, true),
          eq(teacherAssignments.canMarkAttendance, true),
          ...(query.sectionId
            ? [eq(teacherAssignments.sectionId, query.sectionId)]
            : []),
        ),
      );

    if (query.sectionId && assigned.length === 0) {
      throw new ForbiddenError("You are not assigned to this section");
    }

    targetSections = assigned.map((a) => ({
      sectionId: a.sectionId,
      sectionName: a.sectionName,
      className: a.className,
      grade: a.grade,
      windowStart: a.assignmentStart,
      windowEnd: a.assignmentEnd ?? academicSession.endDate,
    }));
  } else {
    const rows = await db
      .select({
        sectionId: sections.id,
        sectionName: sections.name,
        className: classes.name,
        grade: classes.grade,
      })
      .from(sections)
      .innerJoin(classes, eq(sections.classId, classes.id))
      .where(
        and(
          eq(sections.schoolId, actor.schoolId),
          eq(sections.academicSessionId, academicSession.id),
          eq(sections.status, "ACTIVE"),
          ...(query.sectionId ? [eq(sections.id, query.sectionId)] : []),
        ),
      )
      .orderBy(asc(classes.grade), asc(sections.name));

    if (query.sectionId && rows.length === 0) {
      throw new NotFoundError("Section not found in this academic session");
    }

    targetSections = rows.map((r) => ({
      ...r,
      windowStart: academicSession.startDate,
      windowEnd: academicSession.endDate,
    }));
  }

  if (targetSections.length === 0) {
    return { academicSessionId: academicSession.id, localDate, sections: [] };
  }

  const masterRows = await db
    .select({
      date: schoolCalendarDays.date,
      dayType: schoolCalendarDays.dayType,
      source: schoolCalendarDays.source,
      reason: schoolCalendarDays.reason,
    })
    .from(schoolCalendarDays)
    .where(
      and(
        eq(schoolCalendarDays.academicSessionId, academicSession.id),
        lte(schoolCalendarDays.date, localDate),
      ),
    );

  const sectionIds = targetSections.map((s) => s.sectionId);
  const overrideRows = await db
    .select({
      sectionId: sectionCalendarOverrides.sectionId,
      date: sectionCalendarOverrides.date,
      reason: sectionCalendarOverrides.reason,
      status: sectionCalendarOverrides.status,
    })
    .from(sectionCalendarOverrides)
    .where(
      and(
        inArray(sectionCalendarOverrides.sectionId, sectionIds),
        eq(sectionCalendarOverrides.status, "APPROVED"),
        lte(sectionCalendarOverrides.date, localDate),
      ),
    );

  const sessionRows = await db
    .select({
      sectionId: attendanceSessions.sectionId,
      attendanceDate: attendanceSessions.attendanceDate,
      status: attendanceSessions.status,
    })
    .from(attendanceSessions)
    .where(
      and(
        inArray(attendanceSessions.sectionId, sectionIds),
        lte(attendanceSessions.attendanceDate, localDate),
      ),
    );

  const results = targetSections.map((sec) => {
    const secOverrides = overrideRows.filter(
      (o) => o.sectionId === sec.sectionId,
    );
    const effective = buildEffectiveCalendarSummary({
      sessionStartDate: academicSession.startDate,
      sessionEndDate: academicSession.endDate,
      localDate,
      masterDays: masterRows as MasterCalendarDayEntry[],
      sectionOverrides: secOverrides as SectionOverrideEntry[],
    });

    const elapsedWorkingDates = effective.days
      .filter(
        (d) =>
          d.effectiveState === "WORKING_DAY" &&
          d.date <= localDate &&
          d.date >= sec.windowStart &&
          d.date <= sec.windowEnd,
      )
      .map((d) => d.date);

    const statusByDate = new Map<string, string>();
    for (const s of sessionRows) {
      if (s.sectionId === sec.sectionId) {
        statusByDate.set(s.attendanceDate, s.status);
      }
    }

    const pendingDates = findPendingSubmissionDates({
      elapsedWorkingDates,
      sessionStatusByDate: statusByDate,
    });

    return {
      sectionId: sec.sectionId,
      className: sec.className,
      grade: sec.grade,
      sectionName: sec.sectionName,
      pendingCount: pendingDates.length,
      pendingDates,
    };
  });

  return {
    academicSessionId: academicSession.id,
    localDate,
    sections: results,
  };
}
