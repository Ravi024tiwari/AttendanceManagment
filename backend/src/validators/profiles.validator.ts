import { z } from "zod";
import { isValidDateOnly } from "../utils/dates.js";

const validDateSchema = z
  .string()
  .refine(isValidDateOnly, "Must be a valid calendar date in YYYY-MM-DD format");

export const createTeacherProfileSchema = z.object({
  employeeCode: z.string().trim().min(1).max(40),
  designation: z.string().trim().min(2).max(80),
  joiningDate: validDateSchema,
  phone: z.string().trim().min(7).max(25).optional(),
  qualification: z.string().trim().min(2).max(120).optional(),
  specialization: z.string().trim().min(2).max(120).optional(),
});

export const updateTeacherByAdminSchema = z
  .object({
    employeeCode: z.string().trim().min(1).max(40).optional(),
    designation: z.string().trim().min(2).max(80).optional(),
    phone: z.string().trim().min(7).max(25).nullable().optional(),
    qualification: z.string().trim().min(2).max(120).nullable().optional(),
    specialization: z.string().trim().min(2).max(120).nullable().optional(),
    employmentStatus: z
      .enum(["ACTIVE", "ON_LEAVE", "RESIGNED", "TERMINATED"])
      .optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

export const updateMyTeacherProfileSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().min(7).max(25).nullable().optional(),
    qualification: z.string().trim().min(2).max(120).nullable().optional(),
    specialization: z.string().trim().min(2).max(120).nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one profile field must be provided",
  });

export const createTeacherAssignmentSchema = z
  .object({
    academicSessionId: z.string().uuid(),
    teacherId: z.string().uuid(),
    sectionId: z.string().uuid(),
    assignmentType: z
      .enum(["CLASS_TEACHER", "SUBSTITUTE"])
      .default("CLASS_TEACHER"),
    startDate: validDateSchema,
    endDate: validDateSchema.optional(),
    canMarkAttendance: z.boolean().default(true),
    canMarkHoliday: z.boolean().default(false),
  })
  .refine((data) => !data.endDate || data.startDate <= data.endDate, {
    message: "startDate must be on or before endDate",
    path: ["endDate"],
  });

export const updateTeacherAssignmentSchema = z
  .object({
    endDate: validDateSchema.nullable().optional(),
    canMarkAttendance: z.boolean().optional(),
    canMarkHoliday: z.boolean().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one assignment field must be provided",
  });

export const approveStudentJoinSchema = z.object({
  sectionId: z.string().uuid("sectionId must be a valid UUID"),
  startDate: validDateSchema.optional(),
  admissionDate: validDateSchema.optional(),
  admissionNumber: z.string().trim().min(1).max(50).optional(),
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().min(1).max(80).optional(),
  dateOfBirth: validDateSchema.optional(),
});

export const adminCreateStudentSchema = z.object({
  email: z
    .string()
    .trim()
    .email()
    .transform((v) => v.toLowerCase()),
  password: z.string().min(8).max(128),
  admissionNumber: z.string().trim().min(1).max(50),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  dateOfBirth: validDateSchema.optional(),
  admissionDate: validDateSchema,
  sectionId: z.string().uuid("sectionId must be a valid UUID"),
  startDate: validDateSchema.optional(),
});

export const promoteEnrollmentsSchema = z.object({
  targetSessionId: z.string().uuid(),
  targetSectionId: z.string().uuid(),
  startDate: validDateSchema,
  closeDate: validDateSchema.optional(),
  enrollmentIds: z.array(z.string().uuid()).min(1).max(100),
});

export const transferSectionSchema = z.object({
  targetSectionId: z.string().uuid(),
  effectiveDate: validDateSchema,
});

export const leaveSchoolSchema = z.object({
  status: z.enum(["TRANSFERRED_OUT", "GRADUATED"]),
  effectiveDate: validDateSchema,
  reason: z.string().trim().min(2).max(500),
});

export const listEnrollmentsQuerySchema = z.object({
  sectionId: z.string().uuid().optional(),
  academicSessionId: z.string().uuid().optional(),
  status: z
    .enum(["ACTIVE", "COMPLETED", "TRANSFERRED", "DROPPED"])
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type CreateTeacherProfileInput = z.infer<typeof createTeacherProfileSchema>;
export type UpdateTeacherByAdminInput = z.infer<typeof updateTeacherByAdminSchema>;
export type UpdateMyTeacherProfileInput = z.infer<
  typeof updateMyTeacherProfileSchema
>;
export type CreateTeacherAssignmentInput = z.infer<
  typeof createTeacherAssignmentSchema
>;
export type UpdateTeacherAssignmentInput = z.infer<
  typeof updateTeacherAssignmentSchema
>;
export type ApproveStudentJoinInput = z.infer<typeof approveStudentJoinSchema>;
export type AdminCreateStudentInput = z.infer<typeof adminCreateStudentSchema>;
export type PromoteEnrollmentsInput = z.infer<typeof promoteEnrollmentsSchema>;
export type TransferSectionInput = z.infer<typeof transferSectionSchema>;
export type LeaveSchoolInput = z.infer<typeof leaveSchoolSchema>;
export type ListEnrollmentsQuery = z.infer<typeof listEnrollmentsQuerySchema>;
