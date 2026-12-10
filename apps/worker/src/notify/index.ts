// The `notify` stage handler (CLAUDE.md §4, TASKS.md T6.2): one alert-bot message for each job, sent to
// each channel (Slack, Teams) through its adapter. Each try writes one `notification` row for each
// channel. In `sandbox` mode (the default) the message is only recorded; a channel gets it only with
// NOTIFY_MODE=live. The queue has a rate limit (queues.ts), and BullMQ retries a failed try (3 tries,
// 15 s backoff): the retry skips the channels that already got the message.
import { alert, brief, event, notification } from "@grideye/db";
import { UnrecoverableError, type Job } from "bullmq";
import { and, eq, gte, inArray } from "drizzle-orm";
import { DIGEST } from "../config";
import type { AppContext } from "../context";
import type { Logger } from "../logger";
import type { StageHandler } from "../queues";
import { alertMessage, digestContentSchema, digestMessage, testMessage } from "./compose";
import { loadEventFacts } from "./facts";
import { ChannelError, type ChannelMessage, toPlainText } from "./message";

interface Target {
  alertId?: string;
  briefId?: string;
}

/** The channels that already have the message of the target (sent or recorded) after `since`. */
async function deliveredChannels(
  context: AppContext,
  target: Target,
  since?: Date,
): Promise<Set<string>> {
  // A test message has no record to check.
  if (!target.alertId && !target.briefId) return new Set();
  const conditions = [inArray(notification.status, ["sent", "recorded"])];
  if (target.alertId) conditions.push(eq(notification.alertId, target.alertId));
  if (target.briefId) conditions.push(eq(notification.briefId, target.briefId));
  if (since) conditions.push(gte(notification.createdAt, since));
  const rows = await context.db
    .select({ channel: notification.channel })
    .from(notification)
    .where(and(...conditions));
  return new Set(rows.map((row) => row.channel));
}

async function deliver(
  context: AppContext,
  message: ChannelMessage,
  target: Target,
  job: Job,
  log: Logger,
  /** A brief is sent again after a change: only deliveries after this time count. */
  since?: Date,
) {
  const { db, env, notifiers } = context;
  const live = env.NOTIFY_MODE === "live";
  if (live && notifiers.length === 0) {
    throw new UnrecoverableError("NOTIFY_MODE=live, but no channel is configured");
  }
  const done = await deliveredChannels(context, target, since);
  const base = {
    ...target,
    message: toPlainText(message),
    mode: env.NOTIFY_MODE,
    attempts: job.attemptsMade + 1,
  };

  const result: Record<string, "sent" | "recorded" | "failed" | "already delivered"> = {};
  let retriable: ChannelError | null = null;
  const permanent: string[] = [];
  // In sandbox mode with no webhook set, the message is recorded for the channel "none".
  for (const adapter of notifiers.length > 0 ? notifiers : [null]) {
    const channel = adapter?.channel ?? "none";
    if (done.has(channel)) {
      result[channel] = "already delivered";
      continue;
    }
    if (!live || !adapter) {
      await db.insert(notification).values({ ...base, channel, status: "recorded" });
      log.info(
        { ...target, channel, mode: env.NOTIFY_MODE },
        "message recorded (sandbox: nothing sent)",
      );
      result[channel] = "recorded";
      continue;
    }
    try {
      await adapter.send(message);
    } catch (error) {
      const failure =
        error instanceof ChannelError
          ? error
          : new ChannelError("the channel adapter failed", true);
      await db
        .insert(notification)
        .values({ ...base, channel, status: "failed", error: failure.message });
      log.warn(
        { ...target, channel, retriable: failure.retriable },
        `message not sent: ${failure.message}`,
      );
      result[channel] = "failed";
      if (failure.retriable) retriable = failure;
      else permanent.push(`${channel}: ${failure.message}`);
      continue;
    }
    await db.insert(notification).values({ ...base, channel, status: "sent", sentAt: new Date() });
    log.info({ ...target, channel }, "message sent");
    result[channel] = "sent";
  }
  // BullMQ tries the job again when a channel can work later. A failure that comes again stays a failure.
  if (retriable) throw retriable;
  if (permanent.length > 0) throw new UnrecoverableError(permanent.join("; "));
  return { status: "done", channels: result };
}

export function createNotifyHandler(context: AppContext): StageHandler<"notify"> {
  const appUrl = context.env.APP_PUBLIC_URL;
  return async (payload, { job, log }) => {
    switch (payload.kind) {
      case "test":
        return deliver(context, testMessage(payload.note, appUrl), {}, job, log);

      case "alert": {
        const target = { alertId: payload.alertId };
        const [row] = await context.db
          .select({ eventId: alert.eventId, severity: alert.severity })
          .from(alert)
          .where(eq(alert.id, payload.alertId))
          .limit(1);
        if (!row) return { status: "gone" };
        // A merged event points to the event that now holds its story.
        const [current] = await context.db
          .select({ status: event.status, mergedIntoId: event.mergedIntoId })
          .from(event)
          .where(eq(event.id, row.eventId))
          .limit(1);
        const eventId =
          current?.status === "merged" && current.mergedIntoId ? current.mergedIntoId : row.eventId;
        const [facts] = await loadEventFacts(context.db, [eventId]);
        if (!facts) return { status: "gone" };
        return deliver(context, alertMessage(facts, row, appUrl), target, job, log);
      }

      case "brief": {
        const target = { briefId: payload.briefId };
        const [row] = await context.db
          .select({ version: brief.version, content: brief.content, updatedAt: brief.updatedAt })
          .from(brief)
          .where(eq(brief.id, payload.briefId))
          .limit(1);
        if (!row) return { status: "gone" };
        if (row.version !== DIGEST.version) {
          throw new UnrecoverableError(
            `no message format for the brief version ${row.version} yet`,
          );
        }
        const content = digestContentSchema.safeParse(row.content);
        if (!content.success) throw new UnrecoverableError("the stored digest is not valid");
        // Only the deliveries after the last change of the digest count.
        return deliver(
          context,
          digestMessage(content.data, appUrl),
          target,
          job,
          log,
          row.updatedAt,
        );
      }
    }
  };
}
