// HTTP server of the worker: /health, Bull Board and the admin actions (behind ADMIN_TOKEN).
import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { ExpressAdapter } from "@bull-board/express";
import {
  CLASSIFY_PROMPT_VERSION,
  CLASSIFY_TASK,
  MERGE_PROMPT_VERSION,
  MERGE_TASK,
} from "@grideye/ai";
import { article, event, ingestRun, notification, source } from "@grideye/db";
import { QUEUE_NAMES, sourceConfigSchema } from "@grideye/shared";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import express from "express";
import { z } from "zod";
import { requireAdmin } from "./auth";
import { ALERT, DIGEST, GATE, PREFILTER, WEATHER } from "./config";
import type { AppContext } from "./context";
import { clearStagedEvents, stageEmergencyEvent } from "./demo/stage";
import { enqueuePendingArticles, requestClassification } from "./enrich/article";
import { waitsForClassification } from "./enrich/classify";
import { requestMerge } from "./enrich/merge";
import { createLlmStore } from "./enrich/llm-store";
import { runAllSourcesNow, runSourceNow } from "./ingest/schedule";
import { isPipelinePaused, setPipelinePaused } from "./ingest/settings";
import { addJob } from "./queues";
import { requestAlertScan } from "./score/alerts";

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

/** The state of the pipeline for the admin page: sources with their last run, counts and the token budget. */
async function pipelineStatus(context: AppContext) {
  const { db, env, queues } = context;
  const sources = await db.select().from(source).orderBy(asc(source.tier), asc(source.key));
  // The last run of each source.
  const lastRuns = await db
    .selectDistinctOn([ingestRun.sourceId], {
      sourceId: ingestRun.sourceId,
      status: ingestRun.status,
      startedAt: ingestRun.startedAt,
      finishedAt: ingestRun.finishedAt,
      httpStatus: ingestRun.httpStatus,
      itemsFound: ingestRun.itemsFound,
      itemsNew: ingestRun.itemsNew,
      itemsChanged: ingestRun.itemsChanged,
      error: ingestRun.error,
    })
    .from(ingestRun)
    .orderBy(ingestRun.sourceId, desc(ingestRun.startedAt));
  const runBySource = new Map(lastRuns.map((run) => [run.sourceId, run]));

  const articleCounts = await db
    .select({ status: article.enrichStatus, count: sql<number>`count(*)::int` })
    .from(article)
    .groupBy(article.enrichStatus);
  const eventCounts = await db
    .select({ status: event.status, count: sql<number>`count(*)::int` })
    .from(event)
    .groupBy(event.status);
  const [waiting] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(event)
    .where(waitsForClassification(CLASSIFY_PROMPT_VERSION));
  const [unmerged] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(event)
    .where(and(eq(event.status, "active"), isNull(event.mergeCheckedAt)));
  const queueCounts = Object.fromEntries(
    await Promise.all(
      QUEUE_NAMES.map(
        async (name) =>
          [
            name,
            await queues[name].getJobCounts("waiting", "active", "delayed", "failed"),
          ] as const,
      ),
    ),
  );
  // The last messages of the alert bot (TASKS.md T6.2), with no message text.
  const notifications = await db
    .select({
      id: notification.id,
      channel: notification.channel,
      mode: notification.mode,
      status: notification.status,
      alertId: notification.alertId,
      briefId: notification.briefId,
      attempts: notification.attempts,
      error: notification.error,
      createdAt: notification.createdAt,
    })
    .from(notification)
    .orderBy(desc(notification.createdAt))
    .limit(10);
  const store = createLlmStore(db);
  const used = await store.tokensUsedToday(CLASSIFY_TASK);
  const usedMerge = await store.tokensUsedToday(MERGE_TASK);

  return {
    pipelinePaused: await isPipelinePaused(db),
    schedulesEnabled: env.INGEST_SCHEDULES_ENABLED,
    limits: {
      lookbackHours: env.INGEST_LOOKBACK_HOURS,
      maxItemsPerSource: env.INGEST_MAX_ITEMS_PER_SOURCE,
    },
    llm: {
      classify: {
        enabled: context.classifier !== null,
        model: env.LLM_MODEL_CLASSIFY,
        tokensUsedToday: used,
        dailyTokenBudget: env.LLM_DAILY_TOKEN_BUDGET_CLASSIFY,
        budgetReached: used >= env.LLM_DAILY_TOKEN_BUDGET_CLASSIFY,
      },
      merge: {
        enabled: context.merger !== null,
        model: env.LLM_MODEL_MERGE,
        tokensUsedToday: usedMerge,
        dailyTokenBudget: env.LLM_DAILY_TOKEN_BUDGET_MERGE,
        budgetReached: usedMerge >= env.LLM_DAILY_TOKEN_BUDGET_MERGE,
      },
    },
    versions: {
      prefilter: PREFILTER.version,
      classify: CLASSIFY_PROMPT_VERSION,
      gate: GATE.version,
      merge: MERGE_PROMPT_VERSION,
      alert: ALERT.version,
      digest: DIGEST.version,
    },
    notify: {
      mode: env.NOTIFY_MODE,
      channels: context.notifiers.map((notifier) => notifier.channel),
      digestSchedule: `${DIGEST.cron} ${DIGEST.timeZone}`,
      last: notifications,
    },
    gate: { minRelevance: env.EVENT_MIN_RELEVANCE },
    articles: Object.fromEntries(articleCounts.map((row) => [row.status, row.count])),
    events: {
      // active: the events that the product shows. merged: rows whose articles moved to another event.
      ...Object.fromEntries(eventCounts.map((row) => [row.status, row.count])),
      notClassified: waiting?.count ?? 0,
      notMergeChecked: unmerged?.count ?? 0,
    },
    queues: queueCounts,
    sources: sources.map((row) => {
      const config = sourceConfigSchema.safeParse(row.config);
      return {
        key: row.key,
        name: row.name,
        kind: row.kind,
        tier: row.tier,
        enabled: row.enabled,
        adapter: config.success ? config.data.adapter : "invalid",
        intervalSeconds: row.intervalSeconds,
        licence: row.licence,
        termsUrl: row.termsUrl,
        termsCheckedAt: row.termsCheckedAt,
        robotsDecision: row.robotsDecision,
        gapReason: row.gapReason,
        lastRun: runBySource.get(row.id) ?? null,
      };
    }),
  };
}

