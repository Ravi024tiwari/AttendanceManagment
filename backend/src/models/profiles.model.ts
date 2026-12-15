import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { academicSessions, sections } from "./academic.model.js";
import {
  enrollmentStatusEnum,
  studentStatusEnum,
  teacherAssignmentTypeEnum,
  teacherEmploymentStatusEnum,
} from "./enums.model.js";
import { schoolMembers, schools } from "./school.model.js";

/**
 *  Student (permanent within a School; optional SchoolMember for younger admin-created students).
 */
export const students = pgTable(
  "students",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    schoolMemberId: uuid("school_member_id").references(
      () => schoolMembers.id,
      { onDelete: "set null" },
    ),
    admissionNumber: text("admission_number").notNull(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    dateOfBirth: date("date_of_birth", { mode: "string" }),
    admissionDate: date("admission_date", { mode: "string" }).notNull(),
    status: studentStatusEnum("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("students_school_admission_unique").on(
      table.schoolId,
      table.admissionNumber,
    ),
    uniqueIndex("students_school_member_unique")
      .on(table.schoolMemberId)
      .where(sql`${table.schoolMemberId} IS NOT NULL`),
    index("students_school_status_idx").on(table.schoolId, table.status),
  ],
);

/**
 * Enrollment (session + section placement; prevents overlapping active enrollments).
 */
export const enrollments = pgTable(
  "enrollments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "cascade" }),
    academicSessionId: uuid("academic_session_id")
      .notNull()
      .references(() => academicSessions.id, { onDelete: "cascade" }),
    sectionId: uuid("section_id")
      .notNull()
      .references(() => sections.id, { onDelete: "cascade" }),
    rollNumber: integer("roll_number").notNull(),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }),
    status: enrollmentStatusEnum("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("enrollments_section_roll_unique").on(
      table.sectionId,
      table.rollNumber,
    ),
    // Invariant: same student cannot be actively enrolled in multiple classes/sections simultaneously
    uniqueIndex("enrollments_one_active_per_student")
      .on(table.studentId)
      .where(sql`${table.status} = 'ACTIVE'`),
    index("enrollments_section_status_idx").on(table.sectionId, table.status),
    index("enrollments_student_session_idx").on(
      table.studentId,
      table.academicSessionId,
    ),
    check(
      "enrollments_date_order_check",
      sql`${table.endDate} IS NULL OR ${table.startDate} <= ${table.endDate}`,
    ),
  ],
);

/**
 * Teacher (school-domain profile linked to Admin-created TEACHER SchoolMember).
 */
export const teachers = pgTable(
  "teachers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    schoolMemberId: uuid("school_member_id")
      .notNull()
      .references(() => schoolMembers.id, { onDelete: "cascade" }),
    employeeCode: text("employee_code").notNull(),
    phone: text("phone"),
    qualification: text("qualification"),
    specialization: text("specialization"),
    designation: text("designation").notNull(),
    joiningDate: date("joining_date", { mode: "string" }).notNull(),
    employmentStatus: teacherEmploymentStatusEnum("employment_status")
      .notNull()
      .default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("teachers_school_employee_code_unique").on(
      table.schoolId,
      table.employeeCode,
    ),
    uniqueIndex("teachers_school_member_unique").on(table.schoolMemberId),
    index("teachers_school_status_idx").on(
      table.schoolId,
      table.employmentStatus,
    ),
  ],
);

/**
 * TeacherAssignment (date-effective section permissions & substitute support).
 */
export const teacherAssignments = pgTable(
  "teacher_assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    academicSessionId: uuid("academic_session_id")
      .notNull()
      .references(() => academicSessions.id, { onDelete: "cascade" }),
    teacherId: uuid("teacher_id")
      .notNull()
      .references(() => teachers.id, { onDelete: "cascade" }),
    sectionId: uuid("section_id")
      .notNull()
      .references(() => sections.id, { onDelete: "cascade" }),
    assignmentType: teacherAssignmentTypeEnum("assignment_type")
      .notNull()
      .default("CLASS_TEACHER"),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }),
    canMarkAttendance: boolean("can_mark_attendance").notNull().default(true),
    canMarkHoliday: boolean("can_mark_holiday").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("teacher_assignments_teacher_section_idx").on(
      table.teacherId,
      table.sectionId,
      table.isActive,
    ),
    index("teacher_assignments_section_session_idx").on(
      table.schoolId,
      table.academicSessionId,
      table.sectionId,
    ),
    check(
      "teacher_assignments_date_order_check",
      sql`${table.endDate} IS NULL OR ${table.startDate} <= ${table.endDate}`,
    ),
  ],
);
