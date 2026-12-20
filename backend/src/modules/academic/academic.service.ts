import { and, asc, desc, eq, ne } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import type { ActiveSchoolMember } from "../../middleware/auth.js";
import {
  academicSessions,
  classes,
  schoolCalendarDays,
  sections,
} from "../../models/index.js";
import { DEFAULT_SECTION_NAME } from "../../utils/constants.js";
import { buildMasterCalendarDays } from "../../utils/dates.js";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  isPgUniqueViolation,
} from "../../utils/errors.js";
import type {
  CreateAcademicSessionInput,
  CreateClassInput,
  CreateSectionInput,
  UpdateAcademicSessionInput,
  UpdateSectionInput,
} from "../../validators/academic.validator.js";
import { type DbExecutor, recordAuditLog } from "../audit/audit.service.js";

const CALENDAR_INSERT_BATCH_SIZE = 400;

type SessionStatus = "DRAFT" | "ACTIVE" | "COMPLETED" | "ARCHIVED";

const ALLOWED_SESSION_TRANSITIONS: Record<SessionStatus, readonly SessionStatus[]> = {
  DRAFT: ["ACTIVE", "ARCHIVED"],
  ACTIVE: ["COMPLETED", "ARCHIVED"],
  COMPLETED: ["ARCHIVED"],
  ARCHIVED: [],
};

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

function assertSessionEditable(status: string, actionLabel: string): void {
  if (status !== "DRAFT" && status !== "ACTIVE") {
    throw new ConflictError(
      `Cannot ${actionLabel} on a ${status} academic session`,
    );
  }
}

async function assertNoOtherActiveSession(
  executor: DbExecutor,
  schoolId: string,
  excludeSessionId?: string,
): Promise<void> {
  const conditions = [
    eq(academicSessions.schoolId, schoolId),
    eq(academicSessions.status, "ACTIVE"),
  ];
  if (excludeSessionId) {
    conditions.push(ne(academicSessions.id, excludeSessionId));
  }

  const existingActive = await executor
    .select({ id: academicSessions.id })
    .from(academicSessions)
    .where(and(...conditions))
    .limit(1);

  if (existingActive.length > 0) {
    throw new ConflictError(
      "An ACTIVE academic session already exists for this school",
    );
  }
}

/**
 * Creates an AcademicSession and generates one SchoolCalendarDay row per inclusive date
 * in the same transaction.
 */
export async function createAcademicSession(
  admin: ActiveSchoolMember,
  input: CreateAcademicSessionInput,
) {
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      if (input.status === "ACTIVE") {
        await assertNoOtherActiveSession(tx, admin.schoolId);
      }

      const [session] = await tx
        .insert(academicSessions)
        .values({
          schoolId: admin.schoolId,
          name: input.name,
          startDate: input.startDate,
          endDate: input.endDate,
          workingDays: input.workingDays,
          status: input.status,
        })
        .returning();

      if (!session) {
        throw new Error("Failed to create academic session");
      }

      const calendarDays = buildMasterCalendarDays(
        admin.schoolId,
        session.id,
        input.startDate,
        input.endDate,
        input.workingDays,
      );

      for (let i = 0; i < calendarDays.length; i += CALENDAR_INSERT_BATCH_SIZE) {
        const batch = calendarDays.slice(i, i + CALENDAR_INSERT_BATCH_SIZE);
        await tx.insert(schoolCalendarDays).values(batch);
      }

      const workingDays = calendarDays.filter(
        (day) => day.dayType === "WORKING_DAY",
      ).length;
      const holidays = calendarDays.length - workingDays;

      await recordAuditLog(tx, {
        schoolId: admin.schoolId,
        performedBy: admin.id,
        action: "ACADEMIC_SESSION_CREATED",
        entityType: "AcademicSession",
        entityId: session.id,
        newValue: {
          name: session.name,
          startDate: session.startDate,
          endDate: session.endDate,
          status: session.status,
          totalDays: calendarDays.length,
          workingDays,
          holidays,
        },
      });

      return {
        session,
        calendarSummary: {
          totalDays: calendarDays.length,
          workingDays,
          holidays,
        },
      };
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError(
        "An academic session with this name or ACTIVE status already exists",
      );
    }
    throw err;
  }
}

/**
 * Lists academic sessions belonging to the authenticated member's school.
 */
