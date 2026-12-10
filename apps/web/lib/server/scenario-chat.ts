// The scenario chat, server side (TASKS.md T7.14, T7.17). Claude (`scenario-chat-v4`, packages/ai)
// answers the person and uses the scenario builder of lib/server/scenarios.ts as its tools: find an
// event, draft with the engine rules, create a scenario, update the current one, read its details. Before
// it creates a scenario, Claude names the assets near the place and asks the person for the numbers. A
// chat keeps many scenarios: each create adds one, and an update changes the current one. Claude asks
// with the tool `ask_person`: the server checks the questions, the page shows them as a form, and the turn
// ends (status `asked`). The answers of the form come back as the result of that call. Creating and
// updating check the spec in the engine and calculate it at once. The engine checks each spec and
// calculates each number; Claude only chooses and changes the inputs (CLAUDE.md §6).
//
// The answer is a stream of JSON lines (`scenarioChatEventSchema`): Claude's text while it writes, each
// tool call, each new scenario and each new version, and at the end the messages of the turn. The
// browser keeps the conversation and the id of the current scenario, and sends them back with the next
// message; the server reads the scenario from `sim_run`. Each request counts its tokens in
// `llm_usage`. The chat has no daily token budget (user decision, 2026-12-10): the spend limit of the
// Anthropic Console is its only limit.
import "server-only";
import {
  askPersonInputSchema,
  type ChatContentBlock,
  type ChatMessage,
  type ChatToolResult,
  createChatClient,
  createScenarioInputSchema,
  draftScenariosInputSchema,
  findEventsInputSchema,
  findWeatherForecastsInputSchema,
  isAbortError,
  LlmError,
  runChatTurn,
  applyScenarioChanges,
  SCENARIO_CHAT_CLIENT_TOOLS,
  SCENARIO_CHAT_TASK,
  updateScenarioInputSchema,
} from "@grideye/ai";
import { event, simRun } from "@grideye/db";
import type { ScenarioRunResponse } from "@grideye/engine-client";
import {
  type ScenarioAnswer,
  type ScenarioChatBody,
  type ScenarioChatEvent,
  type ScenarioChatMessage,
  type ScenarioInputRow,
  type ScenarioQuestion,
  visibleQuestions,
} from "@grideye/shared";
import { and, desc, eq, ilike, or, type SQL, sql } from "drizzle-orm";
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
import { addLlmUsage } from "./llm-usage";
import {
  checkScenarioSpec,
  draftScenarios,
  EngineUnavailableError,
  EventNotFoundError,
  getScenarioRun,
  loadWeatherStart,
  placeInGridArea,
  runScenario,
  ScenarioRejectedError,
  type WeatherStart,
} from "./scenarios";
import { getWeatherForecast } from "./weather-forecast";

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

const SHOW_ORDER = { popup: 0, map: 1, noise: 2 } as const;

/**
 * The items of the newest weather forecast run (`scenario-chat-v6`) with every word of the query in the
 * hazard, the place or the country: the most urgent first (pop-up, map, noise), then the highest share.
 */
