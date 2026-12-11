// Environment of the web app (CLAUDE.md §9). Read on the first use, not when the module loads: the
// build has no database address.
import "server-only";
import { parseEnv, type WebEnv, webEnvSchema } from "@grideye/shared";

let cached: WebEnv | undefined;

export function getEnv(): WebEnv {
  cached ??= parseEnv(webEnvSchema, process.env);
  return cached;
}
