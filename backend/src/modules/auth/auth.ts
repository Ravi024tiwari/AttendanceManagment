import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { fromNodeHeaders } from "better-auth/node";
import type { Request } from "express";
import { getEnv } from "../../config/env.js";
import { getDb } from "../../db/index.js";
import { account, session, user, verification } from "../../models/index.js";

function createBetterAuthInstance() {
  const env = getEnv();
  const db = getDb();

  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: env.CORS_ORIGIN.split(",").map((origin) => origin.trim()),
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user,
        session,
        account,
        verification,
      },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // refresh daily
    },
  });
}

export type BetterAuthInstance = ReturnType<typeof createBetterAuthInstance>;

let authInstance: BetterAuthInstance | null = null;

/**
 * Returns the singleton Better Auth instance.
 */
export function getAuth(): BetterAuthInstance {
  if (!authInstance) {
    authInstance = createBetterAuthInstance();
  }
  return authInstance;
}

/**
 * Resolves the Better Auth user + session from incoming Express headers.
 */
export async function getSessionFromRequest(req: Request) {
  const auth = getAuth();
  return auth.api.getSession({
    headers: fromNodeHeaders(req.headers),
  });
}
