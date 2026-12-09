// Seed command skeleton (TASKS.md T0.6). The registry and source seeds (T1.1, WS3) add their steps here.
// Each step must be idempotent: upsert by key, so that two runs give the same result.
import { migrateEnvSchema, parseEnv } from "@grideye/shared";
import { createDb } from "./index";
import { logger } from "./logger";

type SeedStep = { name: string; run: (db: ReturnType<typeof createDb>["db"]) => Promise<number> };

const steps: SeedStep[] = [];

const env = parseEnv(migrateEnvSchema);
const { db, close } = createDb(env.DATABASE_URL, { max: 1 });

try {
  if (steps.length === 0) logger.info("no seed steps yet");
  for (const step of steps) {
    const rows = await step.run(db);
    logger.info({ step: step.name, rows }, "seed step done");
  }
} catch (error) {
  logger.error({ err: error }, "seed failed");
  process.exitCode = 1;
} finally {
  await close();
}
