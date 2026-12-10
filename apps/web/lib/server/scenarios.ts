// Scenario builder, server side (TASKS.md T6.6). The engine is stateless (CLAUDE.md §7): this module
// reads the GRIDEYE data that a scenario needs (the event, the tracked projects, the stored load), sends
// it with the request to the engine, and stores each run in `sim_run`.
// A scenario is interactive (a run takes less than a second), so the web server calls the engine
// directly, not through the `engine` queue (user decision, 2026-12-09).
// Drafts: `draftScenarios` gives the rule drafts of the engine (the scenario chat of T7.14 uses it).
// `draftScenariosWithClaude` (`POST /api/scenarios/draft`) asks Claude first (`scenario-draft-v1`), checks
// Claude's drafts in the engine, and keeps the rule drafts when Claude gives no valid draft.
// Each result is model output, never live data. The texts of an event are data for the engine's rules
// and for Claude.
import "server-only";
import { createHash } from "node:crypto";
import {
  createClaudeClient,
  createScenarioDrafter,
  LlmError,
  promptContext,
  SCENARIO_DRAFT_PROMPT_VERSION,
  type ScenarioDrafter,
  toScenarioSpecs,
} from "@grideye/ai";
import { event, observation, project, series, simRun, weatherItem, weatherRun } from "@grideye/db";
import {
  ENGINE_PATHS,
  type EventContext,
  type GridContext,
  type ProjectKind,
  type Proposal,
  type ScenarioCheckResponse,
  type ScenarioDraftRequest,
  type ScenarioDraftResponse,
  type ScenarioFollowupRequest,
  type ScenarioFollowupResponse,
  type ScenarioRunRequest,
  type ScenarioRunResponse,
  type ScenarioSpec,
  type TrackedProject,
  type ScenarioZonalRequest,
  type ZonalResponse,
} from "@grideye/engine-client";
import {
  eventKindSchema,
  type MapFlowFieldAnswer,
  mapFlowFieldSchema,
  SCENARIO_RUN_KIND,
  type ScenarioDraftBody,
  type ScenarioFollowupBody,
  type ScenarioInputs,
  type ScenarioRunBody,
  type ScenarioRunListQuery,
  type ScenarioRunListResponse,
  scenarioInputsSchema,
  scenarioRunAnswerSchema,
  scenarioRunListResponseSchema,
  TRACKED_PROJECTS,
} from "@grideye/shared";
import { and, desc, eq, ilike, inArray, ne, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import type { ScenarioDraftAnswer, ScenarioRunAnswer } from "@/lib/queries/scenarios";
import { getDb } from "./db";
import { getEnv } from "./env";
import { webLlmStore } from "./llm-store";
import { zoneForecast } from "./weather";

const ENGINE_TIMEOUT_MS = 20_000;
const DRAFT_LIMIT = 3;
/** At most this many words of a search text count. */
const SEARCH_MAX_WORDS = 8;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The engine did not accept the scenario (HTTP 422). The message says why, for the person. */
export class ScenarioRejectedError extends Error {
  override readonly name = "ScenarioRejectedError";
}

/** The engine gave no usable answer: it does not run, it was too slow, or it failed. */
export class EngineUnavailableError extends Error {
  override readonly name = "EngineUnavailableError";
}

/** The request names an event that the database does not have. */
export class EventNotFoundError extends Error {
  override readonly name = "EventNotFoundError";
}

// ─── Engine call ────────────────────────────────────────────────────────────────────────────────

const engineAnswerSchema = z.looseObject({
  engine_version: z.string(),
  data_origin: z.literal("model"),
});

// FastAPI: `detail` is a text (our own checks) or a list of field errors (the Pydantic contract).
const engineErrorSchema = z.object({
  detail: z.union([
    z.string(),
    z.array(z.looseObject({ loc: z.array(z.union([z.string(), z.number()])), msg: z.string() })),
  ]),
});

function rejectionText(body: unknown): string {
  const parsed = engineErrorSchema.safeParse(body);
  if (!parsed.success) return "The engine did not accept the scenario.";
  const { detail } = parsed.data;
  if (typeof detail === "string") return detail;
  return detail
    .slice(0, 3)
    .map((item) => {
      const field = item.loc.filter((part) => part !== "body").join(".");
      return field ? `${field}: ${item.msg}` : item.msg;
    })
    .join("; ");
}

/**
 * One POST to the engine. The answer is the engine's Pydantic model (the contract of
 * @grideye/engine-client); this function checks only that it is an engine answer with model origin.
 */
async function callEngine<T>(
  path: string,
  body: unknown,
  timeoutMs = ENGINE_TIMEOUT_MS,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(new URL(path, getEnv().ENGINE_URL), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new EngineUnavailableError(
      `no answer from the engine: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (response.status === 422) {
    throw new ScenarioRejectedError(rejectionText(await response.json().catch(() => null)));
  }
  if (!response.ok) throw new EngineUnavailableError(`the engine answered HTTP ${response.status}`);
  const answer: unknown = await response.json().catch(() => null);
  if (!engineAnswerSchema.safeParse(answer).success) {
    throw new EngineUnavailableError("the answer is not an engine answer with model origin");
  }
  return answer as T;
}

// ─── GRIDEYE data for the request ───────────────────────────────────────────────────────────────

const PRECISE = new Set(["exact", "street", "city"]);

const cut = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text);

interface LoadedEvent {
  context: EventContext;
  note: NonNullable<ScenarioInputs["event"]>;
}

/** The event as the engine needs it. Null: no such event (a merged event has no story of its own). */
async function loadEvent(eventId: string): Promise<LoadedEvent | null> {
  const [row] = await getDb()
    .select({
      id: event.id,
      title: event.title,
      headline: event.headline,
      summary: event.summary,
      kind: event.kind,
      categories: event.categories,
      evidenceStatus: event.evidenceStatus,
      legalStage: event.legalStage,
      precision: event.locationPrecision,
      latitude: sql<number | null>`ST_Y(ST_Centroid(${event.location}))`,
      longitude: sql<number | null>`ST_X(ST_Centroid(${event.location}))`,
      basis: sql<string | null>`${event.classification}->'location'->>'basis'`,
    })
    .from(event)
    .where(and(eq(event.id, eventId), ne(event.status, "merged")))
    .limit(1);
  if (!row) return null;

  const hasPoint = row.latitude !== null && row.longitude !== null;
  // The engine looks for the grid assets near the point. That is correct only when the point is the
  // place of the event: not the centre of a region or a country, and not the seat of the authority or
  // the company that acted (classify-v4, `basis`).
  const usePoint = hasPoint && PRECISE.has(row.precision) && row.basis === "event_place";
  const heading = row.headline ?? row.title;
  const kind = eventKindSchema.safeParse(row.kind);
  return {
    context: {
      id: row.id,
      title: cut(heading, 300),
      summary: cut(row.summary ?? "", 2000),
      kind: kind.success ? kind.data : null,
      categories: row.categories.slice(0, 20),
      evidence_status: row.evidenceStatus,
      legal_stage: row.legalStage,
      lat: usePoint ? row.latitude : null,
      lon: usePoint ? row.longitude : null,
      location_precision: row.precision,
    },
    note: { id: row.id, heading, point: usePoint ? "sent" : hasPoint ? "not_precise" : "none" },
  };
}

/**
 * The engine kind of each tracked project, for the time when the registry has no rows (TASKS.md T3.2 is
 * open). The kind selects the illustrative budget of the delay cost (`delay-cost-v1`), so a wrong kind
 * gives a wrong order of magnitude. Remove this map when the registry seed exists.
 */
const WATCHLIST_KIND: Record<string, ProjectKind> = {
  "princess-elisabeth-island": "offshore_hub",
  nautilus: "interconnector",
  tritonlink: "interconnector",
  suedostlink: "onshore_hvdc",
};

/** `project.type` of the registry (free text) to the four kinds that the engine knows. */
function kindOfType(type: string): ProjectKind {
  const low = type.toLowerCase();
  if (low.includes("offshore")) return "offshore_hub";
  if (low.includes("interconnector")) return "interconnector";
  if (low.includes("hvdc")) return "onshore_hvdc";
  return "onshore_line";
}

async function trackedProjects(): Promise<{
  items: TrackedProject[];
  origin: ScenarioInputs["projects"]["origin"];
}> {
  const rows = await getDb()
    .select({
      key: project.key,
      name: project.name,
      aliases: project.aliases,
      type: project.type,
      latitude: sql<number | null>`ST_Y(ST_Centroid(${project.geometry}))`,
      longitude: sql<number | null>`ST_X(ST_Centroid(${project.geometry}))`,
    })
    .from(project)
    .orderBy(project.key)
    .limit(100);
  if (rows.length > 0) {
    return {
      origin: "registry",
      items: rows.map((row) => ({
        key: cut(row.key, 100),
        name: cut(row.name, 200),
        kind: kindOfType(row.type),
        terms: row.aliases.slice(0, 30),
        lat: row.latitude,
        lon: row.longitude,
      })),
    };
  }
  // No registry seed yet: only the names of the tracked projects. A project then has no place, so the
  // engine cannot say that it is near an event.
  return {
    origin: "watchlist",
    items: TRACKED_PROJECTS.map((item) => ({
      key: item.key,
      name: item.name,
      kind: WATCHLIST_KIND[item.key] ?? "onshore_line",
      terms: [],
    })),
  };
}

/** The load series of each country of the grid model (`<cc>.load`, total load in MW). */
const LOAD_SERIES = ["be.load", "de.load", "fr.load", "nl.load"] as const;
/** A stored load older than this is not the load of now: the engine then balances to its own generation. */
const LOAD_MAX_AGE_HOURS = 24;

/**
 * The stored load of each country: the newest `observation` of its load series at or before now
 * (`grid-load-v1`). Now these are the series of the market snapshot (DE, FR, NL; Energy-Charts, 24 Nov to
 * 10 Dec 2026, `data_origin` reference). No source stores the Belgian load yet (TASKS.md T1.11), so the
 * tariff effect stays off. A country with no value, or a value older than LOAD_MAX_AGE_HOURS, is left
 * out: the engine then balances the load of that country to the generation of its own model.
 */
async function gridContext(now: Date = new Date()): Promise<{
  grid: GridContext;
  loadCountries: string[];
  loadAsOf: string | null;
}> {
  const rows = await getDb()
    .select({
      key: series.key,
      value: sql<number | null>`(
        select ${observation.value} from ${observation}
        where ${observation.seriesId} = ${series.id} and ${observation.ts} <= ${now.toISOString()}
        order by ${observation.ts} desc limit 1)`,
      ts: sql<string | null>`(
        select ${observation.ts} from ${observation}
        where ${observation.seriesId} = ${series.id} and ${observation.ts} <= ${now.toISOString()}
        order by ${observation.ts} desc limit 1)`,
    })
    .from(series)
    .where(inArray(series.key, [...LOAD_SERIES]));
  const live: Record<string, number> = {};
  let oldest: Date | null = null;
  for (const row of rows) {
    if (row.value === null || row.ts === null || !(Number(row.value) > 0)) continue;
    const at = new Date(row.ts);
    if (now.getTime() - at.getTime() > LOAD_MAX_AGE_HOURS * 3_600_000) continue;
    live[row.key.slice(0, 2).toUpperCase()] = Math.round(Number(row.value));
    if (!oldest || at < oldest) oldest = at;
  }
  const loadCountries = Object.keys(live).sort();
  return {
    grid: loadCountries.length > 0 ? { live_load_mw: live } : {},
    loadCountries,
    loadAsOf: oldest ? oldest.toISOString() : null,
  };
}

// ─── Draft, follow-up, run ──────────────────────────────────────────────────────────────────────

/**
 * The place of a what-if with no event, with the coordinates that Claude gave (`scenario-chat-v3`, the
 * exception of CLAUDE.md §6: code checks the range). The engine finds the assets near the point.
 */
export interface DraftPlace {
  name: string;
  lat: number;
  lon: number;
}

/** The area of the grid model, with a margin: a point outside it is not a place on this grid. */
const GRID_AREA = { south: 34, north: 72, west: -25, east: 45 };

export function placeInGridArea(place: DraftPlace): boolean {
  return (
    place.lat >= GRID_AREA.south &&
    place.lat <= GRID_AREA.north &&
    place.lon >= GRID_AREA.west &&
    place.lon <= GRID_AREA.east
  );
}

/** A what-if at a place, as the engine's start context: no event id, no evidence, a city-level point. */
function placeContext(place: DraftPlace, text: string | undefined): EventContext {
  return {
    id: null,
    title: cut(text?.trim() || place.name, 300),
    summary: "",
    kind: null,
    categories: [],
    evidence_status: null,
    legal_stage: null,
    lat: place.lat,
    lon: place.lon,
    location_precision: "city",
  };
}

/**
 * A stored weather forecast item (wx-forecast-v1) as the start of a scenario (`scenario-chat-v6`). Code
 * writes its title and summary from the stored values; the engine looks for the grid assets near its
 * point. It has no event id: a forecast is not a news event, and the run has no evidence gate.
 */
export interface WeatherStart {
  context: EventContext;
  /** The forecast facts for Claude, copied from the stored item. */
  facts: {
    id: string;
    hazard: string;
    place: string;
    country: string;
    day: string;
    probability_pct: number;
    severe_pct: number;
    ics: number;
    validation: string;
    threshold: string;
    sop_level: string | null;
    sop_rule: string | null;
    forecast_made_at: string;
    note: string;
  };
}

/** The item of the newest run that succeeded and has this key. Null: no stored item has it. */
export async function loadWeatherStart(key: string): Promise<WeatherStart | null> {
  const [row] = await getDb()
    .select({
      key: weatherItem.key,
      label: weatherItem.label,
      place: weatherItem.place,
      country: weatherItem.country,
      day: weatherItem.day,
      pct: weatherItem.pct,
      severePct: weatherItem.severePct,
      ics: weatherItem.ics,
      validation: weatherItem.validation,
      rule: weatherItem.rule,
      level: sql<string | null>`${weatherItem.sop}->>'level'`,
      ruleId: sql<string | null>`${weatherItem.sop}->>'ruleId'`,
      lat: sql<number>`ST_Y(${weatherItem.location})`,
      lon: sql<number>`ST_X(${weatherItem.location})`,
      madeAt: weatherRun.startedAt,
    })
    .from(weatherItem)
    .innerJoin(weatherRun, eq(weatherRun.id, weatherItem.runId))
    .where(and(eq(weatherItem.key, key), eq(weatherRun.status, "succeeded")))
    .orderBy(desc(weatherRun.startedAt))
    .limit(1);
  if (!row) return null;
  const note =
    "Model output. The probability is the share of the ensemble members that reach the threshold on that day: a forecast probability that the weather reaches it, not a probability that an asset fails.";
  const level = row.level ? `, SOP level ${row.level}${row.ruleId ? ` (${row.ruleId})` : ""}` : "";
  return {
    context: {
      id: null,
      title: cut(`${row.label} forecast at ${row.place} (${row.country}) on ${row.day}`, 300),
      summary: cut(
        `GRIDEYE weather forecast (wx-forecast-v1): ${row.pct} % of the ensemble members reach the threshold on ${row.day} (${row.rule}); ${row.severePct} % reach the severe level. ICS ${row.ics}, validation ${row.validation}${level}. ${note}`,
        2000,
      ),
      kind: "threat",
      categories: ["weather_climate"],
      evidence_status: null,
      legal_stage: null,
      lat: Number(row.lat),
      lon: Number(row.lon),
      location_precision: "city",
    },
    facts: {
      id: row.key,
      hazard: row.label,
      place: row.place,
      country: row.country,
      day: row.day,
      probability_pct: row.pct,
      severe_pct: row.severePct,
      ics: row.ics,
      validation: row.validation,
      threshold: row.rule,
      sop_level: row.level,
      sop_rule: row.ruleId,
      forecast_made_at: row.madeAt.toISOString(),
      note,
    },
  };
}

async function draftWithRules(body: ScenarioDraftBody, place?: DraftPlace, start?: EventContext) {
  const [loaded, projects] = await Promise.all([
    body.eventId ? loadEvent(body.eventId) : null,
    trackedProjects(),
  ]);
  if (body.eventId && !loaded) throw new EventNotFoundError("the event does not exist");
  const request: ScenarioDraftRequest = {
    text: body.text || null,
    event: loaded?.context ?? start ?? (place ? placeContext(place, body.text) : null),
    projects: projects.items,
    limit: DRAFT_LIMIT,
  };
  const draft = await callEngine<ScenarioDraftResponse>(ENGINE_PATHS.scenarioDraft, request);
  const answer: ScenarioDraftAnswer = {
    inputs: {
      event: loaded?.note ?? null,
      projects: { count: projects.items.length, origin: projects.origin },
      loadCountries: [],
    },
    draft,
    drafter: { by: "rules", note: null },
  };
  return { answer, loaded, projects };
}

/**
 * The rule drafts of the engine (`scenario-drafter-v1`). No Claude call. `place` is the place of a
 * what-if with no event (the scenario chat); an event wins over it.
 */
export async function draftScenarios(
  body: ScenarioDraftBody,
  place?: DraftPlace,
  start?: EventContext,
): Promise<ScenarioDraftAnswer> {
  return (await draftWithRules(body, place, start)).answer;
}

let scenarioDrafter: ScenarioDrafter | null | undefined;

/** Null: no ANTHROPIC_API_KEY, so the page uses the rule drafts only. */
function getScenarioDrafter(): ScenarioDrafter | null {
  if (scenarioDrafter !== undefined) return scenarioDrafter;
  const env = getEnv();
  scenarioDrafter = env.ANTHROPIC_API_KEY
    ? createScenarioDrafter({
        claude: createClaudeClient({ apiKey: env.ANTHROPIC_API_KEY }),
        store: webLlmStore,
        model: env.LLM_MODEL_SCENARIO,
        effort: env.LLM_EFFORT_SCENARIO_DRAFT,
        dailyTokenBudget: env.LLM_DAILY_TOKEN_BUDGET_SCENARIO_DRAFT,
      })
    : null;
  return scenarioDrafter;
}

/** The engine's default MW of one new site, from the assumptions of the draft response. */
function defaultSiteMw(draft: ScenarioDraftResponse): number {
  const value = draft.assumptions.find((item) => item.name === "default_site_load")?.value;
  return typeof value === "number" && value > 0 ? value : 100;
}

/**
 * Claude's drafts (`scenario-draft-v1`), checked by the engine. When Claude is off, has no token budget
 * left, declines, or gives no draft that the engine accepts, the answer has the rule drafts and says
 * why. Claude never calculates a result: the drafts are inputs, and the engine checks each one.
 */
export async function draftScenariosWithClaude(
  body: ScenarioDraftBody,
): Promise<ScenarioDraftAnswer> {
  const { answer, loaded, projects } = await draftWithRules(body);
  const rules = (note: string): ScenarioDraftAnswer => ({
    ...answer,
    drafter: { by: "rules", note },
  });
  const drafter = getScenarioDrafter();
  if (!drafter) return rules("The Claude draft is off: no API key is set.");

  const context = answer.draft.context;
  const event = loaded?.context ?? null;
  const eventPoint =
    event && event.lat != null && event.lon != null ? { lat: event.lat, lon: event.lon } : null;
  let result: Awaited<ReturnType<ScenarioDrafter["draft"]>>;
  try {
    result = await drafter.draft({
      event: event
        ? {
            headline: event.title,
            summary: event.summary ?? "",
            kind: event.kind ?? null,
            categories: event.categories ?? [],
            evidence_status: event.evidence_status ?? null,
            legal_stage: event.legal_stage ?? null,
            precise_point: eventPoint !== null,
          }
        : null,
      request: body.text?.trim() || null,
      context: promptContext(context, answer.draft.classified_as, answer.draft.proposals),
    });
  } catch (error) {
    if (!(error instanceof LlmError)) throw error;
    console.error(
      JSON.stringify({ level: "error", msg: "scenario draft: Claude failed", kind: error.kind }),
    );
    return rules("Claude did not answer, so these are the rule drafts.");
  }
  if (result.status === "budget") {
    return rules(
      "The daily token budget of the Claude draft is used, so these are the rule drafts.",
    );
  }
  if (result.status === "failed") {
    return rules(`Claude gave no usable draft (${result.reason}), so these are the rule drafts.`);
  }

  const specs = toScenarioSpecs(result.output, {
    eventId: event?.id ?? null,
    eventPoint,
    context,
    defaultSiteMw: defaultSiteMw(answer.draft),
  });
  if (specs.length === 0) return rules(`Claude found no scenario: ${result.output.reasoning}`);
  const check = await callEngine<ScenarioCheckResponse>(ENGINE_PATHS.scenarioCheck, {
    specs,
    projects: projects.items,
  });
  if (check.proposals.length === 0) {
    const reason = check.refused[0]?.reason ?? "no valid draft";
    return rules(`The engine refused Claude's drafts (${reason}), so these are the rule drafts.`);
  }
  const refused = check.refused.length;
  return {
    ...answer,
    draft: {
      ...answer.draft,
      model_version: SCENARIO_DRAFT_PROMPT_VERSION,
      drafted_by: "claude",
      proposals: check.proposals,
      note: result.output.reasoning,
    },
    drafter: {
      by: "claude",
      note:
        refused > 0
          ? `The engine refused ${refused} of Claude's drafts because an input was not valid.`
          : null,
    },
  };
}

export async function followUpScenario(
  body: ScenarioFollowupBody,
): Promise<{ proposal: Proposal }> {
  const request: ScenarioFollowupRequest = {
    // The engine checks the spec against `scenario-spec-v3`.
    spec: body.spec as ScenarioSpec,
    message: body.message,
  };
  const answer = await callEngine<ScenarioFollowupResponse>(ENGINE_PATHS.scenarioFollowup, request);
  return { proposal: answer.proposal };
}

/**
 * The engine's check of one spec of another drafter (`POST /v1/scenario/check`, the scenario chat of
 * TASKS.md T7.14): the spec as the engine reads it, with its input rows and their sources. A spec that
 * is not valid, or that names a line, substation, plant or project that the model does not have, gives
 * a ScenarioRejectedError with the reason of the engine.
 */
export async function checkScenarioSpec(spec: Record<string, unknown>): Promise<Proposal> {
  const projects = await trackedProjects();
  const check = await callEngine<ScenarioCheckResponse>(ENGINE_PATHS.scenarioCheck, {
    specs: [spec],
    projects: projects.items,
  });
  const proposal = check.proposals[0];
  if (!proposal) {
    throw new ScenarioRejectedError(check.refused[0]?.reason ?? "The spec is not valid.");
  }
  return proposal;
}

/** JSON with the keys of each object in order, so that the same inputs give the same hash. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * The hours of a scenario that the market model solves: each hour of its duration, up to one week.
 * The same rule as the engine (`engine.scenario.market.solved_hours`).
 */
function marketHours(spec: Record<string, unknown>): number {
  const duration = typeof spec.duration_hours === "number" ? spec.duration_hours : 24;
  return Math.min(168, Math.max(1, Math.ceil(duration)));
}

export async function runScenario(body: ScenarioRunBody): Promise<ScenarioRunAnswer> {
  const eventId = typeof body.spec.event_id === "string" ? body.spec.event_id : null;
  const [loaded, projects, weather] = await Promise.all([
    // An event that is gone does not stop the run: the result then has no evidence gate.
    eventId && UUID.test(eventId) ? loadEvent(eventId) : null,
    trackedProjects(),
    // The weather forecast for the hours of the scenario. The market model of the run (a price
    // shock) and the market model of the panel (each other type) use this one forecast.
    zoneForecast(marketHours(body.spec)),
  ]);
  const { grid, loadCountries, loadAsOf } = await gridContext();
  const request: ScenarioRunRequest = {
    spec: body.spec as ScenarioSpec,
    event: loaded?.context ?? null,
    grid,
    projects: projects.items,
    weather,
  };
  // A price shock solves the market model inside the run (scenario-engine-v3): allow its time.
  const { market, ...result } = await callEngine<ScenarioRunResponse>(
    ENGINE_PATHS.scenarioRun,
    request,
    body.spec.type === "price_policy" ? ZONAL_TIMEOUT_MS : ENGINE_TIMEOUT_MS,
  );
  const inputs: ScenarioInputs = {
    event: loaded?.note ?? null,
    projects: { count: projects.items.length, origin: projects.origin },
    loadCountries,
    loadAsOf,
  };

  // The same inputs on the same engine version are one row (CLAUDE.md §9, idempotency).
  const finishedAt = new Date();
  const values = {
    outputs: result,
    status: "succeeded" as const,
    error: null,
    finishedAt,
  };
  const [row] = await getDb()
    .insert(simRun)
    .values({
      kind: SCENARIO_RUN_KIND,
      inputHash: createHash("sha256").update(stableJson(request)).digest("hex"),
      inputs: { request, grideye: inputs },
      engineVersion: result.engine_version ?? "unknown",
      ...values,
    })
    .onConflictDoUpdate({
      target: [simRun.kind, simRun.inputHash, simRun.engineVersion],
      set: { ...values, inputs: { request, grideye: inputs } },
    })
    .returning({ id: simRun.id });
  if (!row) throw new Error("the run was not stored");
  // The PyPSA market model of the scenario. A price shock has it from the run itself (its price change
  // and its cost come from it), so the panel shows that same solve. For each other type it runs after
  // the answer (a few seconds), so the chat does not wait for it. The scenario panel asks for it with
  // GET /api/scenarios/runs/<id>/zonal. Its row is stored (`running`) before the answer, so that the
  // first question of the panel finds it: "none" then means that no solve started, and the panel
  // offers to start one. The scenario row does not keep a second copy of the market model.
  const logZonalFailure = (error: unknown) => {
    console.error(
      JSON.stringify({
        msg: "zonal model failed",
        runId: row.id,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  };
  try {
    const zonalRunId = await startZonalRow(row.id, request);
    if (market) await finishZonalRow(zonalRunId, market);
    else void solveZonalRow(zonalRunId, request).catch(logZonalFailure);
  } catch (error) {
    // The scenario run is stored: answer with it, without its market model.
    logZonalFailure(error);
  }
  return { runId: row.id, finishedAt: finishedAt.toISOString(), inputs, result };
}

// ─── PyPSA zonal market model of a run (zonal-pypsa-v1) ─────────────────────────────────────────

/** `sim_run.kind` of the zonal PyPSA model (the kind that the schema comment plans). */
export const ZONAL_RUN_KIND = "grid_zonal";
/** Two linear programs and the first PyPSA import of the engine process: allow a minute. */
const ZONAL_TIMEOUT_MS = 60_000;
/**
 * A zonal run that is still `running` after this time stopped with its web process (a restart or a new
 * build of the container): the weather fetch (8 s) and the engine call (ZONAL_TIMEOUT_MS) are over.
 */
const ZONAL_STALE_MS = ZONAL_TIMEOUT_MS + 60_000;

export interface ZonalRunAnswer {
  status: "succeeded" | "running" | "failed" | "none";
  zonalRunId: string | null;
  error: string | null;
  result: ZonalResponse | null;
}

/** Runs the zonal PyPSA model for a stored scenario run and stores it (`sim_run`, kind grid_zonal). */
export async function runZonalForRun(runId: string): Promise<ZonalRunAnswer> {
  const [row] = await getDb()
    .select({ inputs: simRun.inputs })
    .from(simRun)
    .where(and(eq(simRun.id, runId), eq(simRun.kind, SCENARIO_RUN_KIND)))
    .limit(1);
  const stored = z.object({ request: z.record(z.string(), z.unknown()) }).safeParse(row?.inputs);
  if (!stored.success) return { status: "none", zonalRunId: null, error: null, result: null };
  const request = stored.data.request as unknown as ScenarioRunRequest;
  return solveZonalRow(await startZonalRow(runId, request), request);
}

/** Stores the zonal run of a scenario run as `running`, before its solve starts. Gives its id. */
async function startZonalRow(runId: string, request: ScenarioRunRequest): Promise<string> {
  const inputHash = createHash("sha256").update(`zonal:${runId}`).digest("hex");
  const [row] = await getDb()
    .insert(simRun)
    .values({
      kind: ZONAL_RUN_KIND,
      inputHash,
      inputs: { scenarioRunId: runId, request },
      engineVersion: "pending",
      status: "running",
    })
    .onConflictDoUpdate({
      target: [simRun.kind, simRun.inputHash, simRun.engineVersion],
      // A new attempt after a failed one: `created_at` is the start of the newest attempt, so that
      // getZonalForRun does not report it as stopped (ZONAL_STALE_MS).
      set: { status: "running", error: null, createdAt: new Date() },
    })
    .returning({ id: simRun.id });
  if (!row) throw new Error("the zonal run was not stored");
  return row.id;
}

/** Stores the outputs of a started zonal run (startZonalRow) as succeeded. */
async function finishZonalRow(zonalRunId: string, result: ZonalResponse): Promise<ZonalRunAnswer> {
  await getDb()
    .update(simRun)
    .set({
      outputs: result,
      status: "succeeded",
      engineVersion: result.engine_version ?? "unknown",
      finishedAt: new Date(),
    })
    .where(eq(simRun.id, zonalRunId));
  return { status: "succeeded", zonalRunId, error: null, result };
}

/** Solves the zonal model of a started zonal run (startZonalRow) and stores its outputs or its error. */
async function solveZonalRow(
  zonalRunId: string,
  request: ScenarioRunRequest,
): Promise<ZonalRunAnswer> {
  try {
    // The weather forecast for the hours of the scenario drives load, wind and solar hour by hour. A
    // run stores the forecast that it used; an older run without one gets the forecast of now.
    const weather = request.weather ?? (await zoneForecast(marketHours(request.spec)));
    const result = await callEngine<ZonalResponse>(
      ENGINE_PATHS.scenarioZonal,
      { ...request, weather } satisfies ScenarioZonalRequest,
      ZONAL_TIMEOUT_MS,
    );
    return await finishZonalRow(zonalRunId, result);
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    await getDb()
      .update(simRun)
      .set({ status: "failed", error: text, finishedAt: new Date() })
      .where(eq(simRun.id, zonalRunId));
    return { status: "failed", zonalRunId, error: text, result: null };
  }
}

/** The newest zonal model of a stored scenario run, if one was started. */
export async function getZonalForRun(runId: string): Promise<ZonalRunAnswer> {
  const [row] = await getDb()
    .select({
      id: simRun.id,
      status: simRun.status,
      error: simRun.error,
      outputs: simRun.outputs,
      createdAt: simRun.createdAt,
    })
    .from(simRun)
    .where(and(eq(simRun.kind, ZONAL_RUN_KIND), sql`${simRun.inputs}->>'scenarioRunId' = ${runId}`))
    .orderBy(desc(simRun.createdAt))
    .limit(1);
  if (!row) return { status: "none", zonalRunId: null, error: null, result: null };
  if (row.status === "running" && Date.now() - row.createdAt.getTime() > ZONAL_STALE_MS) {
    return {
      status: "failed",
      zonalRunId: row.id,
      error: "the run stopped before it finished (the web server restarted)",
      result: null,
    };
  }
  const status =
    row.status === "succeeded" ? "succeeded" : row.status === "failed" ? "failed" : "running";
  return {
    status,
    zonalRunId: row.id,
    error: row.error,
    result: status === "succeeded" ? (row.outputs as ZonalResponse) : null,
  };
}

// ─── Stored runs ────────────────────────────────────────────────────────────────────────────────

const storedInputsSchema = z.object({ grideye: scenarioInputsSchema });

// ─── Flow of every line of a run, for the live map (flow-field-v1) ──────────────────────────────

/** `sim_run.kind` of the flow field of a scenario run (`POST /v1/scenario/flows`, since engine-0.9.0). */
export const FLOW_FIELD_RUN_KIND = "scenario_flows";
/** Two DC load flows on the grid model: about a second, more on the first request of an engine process. */
const FLOW_FIELD_TIMEOUT_MS = 30_000;

/**
 * The flow of every line of the grid model for a stored scenario run (`flow-field-v1`): the baseline and
 * the risk case, the cut-off substations and the plants that change output. The live map draws it
 * (TASKS.md T7.15). The engine calculates it from the stored request of the run, so the case is the same
 * as the run; the answer is stored in `sim_run` and read from there the next time. `field` is null when
 * the engine cannot give it: `reason` says why, and the map then draws the lines of the stored run.
 */
export async function getFlowFieldForRun(runId: string): Promise<MapFlowFieldAnswer | null> {
  const db = getDb();
  const [stored] = await db
    .select({ outputs: simRun.outputs })
    .from(simRun)
    .where(
      and(
        eq(simRun.kind, FLOW_FIELD_RUN_KIND),
        eq(simRun.status, "succeeded"),
        sql`${simRun.inputs}->>'scenarioRunId' = ${runId}`,
      ),
    )
    .orderBy(desc(simRun.createdAt))
    .limit(1);
  const kept = mapFlowFieldSchema.safeParse(stored?.outputs);
  if (kept.success) return { field: kept.data, reason: null };

  const [run] = await db
    .select({ inputs: simRun.inputs, outputs: simRun.outputs })
    .from(simRun)
    .where(
      and(eq(simRun.id, runId), eq(simRun.kind, SCENARIO_RUN_KIND), eq(simRun.status, "succeeded")),
    )
    .limit(1);
  if (!run) return null;
  const request = z.object({ request: z.record(z.string(), z.unknown()) }).safeParse(run.inputs);
  if (!request.success) {
    return {
      field: null,
      reason: "The run has no stored request, so the engine cannot calculate it again.",
    };
  }
  const hasLoadFlow = z
    .object({ load_flow: z.record(z.string(), z.unknown()) })
    .safeParse(run.outputs);
  if (!hasLoadFlow.success) {
    return { field: null, reason: "This scenario type has no load flow." };
  }

  let answer: unknown;
  try {
    answer = await callEngine<unknown>(
      ENGINE_PATHS.scenarioFlows,
      request.data.request,
      FLOW_FIELD_TIMEOUT_MS,
    );
  } catch (error) {
    if (error instanceof ScenarioRejectedError) {
      return { field: null, reason: `The engine refused the stored request: ${error.message}` };
    }
    if (error instanceof EngineUnavailableError) {
      console.error(
        JSON.stringify({
          level: "error",
          service: "web",
          msg: "flow field failed",
          scenarioRunId: runId,
          error: error.message,
        }),
      );
      return { field: null, reason: "The engine did not give the line flows." };
    }
    throw error;
  }
  const field = mapFlowFieldSchema.safeParse(answer);
  if (!field.success) {
    return { field: null, reason: "The engine answer is not a flow field (flow-field-v1)." };
  }
  await db
    .insert(simRun)
    .values({
      kind: FLOW_FIELD_RUN_KIND,
      inputHash: createHash("sha256").update(`flows:${runId}`).digest("hex"),
      inputs: { scenarioRunId: runId },
      outputs: field.data,
      engineVersion: field.data.engine_version,
      status: "succeeded",
      finishedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [simRun.kind, simRun.inputHash, simRun.engineVersion],
      set: { outputs: field.data, status: "succeeded", error: null, finishedAt: new Date() },
    });
  return { field: field.data, reason: null };
}

/** One stored run. Null: no such run, or a row that this version cannot read. */
export async function getScenarioRun(runId: string): Promise<ScenarioRunAnswer | null> {
  const [row] = await getDb()
    .select({
      id: simRun.id,
      inputs: simRun.inputs,
      outputs: simRun.outputs,
      finishedAt: simRun.finishedAt,
      createdAt: simRun.createdAt,
    })
    .from(simRun)
    .where(
      and(eq(simRun.id, runId), eq(simRun.kind, SCENARIO_RUN_KIND), eq(simRun.status, "succeeded")),
    )
    .limit(1);
  if (!row) return null;
  const inputs = storedInputsSchema.safeParse(row.inputs);
  const answer = scenarioRunAnswerSchema.safeParse({
    runId: row.id,
    finishedAt: (row.finishedAt ?? row.createdAt).toISOString(),
    inputs: inputs.success ? inputs.data.grideye : null,
    result: row.outputs,
  });
  if (!answer.success) return null;
  return { ...answer.data, result: row.outputs as ScenarioRunResponse };
}

/** A word of a search text as an ILIKE pattern: `%`, `_` and `\\` match only themselves. */
function containsPattern(word: string): string {
  return `%${word.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/**
 * The newest stored runs (`GET /api/scenarios/runs`). No page lists them since the page of T7.13 is
 * removed (2026-12-10). With a search text, each word must occur (any case) in the title, the kind, the
 * result headline or the headline of the event. The newest runs come first.
 */
export async function listScenarioRuns(
  query: ScenarioRunListQuery = { q: "", limit: 12 },
): Promise<ScenarioRunListResponse> {
  const finished = sql<Date | string>`coalesce(${simRun.finishedAt}, ${simRun.createdAt})`;
  const eventHeading = sql<string | null>`${simRun.inputs}->'grideye'->'event'->>'heading'`;
  const searchable = sql<string>`concat_ws(' ', ${simRun.outputs}->>'title', ${simRun.outputs}->>'type_label', ${simRun.outputs}->>'headline', ${eventHeading})`;
  const words = query.q.split(/\s+/).filter(Boolean).slice(0, SEARCH_MAX_WORDS);
  const conditions: SQL[] = [
    eq(simRun.kind, SCENARIO_RUN_KIND),
    eq(simRun.status, "succeeded"),
    ...words.map((word) => ilike(searchable, containsPattern(word))),
  ];
  const rows = await getDb()
    .select({
      runId: simRun.id,
      finishedAt: finished,
      title: sql<string | null>`${simRun.outputs}->>'title'`,
      typeLabel: sql<string | null>`${simRun.outputs}->>'type_label'`,
      headline: sql<string | null>`${simRun.outputs}->>'headline'`,
      eventHeading,
    })
    .from(simRun)
    .where(and(...conditions))
    .orderBy(desc(finished))
    // One row more than the limit tells if there are more.
    .limit(query.limit + 1);
  return scenarioRunListResponseSchema.parse({
    items: rows.slice(0, query.limit).map((row) => ({
      runId: row.runId,
      finishedAt: new Date(row.finishedAt).toISOString(),
      title: row.title ?? "Scenario",
      typeLabel: row.typeLabel ?? "",
      headline: row.headline ?? "",
      eventHeading: row.eventHeading,
    })),
    hasMore: rows.length > query.limit,
  });
}
