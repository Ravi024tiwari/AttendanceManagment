import { pgEnum } from "drizzle-orm/pg-core";

export const schoolStatusEnum = pgEnum("school_status", [
  "ACTIVE",
  "INACTIVE",
  "SUSPENDED",
]);

export const schoolMemberRoleEnum = pgEnum("school_member_role", [
  "ADMIN",
  "TEACHER",
  "STUDENT",
]);

export const schoolMemberStatusEnum = pgEnum("school_member_status", [
  "PENDING",
  "ACTIVE",
  "REJECTED",
  "SUSPENDED",
]);

export const academicSessionStatusEnum = pgEnum("academic_session_status", [
  "DRAFT",
  "ACTIVE",
  "COMPLETED",
  "ARCHIVED",
]);

export const sectionStatusEnum = pgEnum("section_status", [
  "ACTIVE",
  "INACTIVE",
]);

export const studentStatusEnum = pgEnum("student_status", [
  "ACTIVE",
  "TRANSFERRED_OUT",
  "GRADUATED",
  "INACTIVE",
]);

export const enrollmentStatusEnum = pgEnum("enrollment_status", [
  "ACTIVE",
  "COMPLETED",
  "TRANSFERRED",
  "DROPPED",
]);

export const teacherEmploymentStatusEnum = pgEnum(
  "teacher_employment_status",
  ["ACTIVE", "ON_LEAVE", "RESIGNED", "TERMINATED"],
);

export const teacherAssignmentTypeEnum = pgEnum("teacher_assignment_type", [
  "CLASS_TEACHER",
  "SUBSTITUTE",
]);

export const calendarDayTypeEnum = pgEnum("calendar_day_type", [
  "WORKING_DAY",
  "HOLIDAY",
]);

export const calendarDaySourceEnum = pgEnum("calendar_day_source", [
  "WEEKLY_SCHEDULE",
  "ADMIN_OVERRIDE",
]);

export const sectionOverrideStatusEnum = pgEnum("section_override_status", [
  "APPROVED",
  "CANCELLED",
]);

export const attendanceSessionStatusEnum = pgEnum(
  "attendance_session_status",
  ["DRAFT", "SUBMITTED", "LOCKED", "VOIDED"],
);

export const attendanceOutcomeEnum = pgEnum("attendance_outcome", [
  "PRESENT",
  "ABSENT",
]);

export const knowledgeCategoryEnum = pgEnum("knowledge_category", [
  "ATTENDANCE_POLICY",
  "SCHOOL_GUIDELINES",
  "ACADEMIC_CALENDAR",
  "OTHER",
]);

export const knowledgeVisibilityEnum = pgEnum("knowledge_visibility", [
  "STAFF_ONLY",
  "SCHOOL_MEMBERS",
]);

export const knowledgeDocumentStatusEnum = pgEnum(
  "knowledge_document_status",
  ["ACTIVE", "ARCHIVED"],
);

export const documentProcessingStatusEnum = pgEnum(
  "document_processing_status",
  ["UPLOADED", "PROCESSING", "INDEXED", "FAILED"],
);

export const storageProviderEnum = pgEnum("storage_provider", [
  "local",
  "neon-bucket",
]);

export const chatMessageRoleEnum = pgEnum("chat_message_role", [
  "USER",
  "ASSISTANT",
]);
