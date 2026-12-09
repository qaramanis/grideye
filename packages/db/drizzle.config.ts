// drizzle-kit config. `pnpm --filter @grideye/db generate` writes a new migration from the schema.
// Review each generated migration before you commit it (CLAUDE.md §9).
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./drizzle",
  // Only `generate` needs no database. `push`, `pull` and `studio` read DATABASE_URL.
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
  // PostGIS owns spatial_ref_sys and its other objects: never manage them here.
  extensionsFilters: ["postgis"],
  strict: true,
  verbose: true,
});
