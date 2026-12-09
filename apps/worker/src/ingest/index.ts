// The ingest stage (CLAUDE.md §4 step 1): one handler for the `ingest` queue.
import type { AppContext } from "../context";
import type { StageHandler } from "../queues";
import { runRetention } from "./retention";
import { createIngestSourceHandler } from "./run";

export function createIngestHandler(context: AppContext): StageHandler<"ingest"> {
  const runSource = createIngestSourceHandler(context);
  return async (payload, meta) => {
    if (payload.kind === "source") return runSource(payload, meta);
    const result = await runRetention(context.db, context.env.RAW_RETENTION_DAYS);
    meta.log.info(result, "retention done");
    return result;
  };
}