async function findWeatherForecasts(query: string) {
  const forecast = await getWeatherForecast();
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const items = forecast.items
    .filter((item) => {
      const text =
        `${item.label} ${item.kind.replaceAll("_", " ")} ${item.place} ${item.country}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => SHOW_ORDER[a.show] - SHOW_ORDER[b.show] || b.pct - a.pct)
    .slice(0, FIND_LIMIT);
  return {
    status: forecast.status,
    forecast_made_at: forecast.generatedAt,
    note: "Model output. probability_pct is the share of the ensemble members that reach the threshold on that day: a forecast probability that the weather reaches it, not a probability that an asset fails.",
    count: items.length,
    items: items.map((item) => ({
      id: item.id,
      hazard: item.label,
      place: item.place,
      country: item.country,
      day: item.day,
      probability_pct: item.pct,
      severe_pct: item.severePct ?? null,
      ics: item.ics ?? null,
      validation: item.validation ?? null,
      sop_level: item.sop.level ?? null,
      on_map: item.show !== "noise",
    })),
  };
}

/** The draft answer as Claude needs it: the specs and the trusted context, without the UI rows. */
function draftsForClaude(
  answer: ScenarioDraftAnswer,
  place?: { name: string },
  forecast?: WeatherStart["facts"],
) {
  const { draft, inputs } = answer;
  const context = draft.context;
  return {
    classified_as: draft.classified_as,
    note: draft.note,
    event: inputs.event,
    place: place ?? null,
    weather_forecast: forecast ?? null,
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
    on_the_page: "The page does not show the drafts: they are for you.",
  };
}

/** The run as Claude needs it. Code writes each number as text, so that Claude copies and never rounds. */
function runForClaude(answer: ScenarioRunAnswer, version: number) {
  const result: ScenarioRunResponse = answer.result;
  const { outputs } = result;
  const cost = outputs.elia_cost_eur;
  const lines = outputs.overloaded_lines.value;
  return {
    version,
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
    on_the_page:
      "The page shows this version as the current scenario at the right of the chat, with its inputs, grid impact, cost, actions and limits in sections that the person can open, and a button that runs it on the live map. The other scenarios of the chat stay on the page.",
  };
}

const COST_KIND = { operating: "operating cost", capex: "one-off capex", tariff: "tariff effect" };

/** The full result of the generated scenario, for get_scenario_details. Numbers as text, as above. */
function detailsForClaude(scenario: GeneratedScenario) {
  const { answer, version, inputs } = scenario;
  const { result } = answer;
  const flow = result.load_flow;
  const named = (line: { name: string; kv: number | null }) =>
    line.kv ? `${line.name} (${line.kv} kV)` : line.name;
  return {
    version,
    run_id: answer.runId,
    title: result.title,
    type_label: result.type_label,
    headline: result.headline,
    inputs: inputs.map((row) => ({
      input: row.label,
      value:
        row.value === null
          ? "not set"
          : `${typeof row.value === "number" ? formatNumber(row.value) : row.value}${row.unit ? ` ${row.unit}` : ""}`,
      source: row.source,
    })),
    cost_items: result.outputs.elia_cost_eur.breakdown.map((item) => ({
      item: item.item,
      value:
        item.unit === "EUR/MWh" ? `${formatSigned(item.value)} EUR/MWh` : formatEur(item.value),
      kind: COST_KIND[item.kind],
      formula: item.formula,
      source: item.source,
    })),
    price_rule: result.outputs.price_change_eur_mwh.formula ?? null,
    delay_cost: result.delay_finance
      ? {
          project: result.delay_finance.project_name ?? result.delay_finance.project_key,
          delay: `${formatNumber(result.delay_finance.delay_months)} months`,
          npv_loss: formatMillionEur(result.delay_finance.npv_loss_m_eur),
          capex_overrun: formatMillionEur(result.delay_finance.capex_overrun_m_eur),
          carrying_cost: formatMillionEur(result.delay_finance.delay_carrying_m_eur),
          model: result.delay_finance.model_version,
        }
      : null,
    actions: result.actions.actions.map((action) => ({
      rank: action.rank,
      action: action.action,
      owner: action.owner,
      when: action.horizon_label,
      at_stake:
        action.eur_at_stake === null
          ? null
          : `${formatEur(action.eur_at_stake)} (${action.eur_basis})`,
      why: action.why,
    })),
    evidence_gate_on: result.actions.gated,
    grid: flow
      ? {
          summary: flow.headline,
          out_of_service: flow.open_branches.map(named),
          reduced_rating: flow.derated_lines.map(
            (line) => `${named(line)} at ${formatNumber(line.remaining_rating_pct)}%`,
          ),
          substations_lost: flow.lost_substations.map((item) => `${item.name} (${item.kv} kV)`),
          plants_lost: flow.lost_plants,
          generation_trip: flow.generation_trip
            ? `${formatNumber(flow.generation_trip.mw)} MW in ${flow.generation_trip.country}`
            : null,
          lines_over_rating_before_the_scenario: flow.baseline_overloaded_lines,
          frequency: flow.frequency
            ? `lowest ${flow.frequency.nadir_hz.toFixed(3)} Hz after ${formatNumber(flow.frequency.nadir_at_s)} s for ${formatNumber(flow.frequency.loss_mw)} MW lost (${flow.frequency.cause}); load shedding: ${flow.frequency.load_shedding ? "yes" : "no"}`
            : null,
          unserved_load_range: flow.unserved_range
            ? `${formatNumber(flow.unserved_range.low_mw)} MW with backfeed to ${formatNumber(flow.unserved_range.high_mw)} MW without`
            : null,
          redispatch_by_tso: (flow.redispatch_by_tso ?? []).map(
            (item) => `${item.tso}: ${formatNumber(item.mwh)} MWh, ${formatEur(item.eur)}`,
          ),
          interconnector: flow.interconnector_outage
            ? `${flow.interconnector_outage.name}: ${formatNumber(flow.interconnector_outage.lost_import_mw)} MW`
            : null,
          n1_watch: flow.n1_watch
            ? `${flow.n1_watch.lines_above} lines at 70% or more (${flow.n1_watch.baseline_lines_above} before); new: ${
                flow.n1_watch.new_lines
                  .slice(0, 5)
                  .map((line) => named(line))
                  .join("; ") || "none"
              }`
            : null,
          largest_flow_changes: flow.largest_flow_changes
            .slice(0, 5)
            .map((line) =>
              line.out_of_service
                ? `${named(line)}: out of service`
                : `${named(line)}: loading ${formatNumber(line.base_loading_pct)}% to ${formatNumber(line.risk_loading_pct)}%`,
            ),
        }
      : null,
    assumptions: result.assumptions.map((item) => ({
      name: item.name,
      value: `${String(item.value)}${item.unit ? ` ${item.unit}` : ""}`,
      source: item.source,
    })),
    limits: [...new Set([...result.notes, ...(flow?.limitations ?? [])])],
    engines: result.engines,
  };
}

const json = (value: unknown) => JSON.stringify(value);

function toolError(message: string): ChatToolResult {
  return { content: message, isError: true };
}

/** One scenario of the conversation: its newest version, as the page shows it. */
interface GeneratedScenario {
  answer: ScenarioRunAnswer;
  version: number;
  inputs: ScenarioInputRow[];
}

const TOOL_LABELS: Record<string, string> = {
  find_events: "Looking for the event",
  find_weather_forecasts: "Looking for the weather forecast",
  draft_scenarios: "Drafting with the engine rules",
  create_scenario: "Creating a scenario and calculating it",
  update_scenario: "Updating the scenario and calculating it again",
  get_scenario_details: "Reading the details of the result",
};

/**
 * The tools of one turn. `emit` sends each new scenario and each new version to the page. `current` is
 * the scenario that the page showed as current when the person sent the message. An update changes the
 * current scenario; a create adds a scenario, which is then the current one.
 */
function toolRunner(
  emit: (event: ScenarioChatEvent) => void,
  current: () => Promise<GeneratedScenario | null>,
) {
  let scenario: GeneratedScenario | null | undefined;
  const state = {
    get: async () => {
      if (scenario === undefined) scenario = await current();
      return scenario;
    },
    set: (next: GeneratedScenario) => {
      scenario = next;
    },
  };
  return async (name: string, input: unknown, id: string): Promise<ChatToolResult> => {
    const label = TOOL_LABELS[name] ?? `Calling ${name}`;
    emit({ type: "tool", id, name, phase: "start", label });
    const result = await runTool(name, input, id, emit, state).catch((error: unknown) => {
      log("error", "a tool failed", {
        tool: name,
        error: error instanceof Error ? error.message : String(error),
      });
      return toolError("The tool failed. Tell the person that this step is not available now.");
    });
    emit({ type: "tool", id, name, phase: "end", label, ok: !result.isError });
    return result;
  };
}

/** Checks a spec in the engine, calculates it and stores the run: one new version of the scenario. */
async function calculateVersion(
  spec: Record<string, unknown>,
  version: number,
): Promise<GeneratedScenario> {
  const proposal = await checkScenarioSpec(spec);
  const answer = await runScenario({ spec: proposal.spec as Record<string, unknown> });
  return { answer, version, inputs: proposal.params };
}

async function runTool(
  name: string,
  input: unknown,
  id: string,
  emit: (event: ScenarioChatEvent) => void,
  state: {
    get: () => Promise<GeneratedScenario | null>;
    set: (next: GeneratedScenario) => void;
  },
): Promise<ChatToolResult> {
  switch (name) {
    case "find_events": {
      const parsed = findEventsInputSchema.safeParse(input);
      if (!parsed.success) return toolError("The input is not valid: give a query text.");
      const events = await findEvents(parsed.data.query);
      return { content: json({ events, count: events.length }) };
    }
    case "find_weather_forecasts": {
      const parsed = findWeatherForecastsInputSchema.safeParse(input);
      if (!parsed.success) return toolError("The input is not valid: give a query text.");
      return { content: json(await findWeatherForecasts(parsed.data.query)) };
    }
    case "draft_scenarios": {
      const parsed = draftScenariosInputSchema.safeParse(input);
      if (!parsed.success) {
        return toolError(
          "The input is not valid: give a request text, and an event id, a weather forecast id (wx-...) or null.",
        );
      }
      const text = parsed.data.request.trim();
      const eventId = parsed.data.event_id ?? undefined;
      const weatherId = eventId ? undefined : (parsed.data.weather_id ?? undefined);
      // The start of a what-if from a forecast: the server reads the stored item and its place.
      const weather = weatherId ? await loadWeatherStart(weatherId) : null;
      if (weatherId && !weather) {
        return toolError(
          "GRIDEYE has no stored forecast item with this id. Call find_weather_forecasts for the items of the newest forecast.",
        );
      }
      // The place of a what-if with no event: Claude gives its coordinates, code checks the range.
      const place = eventId || weather ? undefined : (parsed.data.place ?? undefined);
      if (!text && !eventId && !weather) return toolError("Give a request text or an event id.");
      if (place && !placeInGridArea(place)) {
        return toolError(
          "The place is outside the area of the grid model (Europe). Check its coordinates, or draft without a place.",
        );
      }
      try {
        const answer = await draftScenarios(
          { text: text || weather?.context.title || undefined, eventId },
          place,
          weather?.context,
        );
        return { content: json(draftsForClaude(answer, place, weather?.facts)) };
      } catch (error) {
        return engineToolError(error);
      }
    }
    case "create_scenario": {
      const parsed = createScenarioInputSchema.safeParse(input);
      if (!parsed.success) return toolError("The input is not valid: give the spec as an object.");
      try {
        const next = await calculateVersion(parsed.data.spec, 1);
        state.set(next);
        emit({ type: "scenario", id, action: "created", ...next });
        return { content: json(runForClaude(next.answer, next.version)) };
      } catch (error) {
        return engineToolError(error);
      }
    }
    case "update_scenario": {
      const parsed = updateScenarioInputSchema.safeParse(input);
      if (!parsed.success) {
        return toolError(
          `The changes are not valid: ${parsed.error.issues
            .slice(0, 3)
            .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
            .join("; ")}.`,
        );
      }
      const scenario = await state.get();
      if (!scenario) return toolError("There is no generated scenario yet: call create_scenario.");
      const spec = applyScenarioChanges(
        scenario.answer.result.spec as Record<string, unknown>,
        parsed.data.changes,
      );
      try {
        const next = await calculateVersion(spec, scenario.version + 1);
        state.set(next);
        emit({ type: "scenario", id, action: "updated", ...next });
        return { content: json(runForClaude(next.answer, next.version)) };
      } catch (error) {
        return engineToolError(error);
      }
    }
    case "get_scenario_details": {
      const scenario = await state.get();
      if (!scenario) return toolError("There is no generated scenario yet: call create_scenario.");
      return { content: json(detailsForClaude(scenario)) };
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

/** A title or a headline inside a tag of the user message: no angle brackets, so it cannot close it. */
const tagText = (text: string) => text.replaceAll(/[<>]/g, " ");

/**
 * The new user message: the person's text, the event that the person selected on the page, and the
 * scenario that the page shows as current (`scenario-chat-v3`: a chat can have many). The server reads
 * the event and the scenario from the database: the browser sends only their ids.
 */
async function userMessage(body: ScenarioChatBody): Promise<string> {
  const db = getDb();
  const [selected, current] = await Promise.all([
    body.eventId
      ? db
          .select({ headline: event.headline, title: event.title })
          .from(event)
          .where(eq(event.id, body.eventId))
          .limit(1)
      : [],
    body.currentRunId
      ? db
          .select({ title: sql<string | null>`${simRun.outputs}->>'title'` })
          .from(simRun)
          .where(eq(simRun.id, body.currentRunId))
          .limit(1)
      : [],
  ]);
  const parts = body.message ? [body.message] : [];
  const row = selected[0];
  if (body.eventId && row) {
    const heading = tagText(row.headline ?? row.title);
    parts.push(`<selected_event id="${body.eventId}">${heading}</selected_event>`);
  }
  const run = current[0];
  if (body.currentRunId && run) {
    const title = tagText(run.title ?? "Scenario");
    parts.push(
      `<current_scenario run_id="${body.currentRunId}" version="${body.currentVersion ?? 1}">${title}</current_scenario>`,
    );
  }
  return parts.join("\n\n");
}

// ─── Questions (ask_person) ─────────────────────────────────────────────────────────────────────

/**
 * Checks the questions of an `ask_person` call and gives them to the page. Null: the page has them, and
 * the turn stops. A result: the questions are not valid, and Claude gets the reason.
 */
function questionAsker(emit: (event: ScenarioChatEvent) => void) {
  return async (_name: string, input: unknown, id: string): Promise<ChatToolResult | null> => {
    const parsed = askPersonInputSchema.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return toolError(
        `The questions are not valid: ${issue?.path.join(".") ?? ""} ${issue?.message ?? ""}. Call ask_person again with valid questions.`,
      );
    }
    const { intro, questions } = parsed.data;
    emit({ type: "questions", id, questions, ...(intro ? { intro } : {}) });
    return null;
  };
}

/** The questions of the `ask_person` call with this id in the last answer of the conversation. */
function askedQuestions(
  history: readonly ChatMessage[],
  toolUseId: string,
): ScenarioQuestion[] | null {
  const last = history.at(-1);
  if (last?.role !== "assistant" || typeof last.content === "string") return null;
  const call = last.content.find(
    (block): block is Extract<ChatContentBlock, { type: "tool_use" }> =>
      block.type === "tool_use" && block.id === toolUseId && block.name === "ask_person",
  );
  const parsed = askPersonInputSchema.safeParse(call?.input);
  return parsed.success ? parsed.data.questions : null;
}

export class ReplyNotValidError extends Error {}

/** The answer of the person to one question, as text for Claude. Throws when it does not fit. */
function answerFor(question: ScenarioQuestion, answer: ScenarioAnswer | undefined) {
  const base = { id: question.id, question: question.question };
  if (!answer)
    return {
      ...base,
      answer: "no answer: use the default",
      default: question.options[question.default]?.label,
    };
  if (answer.option === null) {
    if (!answer.text) throw new ReplyNotValidError(`Write an answer to "${question.header}".`);
    return { ...base, own_words: answer.text };
  }
  const option = question.options[answer.option];
  if (!option) throw new ReplyNotValidError(`Choose an option of "${question.header}".`);
  if (!option.input) return { ...base, answer: option.label };
  const { value } = answer;
  const { min, max, unit } = option.input;
  if (value === null || (min !== undefined && value < min) || (max !== undefined && value > max)) {
    const range = [min, max].every((end) => end !== undefined) ? ` from ${min} to ${max}` : "";
    throw new ReplyNotValidError(`Give a number${range} ${unit} for "${question.header}".`);
  }
  return { ...base, answer: option.label, value, unit };
}

/**
 * The first blocks of the user message after `ask_person`: the result of the call (the answers of the
 * form), or a note that the person closed the form and wrote a message.
 */
function replyBlocks(body: ScenarioChatBody): ChatContentBlock[] {
  const reply = body.reply;
  if (!reply) return [];
  if (reply.answers.length === 0) {
    return [
      {
        type: "tool_result",
        tool_use_id: reply.toolUseId,
        content: "The person closed the form without an answer and wrote the message that follows.",
      },
    ];
  }
  const questions = askedQuestions(body.history as ChatMessage[], reply.toolUseId);
  if (!questions)
    throw new ReplyNotValidError("These questions are no longer open. Write a message.");
  const byId = new Map(reply.answers.map((answer) => [answer.questionId, answer]));
  // A question with `showIf` counts only when the person saw it: the answers decide which steps showed.
  const shown = visibleQuestions(questions, (id) => {
    const answer = byId.get(id);
    return answer ? answer.option : questions.find((question) => question.id === id)?.default;
  });
  const answers = shown.map((question) => answerFor(question, byId.get(question.id)));
  return [
    { type: "tool_result", tool_use_id: reply.toolUseId, content: JSON.stringify({ answers }) },
  ];
}

/**
 * The new user message: a plain text, or after `ask_person` the result of the call first, then the text
 * (the API wants each tool result at the start of the next user message).
 */
async function userContent(body: ScenarioChatBody): Promise<string | ChatContentBlock[]> {
  const text = await userMessage(body);
  if (!body.reply) return text;
  const blocks = replyBlocks(body);
  return text ? [...blocks, { type: "text", text }] : blocks;
}

/**
 * The current scenario of the page, from `sim_run`. Its input rows come from the engine
 * check again, because the run does not store them. Null: no scenario, or a run that is gone.
 */
async function currentScenario(body: ScenarioChatBody): Promise<GeneratedScenario | null> {
  if (!body.currentRunId) return null;
  const answer = await getScenarioRun(body.currentRunId);
  if (!answer) return null;
  const proposal = await checkScenarioSpec(answer.result.spec as Record<string, unknown>).catch(
    () => null,
  );
  return { answer, version: body.currentVersion ?? 1, inputs: proposal?.params ?? [] };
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
      try {
        if (!env.ANTHROPIC_API_KEY) {
          emit({ type: "error", message: "The chat is off: the server has no ANTHROPIC_API_KEY." });
          return close();
        }
        client ??= createChatClient(env.ANTHROPIC_API_KEY);
        const result = await runChatTurn({
          client,
          model: env.LLM_MODEL_SCENARIO,
          effort: env.LLM_EFFORT_SCENARIO,
          // The browser sends back what earlier turns gave it. The API checks the blocks.
          history: body.history as ChatMessage[],
          user: await userContent(body),
          runTool: toolRunner(emit, () => currentScenario(body)),
          clientTools: SCENARIO_CHAT_CLIENT_TOOLS,
          askClient: questionAsker(emit),
          emit,
          onUsage: (usage, model) => addLlmUsage(SCENARIO_CHAT_TASK, model, usage),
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
        if (error instanceof ReplyNotValidError) {
          emit({ type: "error", message: error.message });
        } else if (error instanceof LlmError) {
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
