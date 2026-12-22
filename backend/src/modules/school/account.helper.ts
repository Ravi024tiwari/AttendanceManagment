import { hashPassword } from "better-auth/crypto";
import { and, eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { account, schoolMembers, user } from "../../models/index.js";
import type { DbExecutor } from "../audit/audit.service.js";
import { ConflictError } from "../../utils/errors.js";

/**
 * Ensures a platform user does not hold an active or pending school membership anywhere.
 */
export async function assertNoActiveOrPendingMembership(
  executor: DbExecutor,
  userId: string,
  errorMessage: string,
): Promise<void> {
  const existing = await executor
    .select({ id: schoolMembers.id })
    .from(schoolMembers)
    .where(
      and(
        eq(schoolMembers.userId, userId),
        inArray(schoolMembers.status, ["ACTIVE", "PENDING"]),
      ),
    )
    .limit(1);

  if (existing.length > 0) {
    throw new ConflictError(errorMessage);
  }
}

/**
 * Creates or reuses an unattached Better Auth user + credential account inside a transaction,
 * then creates or reactivates an ACTIVE verified SchoolMember for the target school.
 */
export async function provisionActiveSchoolMemberAccount(params: {
  tx: DbExecutor;
  schoolId: string;
  verifiedByMemberId: string;
  role: "TEACHER" | "STUDENT";
  name: string;
  email: string;
  password: string;
}) {
  const { tx, schoolId, verifiedByMemberId, role, name, email, password } = params;
  const passwordHash = await hashPassword(password);

  const [existingUser] = await tx
    .select()
    .from(user)
    .where(eq(user.email, email))
    .limit(1);

  let userId: string;
  let createdNewUser = false;

  if (existingUser) {
    await assertNoActiveOrPendingMembership(
      tx,
      existingUser.id,
      "An active or pending account with this email already exists in a school",
    );
    userId = existingUser.id;
  } else {
    userId = randomUUID();
    createdNewUser = true;
    await tx.insert(user).values({
      id: userId,
      name,
      email,
      emailVerified: true,
    });

    await tx.insert(account).values({
      id: randomUUID(),
      accountId: userId,
      providerId: "credential",
      userId,
      password: passwordHash,
    });
  }

  const now = new Date();
  const [previousInSchool] = await tx
    .select()
    .from(schoolMembers)
    .where(
      and(
        eq(schoolMembers.schoolId, schoolId),
        eq(schoolMembers.userId, userId),
      ),
    )
    .limit(1);

  const [membership] = previousInSchool
    ? await tx
        .update(schoolMembers)
        .set({
          role,
          status: "ACTIVE",
          verifiedBy: verifiedByMemberId,
          verifiedAt: now,
          rejectionReason: null,
          updatedAt: now,
        })
        .where(eq(schoolMembers.id, previousInSchool.id))
        .returning()
    : await tx
        .insert(schoolMembers)
        .values({
          schoolId,
          userId,
          role,
          status: "ACTIVE",
          verifiedBy: verifiedByMemberId,
          verifiedAt: now,
        })
        .returning();

  if (!membership) {
    throw new Error(`Failed to create ${role.toLowerCase()} membership`);
  }

  return {
    user: {
      id: userId,
      name: existingUser ? existingUser.name : name,
      email,
    },
    membership,
    createdNewUser,
  };
}
