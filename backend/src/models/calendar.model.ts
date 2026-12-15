import {
  date,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { academicSessions, sections } from "./academic.model.js";
import {
  calendarDaySourceEnum,
  calendarDayTypeEnum,
  sectionOverrideStatusEnum,
} from "./enums.model.js";
import { schoolMembers, schools } from "./school.model.js";

/**
 * SchoolCalendarDay (one row per inclusive session date; master calendar).
 */
export const schoolCalendarDays = pgTable(
  "school_calendar_days",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    academicSessionId: uuid("academic_session_id")
      .notNull()
      .references(() => academicSessions.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    dayType: calendarDayTypeEnum("day_type").notNull(),
    source: calendarDaySourceEnum("source").notNull().default("WEEKLY_SCHEDULE"),
    reason: text("reason"),
    updatedBy: uuid("updated_by").references(() => schoolMembers.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("school_calendar_days_session_date_unique").on(
      table.academicSessionId,
      table.date,
    ),
    index("school_calendar_days_school_session_date_idx").on(
      table.schoolId,
      table.academicSessionId,
      table.date,
    ),
  ],
);

/**
 * SectionCalendarOverride (holiday-only override approved directly by assigned teacher).
 */
export const sectionCalendarOverrides = pgTable(
  "section_calendar_overrides",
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
    date: date("date", { mode: "string" }).notNull(),
    reason: text("reason").notNull(),
    markedBy: uuid("marked_by")
      .notNull()
      .references(() => schoolMembers.id, { onDelete: "restrict" }),
    approvedBy: uuid("approved_by").references(() => schoolMembers.id, {
      onDelete: "set null",
    }),
    status: sectionOverrideStatusEnum("status").notNull().default("APPROVED"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("section_calendar_overrides_section_date_unique").on(
      table.sectionId,
      table.date,
    ),
    index("section_calendar_overrides_school_session_idx").on(
      table.schoolId,
      table.academicSessionId,
      table.date,
    ),
  ],
);
