// The scenario chat, server side (TASKS.md T7.14). Claude (`scenario-chat-v1`, packages/ai) answers
// the person and uses the scenario builder of lib/server/scenarios.ts as its tools: find an event,
// draft with the engine rules, calculate in the engine. The engine checks each spec and calculates each
// number; Claude only chooses and changes the inputs (CLAUDE.md §6).
//
// The answer is a stream of JSON lines (`scenarioChatEventSchema`): Claude's text while it writes, each
// tool call, the drafts and the runs for the page, and at the end the messages of the turn. The browser
// keeps the conversation and sends it back with the next message. Each request counts its tokens in
// `llm_usage`, and the chat stops at the daily budget (`LLM_DAILY_TOKEN_BUDGET_SCENARIO`).
import "server-only";
import {
  type ChatMessage,
  type ChatToolResult,
  calculateScenarioInputSchema,
  createChatClient,
  draftScenariosInputSchema,
  findEventsInputSchema,
  isAbortError,
  LlmError,
  runChatTurn,
  SCENARIO_CHAT_TASK,
} from "@grideye/ai";
import { event } from "@grideye/db";
import type { ScenarioRunResponse } from "@grideye/engine-client";
import type { ScenarioChatBody, ScenarioChatEvent, ScenarioChatMessage } from "@grideye/shared";
import { and, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import {
  formatDuration,
  formatEur,
  formatMillionEur,
  formatNumber,
  formatSigned,
} from "@/components/scenarios/scenario-text";
import type { ScenarioDraftAnswer, ScenarioRunAnswer } from "@/lib/queries/scenarios";
import { getDb } from "./db";
import { getEnv } from "./env";
import { addLlmUsage, llmTokensUsedToday } from "./llm-usage";
import {
  draftScenarios,
  EngineUnavailableError,
  EventNotFoundError,
  getScenarioRun,
  runScenario,
  ScenarioRejectedError,
} from "./scenarios";

const FIND_LIMIT = 8;
const MAX_ROUNDS = 6;

let client: ReturnType<typeof createChatClient> | null = null;

/** False: no ANTHROPIC_API_KEY, so the page says that the chat is off. */
export function scenarioChatEnabled(): boolean {
  return Boolean(getEnv().ANTHROPIC_API_KEY);
}

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  // One JSON log line (CLAUDE.md §9). Never the conversation text and never the key.
  console[level === "info" ? "log" : level](
    JSON.stringify({ level, service: "web", route: "POST /api/scenario-chat", msg, ...extra }),
  );
}

// ─── Tools ──────────────────────────────────────────────────────────────────────────────────────

/** The active events, the newest first, with the words of the query in a text or the place. */
async function findEvents(query: string) {
  const words = query
    .trim()
    .replaceAll(/[%_\\]/g, " ")
    .trim();
  const filters: SQL[] = [eq(event.status, "active")];
  if (words) {
    const pattern = `%${words}%`;
    const match = or(
      ilike(event.headline, pattern),
      ilike(event.title, pattern),
      ilike(event.summary, pattern),
      ilike(event.placeName, pattern),
    );
    if (match) filters.push(match);
  }
  const rows = await getDb()
    .select({
      id: event.id,
      headline: event.headline,
      title: event.title,
      kind: event.kind,
      place: event.placeName,
      country: event.country,
      precision: event.locationPrecision,
      firstSeen: event.firstSeenAt,
    })
    .from(event)
    .where(and(...filters))
    .orderBy(desc(event.lastSeenAt))
    .limit(FIND_LIMIT);
  return rows.map((row) => ({
    id: row.id,
    headline: row.headline ?? row.title,
    kind: row.kind,
    place: [row.place, row.country].filter(Boolean).join(", ") || null,
    place_precision: row.precision,
    first_seen: new Date(row.firstSeen).toISOString().slice(0, 10),
  }));
}

/** The draft answer as Claude needs it: the specs and the trusted context, without the UI rows. */
function draftsForClaude(answer: ScenarioDraftAnswer) {
  const { draft, inputs } = answer;
  const context = draft.context;
  return {
    classified_as: draft.classified_as,
    note: draft.note,
    event: inputs.event,
    drafts: draft.proposals.map((proposal, index) => ({
      draft: index + 1,
      title: proposal.title,
      type_label: proposal.type_label,
      spec: proposal.spec,
    })),
    context: {
      nearest_substation: context.nearest_substation,
      lines_at_substation: context.lines_at_substation.slice(0, 10).map((line) => ({
        line_id: line.id,
        name: line.name,
        kv: line.kv,
        countries: line.countries,
        distance_km: line.distance_km,
      })),
      plants_near: context.plants_near.slice(0, 10),
      hosting_capacity_for_new_loads: Object.fromEntries(
        Object.entries(context.hosting_capacity).map(([country, rows]) => [
          country,
          rows.slice(0, 5).map((row) => ({
            bus_id: row.bus_id,
            name: row.name,
            kv: row.kv,
            lat: row.lat,
            lon: row.lon,
            hosting_capacity_mw: row.hosting_capacity_n0_mw,
          })),
        ]),
      ),
      tracked_projects: context.projects.map((item) => ({
        project_key: item.key,
        name: item.name,
      })),
    },
    on_the_page: "The page shows these drafts, each with a button to calculate it.",
  };
}