export async function listAcademicSessions(member: ActiveSchoolMember) {
  const db = getDb();
  return db
    .select()
    .from(academicSessions)
    .where(eq(academicSessions.schoolId, member.schoolId))
    .orderBy(desc(academicSessions.startDate), desc(academicSessions.createdAt));
}

/**
 * Updates an AcademicSession's name or lifecycle status (DRAFT -> ACTIVE -> COMPLETED -> ARCHIVED).
 */
export async function updateAcademicSession(
  admin: ActiveSchoolMember,
  sessionId: string,
  input: UpdateAcademicSessionInput,
) {
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const existing = await findSchoolSessionOrThrow(
        tx,
        admin.schoolId,
        sessionId,
      );

      if (existing.status === "ARCHIVED" && input.name !== undefined) {
        throw new ConflictError("Archived academic sessions cannot be modified");
      }

      if (input.status && input.status !== existing.status) {
        const allowed =
          ALLOWED_SESSION_TRANSITIONS[existing.status as SessionStatus];
        if (!allowed.includes(input.status)) {
          throw new ConflictError(
            `Cannot transition academic session from ${existing.status} to ${input.status}`,
          );
        }

        if (input.status === "ACTIVE") {
          await assertNoOtherActiveSession(tx, admin.schoolId, sessionId);
        }
      }

      const [updated] = await tx
        .update(academicSessions)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          updatedAt: new Date(),
        })
        .where(eq(academicSessions.id, sessionId))
        .returning();

      await recordAuditLog(tx, {
        schoolId: admin.schoolId,
        performedBy: admin.id,
        action: "ACADEMIC_SESSION_UPDATED",
        entityType: "AcademicSession",
        entityId: sessionId,
        oldValue: { name: existing.name, status: existing.status },
        newValue: { name: updated?.name, status: updated?.status },
      });

      return updated;
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError(
        "Session update conflicts with an existing name or ACTIVE session",
      );
    }
    throw err;
  }
}

/**
 * Copies Class and Section structure from a previous session into a new target session
 * without modifying or overwriting the source session.
 */
export async function copySessionStructure(
  admin: ActiveSchoolMember,
  targetSessionId: string,
  sourceSessionId: string,
) {
  if (targetSessionId === sourceSessionId) {
    throw new BadRequestError("sourceSessionId and targetSessionId must differ");
  }

  const db = getDb();

  return db.transaction(async (tx) => {
    const targetSession = await findSchoolSessionOrThrow(
      tx,
      admin.schoolId,
      targetSessionId,
    );
    assertSessionEditable(targetSession.status, "copy structure into");

    await findSchoolSessionOrThrow(tx, admin.schoolId, sourceSessionId);

    const existingTargetClasses = await tx
      .select({ id: classes.id })
      .from(classes)
      .where(eq(classes.academicSessionId, targetSessionId))
      .limit(1);

    if (existingTargetClasses.length > 0) {
      throw new ConflictError(
        "Target academic session already has classes configured",
      );
    }

    const sourceClasses = await tx
      .select()
      .from(classes)
      .where(eq(classes.academicSessionId, sourceSessionId))
      .orderBy(asc(classes.grade));

    if (sourceClasses.length === 0) {
      throw new BadRequestError("Source academic session has no classes to copy");
    }

    const sourceSections = await tx
      .select()
      .from(sections)
      .where(eq(sections.academicSessionId, sourceSessionId))
      .orderBy(asc(sections.name));

    let copiedClasses = 0;
    let copiedSections = 0;

    for (const sourceClass of sourceClasses) {
      const [createdClass] = await tx
        .insert(classes)
        .values({
          schoolId: admin.schoolId,
          academicSessionId: targetSessionId,
          name: sourceClass.name,
          grade: sourceClass.grade,
        })
        .returning();

      if (!createdClass) {
        throw new Error("Failed to copy class");
      }
      copiedClasses += 1;

      const matchingSections = sourceSections.filter(
        (section) => section.classId === sourceClass.id,
      );

      const sectionsToInsert =
        matchingSections.length > 0
          ? matchingSections.map((section) => ({
              schoolId: admin.schoolId,
              academicSessionId: targetSessionId,
              classId: createdClass.id,
              name: section.name,
              isDefault: section.isDefault,
              capacity: section.capacity,
              nextRollNumber: 1,
              status: section.status,
            }))
          : [
              {
                schoolId: admin.schoolId,
                academicSessionId: targetSessionId,
                classId: createdClass.id,
                name: DEFAULT_SECTION_NAME,
                isDefault: true,
                nextRollNumber: 1,
                status: "ACTIVE" as const,
              },
            ];

      await tx.insert(sections).values(sectionsToInsert);
      copiedSections += sectionsToInsert.length;
    }

    await recordAuditLog(tx, {
      schoolId: admin.schoolId,
      performedBy: admin.id,
      action: "ACADEMIC_STRUCTURE_COPIED",
      entityType: "AcademicSession",
      entityId: targetSessionId,
      newValue: {
        sourceSessionId,
        copiedClasses,
        copiedSections,
      },
    });

    return { targetSessionId, sourceSessionId, copiedClasses, copiedSections };
  });
}

