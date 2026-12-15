// The database client of the web app: one client for the process (CLAUDE.md §10). Server components and
// route handlers read through it. `next dev` loads this module again after each change, so the client is
// kept on `globalThis`.
import "server-only";
import { createDb, type Db } from "@grideye/db";
import { getEnv } from "./env";

const holder = globalThis as typeof globalThis & { __grideyeDb?: ReturnType<typeof createDb> };

export function getDb(): Db {
  holder.__grideyeDb ??= createDb(getEnv().DATABASE_URL, { max: 5 });
  return holder.__grideyeDb.db;
}
