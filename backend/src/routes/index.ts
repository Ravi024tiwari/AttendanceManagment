import { Router } from "express";
import { createAcademicRouter } from "./academic.routes.js";
import { createAttendanceRouter } from "./attendance.routes.js";
import { createCalendarRouter } from "./calendar.routes.js";
import { createProfilesRouter } from "./profiles.routes.js";
import { createSchoolRouter } from "./school.routes.js";

/**
 * Combines all REST API routers under /api.
 */
export function createApiRouter(): Router {
  const router = Router();
  router.use(createSchoolRouter());
  router.use(createAcademicRouter());
  router.use(createCalendarRouter());
  router.use(createProfilesRouter());
  router.use(createAttendanceRouter());
  return router;
}
