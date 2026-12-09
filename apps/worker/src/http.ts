// HTTP server of the worker: /health, Bull Board and the admin actions (behind ADMIN_TOKEN).
import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { ExpressAdapter } from "@bull-board/express";
import { QUEUE_NAMES } from "@grideye/shared";
import express from "express";
import { requireAdmin } from "./auth";
import type { Logger } from "./logger";
import { addJob, type Queues } from "./queues";

export interface HealthChecks {
  db: () => Promise<void>;
  redis: () => Promise<void>;
}

async function check(fn: () => Promise<void>, timeoutMs = 2000): Promise<"ok" | "error"> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      fn(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
      }),
    ]);
    return "ok";
  } catch {
    return "error";
  } finally {
    clearTimeout(timer);
  }
}

export function createHttpApp(opts: {
  adminToken: string;
  queues: Queues;
  health: HealthChecks;
  logger: Logger;
}) {
  const app = express();
  app.disable("x-powered-by");
  const admin = requireAdmin(opts.adminToken);

  app.get("/health", async (_req, res) => {
    const [db, redis] = await Promise.all([check(opts.health.db), check(opts.health.redis)]);
    const ok = db === "ok" && redis === "ok";
    res.status(ok ? 200 : 503).json({ status: ok ? "ok" : "error", db, redis });
  });

  const board = new ExpressAdapter();
  board.setBasePath("/admin/queues");
  createBullBoard({
    queues: QUEUE_NAMES.map((name) => new BullMQAdapter(opts.queues[name])),
    serverAdapter: board,
  });
  app.use("/admin/queues", admin, board.getRouter());

  // Pipeline smoke test: a ping job that goes through every queue (TASKS.md T0.8).
  app.post("/admin/ping", admin, async (_req, res) => {
    const job = await addJob(opts.queues, "ingest", { kind: "ping", note: "admin ping" });
    opts.logger.info({ queue: "ingest", jobId: job.id }, "ping added");
    res.status(202).json({ queue: "ingest", jobId: job.id });
  });

  return app;
}
