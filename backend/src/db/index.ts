import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getEnv } from "../config/env.js";
import * as schema from "../models/index.js";
import { logger } from "../utils/logger.js";

let pool: Pool | null = null;
let dbInstance: ReturnType<typeof drizzle<typeof schema>> | null = null;

/**
 * Returns the singleton PostgreSQL connection pool configured for Neon/Postgres.
 */
export function getPool(): Pool {
  if (!pool) {
    const env = getEnv();
    pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 30_000,
    });

    // Prevent unhandled 'error' events on idle clients from crashing the process
    pool.on("error", (err) => {
      logger.error({ err }, "Idle PostgreSQL pool client error");
    });
  }
  return pool;
}

/**
 * Returns the Drizzle ORM database client.
 */
export function getDb() {
  if (!dbInstance) {
    dbInstance = drizzle(getPool(), { schema });
  }
  return dbInstance;
}

export interface DatabaseHealth {
  ok: boolean;
  pgvectorEnabled: boolean;
  latencyMs: number;
  error?: string;
}

/**
 * Verifies database connectivity and checks whether pgvector is enabled.
 */
export async function checkDatabaseHealth(): Promise<DatabaseHealth> {
  const startedAt = Date.now();
  try {
    const client = await getPool().connect();
    try {
      await client.query("SELECT 1");
      const ext = await client.query<{ exists: boolean }>(
        "SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS exists",
      );
      return {
        ok: true,
        pgvectorEnabled: Boolean(ext.rows[0]?.exists),
        latencyMs: Date.now() - startedAt,
      };
    } finally {
      client.release();
    }
  } catch (err) {
    return {
      ok: false,
      pgvectorEnabled: false,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : "Database health check failed",
    };
  }
}

/**
 * Ensures required PostgreSQL extensions (pgvector, pgcrypto) exist.
 */
export async function ensurePgExtensions(): Promise<void> {
  await getPool().query("CREATE EXTENSION IF NOT EXISTS vector;");
  await getPool().query("CREATE EXTENSION IF NOT EXISTS pgcrypto;");
}

/**
 * Gracefully closes the PostgreSQL pool.
 */
export async function closeDb(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
    dbInstance = null;
  }
}
