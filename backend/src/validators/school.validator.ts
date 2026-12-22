import { z } from "zod";
import { dateOnlyRegex, hhmmRegex } from "./common.validator.js";

export const registerSchoolSchema = z
  .object({
    name: z.string().trim().min(2).max(150),
    schoolCode: z
      .string()
      .trim()
      .min(3)
      .max(20)
      .regex(/^[A-Za-z0-9-]+$/, "schoolCode must be alphanumeric with optional dashes")
      .transform((val) => val.toUpperCase()),
    email: z.string().trim().email(),
    phone: z.string().trim().min(7).max(25),
    address: z.string().trim().min(3).max(300),
    city: z.string().trim().min(2).max(100),
    state: z.string().trim().min(2).max(100),
    board: z.string().trim().min(2).max(100),
    logoUrl: z.string().trim().url().optional(),
    timezone: z.string().trim().min(2).max(60).default("Asia/Kolkata"),
    schoolStartTime: z
      .string()
      .regex(hhmmRegex, "schoolStartTime must be HH:MM (24h)")
      .default("08:00"),
    schoolEndTime: z
      .string()
      .regex(hhmmRegex, "schoolEndTime must be HH:MM (24h)")
      .default("14:30"),
  })
  .refine((data) => data.schoolStartTime < data.schoolEndTime, {
    message: "schoolStartTime must be earlier than schoolEndTime",
    path: ["schoolEndTime"],
  });

export const updateSchoolSettingsSchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    phone: z.string().trim().min(7).max(25).optional(),
    address: z.string().trim().min(3).max(300).optional(),
    city: z.string().trim().min(2).max(100).optional(),
    state: z.string().trim().min(2).max(100).optional(),
    board: z.string().trim().min(2).max(100).optional(),
    logoUrl: z.string().trim().url().nullable().optional(),
    timezone: z.string().trim().min(2).max(60).optional(),
    schoolStartTime: z
      .string()
      .regex(hhmmRegex, "schoolStartTime must be HH:MM (24h)")
      .optional(),
    schoolEndTime: z
      .string()
      .regex(hhmmRegex, "schoolEndTime must be HH:MM (24h)")
      .optional(),
  })
  .refine(
    (data) =>
      !(data.schoolStartTime && data.schoolEndTime) ||
      data.schoolStartTime < data.schoolEndTime,
    {
      message: "schoolStartTime must be earlier than schoolEndTime",
      path: ["schoolEndTime"],
    },
  );

export const searchSchoolsQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  schoolCode: z
    .string()
    .trim()
    .max(20)
    .transform((v) => v.toUpperCase())
    .optional(),
  limit: z.coerce.number().int().min(1).max(20).default(10),
  offset: z.coerce.number().int().min(0).default(0),
});

export const joinSchoolSchema = z.object({
  role: z.enum(["STUDENT", "TEACHER", "ADMIN"]).optional().default("STUDENT"),
  admissionNumber: z.string().trim().min(1).max(50),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  dateOfBirth: z
    .string()
    .regex(dateOnlyRegex, "dateOfBirth must be YYYY-MM-DD")
    .optional(),
  grade: z.string().trim().min(1).max(20).optional(),
  sectionName: z.string().trim().min(1).max(30).optional(),
});

export const listJoinRequestsQuerySchema = z.object({
  status: z.enum(["PENDING", "ACTIVE", "REJECTED", "SUSPENDED"]).default("PENDING"),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const rejectJoinRequestSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

export const adminCreateTeacherSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z
    .string()
    .trim()
    .email()
    .transform((v) => v.toLowerCase()),
  password: z.string().min(8).max(128),
  employeeCode: z.string().trim().min(1).max(40).optional(),
  designation: z.string().trim().min(2).max(80).optional(),
  joiningDate: z
    .string()
    .regex(dateOnlyRegex, "joiningDate must be YYYY-MM-DD")
    .optional(),
  phone: z.string().trim().min(7).max(25).optional(),
  qualification: z.string().trim().min(2).max(120).optional(),
  specialization: z.string().trim().min(2).max(120).optional(),
});

export type RegisterSchoolInput = z.infer<typeof registerSchoolSchema>;
export type UpdateSchoolSettingsInput = z.infer<typeof updateSchoolSettingsSchema>;
export type SearchSchoolsQuery = z.infer<typeof searchSchoolsQuerySchema>;
export type JoinSchoolInput = z.infer<typeof joinSchoolSchema>;
export type ListJoinRequestsQuery = z.infer<typeof listJoinRequestsQuerySchema>;
export type CreateTeacherAccountInput = z.infer<typeof adminCreateTeacherSchema>;