/** The run as Claude needs it. Code writes each number as text, so that Claude copies and never rounds. */
function runForClaude(answer: ScenarioRunAnswer) {
  const result: ScenarioRunResponse = answer.result;
  const { outputs } = result;
  const cost = outputs.elia_cost_eur;
  const lines = outputs.overloaded_lines.value;
  return {
    run_id: answer.runId,
    title: result.title,
    type_label: result.type_label,
    headline: result.headline,
    spec: result.spec,
    outputs: {
      cost_for_elia:
        cost.value === null
          ? "not calculated for this scenario"
          : `${formatEur(cost.value)} over ${formatDuration(cost.period_hours)}, as operating cost${
              cost.one_off_capex_eur
                ? `; one-off grid capex ${formatEur(cost.one_off_capex_eur)}, not added to it`
                : ""
            }`,
      new_overloaded_lines:
        lines == null
          ? "not calculated for this scenario"
          : lines.length === 0
            ? "none"
            : lines.slice(0, 5).map((line) => ({
                name: line.name,
                kv: line.kv,
                loading: `${formatNumber(line.loading_pct)}% of its rating (baseline ${formatNumber(line.base_loading_pct)}%)`,
              })),
      new_overloaded_line_count: lines == null ? null : lines.length,
      unserved_energy:
        outputs.unserved_mwh.value === null
          ? "not calculated for this scenario"
          : `${formatNumber(outputs.unserved_mwh.value)} MWh`,
      price_change:
        outputs.price_change_eur_mwh.value == null
          ? "not calculated for this scenario"
          : `${Object.entries(outputs.price_change_eur_mwh.value)
              .map(([zone, value]) => `${zone} ${formatSigned(value)}`)
              .join(", ")} EUR/MWh on the day-ahead price`,
      tariff_effect:
        outputs.tariff_eur_mwh.value === null
          ? "not calculated for this scenario"
          : `${formatSigned(outputs.tariff_eur_mwh.value)} EUR/MWh on the Belgian transmission tariffs`,
    },
    delay_cost: result.delay_finance
      ? {
          project: result.delay_finance.project_name ?? result.delay_finance.project_key,
          npv_loss: formatMillionEur(result.delay_finance.npv_loss_m_eur),
          capex_overrun: formatMillionEur(result.delay_finance.capex_overrun_m_eur),
        }
      : null,
    actions: result.actions.actions.slice(0, 3).map((action) => ({
      rank: action.rank,
      action: action.action,
      owner: action.owner,
      when: action.horizon_label,
    })),
    evidence_gate_on: result.actions.gated,
    limits: result.notes.slice(0, 4),
    engines: result.engines,
    on_the_page: "The page shows the full result next to the chat.",
  };
}

const json = (value: unknown) => JSON.stringify(value);

function toolError(message: string): ChatToolResult {
  return { content: message, isError: true };
}

/** The tools of one turn. `emit` sends the drafts and the runs to the page. */
function toolRunner(emit: (event: ScenarioChatEvent) => void) {
  return async (name: string, input: unknown, id: string): Promise<ChatToolResult> => {
    const label =
      name === "find_events"
        ? "Looking for the event"
        : name === "draft_scenarios"
          ? "Drafting scenarios with the engine rules"
          : name === "calculate_scenario"
            ? "Calculating the scenario in the engine"
            : `Calling ${name}`;
    emit({ type: "tool", id, phase: "start", label });
    const result = await runTool(name, input, id, emit).catch((error: unknown) => {
      log("error", "a tool failed", {
        tool: name,
        error: error instanceof Error ? error.message : String(error),
      });
      return toolError("The tool failed. Tell the person that this step is not available now.");
    });
    emit({ type: "tool", id, phase: "end", label, ok: !result.isError });
    return result;
  };
}

async function runTool(
  name: string,
  input: unknown,
  id: string,
  emit: (event: ScenarioChatEvent) => void,
): Promise<ChatToolResult> {
  switch (name) {
    case "find_events": {
      const parsed = findEventsInputSchema.safeParse(input);
      if (!parsed.success) return toolError("The input is not valid: give a query text.");
      const events = await findEvents(parsed.data.query);
      return { content: json({ events, count: events.length }) };
    }
    case "draft_scenarios": {
      const parsed = draftScenariosInputSchema.safeParse(input);
      if (!parsed.success) {
        return toolError("The input is not valid: give a request text and an event id or null.");
      }
      const text = parsed.data.request.trim();
      const eventId = parsed.data.event_id ?? undefined;
      if (!text && !eventId) return toolError("Give a request text or an event id.");
      try {
        const answer = await draftScenarios({ text: text || undefined, eventId });
        emit({ type: "drafts", id, answer });
        return { content: json(draftsForClaude(answer)) };
      } catch (error) {
        return engineToolError(error);
      }
    }
    case "calculate_scenario": {
      const parsed = calculateScenarioInputSchema.safeParse(input);
      if (!parsed.success) return toolError("The input is not valid: give the spec as an object.");
      try {
        const answer = await runScenario({ spec: parsed.data.spec });
        emit({ type: "run", id, answer });
        return { content: json(runForClaude(answer)) };
      } catch (error) {
        return engineToolError(error);
      }
    }
    default:
      return toolError(`There is no tool with the name ${name}.`);
  }
}

