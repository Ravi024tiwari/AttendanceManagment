import { Router } from "express";
import { createAcademicRouter } from "./academic.routes.js";
import { createSchoolRouter } from "./school.routes.js";

/**
 * Combines all REST API routers under /api.
 */
export function createApiRouter(): Router {
  const router = Router();
  router.use(createSchoolRouter());
  router.use(createAcademicRouter());
  return router;
}
