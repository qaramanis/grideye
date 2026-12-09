// The enrich stage (CLAUDE.md §4 step 2): one handler for the `enrich` queue.
import type { AppContext } from "../context";
import type { StageHandler } from "../queues";
import { createEnrichArticleHandler } from "./article";
import { runClassifyJob } from "./classify";

export function createEnrichHandler(context: AppContext): StageHandler<"enrich"> {
  const enrichArticle = createEnrichArticleHandler(context);
  return async (payload, meta) => {
    if (payload.kind === "article") return enrichArticle(payload, meta);
    return runClassifyJob(context, meta.log);
  };
}