/** The optional body of "run one source now". */
const backfillSchema = z
  .object({
    files: z.number().int().min(1).max(96).optional(),
    maxItems: z.number().int().min(1).max(500).optional(),
  })
  .strict();

export function createHttpApp(context: AppContext, health: HealthChecks) {
  const { db, queues, logger } = context;
  const app = express();
  app.disable("x-powered-by");
  const admin = requireAdmin(context.env.ADMIN_TOKEN);
  app.use("/admin/sources", express.json({ limit: "2kb" }));

  app.get("/health", async (_req, res) => {
    const [dbState, redisState] = await Promise.all([check(health.db), check(health.redis)]);
    const ok = dbState === "ok" && redisState === "ok";
    res
      .status(ok ? 200 : 503)
      .json({ status: ok ? "ok" : "error", db: dbState, redis: redisState });
  });

  const board = new ExpressAdapter();
  board.setBasePath("/admin/queues");
  createBullBoard({
    queues: QUEUE_NAMES.map((name) => new BullMQAdapter(queues[name])),
    serverAdapter: board,
  });
  app.use("/admin/queues", admin, board.getRouter());

  // Pipeline smoke test: a ping job that goes through every queue (TASKS.md T0.8).
  app.post("/admin/ping", admin, async (_req, res) => {
    const job = await addJob(queues, "ingest", { kind: "ping", note: "admin ping" });
    logger.info({ queue: "ingest", jobId: job.id }, "ping added");
    res.status(202).json({ queue: "ingest", jobId: job.id });
  });

  app.get("/admin/status", admin, async (_req, res) => {
    res.json(await pipelineStatus(context));
  });

  // Run one source now (TASKS.md T1.13). A source that is off gives HTTP 409: its terms are not checked.
  app.post("/admin/sources/:key/run", admin, async (req, res) => {
    const key = String(req.params.key);
    // Optional JSON body for a backfill: `{ "files": 96, "maxItems": 500 }`.
    const backfill = backfillSchema.safeParse(req.body ?? {});
    if (!backfill.success) {
      res.status(400).json({ error: "the backfill values are not valid" });
      return;
    }
    const hasBackfill = Object.keys(backfill.data).length > 0;
    const started = await runSourceNow(db, queues, key, hasBackfill ? backfill.data : undefined);
    if (!started) {
      const [row] = await db
        .select({ id: source.id })
        .from(source)
        .where(eq(source.key, key))
        .limit(1);
      res
        .status(row ? 409 : 404)
        .json({ error: row ? "the source is off or has no adapter" : "unknown source" });
      return;
    }
    logger.info({ source: key, jobId: started.jobId }, "manual source run added");
    res.status(202).json(started);
  });

  app.post("/admin/ingest/run-all", admin, async (_req, res) => {
    const started = await runAllSourcesNow(db, queues);
    logger.info({ sources: started.length }, "manual run of all sources added");
    res.status(202).json({ started });
  });

  app.post("/admin/pipeline/pause", admin, async (_req, res) => {
    await setPipelinePaused(db, queues, true);
    logger.warn("pipeline paused");
    res.json({ pipelinePaused: true });
  });

  app.post("/admin/pipeline/resume", admin, async (_req, res) => {
    await setPipelinePaused(db, queues, false);
    logger.info("pipeline resumed");
    res.json({ pipelinePaused: false });
  });

  // The alert bot (TASKS.md T6.2). In sandbox mode these only record the message.
  app.post("/admin/notify/test", admin, async (_req, res) => {
    const job = await addJob(queues, "notify", { kind: "test", note: "admin test" });
    logger.info({ queue: "notify", jobId: job.id }, "test message added");
    res.status(202).json({ jobId: job.id, mode: context.env.NOTIFY_MODE });
  });

  // "Make now" of the daily digest (decision D3). It writes today's digest again and sends it.
  app.post("/admin/digest/run", admin, async (_req, res) => {
    const job = await addJob(queues, "score", { kind: "digest" });
    logger.info({ queue: "score", jobId: job.id }, "digest added");
    res.status(202).json({ jobId: job.id, mode: context.env.NOTIFY_MODE });
  });

  // "Run now" of the extreme-weather forecast (wx-forecast-v1). One run takes a few minutes: the
  // Open-Meteo requests have pauses between them.
  app.post("/admin/weather/run", admin, async (_req, res) => {
    const job = await addJob(queues, "ingest", { kind: "weather", trigger: "manual" });
    logger.info({ queue: "ingest", jobId: job.id }, "weather forecast added");
    res.status(202).json({ jobId: job.id, version: WEATHER.version });
  });

  app.post("/admin/alerts/run", admin, async (_req, res) => {
    await requestAlertScan(context);
    res.status(202).json({ rules: ALERT.version, mode: context.env.NOTIFY_MODE });
  });

  // The staged emergency of the demo (demo/stage.ts): `pnpm demo:emergency` and `pnpm demo:clear`.
  app.post("/admin/demo/emergency", admin, async (_req, res) => {
    const staged = await stageEmergencyEvent(context, logger);
    res.status(202).json({ ...staged, rules: ALERT.version, mode: context.env.NOTIFY_MODE });
  });

  app.delete("/admin/demo/events", admin, async (_req, res) => {
    res.json(await clearStagedEvents(context, logger));
  });

  // Recovery, and the run after a new version of the rules or of the prompt: add the enrich jobs of the
  // articles that wait, the classify job and the merge job.
  app.post("/admin/enrich/run", admin, async (_req, res) => {
    const articles = await enqueuePendingArticles(context);
    await requestClassification(context);
    await requestMerge(context);
    res.status(202).json({
      articles,
      classify: context.classifier !== null,
      merge: context.merger !== null,
    });
  });

  return app;
}
