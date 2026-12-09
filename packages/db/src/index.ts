// Database client (Drizzle + postgres.js, the bloom.ai pattern). Each app makes one client at start-up.
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export { schema };
export * from "./schema";

export function createDb(databaseUrl: string, options: { max?: number } = {}) {
  const client = postgres(databaseUrl, { max: options.max ?? 10 });
  const db = drizzle(client, { schema });
  return {
    db,
    /** A cheap round trip for health checks. */
    ping: async () => {
      await client`select 1`;
    },
    close: () => client.end(),
  };
}

export type Db = ReturnType<typeof createDb>["db"];
