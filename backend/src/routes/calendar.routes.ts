import { Router } from "express";
import { requireActiveMember, requireAuth } from "../middleware/auth.js";
import {
  cancelSectionHoliday,
  getMasterCalendarSummary,
  getSectionEffectiveCalendar,
  setMasterCalendarDay,
  setMasterCalendarRange,
  setSectionHoliday,
  updateAcademicSessionDates,
} from "../modules/calendar/calendar.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import {
  calendarMonthQuerySchema,
  setMasterCalendarDaySchema,
  setMasterCalendarRangeSchema,
  setSectionHolidaySchema,
  updateSessionDatesSchema,
  uuidParamSchema,
  validDateParamSchema,
} from "../validators/index.js";

export function createCalendarRouter(): Router {
  const router = Router();

  // Master calendar summary (Admin, Teacher, Student)
  router.get(
    "/calendar/:sessionId/summary",
    requireAuth,
    requireActiveMember("ADMIN", "TEACHER", "STUDENT"),
    asyncHandler(async (req, res) => {
      const sessionId = uuidParamSchema.parse(req.params.sessionId);
      const { month } = calendarMonthQuerySchema.parse(req.query);
      const summary = await getMasterCalendarSummary(
        req.member!,
        sessionId,
        month,
      );
      res.status(200).json(summary);
    }),
  );

  // Admin: update a date range on master calendar (must be declared before :date route)
  router.put(
    "/calendar/:sessionId/days/range",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const sessionId = uuidParamSchema.parse(req.params.sessionId);
      const input = setMasterCalendarRangeSchema.parse(req.body);
      const result = await setMasterCalendarRange(req.member!, sessionId, input);
      res.status(200).json(result);
    }),
  );

  // Admin: set single date holiday or working day on master calendar
  router.put(
    "/calendar/:sessionId/days/:date",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const sessionId = uuidParamSchema.parse(req.params.sessionId);
      const date = validDateParamSchema.parse(req.params.date);
      const input = setMasterCalendarDaySchema.parse(req.body);
      const day = await setMasterCalendarDay(req.member!, sessionId, date, input);
      res.status(200).json({ day });
    }),
  );

  // Admin: safely extend or shorten session dates
  router.patch(
    "/academic-sessions/:id/dates",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const sessionId = uuidParamSchema.parse(req.params.id);
      const input = updateSessionDatesSchema.parse(req.body);
      const result = await updateAcademicSessionDates(
        req.member!,
        sessionId,
        input,
      );
      res.status(200).json(result);
    }),
  );

  // Effective section calendar (Admin, assigned Teacher, enrolled Student)
  router.get(
    "/sections/:sectionId/calendar",
    requireAuth,
    requireActiveMember("ADMIN", "TEACHER", "STUDENT"),
    asyncHandler(async (req, res) => {
      const sectionId = uuidParamSchema.parse(req.params.sectionId);
      const { month } = calendarMonthQuerySchema.parse(req.query);
      const calendar = await getSectionEffectiveCalendar(
        req.member!,
        sectionId,
        month,
      );
      res.status(200).json(calendar);
    }),
  );

  // Direct section-only holiday by assigned Teacher (canMarkHoliday=true) or Admin
  router.put(
    "/sections/:sectionId/calendar/:date",
    requireAuth,
    requireActiveMember("ADMIN", "TEACHER"),
    asyncHandler(async (req, res) => {
      const sectionId = uuidParamSchema.parse(req.params.sectionId);
      const date = validDateParamSchema.parse(req.params.date);
      const input = setSectionHolidaySchema.parse(req.body);
      const override = await setSectionHoliday(
        req.member!,
        sectionId,
        date,
        input,
      );
      res.status(200).json({ override });
    }),
  );

  // Cancel a section-only holiday (assigned Teacher or Admin)
  router.delete(
    "/sections/:sectionId/calendar/:date",
    requireAuth,
    requireActiveMember("ADMIN", "TEACHER"),
    asyncHandler(async (req, res) => {
      const sectionId = uuidParamSchema.parse(req.params.sectionId);
      const date = validDateParamSchema.parse(req.params.date);
      const override = await cancelSectionHoliday(req.member!, sectionId, date);
      res.status(200).json({ override });
    }),
  );

  return router;
}
