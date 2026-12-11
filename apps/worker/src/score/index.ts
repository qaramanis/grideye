// The `score` stage handler (CLAUDE.md §4). For now it runs the alert bot work of TASKS.md T6.2: the
// alert scan (`alert-v1`, the rules heatmap) and the daily digest (`digest-v1`). The brief comes with its
// task (T6.1); the links and the risk index are removed (user decision of 2026-12-10, CLAUDE.md §1).
import { UnrecoverableError } from "bullmq";
import type { AppContext } from "../context";
import type { StageHandler } from "../queues";
import { runAlertScan } from "./alerts";
import { runDigest } from "./digest";

export function createScoreHandler(context: AppContext): StageHandler<"score"> {
  return async (payload, { log }) => {
    switch (payload.kind) {
      case "alerts":
        return runAlertScan(context, log);
      case "digest":
        return runDigest(context, log);
      default:
        throw new UnrecoverableError(
          `score/${payload.kind} is not built yet (TASKS.md T4.1, T6.1)`,
        );
    }
  };
}
