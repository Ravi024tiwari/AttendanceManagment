import { BadRequestError, ValidationError } from "../../utils/errors.js";

export type AttendanceOutcome = "PRESENT" | "ABSENT";
export type AttendanceSubmissionMode = "DRAFT" | "SUBMITTED";

export interface AttendanceRecordInputItem {
  enrollmentId: string;
  status: AttendanceOutcome;
  remarks?: string | null;
}

/**
 * Validates that submitted attendance records contain no duplicates, no foreign enrollments,
 * and (when finalizing as SUBMITTED) cover every eligible enrollment on that date.
 */
export function validateSubmissionRoster(params: {
  eligibleEnrollmentIds: string[];
  submittedRecords: AttendanceRecordInputItem[];
  mode: AttendanceSubmissionMode;
}): void {
  const { eligibleEnrollmentIds, submittedRecords, mode } = params;

  if (eligibleEnrollmentIds.length === 0) {
    throw new BadRequestError(
      "Cannot submit attendance for a section with no eligible students on this date",
    );
  }

  const eligibleSet = new Set(eligibleEnrollmentIds);
  const seenEnrollments = new Set<string>();

  for (const record of submittedRecords) {
    if (seenEnrollments.has(record.enrollmentId)) {
      throw new BadRequestError(
        `Duplicate enrollmentId "${record.enrollmentId}" in attendance submission`,
      );
    }
    if (!eligibleSet.has(record.enrollmentId)) {
      throw new ValidationError(
        `Enrollment "${record.enrollmentId}" is not eligible for this section on the selected date`,
      );
    }
    seenEnrollments.add(record.enrollmentId);
  }

  if (mode === "SUBMITTED" && seenEnrollments.size !== eligibleSet.size) {
    const missingCount = eligibleSet.size - seenEnrollments.size;
    throw new ValidationError(
      `Incomplete roster: ${missingCount} eligible student(s) are missing PRESENT/ABSENT outcome`,
    );
  }
}

/**
 * Checks whether an incoming submission matches an already persisted submission
 * so identical retries are idempotent without overwriting finalized outcomes.
 */
export function areAttendanceSubmissionsEqual(
  existingRecords: AttendanceRecordInputItem[],
  incomingRecords: AttendanceRecordInputItem[],
): boolean {
  if (existingRecords.length !== incomingRecords.length) {
    return false;
  }

  const existingMap = new Map<
    string,
    { status: AttendanceOutcome; remarks: string | null }
  >();
  for (const record of existingRecords) {
    existingMap.set(record.enrollmentId, {
      status: record.status,
      remarks: record.remarks ?? null,
    });
  }

  for (const incoming of incomingRecords) {
    const match = existingMap.get(incoming.enrollmentId);
    if (!match) {
      return false;
    }
    if (match.status !== incoming.status) {
      return false;
    }
    if (match.remarks !== (incoming.remarks ?? null)) {
      return false;
    }
  }

  return true;
}

/**
 * Identifies elapsed working dates whose attendance is still PENDING
 * (missing session, DRAFT, or VOIDED).
 */
export function findPendingSubmissionDates(params: {
  elapsedWorkingDates: string[];
  sessionStatusByDate: Map<string, string>;
}): Array<{ date: string; reason: "MISSING" | "DRAFT" | "VOIDED" }> {
  const pending: Array<{ date: string; reason: "MISSING" | "DRAFT" | "VOIDED" }> =
    [];

  for (const date of params.elapsedWorkingDates) {
    const status = params.sessionStatusByDate.get(date);
    if (!status) {
      pending.push({ date, reason: "MISSING" });
    } else if (status === "DRAFT") {
      pending.push({ date, reason: "DRAFT" });
    } else if (status === "VOIDED") {
      pending.push({ date, reason: "VOIDED" });
    }
  }

  return pending;
}