/**
 * Creates a Class (Grades 1-12) inside a DRAFT or ACTIVE session, along with either
 * the specified sections or an internal DEFAULT section.
 */
export async function createClass(
  admin: ActiveSchoolMember,
  input: CreateClassInput,
) {
  const db = getDb();

  const normalizedSectionNames = (input.sectionNames ?? []).map((name) =>
    name.trim().toUpperCase(),
  );
  const uniqueNames = new Set(normalizedSectionNames);
  if (uniqueNames.size !== normalizedSectionNames.length) {
    throw new BadRequestError("Duplicate section names in request");
  }
  if (uniqueNames.has(DEFAULT_SECTION_NAME)) {
    throw new BadRequestError(
      `"${DEFAULT_SECTION_NAME}" is reserved for internal single-section classes`,
    );
  }

  try {
    return await db.transaction(async (tx) => {
      const session = await findSchoolSessionOrThrow(
        tx,
        admin.schoolId,
        input.academicSessionId,
      );
      assertSessionEditable(session.status, "add classes");

      const className = input.name ?? `Class ${input.grade}`;
      const [createdClass] = await tx
        .insert(classes)
        .values({
          schoolId: admin.schoolId,
          academicSessionId: session.id,
          name: className,
          grade: input.grade,
        })
        .returning();

      if (!createdClass) {
        throw new Error("Failed to create class");
      }

      const sectionRows =
        normalizedSectionNames.length > 0
          ? normalizedSectionNames.map((sectionName) => ({
              schoolId: admin.schoolId,
              academicSessionId: session.id,
              classId: createdClass.id,
              name: sectionName,
              isDefault: false,
              nextRollNumber: 1,
              status: "ACTIVE" as const,
            }))
          : [
              {
                schoolId: admin.schoolId,
                academicSessionId: session.id,
                classId: createdClass.id,
                name: DEFAULT_SECTION_NAME,
                isDefault: true,
                nextRollNumber: 1,
                status: "ACTIVE" as const,
              },
            ];

      const createdSections = await tx
        .insert(sections)
        .values(sectionRows)
        .returning();

      await recordAuditLog(tx, {
        schoolId: admin.schoolId,
        performedBy: admin.id,
        action: "CLASS_CREATED",
        entityType: "Class",
        entityId: createdClass.id,
        newValue: {
          academicSessionId: session.id,
          grade: createdClass.grade,
          name: createdClass.name,
          sections: createdSections.map((section) => section.name),
        },
      });

      return { class: createdClass, sections: createdSections };
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError(
        `Grade ${input.grade} already exists in this academic session`,
      );
    }
    throw err;
  }
}

/**
 * Lists all classes (with their sections) for a session in the member's school.
 */
export async function listClassesBySession(
  member: ActiveSchoolMember,
  sessionId: string,
) {
  const db = getDb();
  await findSchoolSessionOrThrow(db, member.schoolId, sessionId);

  const classList = await db
    .select()
    .from(classes)
    .where(
      and(
        eq(classes.academicSessionId, sessionId),
        eq(classes.schoolId, member.schoolId),
      ),
    )
    .orderBy(asc(classes.grade));

  const sectionList = await db
    .select()
    .from(sections)
    .where(
      and(
        eq(sections.academicSessionId, sessionId),
        eq(sections.schoolId, member.schoolId),
      ),
    )
    .orderBy(asc(sections.name));

  return classList.map((classItem) => ({
    ...classItem,
    sections: sectionList.filter((section) => section.classId === classItem.id),
  }));
}

/**
 * Adds a new Section to an existing Class in a DRAFT or ACTIVE session.
 */
export async function createSection(
  admin: ActiveSchoolMember,
  input: CreateSectionInput,
) {
  const normalizedName = input.name.trim().toUpperCase();
  if (normalizedName === DEFAULT_SECTION_NAME) {
    throw new BadRequestError(
      `"${DEFAULT_SECTION_NAME}" is reserved for internal single-section classes`,
    );
  }

  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const [classRecord] = await tx
        .select({
          class: classes,
          sessionStatus: academicSessions.status,
        })
        .from(classes)
        .innerJoin(
          academicSessions,
          eq(classes.academicSessionId, academicSessions.id),
        )
        .where(
          and(
            eq(classes.id, input.classId),
            eq(classes.schoolId, admin.schoolId),
          ),
        )
        .limit(1);

      if (!classRecord) {
        throw new NotFoundError("Class not found");
      }
      assertSessionEditable(classRecord.sessionStatus, "add sections");

      const [section] = await tx
        .insert(sections)
        .values({
          schoolId: admin.schoolId,
          academicSessionId: classRecord.class.academicSessionId,
          classId: classRecord.class.id,
          name: normalizedName,
          isDefault: false,
          capacity: input.capacity ?? null,
          nextRollNumber: 1,
          status: "ACTIVE",
        })
        .returning();

      if (!section) {
        throw new Error("Failed to create section");
      }

      await recordAuditLog(tx, {
        schoolId: admin.schoolId,
        performedBy: admin.id,
        action: "SECTION_CREATED",
        entityType: "Section",
        entityId: section.id,
        newValue: {
          classId: section.classId,
          name: section.name,
          capacity: section.capacity,
        },
      });

      return section;
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError(
        `Section "${normalizedName}" already exists in this class`,
      );
    }
    throw err;
  }
}

