import { sql } from "drizzle-orm";

import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { academicSessionStatusEnum, sectionStatusEnum } from "./enums.model.js";
import { schools } from "./school.model.js";

export interface WeeklyWorkingDaysConfig {
  sunday: boolean;
  monday: boolean;
  tuesday: boolean;
  wednesday: boolean;
  thursday: boolean;
  friday: boolean;
  saturday: boolean;
}


export const academicSessions = pgTable(
  "academic_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }).notNull(),
    workingDays: jsonb("working_days")
      .$type<WeeklyWorkingDaysConfig>()
      .notNull()
      .default({
        sunday: false,
        monday: true,
        tuesday: true,
        wednesday: true,
        thursday: true,
        friday: true,
        saturday: true,
      }),
    status: academicSessionStatusEnum("status").notNull().default("DRAFT"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("academic_sessions_school_name_unique").on(
      table.schoolId,
      table.name,
    ),
    // At most one ACTIVE session per school
    uniqueIndex("academic_sessions_one_active_per_school")
      .on(table.schoolId)
      .where(sql`${table.status} = 'ACTIVE'`),
    index("academic_sessions_school_status_idx").on(
      table.schoolId,
      table.status,
    ),
    check(
      "academic_sessions_date_order_check",
      sql`${table.startDate} <= ${table.endDate}`,
    ),
  ],
);

/**
 * Class (Grades 1-12, scoped to a specific AcademicSession).
 */
export const classes = pgTable(
  "classes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    academicSessionId: uuid("academic_session_id")
      .notNull()
      .references(() => academicSessions.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    grade: integer("grade").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("classes_session_grade_unique").on(
      table.academicSessionId,
      table.grade,
    ),
    index("classes_school_session_idx").on(
      table.schoolId,
      table.academicSessionId,
    ),
    check("classes_grade_range_check", sql`${table.grade} BETWEEN 1 AND 12`),
  ],
);

/**
 * Section (belongs to Class & AcademicSession; holds atomic roll counter).
 */
export const sections = pgTable(
  "sections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    academicSessionId: uuid("academic_session_id")
      .notNull()
      .references(() => academicSessions.id, { onDelete: "cascade" }),
    classId: uuid("class_id")
      .notNull()
      .references(() => classes.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    capacity: integer("capacity"),
    nextRollNumber: integer("next_roll_number").notNull().default(1),
    status: sectionStatusEnum("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("sections_class_name_unique").on(table.classId, table.name),
    index("sections_school_session_idx").on(
      table.schoolId,
      table.academicSessionId,
    ),
    check(
      "sections_next_roll_positive_check",
      sql`${table.nextRollNumber} >= 1`,
    ),
  ],
);
