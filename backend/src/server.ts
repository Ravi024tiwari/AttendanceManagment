import { createApp } from "./app.js";
import { getEnv } from "./config/env.js";
import { closeDb, ensurePgExtensions } from "./db/index.js";
import { logger } from "./utils/logger.js";

async function main(): Promise<void> {
  const env = getEnv();

  try {
    await ensurePgExtensions();
  } catch (err) {
    logger.warn(
      { err },
      "Initial database extension check failed (Neon may be waking up); server will still start and /ready will report DB status",
    );
  }

  const app = createApp();

  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, "AttendanceIQ is listening ... ");
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Shutting down AttendIQ API");
    server.close(async () => {
      await closeDb();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  logger.error({ err }, "Failed to start AttendIQ API");
  process.exit(1);
});
