import type { WeeklyWorkingDaysConfig } from "../models/academic.model.js";

export const DEFAULT_SECTION_NAME = "DEFAULT";
export const MAX_ACADEMIC_SESSION_DAYS = 731;

export const DEFAULT_WORKING_DAYS: WeeklyWorkingDaysConfig = {
  sunday: false,
  monday: true,
  tuesday: true,
  wednesday: true,
  thursday: true,
  friday: true,
  saturday: true,
};
