import { z } from "zod";
import { MAX_ACADEMIC_SESSION_DAYS } from "../utils/constants.js";
import {
  countInclusiveDays,
  isValidDateOnly,
  isValidYearMonth,
} from "../utils/dates.js";

export const validDateParamSchema = z
  .string()
  .refine(isValidDateOnly, "Must be a valid calendar date in YYYY-MM-DD format");

export const setMasterCalendarDaySchema = z
  .object({
    dayType: z.enum(["WORKING_DAY", "HOLIDAY"]),
    reason: z.string().trim().max(300).optional(),
  })
  .refine(
    (data) =>
      data.dayType !== "HOLIDAY" || (data.reason && data.reason.length >= 2),
    {
      message: "A holiday reason (min 2 characters) is required when marking HOLIDAY",
      path: ["reason"],
    },
  );

export const setMasterCalendarRangeSchema = z
  .object({
    startDate: validDateParamSchema,
    endDate: validDateParamSchema,
    dayType: z.enum(["WORKING_DAY", "HOLIDAY"]),
    reason: z.string().trim().max(300).optional(),
  })
  .refine((data) => data.startDate <= data.endDate, {
    message: "startDate must be on or before endDate",
    path: ["endDate"],
  })
  .refine(
    (data) =>
      data.dayType !== "HOLIDAY" || (data.reason && data.reason.length >= 2),
    {
      message: "A holiday reason (min 2 characters) is required when marking HOLIDAY",
      path: ["reason"],
    },
  );

export const updateSessionDatesSchema = z
  .object({
    startDate: validDateParamSchema,
    endDate: validDateParamSchema,
    reason: z.string().trim().min(2).max(300),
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

export const setSectionHolidaySchema = z.object({
  reason: z.string().trim().min(2).max(300),
});

export const calendarMonthQuerySchema = z.object({
  month: z
    .string()
    .refine(isValidYearMonth, "month must be in YYYY-MM format")
    .optional(),
});

export type SetMasterCalendarDayInput = z.infer<typeof setMasterCalendarDaySchema>;
export type SetMasterCalendarRangeInput = z.infer<typeof setMasterCalendarRangeSchema>;
export type UpdateSessionDatesInput = z.infer<typeof updateSessionDatesSchema>;
export type SetSectionHolidayInput = z.infer<typeof setSectionHolidaySchema>;
export type CalendarMonthQuery = z.infer<typeof calendarMonthQuerySchema>;