function engineToolError(error: unknown): ChatToolResult {
  if (error instanceof ScenarioRejectedError) {
    return toolError(`The engine did not accept the spec: ${error.message}`);
  }
  if (error instanceof EventNotFoundError) return toolError("GRIDEYE has no event with this id.");
  if (error instanceof EngineUnavailableError) {
    log("warn", "the engine is not available", { error: error.message });
    return toolError("The engine is not available now. Tell the person to try again later.");
  }
  throw error;
}

// ─── The turn ───────────────────────────────────────────────────────────────────────────────────

/**
 * The new user message: the person's text, the event that the person selected on the page, and the
 * runs that the person calculated with a button since the last message. The server reads the event and
 * the runs from the database: the browser sends only their ids.
 */
async function userMessage(body: ScenarioChatBody): Promise<string> {
  const parts = [body.message];
  if (body.eventId) {
    const [row] = await getDb()
      .select({ headline: event.headline, title: event.title })
      .from(event)
      .where(eq(event.id, body.eventId))
      .limit(1);
    if (row) {
      const heading = (row.headline ?? row.title).replaceAll(/[<>]/g, " ");
      parts.push(`<selected_event id="${body.eventId}">${heading}</selected_event>`);
    }
  }
  const runs = await Promise.all(body.calculatedRunIds.map((runId) => getScenarioRun(runId)));
  for (const run of runs) {
    if (!run) continue;
    const { title, headline, spec } = runForClaude(run);
    parts.push(
      `<calculated_on_page run_id="${run.runId}">${json({ title, headline, spec })}</calculated_on_page>`,
    );
  }
  return parts.join("\n\n");
}

function llmErrorText(error: LlmError): string {
  switch (error.kind) {
    case "auth":
      return "The Anthropic API refused the key of this server. Check ANTHROPIC_API_KEY.";
    case "rate_limit":
    case "overloaded":
    case "connection":
      return "Claude is not available now. Try again in a minute.";
    default:
      return "Claude did not accept the request. Start a new conversation and try again.";
  }
}

/** One turn of the chat as a stream of JSON lines. */
export function scenarioChatStream(body: ScenarioChatBody, signal: AbortSignal): ReadableStream {
  const encoder = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      let open = true;
      const emit = (item: ScenarioChatEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(item)}\n`));
        } catch {
          open = false;
        }
      };
      const close = () => {
        if (!open) return;
        open = false;
        controller.close();
      };

      const env = getEnv();
      const budget = env.LLM_DAILY_TOKEN_BUDGET_SCENARIO;
      try {
        if (!env.ANTHROPIC_API_KEY) {
          emit({ type: "error", message: "The chat is off: the server has no ANTHROPIC_API_KEY." });
          return close();
        }
        const used = await llmTokensUsedToday(SCENARIO_CHAT_TASK);
        if (used >= budget) {
          emit({
            type: "error",
            message:
              "The chat used its token budget for today. It works again after midnight UTC. The page /operations/scenarios works without Claude.",
          });
          return close();
        }
        client ??= createChatClient(env.ANTHROPIC_API_KEY);
        const result = await runChatTurn({
          client,
          model: env.LLM_MODEL_SCENARIO,
          effort: env.LLM_EFFORT_SCENARIO,
          // The browser sends back what earlier turns gave it. The API checks the blocks.
          history: body.history as ChatMessage[],
          user: await userMessage(body),
          runTool: toolRunner(emit),
          emit,
          onUsage: (usage, model) => addLlmUsage(SCENARIO_CHAT_TASK, model, usage),
          mayContinue: async () => (await llmTokensUsedToday(SCENARIO_CHAT_TASK)) < budget,
          maxRounds: MAX_ROUNDS,
          signal,
        });
        log("info", "a chat turn ended", {
          status: result.status,
          model: result.servedBy,
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          cacheReadTokens: result.usage.cacheReadTokens,
        });
        emit({
          type: "done",
          status: result.status,
          // The Messages API form, unchanged: the browser sends it back with the next message.
          messages: result.messages as unknown as ScenarioChatMessage[],
        });
      } catch (error) {
        if (isAbortError(error) || signal.aborted) return close();
        if (error instanceof LlmError) {
          log("warn", "the Claude request failed", { kind: error.kind, error: error.message });
          emit({ type: "error", message: llmErrorText(error) });
        } else {
          log("error", "the chat turn failed", {
            error: error instanceof Error ? error.message : String(error),
          });
          emit({ type: "error", message: "The chat is not available now." });
        }
      }
      close();
    },
  });
}
