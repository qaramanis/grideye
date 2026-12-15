// The `notify` stage handler (CLAUDE.md §4, TASKS.md T6.2): one alert-bot message for each job, sent
// through the channel adapters (Slack, Teams, email). An alert of `alert-v1` goes only to the kinds of
// channel of its heatmap cell: "message" to Slack and Teams, "email" to the email channel. The digest and
// the test message go to every channel. A channel that is off on the Settings page (`notify_channels` in
// `system_settings`, user request of 2026-12-11) gets no message and no row. Each try writes one
// `notification` row for each other channel. In `sandbox` mode (the default) the message is only
// recorded; a channel gets it only with NOTIFY_MODE=live. The queue has a rate limit (queues.ts), and
// BullMQ retries a failed try (3 tries, 15 s backoff): the retry skips the channels that already got
// the message.
import { alert, brief, event, notification } from "@grideye/db";
import { NOTIFY_CHANNELS, type NotifyChannelSwitches } from "@grideye/shared";
import { UnrecoverableError, type Job } from "bullmq";
import { and, eq, gte, inArray } from "drizzle-orm";
import { DIGEST } from "../config";
import type { AppContext } from "../context";
import type { Logger } from "../logger";
import type { StageHandler } from "../queues";
import { alertExplanationSchema } from "../score/escalation";
import {
  digestContentSchema,
  digestMessage,
  eventAlertMessage,
  testMessage,
  weatherAlertMessage,
} from "./compose";
import { loadEventFacts, loadWeatherFacts } from "./facts";
import {
  type ChannelAdapter,
  ChannelError,
  type ChannelKind,
  type ChannelMessage,
  toPlainText,
} from "./message";
import { loadChannelSwitches } from "./settings";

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

interface DeliverOptions {
  /** A brief is sent again after a change: only deliveries after this time count. */
  since?: Date;
  /** Only these kinds of channel (an alert of alert-v1). Unset: every channel. */
  kinds?: ChannelKind[];
}

/** One delivery slot: an adapter, or a kind of channel that the alert asks for and that has no adapter. */
interface Slot {
  channel: string;
  adapter: ChannelAdapter | null;
}

export function slotsFor(notifiers: ChannelAdapter[], kinds: ChannelKind[] | undefined): Slot[] {
  if (!kinds) {
    // In sandbox mode with no channel set, the message is recorded for the channel "none".
    if (notifiers.length === 0) return [{ channel: "none", adapter: null }];
    return notifiers.map((adapter) => ({ channel: adapter.channel, adapter }));
  }
  const slots: Slot[] = [];
  for (const kind of kinds) {
    const adapters = notifiers.filter((adapter) => adapter.kind === kind);
    if (adapters.length === 0) slots.push({ channel: kind, adapter: null });
    for (const adapter of adapters) slots.push({ channel: adapter.channel, adapter });
  }
  return slots;
}

/**
 * True when the switch of the channel is on. A slot with no channel set has no switch of its own: the
 * kind slot "chat" is on when Slack or Teams is on, and "none" when any channel is on.
 */
export function channelIsOn(channel: string, switches: NotifyChannelSwitches): boolean {
  const known = NOTIFY_CHANNELS.find((entry) => entry.id === channel);
  if (known) return switches[known.id];
  return NOTIFY_CHANNELS.some(
    (entry) => (channel === "none" || entry.kind === channel) && switches[entry.id],
  );
}

async function deliver(
  context: AppContext,
  message: ChannelMessage,
  target: Target,
  job: Job,
  log: Logger,
  options: DeliverOptions = {},
) {
  const { db, env, notifiers } = context;
  const live = env.NOTIFY_MODE === "live";
  if (live && notifiers.length === 0) {
    throw new UnrecoverableError("NOTIFY_MODE=live, but no channel is configured");
  }
  const [done, switches] = await Promise.all([
    deliveredChannels(context, target, options.since),
    loadChannelSwitches(db),
  ]);
  const base = {
    ...target,
    message: toPlainText(message),
    mode: env.NOTIFY_MODE,
    attempts: job.attemptsMade + 1,
  };

  const result: Record<
    string,
    "sent" | "recorded" | "failed" | "already delivered" | "no channel" | "off"
  > = {};
  let retriable: ChannelError | null = null;
  const permanent: string[] = [];
  for (const { channel, adapter } of slotsFor(notifiers, options.kinds)) {
    if (!channelIsOn(channel, switches)) {
      log.info({ ...target, channel }, "message not sent: the channel is off (Settings)");
      result[channel] = "off";
      continue;
    }
    if (done.has(channel)) {
      result[channel] = "already delivered";
      continue;
    }
    if (!live) {
      await db.insert(notification).values({ ...base, channel, status: "recorded" });
      log.info(
        { ...target, channel, mode: env.NOTIFY_MODE },
        "message recorded (sandbox: nothing sent)",
      );
      result[channel] = "recorded";
      continue;
    }
    if (!adapter) {
      // The heatmap asks for a kind of channel that is not set. The other channels still get the message.
      const error = `no ${channel} channel is set`;
      await db.insert(notification).values({ ...base, channel, status: "failed", error });
      log.warn({ ...target, channel }, `message not sent: ${error}`);
      result[channel] = "no channel";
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
          .select({
            eventId: alert.eventId,
            weatherItemId: alert.weatherItemId,
            rulesVersion: alert.rulesVersion,
            explanation: alert.explanation,
          })
          .from(alert)
          .where(eq(alert.id, payload.alertId))
          .limit(1);
        if (!row) return { status: "gone" };
        const parsed = alertExplanationSchema.safeParse(row.explanation);
        if (!parsed.success) {
          throw new UnrecoverableError(`no message format for the alert rules ${row.rulesVersion}`);
        }
        const x = parsed.data;
        const kinds: ChannelKind[] = [
          ...(x.route.chat ? (["chat"] as const) : []),
          ...(x.route.email ? (["email"] as const) : []),
        ];
        if (row.weatherItemId) {
          const item = await loadWeatherFacts(context.db, row.weatherItemId);
          if (!item) return { status: "gone" };
          return deliver(context, weatherAlertMessage(item, x, appUrl), target, job, log, {
            kinds,
          });
        }
        if (!row.eventId) return { status: "gone" };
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
        return deliver(context, eventAlertMessage(facts, x, appUrl), target, job, log, { kinds });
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
        return deliver(context, digestMessage(content.data, appUrl), target, job, log, {
          since: row.updatedAt,
        });
      }
    }
  };
}
