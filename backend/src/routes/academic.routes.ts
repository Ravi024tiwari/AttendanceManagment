import { Router } from "express";
import { requireActiveMember, requireAuth } from "../middleware/auth.js";
import {
  copySessionStructure,
  createAcademicSession,
  createClass,
  createSection,
  listAcademicSessions,
  listClassesBySession,
  listSectionsByClass,
  updateAcademicSession,
  updateSection,
} from "../modules/academic/academic.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import {
  copyStructureSchema,
  createAcademicSessionSchema,
  createClassSchema,
  createSectionSchema,
  updateAcademicSessionSchema,
  updateSectionSchema,
  uuidParamSchema,
} from "../validators/index.js";

export function createAcademicRouter(): Router {
  const router = Router();

  // Academic Sessions
  router.post(
    "/academic-sessions",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const input = createAcademicSessionSchema.parse(req.body);
      const result = await createAcademicSession(req.member!, input);
      res.status(201).json(result);
    }),
  );

  router.get(
    "/academic-sessions",
    requireAuth,
    requireActiveMember("ADMIN", "TEACHER", "STUDENT"),
    asyncHandler(async (req, res) => {
      const sessions = await listAcademicSessions(req.member!);
      res.status(200).json({ academicSessions: sessions });
    }),
  );

  router.patch(
    "/academic-sessions/:id",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const sessionId = uuidParamSchema.parse(req.params.id);
      const input = updateAcademicSessionSchema.parse(req.body);
      const session = await updateAcademicSession(req.member!, sessionId, input);
      res.status(200).json({ session });
    }),
  );

  router.post(
    "/academic-sessions/:id/copy-structure",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const targetSessionId = uuidParamSchema.parse(req.params.id);
      const { sourceSessionId } = copyStructureSchema.parse(req.body);
      const result = await copySessionStructure(
        req.member!,
        targetSessionId,
        sourceSessionId,
      );
      res.status(201).json(result);
    }),
  );

  // Classes (Grades 1-12)
  router.post(
    "/classes",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const input = createClassSchema.parse(req.body);
      const result = await createClass(req.member!, input);
      res.status(201).json(result);
    }),
  );

  router.get(
    "/academic-sessions/:sessionId/classes",
    requireAuth,
    requireActiveMember("ADMIN", "TEACHER", "STUDENT"),
    asyncHandler(async (req, res) => {
      const sessionId = uuidParamSchema.parse(req.params.sessionId);
      const classList = await listClassesBySession(req.member!, sessionId);
      res.status(200).json({ classes: classList });
    }),
  );

  // Sections
  router.post(
    "/sections",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const input = createSectionSchema.parse(req.body);
      const section = await createSection(req.member!, input);
      res.status(201).json({ section });
    }),
  );

  router.get(
    "/classes/:classId/sections",
    requireAuth,
    requireActiveMember("ADMIN", "TEACHER", "STUDENT"),
    asyncHandler(async (req, res) => {
      const classId = uuidParamSchema.parse(req.params.classId);
      const sectionList = await listSectionsByClass(req.member!, classId);
      res.status(200).json({ sections: sectionList });
    }),
  );

  router.patch(
    "/sections/:id",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const sectionId = uuidParamSchema.parse(req.params.id);
      const input = updateSectionSchema.parse(req.body);
      const section = await updateSection(req.member!, sectionId, input);
      res.status(200).json({ section });
    }),
  );

  return router;
}
