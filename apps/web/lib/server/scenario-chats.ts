// The stored chats of the Scenario Builder (TASKS.md T7.14): one row of `scenario_chat` for each page
// `/operations/scenario-builder/<id>`. The chat route copies the lines of each answer as they stream and
// adds the turn at its end (`recordScenarioChatTurn`); the page reads the chat when it opens
// (`getScenarioChat`).
import "server-only";
import { event, scenarioChat } from "@grideye/db";
import {
  compactChatEvents,
  MAX_STORED_TURNS,
  type ScenarioChatListItem,
  type ScenarioChatEvent,
  type ScenarioChatTurnMeta,
  scenarioChatEventSchema,
  type StoredChatTurn,
  type StoredScenarioChat,
  storedChatTurnSchema,
} from "@grideye/shared";
import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "./db";

const TITLE_MAX = 200;

/** One stored chat. Null: no chat with this id. A turn that this version cannot read is left out. */
export async function getScenarioChat(id: string): Promise<StoredScenarioChat | null> {
  const [row] = await getDb()
    .select({
      id: scenarioChat.id,
      title: scenarioChat.title,
      eventId: scenarioChat.eventId,
      turns: scenarioChat.turns,
    })
    .from(scenarioChat)
    .where(eq(scenarioChat.id, id))
    .limit(1);
  if (!row) return null;
  const turns: StoredChatTurn[] = [];
  for (const item of Array.isArray(row.turns) ? row.turns : []) {
    const turn = storedChatTurnSchema.safeParse(item);
    // A turn that cannot be read ends the chat there: the later turns answer it.
    if (!turn.success) break;
    turns.push(turn.data);
  }
  return { id: row.id, title: row.title, eventId: row.eventId, turns };
}

/**
 * Adds one turn at the end of a chat. The first turn makes the chat: its message (cut) is the title,
 * and `eventId` the event that the chat started from. A chat that has `MAX_STORED_TURNS` turns keeps
 * no more.
 */
export async function appendScenarioChatTurn(
  id: string,
  turn: StoredChatTurn,
  eventId: string | null,
): Promise<void> {
  const parsed = storedChatTurnSchema.parse(turn);
  const title =
    parsed.message.length > TITLE_MAX
      ? `${parsed.message.slice(0, TITLE_MAX - 1).trimEnd()}…`
      : parsed.message || "Scenario chat";
  await getDb()
    .insert(scenarioChat)
    .values({
      id,
      title,
      // Null when no event has this id, so that the chat is stored all the same.
      eventId: eventId
        ? sql`(select ${event.id} from ${event} where ${event.id} = ${eventId})`
        : null,
      turns: [parsed],
    })
    .onConflictDoUpdate({
      target: scenarioChat.id,
      set: {
        turns: sql`case when jsonb_array_length(${scenarioChat.turns}) < ${MAX_STORED_TURNS}
          then ${scenarioChat.turns} || excluded.turns else ${scenarioChat.turns} end`,
        updatedAt: new Date(),
      },
    });
}

/** The chats with the newest change first. */
export async function listScenarioChats(limit: number): Promise<ScenarioChatListItem[]> {
  const heading = sql`${scenarioChat.turns} -> 0 ->> 'eventHeading'`;
  const rows = await getDb()
    .select({
      id: scenarioChat.id,
      title: sql<string>`coalesce(${heading}, ${scenarioChat.title})`,
      fromEvent: sql<boolean>`(${heading}) is not null`,
      scenarios: sql<number>`(
        select count(*)::int
        from jsonb_array_elements(${scenarioChat.turns}) as t(turn),
          jsonb_array_elements(t.turn -> 'events') as e(line)
        where e.line ->> 'type' = 'scenario' and e.line ->> 'action' = 'created'
      )`,
      updatedAt: scenarioChat.updatedAt,
    })
    .from(scenarioChat)
    .orderBy(desc(scenarioChat.updatedAt))
    .limit(limit);
  return rows.map((row) => ({ ...row, updatedAt: row.updatedAt.toISOString() }));
}

/** The headline of an event, for the first message of a chat from it. Null: no such event. */
export async function getEventHeading(id: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ headline: event.headline, title: event.title })
    .from(event)
    .where(eq(event.id, id))
    .limit(1);
  if (!row) return null;
  return row.headline ?? row.title;
}

function log(level: "info" | "error", msg: string, extra: Record<string, unknown> = {}) {
  // One JSON log line (CLAUDE.md §9). Never the conversation text.
  console[level === "info" ? "log" : level](
    JSON.stringify({ level, service: "web", route: "POST /api/scenario-chat", msg, ...extra }),
  );
}

/**
 * The answer stream, unchanged, and a copy of its lines for the chat `meta.chatId`. When the stream
 * ends, or the browser closes it (Stop, or the page closed), the turn goes into the chat. A turn with
 * no `done` and no `error` line is stored as stopped. A failed store does not stop the answer.
 */
export function recordScenarioChatTurn(
  source: ReadableStream<Uint8Array>,
  meta: ScenarioChatTurnMeta,
  eventId: string | null,
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  const decoder = new TextDecoder();
  const events: ScenarioChatEvent[] = [];
  let buffer = "";
  let stored = false;

  const read = (line: string) => {
    if (!line.trim()) return;
    try {
      const parsed = scenarioChatEventSchema.safeParse(JSON.parse(line));
      if (parsed.success) events.push(parsed.data);
    } catch {
      // Not a line of the stream: nothing to store.
    }
  };
  const readLines = (final: boolean) => {
    const lines = buffer.split("\n");
    buffer = final ? "" : (lines.pop() ?? "");
    for (const line of lines) read(line);
  };
  const store = () => {
    if (stored) return;
    stored = true;
    const ended = events.some((item) => item.type === "done" || item.type === "error");
    const turn: StoredChatTurn = {
      message: meta.message,
      eventHeading: meta.eventHeading,
      answers: meta.answers,
      events: compactChatEvents(events),
      stopped: !ended,
      at: new Date().toISOString(),
    };
    appendScenarioChatTurn(meta.chatId, turn, eventId).then(
      () => log("info", "chat turn stored", { chatId: meta.chatId, lines: turn.events.length }),
      (error: unknown) =>
        log("error", "chat turn not stored", {
          chatId: meta.chatId,
          error: error instanceof Error ? error.message : String(error),
        }),
    );
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        readLines(true);
        store();
        controller.close();
        return;
      }
      buffer += decoder.decode(value, { stream: true });
      readLines(false);
      controller.enqueue(value);
    },
    async cancel(reason) {
      readLines(true);
      store();
      await reader.cancel(reason);
    },
  });
}
