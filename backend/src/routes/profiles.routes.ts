import { Router } from "express";
import { requireActiveMember, requireAuth } from "../middleware/auth.js";
import {
  adminCreateStudentWithAccount,
  getMyStudentOverview,
  leaveSchool,
  listEnrollments,
  promoteEnrollments,
  transferSectionMidSession,
} from "../modules/profiles/student.service.js";
import {
  createTeacherAssignment,
  createTeacherProfile,
  getMyTeacherProfile,
  listMyTeacherAssignments,
  listSchoolTeacherAssignments,
  listSchoolTeachers,
  updateMyTeacherProfile,
  updateTeacherAssignment,
  updateTeacherByAdmin,
} from "../modules/profiles/teacher.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import {
  adminCreateStudentSchema,
  createTeacherAssignmentSchema,
  createTeacherProfileSchema,
  leaveSchoolSchema,
  listEnrollmentsQuerySchema,
  promoteEnrollmentsSchema,
  transferSectionSchema,
  updateMyTeacherProfileSchema,
  updateTeacherAssignmentSchema,
  updateTeacherByAdminSchema,
  uuidParamSchema,
} from "../validators/index.js";

export function createProfilesRouter(): Router {
  const router = Router();

  // --- Teacher Admin Endpoints ---
  router.get(
    "/admin/teachers",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const teachersList = await listSchoolTeachers(req.member!);
      res.status(200).json({ teachers: teachersList });
    }),
  );

  router.post(
    "/admin/teachers/:memberId/profile",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const memberId = uuidParamSchema.parse(req.params.memberId);
      const input = createTeacherProfileSchema.parse(req.body);
      const teacher = await createTeacherProfile(req.member!, memberId, input);
      res.status(201).json({ teacher });
    }),
  );

  router.patch(
    "/admin/teachers/:teacherId",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const teacherId = uuidParamSchema.parse(req.params.teacherId);
      const input = updateTeacherByAdminSchema.parse(req.body);
      const teacher = await updateTeacherByAdmin(req.member!, teacherId, input);
      res.status(200).json({ teacher });
    }),
  );

  // --- Teacher Self-Service Endpoints ---
  router.get(
    "/teachers/me/profile",
    requireAuth,
    requireActiveMember("TEACHER"),
    asyncHandler(async (req, res) => {
      const profile = await getMyTeacherProfile(req.member!);
      res.status(200).json(profile);
    }),
  );

  router.patch(
    "/teachers/me/profile",
    requireAuth,
    requireActiveMember("TEACHER"),
    asyncHandler(async (req, res) => {
      const input = updateMyTeacherProfileSchema.parse(req.body);
      const teacher = await updateMyTeacherProfile(req.member!, input);
      res.status(200).json({ teacher });
    }),
  );

  router.get(
    "/teachers/me/assignments",
    requireAuth,
    requireActiveMember("TEACHER"),
    asyncHandler(async (req, res) => {
      const assignments = await listMyTeacherAssignments(req.member!);
      res.status(200).json({ assignments });
    }),
  );

  // --- Teacher Assignments (Admin) ---
  router.get(
    "/teacher-assignments",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const assignments = await listSchoolTeacherAssignments(req.member!);
      res.status(200).json({ assignments });
    }),
  );

  router.post(
    "/teacher-assignments",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const input = createTeacherAssignmentSchema.parse(req.body);
      const assignment = await createTeacherAssignment(req.member!, input);
      res.status(201).json({ assignment });
    }),
  );

  router.patch(
    "/teacher-assignments/:id",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const assignmentId = uuidParamSchema.parse(req.params.id);
      const input = updateTeacherAssignmentSchema.parse(req.body);
      const assignment = await updateTeacherAssignment(
        req.member!,
        assignmentId,
        input,
      );
      res.status(200).json({ assignment });
    }),
  );

  // --- Students & Enrollments ---
  router.post(
    "/students",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const input = adminCreateStudentSchema.parse(req.body);
      const result = await adminCreateStudentWithAccount(req.member!, input);
      res.status(201).json(result);
    }),
  );

  router.get(
    "/students/me",
    requireAuth,
    requireActiveMember("STUDENT"),
    asyncHandler(async (req, res) => {
      const overview = await getMyStudentOverview(req.member!);
      res.status(200).json(overview);
    }),
  );

  router.post(
    "/students/:id/leave",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const studentId = uuidParamSchema.parse(req.params.id);
      const input = leaveSchoolSchema.parse(req.body);
      const result = await leaveSchool(req.member!, studentId, input);
      res.status(200).json(result);
    }),
  );

  router.get(
    "/enrollments",
    requireAuth,
    requireActiveMember("ADMIN", "TEACHER"),
    asyncHandler(async (req, res) => {
      const query = listEnrollmentsQuerySchema.parse(req.query);
      const rows = await listEnrollments(req.member!, query);
      res.status(200).json({ enrollments: rows });
    }),
  );

  router.post(
    "/enrollments/promote",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const input = promoteEnrollmentsSchema.parse(req.body);
      const result = await promoteEnrollments(req.member!, input);
      res.status(201).json(result);
    }),
  );

  router.post(
    "/enrollments/:id/transfer-section",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const enrollmentId = uuidParamSchema.parse(req.params.id);
      const input = transferSectionSchema.parse(req.body);
      const result = await transferSectionMidSession(
        req.member!,
        enrollmentId,
        input,
      );
      res.status(200).json(result);
    }),
  );

  return router;
}
