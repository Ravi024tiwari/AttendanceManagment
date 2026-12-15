import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { academicSessions, sections } from "./academic.model.js";
import {
  attendanceOutcomeEnum,
  attendanceSessionStatusEnum,
} from "./enums.model.js";
import { enrollments } from "./profiles.model.js";
import { schoolMembers, schools } from "./school.model.js";

/**
 * AttendanceSession (one daily submission per section & date).
 */
export const attendanceSessions = pgTable(
  "attendance_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    academicSessionId: uuid("academic_session_id")
      .notNull()
      .references(() => academicSessions.id, { onDelete: "cascade" }),
    sectionId: uuid("section_id")
      .notNull()
      .references(() => sections.id, { onDelete: "cascade" }),
    attendanceDate: date("attendance_date", { mode: "string" }).notNull(),
    markedBy: uuid("marked_by")
      .notNull()
      .references(() => schoolMembers.id, { onDelete: "restrict" }),
    status: attendanceSessionStatusEnum("status").notNull().default("SUBMITTED"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("attendance_sessions_section_date_unique").on(
      table.sectionId,
      table.attendanceDate,
    ),
    index("attendance_sessions_school_session_date_idx").on(
      table.schoolId,
      table.academicSessionId,
      table.attendanceDate,
    ),
    check("attendance_sessions_version_positive_check", sql`${table.version} >= 1`),
  ],
);

/**
 * AttendanceRecord (strictly PRESENT or ABSENT per eligible enrollment).
 */
export const attendanceRecords = pgTable(
  "attendance_records",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    attendanceSessionId: uuid("attendance_session_id")
      .notNull()
      .references(() => attendanceSessions.id, { onDelete: "cascade" }),
    enrollmentId: uuid("enrollment_id")
      .notNull()
      .references(() => enrollments.id, { onDelete: "cascade" }),
    status: attendanceOutcomeEnum("status").notNull(),
    remarks: text("remarks"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("attendance_records_session_enrollment_unique").on(
      table.attendanceSessionId,
      table.enrollmentId,
    ),
    index("attendance_records_enrollment_idx").on(table.enrollmentId),
  ],
);

/**
 * AttendancePolicy (structured numeric target for deterministic forecasting).
 */
export const attendancePolicies = pgTable(
  "attendance_policies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    academicSessionId: uuid("academic_session_id")
      .notNull()
      .references(() => academicSessions.id, { onDelete: "cascade" }),
    minimumAttendancePercentage: numeric("minimum_attendance_percentage", {
      precision: 5,
      scale: 2,
    }).notNull(),
    warningThreshold: numeric("warning_threshold", {
      precision: 5,
      scale: 2,
    }),
    version: integer("version").notNull().default(1),
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => schoolMembers.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("attendance_policies_session_version_unique").on(
      table.academicSessionId,
      table.version,
    ),
    index("attendance_policies_school_session_active_idx").on(
      table.schoolId,
      table.academicSessionId,
      table.isActive,
    ),
    check(
      "attendance_policies_percentage_range_check",
      sql`${table.minimumAttendancePercentage} >= 0 AND ${table.minimumAttendancePercentage} <= 100`,
    ),
  ],
);
