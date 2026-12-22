import { Router } from "express";
import { requireActiveMember, requireAuth } from "../middleware/auth.js";
import { approveStudentJoinAndEnroll } from "../modules/profiles/student.service.js";
import {
  adminCreateTeacherAccount,
  getMyProfile,
  getOwnSchool,
  listJoinRequests,
  registerSchool,
  rejectJoinRequest,
  requestJoinSchool,
  searchSchools,
  updateOwnSchool,
} from "../modules/school/school.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import {
  adminCreateTeacherSchema,
  approveStudentJoinSchema,
  joinSchoolSchema,
  listJoinRequestsQuerySchema,
  registerSchoolSchema,
  rejectJoinRequestSchema,
  searchSchoolsQuerySchema,
  updateSchoolSettingsSchema,
  uuidParamSchema,
} from "../validators/index.js";

export function createSchoolRouter(): Router {
  const router = Router();

  // Platform-authenticated endpoints (no active school membership required yet)
  router.get(
    "/profile/me",
    requireAuth,
    asyncHandler(async (req, res) => {
      const profile = await getMyProfile(req.authUser!);
      res.status(200).json(profile);
    }),
  );

  router.post(
    "/schools",
    requireAuth,
    asyncHandler(async (req, res) => {
      const input = registerSchoolSchema.parse(req.body);
      const result = await registerSchool(req.authUser!, input);
      res.status(201).json(result);
    }),
  );

  router.get(
    "/schools/search",
    requireAuth,
    asyncHandler(async (req, res) => {
      const query = searchSchoolsQuerySchema.parse(req.query);
      const schoolsList = await searchSchools(query);
      res.status(200).json({ schools: schoolsList });
    }),
  );

  router.post(
    "/schools/:id/join",
    requireAuth,
    asyncHandler(async (req, res) => {
      const schoolId = uuidParamSchema.parse(req.params.id);
      const input = joinSchoolSchema.parse(req.body);
      const membership = await requestJoinSchool(req.authUser!, schoolId, input);
      res.status(201).json({ membership });
    }),
  );

  // Admin-scoped tenant endpoints
  router.get(
    "/admin/school",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const school = await getOwnSchool(req.member!);
      res.status(200).json({ school });
    }),
  );

  router.patch(
    "/admin/school",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const input = updateSchoolSettingsSchema.parse(req.body);
      const school = await updateOwnSchool(req.member!, input);
      res.status(200).json({ school });
    }),
  );

  router.get(
    "/admin/join-requests",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const query = listJoinRequestsQuerySchema.parse(req.query);
      const requests = await listJoinRequests(req.member!, query);
      res.status(200).json({ joinRequests: requests });
    }),
  );

  router.patch(
    "/admin/join-requests/:id/approve",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const memberId = uuidParamSchema.parse(req.params.id);
      const input = approveStudentJoinSchema.parse(req.body);
      const result = await approveStudentJoinAndEnroll(
        req.member!,
        memberId,
        input,
      );
      res.status(200).json(result);
    }),
  );

  router.patch(
    "/admin/join-requests/:id/reject",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const memberId = uuidParamSchema.parse(req.params.id);
      const { reason } = rejectJoinRequestSchema.parse(req.body);
      const membership = await rejectJoinRequest(req.member!, memberId, reason);
      res.status(200).json({ membership });
    }),
  );

  router.post(
    "/admin/teachers",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const input = adminCreateTeacherSchema.parse(req.body);
      const result = await adminCreateTeacherAccount(req.member!, input);
      res.status(201).json(result);
    }),
  );

  return router;
}
