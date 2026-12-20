import { z } from "zod";
import {
  DEFAULT_WORKING_DAYS,
  MAX_ACADEMIC_SESSION_DAYS,
} from "../utils/constants.js";
import { countInclusiveDays, isValidDateOnly } from "../utils/dates.js";

const validDateStringSchema = z
  .string()
  .refine(isValidDateOnly, "Must be a valid calendar date in YYYY-MM-DD format");

export const workingDaysConfigSchema = z.object({
  sunday: z.boolean().default(false),
  monday: z.boolean().default(true),
  tuesday: z.boolean().default(true),
  wednesday: z.boolean().default(true),
  thursday: z.boolean().default(true),
  friday: z.boolean().default(true),
  saturday: z.boolean().default(true),
});

export const createAcademicSessionSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    startDate: validDateStringSchema,
    endDate: validDateStringSchema,
    workingDays: workingDaysConfigSchema.optional().default(DEFAULT_WORKING_DAYS),
    status: z.enum(["DRAFT", "ACTIVE"]).optional().default("DRAFT"),
  })
  .refine((data) => data.startDate <= data.endDate, {
    message: "startDate must be on or before endDate",
    path: ["endDate"],
  })
  .refine(
    (data) => {
      if (data.startDate > data.endDate) return true;
      return countInclusiveDays(data.startDate, data.endDate) <= MAX_ACADEMIC_SESSION_DAYS;
    },
    {
      message: `Academic session cannot exceed ${MAX_ACADEMIC_SESSION_DAYS} days`,
      path: ["endDate"],
    },
  );

export const updateAcademicSessionSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    status: z.enum(["DRAFT", "ACTIVE", "COMPLETED", "ARCHIVED"]).optional(),
  })
  .refine((data) => data.name !== undefined || data.status !== undefined, {
    message: "At least one field (name or status) must be provided",
  });

export const copyStructureSchema = z.object({
  sourceSessionId: z.string().uuid("sourceSessionId must be a valid UUID"),
});

export const createClassSchema = z.object({
  academicSessionId: z.string().uuid("academicSessionId must be a valid UUID"),
  grade: z.coerce.number().int().min(1).max(12),
  name: z.string().trim().min(1).max(80).optional(),
  sectionNames: z
    .array(z.string().trim().min(1).max(40))
    .max(26)
    .optional(),
});

export const createSectionSchema = z.object({
  classId: z.string().uuid("classId must be a valid UUID"),
  name: z.string().trim().min(1).max(40),
  capacity: z.coerce.number().int().min(1).max(500).optional(),
});

export const updateSectionSchema = z
  .object({
    name: z.string().trim().min(1).max(40).optional(),
    capacity: z.coerce.number().int().min(1).max(500).nullable().optional(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.capacity !== undefined ||
      data.status !== undefined,
    {
      message: "At least one field (name, capacity, or status) must be provided",
    },
  );

export type CreateAcademicSessionInput = z.infer<typeof createAcademicSessionSchema>;
export type UpdateAcademicSessionInput = z.infer<typeof updateAcademicSessionSchema>;
export type CreateClassInput = z.infer<typeof createClassSchema>;
export type CreateSectionInput = z.infer<typeof createSectionSchema>;
export type UpdateSectionInput = z.infer<typeof updateSectionSchema>;
