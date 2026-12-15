import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  date,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth.model.js";
import {
  schoolMemberRoleEnum,
  schoolMemberStatusEnum,
  schoolStatusEnum,
} from "./enums.model.js";

/**
 * Model 01: School (root tenant).
 */
export const schools = pgTable(
  "schools",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    schoolCode: text("school_code").notNull(),
    email: text("email").notNull(),
    phone: text("phone").notNull(),
    address: text("address").notNull(),
    city: text("city").notNull(),
    state: text("state").notNull(),
    board: text("board").notNull(),
    logoUrl: text("logo_url"),
    timezone: text("timezone").notNull().default("Asia/Kolkata"),
    schoolStartTime: text("school_start_time").notNull().default("08:00"),
    schoolEndTime: text("school_end_time").notNull().default("14:30"),
    status: schoolStatusEnum("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("schools_school_code_unique").on(table.schoolCode),
    index("schools_name_idx").on(table.name),
  ],
);

/**
 * SchoolMember (single authority for school role and verification).
 */
export const schoolMembers = pgTable(
  "school_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: schoolMemberRoleEnum("role").notNull(),
    status: schoolMemberStatusEnum("status").notNull().default("PENDING"),
    // Student join-request details retained until Admin verification
    requestedAdmissionNumber: text("requested_admission_number"),
    requestedFirstName: text("requested_first_name"),
    requestedLastName: text("requested_last_name"),
    requestedDob: date("requested_dob", { mode: "string" }),
    requestedGrade: text("requested_grade"),
    requestedSectionName: text("requested_section_name"),
    verifiedBy: uuid("verified_by").references(
      (): AnyPgColumn => schoolMembers.id,
      { onDelete: "set null" },
    ),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    joinedAt: timestamp("joined_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("school_members_school_user_unique").on(
      table.schoolId,
      table.userId,
    ),
    // MVP invariant: a user can hold at most one ACTIVE or PENDING school membership at a time
    uniqueIndex("school_members_one_active_or_pending_per_user")
      .on(table.userId)
      .where(sql`${table.status} IN ('ACTIVE', 'PENDING')`),
    index("school_members_school_status_idx").on(table.schoolId, table.status),
    index("school_members_user_idx").on(table.userId),
  ],
);
