import { and, desc, eq } from "drizzle-orm";
import type { NextFunction, Request, Response } from "express";
import { getDb } from "../db/index.js";
import { schoolMembers } from "../models/index.js";
import { getSessionFromRequest } from "../modules/auth/auth.js";
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "../utils/errors.js";

export type SchoolRole = "ADMIN" | "TEACHER" | "STUDENT";
export type MembershipStatus = "PENDING" | "ACTIVE" | "REJECTED" | "SUSPENDED";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string | null;
}

export interface ActiveSchoolMember {
  id: string;
  schoolId: string;
  userId: string;
  role: SchoolRole;
  status: MembershipStatus;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
      member?: ActiveSchoolMember;
    }
  }
}

/**
 * Verifies the Better Auth session cookie/token and attaches req.authUser.
 */
export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const result = await getSessionFromRequest(req);
    if (!result?.user) {
      throw new UnauthorizedError("Authentication required");
    }

    req.authUser = {
      id: result.user.id,
      name: result.user.name,
      email: result.user.email,
      emailVerified: result.user.emailVerified,
      image: result.user.image,
    };
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Verifies that the authenticated user holds an ACTIVE SchoolMember record
 * (and optionally one of the allowed roles) derived strictly server-side.
 */
export function requireActiveMember(...allowedRoles: SchoolRole[]) {
  return async (
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.authUser) {
        throw new UnauthorizedError("Authentication required");
      }

      const db = getDb();
      const memberships = await db
        .select({
          id: schoolMembers.id,
          schoolId: schoolMembers.schoolId,
          userId: schoolMembers.userId,
          role: schoolMembers.role,
          status: schoolMembers.status,
        })
        .from(schoolMembers)
        .where(eq(schoolMembers.userId, req.authUser.id))
        .orderBy(desc(schoolMembers.updatedAt))
        .limit(5);

      const active = memberships.find((m) => m.status === "ACTIVE");
      if (!active) {
        const latest = memberships[0];
        if (!latest) {
          throw new ForbiddenError("No school membership found for this account");
        }
        if (latest.status === "PENDING") {
          throw new ForbiddenError("Your school membership is pending admin approval");
        }
        if (latest.status === "REJECTED") {
          throw new ForbiddenError("Your school join request was rejected");
        }
        throw new ForbiddenError("Your school membership is suspended or closed");
      }

      // Optional header check if client passes x-school-id: must match active tenant
      const requestedSchoolId = req.header("x-school-id");
      if (requestedSchoolId && requestedSchoolId !== active.schoolId) {
        throw new NotFoundError("School context not found");
      }

      if (
        allowedRoles.length > 0 &&
        !allowedRoles.includes(active.role as SchoolRole)
      ) {
        throw new ForbiddenError("Insufficient role permissions for this action");
      }

      req.member = {
        id: active.id,
        schoolId: active.schoolId,
        userId: active.userId,
        role: active.role as SchoolRole,
        status: active.status as MembershipStatus,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Prevents cross-tenant ID disclosure by returning 404 when a resource belongs
 * to another school.
 */
export function assertSameTenant(
  resourceSchoolId: string,
  memberSchoolId: string,
  entityLabel = "Resource",
): void {
  if (resourceSchoolId !== memberSchoolId) {
    throw new NotFoundError(`${entityLabel} not found`);
  }
}

/**
 * Helper to fetch an active member within a specific school (used by services/tests).
 */
export async function findActiveMemberByUserAndSchool(
  userId: string,
  schoolId: string,
) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(schoolMembers)
    .where(
      and(
        eq(schoolMembers.userId, userId),
        eq(schoolMembers.schoolId, schoolId),
        eq(schoolMembers.status, "ACTIVE"),
      ),
    )
    .limit(1);
  return row ?? null;
}
