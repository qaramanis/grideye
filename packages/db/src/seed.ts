// Seed command (TASKS.md T0.6, T1.1). The registry seeds (WS3) add their steps here.
// Each step must be idempotent: upsert by key, so that two runs give the same result.
import { migrateEnvSchema, parseEnv } from "@grideye/shared";
import { createDb } from "./index";
import { logger } from "./logger";
import { seedGridOutages } from "./seeds/grid-outages";
import { seedMarketSnapshot } from "./seeds/market-snapshot";
import { seedScenarioStories } from "./seeds/scenario-stories";
import { seedSources } from "./seeds/sources";

type SeedStep = { name: string; run: (db: ReturnType<typeof createDb>["db"]) => Promise<number> };

const steps: SeedStep[] = [
  { name: "sources", run: seedSources },
  { name: "scenario stories", run: seedScenarioStories },
  { name: "market snapshot", run: seedMarketSnapshot },
  { name: "grid outages", run: seedGridOutages },
];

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