/**
 * Lists sections belonging to a class in the member's school.
 */
export async function listSectionsByClass(
  member: ActiveSchoolMember,
  classId: string,
) {
  const db = getDb();

  const [classRecord] = await db
    .select({ id: classes.id })
    .from(classes)
    .where(
      and(eq(classes.id, classId), eq(classes.schoolId, member.schoolId)),
    )
    .limit(1);

  if (!classRecord) {
    throw new NotFoundError("Class not found");
  }

  return db
    .select()
    .from(sections)
    .where(
      and(
        eq(sections.classId, classId),
        eq(sections.schoolId, member.schoolId),
      ),
    )
    .orderBy(asc(sections.name));
}

/**
 * Updates a Section's name, capacity, or active status.
 */
export async function updateSection(
  admin: ActiveSchoolMember,
  sectionId: string,
  input: UpdateSectionInput,
) {
  const db = getDb();
  const nextName =
    input.name !== undefined ? input.name.trim().toUpperCase() : undefined;
  if (nextName === DEFAULT_SECTION_NAME) {
    throw new BadRequestError(
      `"${DEFAULT_SECTION_NAME}" is reserved for internal sections`,
    );
  }

  try {
    return await db.transaction(async (tx) => {
      const [record] = await tx
        .select({
          section: sections,
          sessionStatus: academicSessions.status,
        })
        .from(sections)
        .innerJoin(
          academicSessions,
          eq(sections.academicSessionId, academicSessions.id),
        )
        .where(
          and(
            eq(sections.id, sectionId),
            eq(sections.schoolId, admin.schoolId),
          ),
        )
        .limit(1);

      if (!record) {
        throw new NotFoundError("Section not found");
      }
      assertSessionEditable(record.sessionStatus, "modify sections");

      if (record.section.isDefault && nextName !== undefined) {
        throw new BadRequestError("Cannot rename internal DEFAULT section");
      }

      const [updated] = await tx
        .update(sections)
        .set({
          ...(nextName !== undefined ? { name: nextName } : {}),
          ...(input.capacity !== undefined ? { capacity: input.capacity } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          updatedAt: new Date(),
        })
        .where(eq(sections.id, sectionId))
        .returning();

      await recordAuditLog(tx, {
        schoolId: admin.schoolId,
        performedBy: admin.id,
        action: "SECTION_UPDATED",
        entityType: "Section",
        entityId: sectionId,
        oldValue: {
          name: record.section.name,
          capacity: record.section.capacity,
          status: record.section.status,
        },
        newValue: {
          name: updated?.name,
          capacity: updated?.capacity,
          status: updated?.status,
        },
      });

      return updated;
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ConflictError("Section name already exists in this class");
    }
    throw err;
  }
}
