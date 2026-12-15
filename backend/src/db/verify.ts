import { checkDatabaseHealth, closeDb, ensurePgExtensions } from "./index.js";

async function verify(): Promise<void> {
  await ensurePgExtensions();
  const health = await checkDatabaseHealth();
  console.log(JSON.stringify(health, null, 2));
  await closeDb();

  if (!health.ok || !health.pgvectorEnabled) {
    process.exit(1);
  }
}

verify().catch(async (err) => {
  console.error("Database verification failed:", err);
  await closeDb();
  process.exit(1);
});
