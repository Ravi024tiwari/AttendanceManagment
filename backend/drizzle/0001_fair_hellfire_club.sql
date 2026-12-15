CREATE TYPE "public"."academic_session_status" AS ENUM('DRAFT', 'ACTIVE', 'COMPLETED', 'ARCHIVED');--> statement-breakpoint
CREATE TYPE "public"."attendance_outcome" AS ENUM('PRESENT', 'ABSENT');--> statement-breakpoint
CREATE TYPE "public"."attendance_session_status" AS ENUM('DRAFT', 'SUBMITTED', 'LOCKED', 'VOIDED');--> statement-breakpoint
CREATE TYPE "public"."calendar_day_source" AS ENUM('WEEKLY_SCHEDULE', 'ADMIN_OVERRIDE');--> statement-breakpoint
CREATE TYPE "public"."calendar_day_type" AS ENUM('WORKING_DAY', 'HOLIDAY');--> statement-breakpoint
CREATE TYPE "public"."chat_message_role" AS ENUM('USER', 'ASSISTANT');--> statement-breakpoint
CREATE TYPE "public"."document_processing_status" AS ENUM('UPLOADED', 'PROCESSING', 'INDEXED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."enrollment_status" AS ENUM('ACTIVE', 'COMPLETED', 'TRANSFERRED', 'DROPPED');--> statement-breakpoint
CREATE TYPE "public"."knowledge_category" AS ENUM('ATTENDANCE_POLICY', 'SCHOOL_GUIDELINES', 'ACADEMIC_CALENDAR', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."knowledge_document_status" AS ENUM('ACTIVE', 'ARCHIVED');--> statement-breakpoint
CREATE TYPE "public"."knowledge_visibility" AS ENUM('STAFF_ONLY', 'SCHOOL_MEMBERS');--> statement-breakpoint
CREATE TYPE "public"."section_override_status" AS ENUM('APPROVED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."section_status" AS ENUM('ACTIVE', 'INACTIVE');--> statement-breakpoint
CREATE TYPE "public"."storage_provider" AS ENUM('local', 'neon-bucket');--> statement-breakpoint
CREATE TYPE "public"."student_status" AS ENUM('ACTIVE', 'TRANSFERRED_OUT', 'GRADUATED', 'INACTIVE');--> statement-breakpoint
CREATE TYPE "public"."teacher_assignment_type" AS ENUM('CLASS_TEACHER', 'SUBSTITUTE');--> statement-breakpoint
CREATE TYPE "public"."teacher_employment_status" AS ENUM('ACTIVE', 'ON_LEAVE', 'RESIGNED', 'TERMINATED');--> statement-breakpoint
CREATE TABLE "academic_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"name" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"working_days" jsonb DEFAULT '{"sunday":false,"monday":true,"tuesday":true,"wednesday":true,"thursday":true,"friday":true,"saturday":true}'::jsonb NOT NULL,
	"status" "academic_session_status" DEFAULT 'DRAFT' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "academic_sessions_date_order_check" CHECK ("academic_sessions"."start_date" <= "academic_sessions"."end_date")
);
--> statement-breakpoint
CREATE TABLE "classes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"name" text NOT NULL,
	"grade" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "classes_grade_range_check" CHECK ("classes"."grade" BETWEEN 1 AND 12)
);
--> statement-breakpoint
CREATE TABLE "sections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"class_id" uuid NOT NULL,
	"name" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"capacity" integer,
	"next_roll_number" integer DEFAULT 1 NOT NULL,
	"status" "section_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sections_next_roll_positive_check" CHECK ("sections"."next_roll_number" >= 1)
);
--> statement-breakpoint
CREATE TABLE "enrollments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"roll_number" integer NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"status" "enrollment_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enrollments_date_order_check" CHECK ("enrollments"."end_date" IS NULL OR "enrollments"."start_date" <= "enrollments"."end_date")
);
--> statement-breakpoint
CREATE TABLE "students" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"school_member_id" uuid,
	"admission_number" text NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"date_of_birth" date,
	"admission_date" date NOT NULL,
	"status" "student_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "teacher_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"teacher_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"assignment_type" "teacher_assignment_type" DEFAULT 'CLASS_TEACHER' NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"can_mark_attendance" boolean DEFAULT true NOT NULL,
	"can_mark_holiday" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "teacher_assignments_date_order_check" CHECK ("teacher_assignments"."end_date" IS NULL OR "teacher_assignments"."start_date" <= "teacher_assignments"."end_date")
);
--> statement-breakpoint
CREATE TABLE "teachers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"school_member_id" uuid NOT NULL,
	"employee_code" text NOT NULL,
	"phone" text,
	"qualification" text,
	"specialization" text,
	"designation" text NOT NULL,
	"joining_date" date NOT NULL,
	"employment_status" "teacher_employment_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "school_calendar_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"date" date NOT NULL,
	"day_type" "calendar_day_type" NOT NULL,
	"source" "calendar_day_source" DEFAULT 'WEEKLY_SCHEDULE' NOT NULL,
	"reason" text,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "section_calendar_overrides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"date" date NOT NULL,
	"reason" text NOT NULL,
	"marked_by" uuid NOT NULL,
	"approved_by" uuid,
	"status" "section_override_status" DEFAULT 'APPROVED' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attendance_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"minimum_attendance_percentage" numeric(5, 2) NOT NULL,
	"warning_threshold" numeric(5, 2),
	"version" integer DEFAULT 1 NOT NULL,
	"effective_from" date NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_policies_percentage_range_check" CHECK ("attendance_policies"."minimum_attendance_percentage" >= 0 AND "attendance_policies"."minimum_attendance_percentage" <= 100)
);
--> statement-breakpoint
CREATE TABLE "attendance_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attendance_session_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"status" "attendance_outcome" NOT NULL,
	"remarks" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attendance_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"academic_session_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"attendance_date" date NOT NULL,
	"marked_by" uuid NOT NULL,
	"status" "attendance_session_status" DEFAULT 'SUBMITTED' NOT NULL,
	"submitted_at" timestamp with time zone,
	"locked_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_sessions_version_positive_check" CHECK ("attendance_sessions"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "document_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"document_version_id" uuid NOT NULL,
	"chunk_index" integer NOT NULL,
	"content" text NOT NULL,
	"embedding" vector(768) NOT NULL,
	"embedding_model" text NOT NULL,
	"page_number" integer,
	"section_heading" text,
	"token_count" integer,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"file_name" text NOT NULL,
	"storage_provider" "storage_provider" DEFAULT 'local' NOT NULL,
	"storage_key" text NOT NULL,
	"mime_type" text NOT NULL,
	"file_size" integer NOT NULL,
	"checksum" text NOT NULL,
	"processing_status" "document_processing_status" DEFAULT 'UPLOADED' NOT NULL,
	"error_message" text,
	"effective_from" date,
	"is_published" boolean DEFAULT false NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"academic_session_id" uuid,
	"title" text NOT NULL,
	"category" "knowledge_category" DEFAULT 'ATTENDANCE_POLICY' NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"visibility" "knowledge_visibility" DEFAULT 'SCHOOL_MEMBERS' NOT NULL,
	"status" "knowledge_document_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"student_id" uuid,
	"academic_session_id" uuid NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "message_citations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"document_chunk_id" uuid NOT NULL,
	"citation_order" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"role" "chat_message_role" NOT NULL,
	"content" text NOT NULL,
	"tool_results" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "academic_sessions" ADD CONSTRAINT "academic_sessions_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_academic_session_id_academic_sessions_id_fk" FOREIGN KEY ("academic_session_id") REFERENCES "public"."academic_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sections" ADD CONSTRAINT "sections_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sections" ADD CONSTRAINT "sections_academic_session_id_academic_sessions_id_fk" FOREIGN KEY ("academic_session_id") REFERENCES "public"."academic_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sections" ADD CONSTRAINT "sections_class_id_classes_id_fk" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_student_id_students_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."students"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_academic_session_id_academic_sessions_id_fk" FOREIGN KEY ("academic_session_id") REFERENCES "public"."academic_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_section_id_sections_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."sections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_school_member_id_school_members_id_fk" FOREIGN KEY ("school_member_id") REFERENCES "public"."school_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_academic_session_id_academic_sessions_id_fk" FOREIGN KEY ("academic_session_id") REFERENCES "public"."academic_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_teacher_id_teachers_id_fk" FOREIGN KEY ("teacher_id") REFERENCES "public"."teachers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_section_id_sections_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."sections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teachers" ADD CONSTRAINT "teachers_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teachers" ADD CONSTRAINT "teachers_school_member_id_school_members_id_fk" FOREIGN KEY ("school_member_id") REFERENCES "public"."school_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_calendar_days" ADD CONSTRAINT "school_calendar_days_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_calendar_days" ADD CONSTRAINT "school_calendar_days_academic_session_id_academic_sessions_id_fk" FOREIGN KEY ("academic_session_id") REFERENCES "public"."academic_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_calendar_days" ADD CONSTRAINT "school_calendar_days_updated_by_school_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."school_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_calendar_overrides" ADD CONSTRAINT "section_calendar_overrides_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_calendar_overrides" ADD CONSTRAINT "section_calendar_overrides_academic_session_id_academic_sessions_id_fk" FOREIGN KEY ("academic_session_id") REFERENCES "public"."academic_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_calendar_overrides" ADD CONSTRAINT "section_calendar_overrides_section_id_sections_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."sections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_calendar_overrides" ADD CONSTRAINT "section_calendar_overrides_marked_by_school_members_id_fk" FOREIGN KEY ("marked_by") REFERENCES "public"."school_members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_calendar_overrides" ADD CONSTRAINT "section_calendar_overrides_approved_by_school_members_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."school_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_policies" ADD CONSTRAINT "attendance_policies_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_policies" ADD CONSTRAINT "attendance_policies_academic_session_id_academic_sessions_id_fk" FOREIGN KEY ("academic_session_id") REFERENCES "public"."academic_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_policies" ADD CONSTRAINT "attendance_policies_created_by_school_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."school_members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_attendance_session_id_attendance_sessions_id_fk" FOREIGN KEY ("attendance_session_id") REFERENCES "public"."attendance_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_enrollment_id_enrollments_id_fk" FOREIGN KEY ("enrollment_id") REFERENCES "public"."enrollments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_academic_session_id_academic_sessions_id_fk" FOREIGN KEY ("academic_session_id") REFERENCES "public"."academic_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_section_id_sections_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."sections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_marked_by_school_members_id_fk" FOREIGN KEY ("marked_by") REFERENCES "public"."school_members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_document_version_id_document_versions_id_fk" FOREIGN KEY ("document_version_id") REFERENCES "public"."document_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_knowledge_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."knowledge_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_uploaded_by_school_members_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."school_members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_academic_session_id_academic_sessions_id_fk" FOREIGN KEY ("academic_session_id") REFERENCES "public"."academic_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_uploaded_by_school_members_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."school_members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_student_id_students_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."students"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_academic_session_id_academic_sessions_id_fk" FOREIGN KEY ("academic_session_id") REFERENCES "public"."academic_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_citations" ADD CONSTRAINT "message_citations_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_citations" ADD CONSTRAINT "message_citations_document_chunk_id_document_chunks_id_fk" FOREIGN KEY ("document_chunk_id") REFERENCES "public"."document_chunks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "academic_sessions_school_name_unique" ON "academic_sessions" USING btree ("school_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "academic_sessions_one_active_per_school" ON "academic_sessions" USING btree ("school_id") WHERE "academic_sessions"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "academic_sessions_school_status_idx" ON "academic_sessions" USING btree ("school_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "classes_session_grade_unique" ON "classes" USING btree ("academic_session_id","grade");--> statement-breakpoint
CREATE INDEX "classes_school_session_idx" ON "classes" USING btree ("school_id","academic_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sections_class_name_unique" ON "sections" USING btree ("class_id","name");--> statement-breakpoint
CREATE INDEX "sections_school_session_idx" ON "sections" USING btree ("school_id","academic_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "enrollments_section_roll_unique" ON "enrollments" USING btree ("section_id","roll_number");--> statement-breakpoint
CREATE UNIQUE INDEX "enrollments_one_active_per_student" ON "enrollments" USING btree ("student_id") WHERE "enrollments"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "enrollments_section_status_idx" ON "enrollments" USING btree ("section_id","status");--> statement-breakpoint
CREATE INDEX "enrollments_student_session_idx" ON "enrollments" USING btree ("student_id","academic_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "students_school_admission_unique" ON "students" USING btree ("school_id","admission_number");--> statement-breakpoint
CREATE UNIQUE INDEX "students_school_member_unique" ON "students" USING btree ("school_member_id") WHERE "students"."school_member_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "students_school_status_idx" ON "students" USING btree ("school_id","status");--> statement-breakpoint
CREATE INDEX "teacher_assignments_teacher_section_idx" ON "teacher_assignments" USING btree ("teacher_id","section_id","is_active");--> statement-breakpoint
CREATE INDEX "teacher_assignments_section_session_idx" ON "teacher_assignments" USING btree ("school_id","academic_session_id","section_id");--> statement-breakpoint
CREATE UNIQUE INDEX "teachers_school_employee_code_unique" ON "teachers" USING btree ("school_id","employee_code");--> statement-breakpoint
CREATE UNIQUE INDEX "teachers_school_member_unique" ON "teachers" USING btree ("school_member_id");--> statement-breakpoint
CREATE INDEX "teachers_school_status_idx" ON "teachers" USING btree ("school_id","employment_status");--> statement-breakpoint
CREATE UNIQUE INDEX "school_calendar_days_session_date_unique" ON "school_calendar_days" USING btree ("academic_session_id","date");--> statement-breakpoint
CREATE INDEX "school_calendar_days_school_session_date_idx" ON "school_calendar_days" USING btree ("school_id","academic_session_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "section_calendar_overrides_section_date_unique" ON "section_calendar_overrides" USING btree ("section_id","date");--> statement-breakpoint
CREATE INDEX "section_calendar_overrides_school_session_idx" ON "section_calendar_overrides" USING btree ("school_id","academic_session_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_policies_session_version_unique" ON "attendance_policies" USING btree ("academic_session_id","version");--> statement-breakpoint
CREATE INDEX "attendance_policies_school_session_active_idx" ON "attendance_policies" USING btree ("school_id","academic_session_id","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_records_session_enrollment_unique" ON "attendance_records" USING btree ("attendance_session_id","enrollment_id");--> statement-breakpoint
CREATE INDEX "attendance_records_enrollment_idx" ON "attendance_records" USING btree ("enrollment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_sessions_section_date_unique" ON "attendance_sessions" USING btree ("section_id","attendance_date");--> statement-breakpoint
CREATE INDEX "attendance_sessions_school_session_date_idx" ON "attendance_sessions" USING btree ("school_id","academic_session_id","attendance_date");--> statement-breakpoint
CREATE UNIQUE INDEX "document_chunks_version_index_unique" ON "document_chunks" USING btree ("document_version_id","chunk_index");--> statement-breakpoint
CREATE INDEX "document_chunks_school_version_idx" ON "document_chunks" USING btree ("school_id","document_version_id");--> statement-breakpoint
CREATE INDEX "document_chunks_embedding_hnsw_idx" ON "document_chunks" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "document_versions_doc_version_unique" ON "document_versions" USING btree ("document_id","version_number");--> statement-breakpoint
CREATE INDEX "document_versions_status_idx" ON "document_versions" USING btree ("processing_status");--> statement-breakpoint
CREATE INDEX "knowledge_documents_school_status_idx" ON "knowledge_documents" USING btree ("school_id","status");--> statement-breakpoint
CREATE INDEX "conversations_school_user_idx" ON "conversations" USING btree ("school_id","user_id");--> statement-breakpoint
CREATE INDEX "message_citations_message_idx" ON "message_citations" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "messages_conversation_created_idx" ON "messages" USING btree ("conversation_id","created_at");