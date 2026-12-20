import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";

describe("Phase 1 Foundation", () => {
  it("validates required environment variables", () => {
    expect(() => parseEnv({} as NodeJS.ProcessEnv)).toThrow(
      /Invalid environment configuration/,
    );

    const parsed = parseEnv({
      NODE_ENV: "test",
      PORT: "4000",
      CORS_ORIGIN: "http://localhost:3000",
      DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
      BETTER_AUTH_SECRET: "a".repeat(32),
      BETTER_AUTH_URL: "http://localhost:4000",
    } as NodeJS.ProcessEnv);

    expect(parsed.PORT).toBe(4000);
    expect(parsed.STORAGE_PROVIDER).toBe("local");
  });

  it("returns 200 on GET /health", async () => {
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.BETTER_AUTH_SECRET = "a".repeat(32);

    const app = createApp({
      checkDb: async () => ({
        ok: true,
        pgvectorEnabled: true,
        latencyMs: 5,
      }),
    });

    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.service).toBe("Backend Service working properly");
  });

  it("returns 200 on GET /ready when database is healthy and 503 when unhealthy", async () => {
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.BETTER_AUTH_SECRET = "a".repeat(32);

    const healthyApp = createApp({
      checkDb: async () => ({
        ok: true,
        pgvectorEnabled: true,
        latencyMs: 3,
      }),
    });
    const okRes = await request(healthyApp).get("/ready");
    expect(okRes.status).toBe(200);
    expect(okRes.body.status).toBe("ready");
    expect(okRes.body.database.pgvectorEnabled).toBe(true);

    const unhealthyApp = createApp({
      checkDb: async () => ({
        ok: false,
        pgvectorEnabled: false,
        latencyMs: 12,
        error: "connection refused",
      }),
    });
    const failRes = await request(unhealthyApp).get("/ready");
    expect(failRes.status).toBe(503);
    expect(failRes.body.status).toBe("degraded");
  });

  it("returns structured 404 for unknown routes", async () => {
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.BETTER_AUTH_SECRET = "a".repeat(32);

    const app = createApp();
    const res = await request(app).get("/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});
