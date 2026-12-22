import { Router } from "express";
import { requireActiveMember, requireAuth } from "../middleware/auth.js";
import {
  correctAttendanceRecord,
  getPendingAttendanceSubmissions,
  getSectionAttendanceRoster,
  lockAttendanceSession,
  submitDailyAttendance,
  voidAttendanceSession,
} from "../modules/attendance/attendance.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import {
  attendanceDateQuerySchema,
  correctAttendanceRecordSchema,
  lockAttendanceSessionSchema,
  pendingAttendanceQuerySchema,
  submitAttendanceSchema,
  uuidParamSchema,
  voidAttendanceSessionSchema,
} from "../validators/index.js";

export function createAttendanceRouter(): Router {
  const router = Router();

  // Eligible roster for a specific date (including historical enrollments for backfill)
  router.get(
    "/sections/:id/students",
    requireAuth,
    requireActiveMember("ADMIN", "TEACHER"),
    asyncHandler(async (req, res) => {
      const sectionId = uuidParamSchema.parse(req.params.id);
      const { date } = attendanceDateQuerySchema.parse(req.query);
      const roster = await getSectionAttendanceRoster(
        req.member!,
        sectionId,
        date,
      );
      res.status(200).json(roster);
    }),
  );

  // Atomic daily submission (DRAFT or SUBMITTED)
  router.post(
    "/attendance/submit",
    requireAuth,
    requireActiveMember("ADMIN", "TEACHER"),
    asyncHandler(async (req, res) => {
      const input = submitAttendanceSchema.parse(req.body);
      const result = await submitDailyAttendance(req.member!, input);
      res.status(result.idempotentRetry ? 200 : 201).json(result);
    }),
  );

  // Audited correction of a single attendance record
  router.patch(
    "/attendance/:recordId",
    requireAuth,
    requireActiveMember("ADMIN", "TEACHER"),
    asyncHandler(async (req, res) => {
      const recordId = uuidParamSchema.parse(req.params.recordId);
      const input = correctAttendanceRecordSchema.parse(req.body);
      const result = await correctAttendanceRecord(req.member!, recordId, input);
      res.status(200).json(result);
    }),
  );

  // Admin: void finalized attendance session (preserves records + audit log)
  router.post(
    "/attendance/sessions/:id/void",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const sessionId = uuidParamSchema.parse(req.params.id);
      const { reason } = voidAttendanceSessionSchema.parse(req.body);
      const session = await voidAttendanceSession(req.member!, sessionId, reason);
      res.status(200).json({ attendanceSession: session });
    }),
  );

  // Admin: lock submitted attendance session
  router.post(
    "/attendance/sessions/:id/lock",
    requireAuth,
    requireActiveMember("ADMIN"),
    asyncHandler(async (req, res) => {
      const sessionId = uuidParamSchema.parse(req.params.id);
      const { reason } = lockAttendanceSessionSchema.parse(req.body ?? {});
      const session = await lockAttendanceSession(req.member!, sessionId, reason);
      res.status(200).json({ attendanceSession: session });
    }),
  );

  // Pending submission indicators for Admin or assigned Teacher
  router.get(
    "/attendance/pending",
    requireAuth,
    requireActiveMember("ADMIN", "TEACHER"),
    asyncHandler(async (req, res) => {
      const query = pendingAttendanceQuerySchema.parse(req.query);
      const result = await getPendingAttendanceSubmissions(req.member!, query);
      res.status(200).json(result);
    }),
  );

  return router;
}
