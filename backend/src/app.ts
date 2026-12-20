import { toNodeHandler } from "better-auth/node";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { getEnv } from "./config/env.js";
import { checkDatabaseHealth } from "./db/index.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { getAuth } from "./modules/auth/auth.js";
import { createApiRouter } from "./routes/index.js";
import { logger } from "./utils/logger.js";

export interface AppDependencies {
  checkDb?: typeof checkDatabaseHealth;
  mountAuthRoutes?: boolean;
}

export function createApp(deps: AppDependencies = {}): Express {
  const env = getEnv();
  const app = express();
  const dbCheck = deps.checkDb ?? checkDatabaseHealth;
  const mountAuthRoutes = deps.mountAuthRoutes ?? true;

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(",").map((origin) => origin.trim()),
      credentials: true,
    }),
  );

  if (env.NODE_ENV !== "test") {
    app.use(pinoHttp({ logger }));
  }

  // Better Auth handler MUST be mounted before express.json() in Express 5
  if (mountAuthRoutes) {
    app.all("/api/auth/*splat", toNodeHandler(getAuth()));
  }

  app.use(express.json({ limit: "1mb" }));

  app.get("/health", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "Backend Service working properly",
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/ready", async (_req, res) => {
    const db = await dbCheck();
    const statusCode = db.ok ? 200 : 503;
    res.status(statusCode).json({
      status: db.ok ? "ready" : "degraded",
      database: db,
      timestamp: new Date().toISOString(),
    });
  });

  app.use("/api", createApiRouter());

  app.use(notFoundHandler);// to match with the un-matched routes call
  app.use(errorHandler);

  return app;
}
