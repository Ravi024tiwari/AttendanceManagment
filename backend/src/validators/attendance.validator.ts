import { z } from "zod";
import { validDateParamSchema } from "./calendar.validator.js";

export const attendanceDateQuerySchema = z.object({
  date: validDateParamSchema,
});

export const attendanceRecordItemSchema = z.object({
  enrollmentId: z.string().uuid("enrollmentId must be a valid UUID"),
  status: z.enum(["PRESENT", "ABSENT"]),
  remarks: z.string().trim().max(300).optional(),
});

export const submitAttendanceSchema = z.object({
  sectionId: z.string().uuid("sectionId must be a valid UUID"),
  attendanceDate: validDateParamSchema,
  mode: z.enum(["DRAFT", "SUBMITTED"]).default("SUBMITTED"),
  expectedVersion: z.coerce.number().int().min(1).optional(),
  records: z.array(attendanceRecordItemSchema).min(1).max(500),
});

export const correctAttendanceRecordSchema = z.object({
  status: z.enum(["PRESENT", "ABSENT"]),
  remarks: z.string().trim().max(300).nullable().optional(),
  reason: z.string().trim().min(3).max(500),
});

export const voidAttendanceSessionSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

export const lockAttendanceSessionSchema = z.object({
  reason: z.string().trim().min(3).max(500).optional(),
});

export const pendingAttendanceQuerySchema = z.object({
  academicSessionId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
});

export type SubmitAttendanceInput = z.infer<typeof submitAttendanceSchema>;
export type CorrectAttendanceRecordInput = z.infer<
  typeof correctAttendanceRecordSchema
>;
export type PendingAttendanceQuery = z.infer<typeof pendingAttendanceQuerySchema>;
