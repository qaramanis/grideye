// Applies the Drizzle migrations in ../drizzle, then stops. The `migrate` container runs this once.
import { fileURLToPath } from "node:url";
import { migrateEnvSchema, parseEnv } from "@grideye/shared";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { logger } from "./logger";

const env = parseEnv(migrateEnvSchema);
const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
const client = postgres(env.DATABASE_URL, { max: 1, onnotice: () => {} });

try {
  logger.info({ migrationsFolder }, "applying migrations");
  await migrate(drizzle(client), { migrationsFolder });
  logger.info("migrations applied");
} catch (error) {
  logger.error({ err: error }, "migrations failed");
  process.exitCode = 1;
} finally {
  await client.end();
}
