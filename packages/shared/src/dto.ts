// Read DTOs of the web API (CLAUDE.md §9, TASKS.md T7.2). The route handler checks each response with
// these schemas, and the client components use the inferred types.
import { z } from "zod";
import {
  dataOriginSchema,
  eventKindSchema,
  eventStatusReasonSchema,
  eventStatusSchema,
  evidenceStatusSchema,
  permitStageSchema,
  sourceKindSchema,
} from "./enums";
import { riskCategorySchema } from "./taxonomy";

/** One article of an event. The UI shows only the title, the link and the outlet (CLAUDE.md §8). */
export const eventSourceSchema = z.object({
  articleId: z.uuid(),
  title: z.string(),
  url: z.url(),
  outlet: z.string().nullable(),
  language: z.string().nullable(),
  publishedAt: z.iso.datetime({ offset: true }).nullable(),
  /** 1 official, 2 established media and trade press, 3 aggregator or unknown. */
  sourceTier: z.number().int().min(1).max(3),
  /** Name of the `source` row that gave the article, for example "GDELT: grid security". */
  sourceName: z.string(),
  /** true: the article came through GDELT. The page must then show the GDELT attribution. */
  viaGdelt: z.boolean(),
  /** A syndicated copy never corroborates (CLAUDE.md §11). */
  isSyndicatedCopy: z.boolean(),
  isRepresentative: z.boolean(),
});
export type EventSource = z.infer<typeof eventSourceSchema>;

/** One scenario that a person made from an event in the scenario chat: a stored engine run. */
export const eventScenarioSchema = z.object({
  runId: z.uuid(),
  title: z.string(),
  finishedAt: z.iso.datetime({ offset: true }),
});
export type EventScenario = z.infer<typeof eventScenarioSchema>;

export const eventListItemSchema = z.object({
  id: z.uuid(),
  /** Title of the representative article, in its own language. */
  title: z.string(),
  /**
   * Our own headline in English, at most 12 words: what happened. Null until Claude rates the event.
   * The page shows it in place of the article title.
   */
  headline: z.string().nullable(),
  /** Our own summary in English, at most 40 words. Null until Claude classifies the event. */
  summary: z.string().nullable(),
  kind: eventKindSchema.nullable(),
  /** `gate-v1`: only `active` events are in the default list. */
  status: eventStatusSchema,
  statusReason: eventStatusReasonSchema.nullable(),
  evidenceStatus: evidenceStatusSchema,
  /** 0–1, from code rules. Not a probability of the event. */
  confidence: z.number().min(0).max(1).nullable(),
  categories: z.array(riskCategorySchema),
  /** "rules": from the keyword patterns of the pre-filter. "llm": from Claude (`classifyVersion`). */
  categoriesOrigin: z.enum(["rules", "llm"]),
  classifyVersion: z.string().nullable(),
  /**
   * Must Elia Group act on the event? 3 act now, 2 prepare, 1 context, 0 not about the electricity
   * system. From Claude (the label) and code (the number). Null until Claude rates the event.
   */
  relevance: z.number().int().min(0).max(3).nullable(),
  /** One sentence from Claude: what the event means for Elia Group, or why it needs no action. */
  relevanceReason: z.string().nullable(),
  permitStage: permitStageSchema.nullable(),
  placeName: z.string().nullable(),
  /** ISO 3166-1 alpha-2. */
  country: z.string().nullable(),
  firstSeenAt: z.iso.datetime({ offset: true }),
  lastSeenAt: z.iso.datetime({ offset: true }),
  articleCount: z.number().int().min(0),
  /** Independent publishers: syndicated copies and social posts do not count. */
  sourceCount: z.number().int().min(0),
  dataOrigin: dataOriginSchema,
  /** The newest articles of the event, the representative one first. At most 5. */
  sources: z.array(eventSourceSchema),
  /**
   * The newest scenarios that a person made from the event (TASKS.md T7.17), each a stored engine run.
   * At most 3. Each one is model output, not a forecast.
   */
  scenarios: z.array(eventScenarioSchema),
  /** All the stored scenario runs of the event; a new version of a scenario is one more run. */
  scenarioCount: z.number().int().min(0),
});
export type EventListItem = z.infer<typeof eventListItemSchema>;

/** Query of GET /api/events. */
export const eventListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** The position of the last item of the page before: `<relevance>|<lastSeenAt>|<uuid>`. */
  cursor: z.string().min(1).optional(),
  category: riskCategorySchema.optional(),
  evidence: evidenceStatusSchema.optional(),
  /** The kind of news (`classify-v2`). */
  kind: eventKindSchema.optional(),
  /** ISO 3166-1 alpha-2 code of the place of the event. */
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  /** Percent, 0 to 100: only the events with this confidence or more (`event.confidence` × 100). */
  minConfidence: z.coerce.number().int().min(0).max(100).optional(),
  /**
   * important: only the active events (the default). all: also the candidates and the dismissed
   * events, so that a person can check what the gate removed. Merged events are never in the list.
   */
  view: z.enum(["important", "all"]).default("important"),
});
export type EventListQuery = z.infer<typeof eventListQuerySchema>;

export const eventListResponseSchema = z.object({
  items: z.array(eventListItemSchema),
  /** Null: no more pages. */
  nextCursor: z.string().nullable(),
  /** Totals for the header of the list. */
  totals: z.object({
    /** Events of the view, before the category, evidence and confidence filters. */
    events: z.number().int().min(0),
    /** The funnel: how many article clusters have each status. */
    activeEvents: z.number().int().min(0),
    dismissedEvents: z.number().int().min(0),
    candidateEvents: z.number().int().min(0),
    mergedEvents: z.number().int().min(0),
    articles: z.number().int().min(0),
    /** Articles that the pre-filter skipped. */
    skippedArticles: z.number().int().min(0),
    sources: z.number().int().min(0),
    /** Events that wait for the Claude classification. */
    unclassifiedEvents: z.number().int().min(0),
    lastIngestAt: z.iso.datetime({ offset: true }).nullable(),
  }),
  /**
   * The values of the filters: the kinds of news and the countries that the events of the view have,
   * before the other filters. So a filter never offers a value with no event.
   */
  options: z.object({
    /** In the order of `EVENT_KINDS`. */
    kinds: z.array(eventKindSchema),
    /** ISO 3166-1 alpha-2 codes, in alphabetical order of the code. */
    countries: z.array(z.string()),
  }),
});
export type EventListResponse = z.infer<typeof eventListResponseSchema>;

/**
 * The point of an event on the map (classify-v4). Claude gives it from the place names of the reports, and
 * code checks the range. The precision and the basis say what the point stands for, so that the map does
 * not show a centre as a known site (TASKS.md T7.8: an honest precision display).
 */
export const eventPointSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  /** exact: a named site. city, region, country: the centre of that area. */
  precision: z.enum(["exact", "street", "city", "region", "country"]),
  /** The place of the point, in English. */
  name: z.string().nullable(),
  /**
   * event_place: where the event happens. actor_seat: the reports give no place, so the point is the seat
   * of the authority, court or company that acted. Null: the point has no basis (an older version).
   */
  basis: z.enum(["event_place", "actor_seat"]).nullable(),
});
export type EventPoint = z.infer<typeof eventPointSchema>;

/** An active event with its point: one pin on the map. */
export const mapEventSchema = eventListItemSchema.extend({ point: eventPointSchema });
export type MapEvent = z.infer<typeof mapEventSchema>;

/** Answer of GET /api/events/map. */
export const mapEventsResponseSchema = z.object({
  /** The active events that have a point, in the order of the event list. */
  items: z.array(mapEventSchema),
  /** Active events with no point: the map cannot show them, and it says how many there are. */
  unplacedEvents: z.number().int().min(0),
});
export type MapEventsResponse = z.infer<typeof mapEventsResponseSchema>;

/**
 * Answer of GET /api/status: the state that the top bar shows on each page. The browser calculates the
 * age of the data from `lastIngestAt`, because the age grows after the answer arrives.
 */
export const systemStatusSchema = z.object({
  /** Active events at action level 3 ("Act now"): the first section of the event list. */
  actNowEvents: z.number().int().min(0),
  /** The end of the newest ingest run that succeeded. Null: no run succeeded yet. */
  lastIngestAt: z.iso.datetime({ offset: true }).nullable(),
  /** An admin paused the pipeline (`system_settings.pipeline_paused`): no source runs. */
  pipelinePaused: z.boolean(),
  /** Minutes with no ingest run that succeeded, after which the top bar says that the data is old. */
  staleAfterMinutes: z.number().int().min(1),
});
export type SystemStatus = z.infer<typeof systemStatusSchema>;

// ─── Scenario builder (TASKS.md T6.6, T7.13) ────────────────────────────────────────────────────
// The engine owns the scenario contract (`scenario-spec-v3`, OpenAPI; types in @grideye/engine-client).
// These schemas are the web API around it: the request bodies, and the part of each answer that GRIDEYE
// adds. A scenario result is model output, never live data (CLAUDE.md §11).

/** `sim_run.kind` of a stored scenario run. */
export const SCENARIO_RUN_KIND = "scenario_run";

/** A scenario spec as JSON. The engine checks it, and answers HTTP 422 when it is not valid. */
const scenarioSpecJsonSchema = z.record(z.string(), z.unknown());

/** Body of POST /api/scenarios/draft: a request in plain language, an event, or the two together. */
export const scenarioDraftBodySchema = z
  .object({
    text: z.string().trim().max(2000).optional(),
    eventId: z.uuid().optional(),
  })
  .refine((body) => Boolean(body.text) || Boolean(body.eventId), {
    message: "Give a request or an event.",
  });
export type ScenarioDraftBody = z.infer<typeof scenarioDraftBodySchema>;

/** Body of POST /api/scenarios/followup: one draft, and the change that the person asks for. */
export const scenarioFollowupBodySchema = z.object({
  spec: scenarioSpecJsonSchema,
  message: z.string().trim().min(2).max(2000),
});
export type ScenarioFollowupBody = z.infer<typeof scenarioFollowupBodySchema>;

/** Body of POST /api/scenarios/run. The event of the run is `spec.event_id`. */
export const scenarioRunBodySchema = z.object({ spec: scenarioSpecJsonSchema });
export type ScenarioRunBody = z.infer<typeof scenarioRunBodySchema>;

/** The GRIDEYE data that went into an engine request. The page says it in one sentence. */
export const scenarioInputsSchema = z.object({
  event: z
    .object({
      id: z.uuid(),
      heading: z.string(),
      /**
       * sent: the event has a point at its own place (city or better), so the engine looks for the grid
       * assets near it. not_precise: the point is the centre of a region or a country, or the seat of an
       * authority, so it was not sent. none: the event has no point.
       */
      point: z.enum(["sent", "not_precise", "none"]),
    })
    .nullable(),
  projects: z.object({
    count: z.number().int().min(0),
    /** registry: the `project` table. watchlist: only the names of the tracked projects (no seed yet). */
    origin: z.enum(["registry", "watchlist"]),
  }),
  /** Countries with a stored total load. Empty: the model balances the load to its own generation. */
  loadCountries: z.array(z.string()),
  /** The time of the oldest stored load that was used (`grid-load-v1`). Absent in older runs. */
  loadAsOf: z.string().nullable().optional(),
});
export type ScenarioInputs = z.infer<typeof scenarioInputsSchema>;

/** Each engine answer says its version and that it is model output. */
const engineAnswerSchema = z.looseObject({
  engine_version: z.string(),
  data_origin: z.literal("model"),
});

/** Answer of POST /api/scenarios/draft. `draft` is the engine's ScenarioDraftResponse. */
export const scenarioDraftAnswerSchema = z.object({
  inputs: scenarioInputsSchema,
  draft: engineAnswerSchema,
  /** Who wrote the drafts: Claude (`scenario-draft-v1`, checked by the engine) or the engine rules. */
  drafter: z.object({ by: z.enum(["claude", "rules"]), note: z.string().nullable() }),
});

/** Answer of POST /api/scenarios/followup. `proposal` is the engine's Proposal. */
export const scenarioFollowupAnswerSchema = z.object({
  proposal: z.looseObject({ spec: scenarioSpecJsonSchema, spec_hash: z.string() }),
});

/** Answer of POST /api/scenarios/run and GET /api/scenarios/runs/<id>: one stored run. */
export const scenarioRunAnswerSchema = z.object({
  runId: z.uuid(),
  finishedAt: z.iso.datetime({ offset: true }),
  inputs: scenarioInputsSchema,
  /** The engine's ScenarioRunResponse. */
  result: engineAnswerSchema,
});

/** One line of the list of earlier runs. */
export const scenarioRunSummarySchema = z.object({
  runId: z.uuid(),
  finishedAt: z.iso.datetime({ offset: true }),
  title: z.string(),
  typeLabel: z.string(),
  headline: z.string(),
  /** Our headline of the event that the scenario started from. Null: it started from a text. */
  eventHeading: z.string().nullable(),
});
export type ScenarioRunSummary = z.infer<typeof scenarioRunSummarySchema>;

/** Query of GET /api/scenarios/runs. */
export const scenarioRunListQuerySchema = z.object({
  /** Search text: each word must occur in the title, the kind, the result or the event headline. */
  q: z.string().trim().max(200).default(""),
  limit: z.coerce.number().int().min(1).max(100).default(12),
});
export type ScenarioRunListQuery = z.infer<typeof scenarioRunListQuerySchema>;

/** Answer of GET /api/scenarios/runs: the newest runs first. */
export const scenarioRunListResponseSchema = z.object({
  items: z.array(scenarioRunSummarySchema),
  /** True: more runs match than the limit. */
  hasMore: z.boolean(),
});
export type ScenarioRunListResponse = z.infer<typeof scenarioRunListResponseSchema>;

// ─── Scenario chat (TASKS.md T7.14) ─────────────────────────────────────────────────────────────
// The page /operations/scenarios: a conversation with Claude, which uses the scenario builder as its tools.
// The browser keeps the conversation (the Claude messages, with their tool calls and thinking blocks)
// and sends it back unchanged with each new message. The answer is a stream of JSON lines.

/** One input of a scenario spec, as the engine writes it (its `ParamRow`): the value and its source. */
export const scenarioInputRowSchema = z.object({
  key: z.string(),
  label: z.string(),
  value: z.union([z.string(), z.number(), z.null()]),
  unit: z.string().nullable(),
  source: z.string(),
});
export type ScenarioInputRow = z.infer<typeof scenarioInputRowSchema>;

/** One message of the conversation, in the form of the Claude Messages API. The API checks the rest. */
export const scenarioChatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.union([z.string(), z.array(z.looseObject({ type: z.string() }))]),
});
export type ScenarioChatMessage = z.infer<typeof scenarioChatMessageSchema>;

/** A number that the person types when they choose an option, for example the MW that a plant loses. */
export const scenarioQuestionInputSchema = z.object({
  unit: z.string().trim().min(1).max(40),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
});

/** One option of a question of Claude (`ask_person`, `scenario-chat-v4`). */
export const scenarioQuestionOptionSchema = z.object({
  label: z.string().trim().min(1).max(80),
  /** A short note under the label, for example the voltage of a line or the capacity of a plant. */
  detail: z.string().trim().max(140).optional(),
  input: scenarioQuestionInputSchema.optional(),
});

/**
 * One question of Claude: the page shows it as one step of the form that takes the place of the box.
 * The person chooses an option or writes an answer of their own ("Something else"). A question with
 * `showIf` is a step only when the person chose one of those options of an earlier question: "How much
 * of line 3073" only after "Line 3073" in "Which asset".
 */
export const scenarioQuestionSchema = z
  .object({
    id: z.string().trim().min(1).max(40),
    /** A short name of the step, for example "Which asset". */
    header: z.string().trim().min(1).max(30),
    question: z.string().trim().min(1).max(200),
    options: z.array(scenarioQuestionOptionSchema).min(1).max(8),
    /** The index of the option that is selected at the start. */
    default: z.number().int().min(0),
    showIf: z
      .object({
        questionId: z.string().min(1).max(40),
        options: z.array(z.number().int().min(0)).min(1).max(8),
      })
      .optional(),
  })
  .refine((question) => question.default < question.options.length, {
    message: "The default must be the index of an option.",
    path: ["default"],
  });
export type ScenarioQuestion = z.infer<typeof scenarioQuestionSchema>;

/**
 * The questions of one `ask_person` call, at most eight. The ids are different, and a `showIf` names an
 * earlier question and options that it has.
 */
export const scenarioQuestionsSchema = z
  .array(scenarioQuestionSchema)
  .min(1)
  .max(8)
  .refine((items) => new Set(items.map((item) => item.id)).size === items.length, {
    message: "Each question needs its own id.",
  })
  .refine(
    (items) =>
      items.every((item, index) => {
        if (!item.showIf) return true;
        const { questionId, options } = item.showIf;
        const earlier = items.slice(0, index).find((other) => other.id === questionId);
        return earlier !== undefined && options.every((option) => option < earlier.options.length);
      }),
    { message: "A showIf must name an earlier question and options that it has." },
  );

/**
 * The questions that are steps of the form for these choices: a question with `showIf` only when its
 * earlier question is a step and has one of those options. `chosen` gives the option index of each
 * question (null: "Something else").
 */
export function visibleQuestions<Q extends ScenarioQuestion>(
  questions: readonly Q[],
  chosen: (questionId: string) => number | null | undefined,
): Q[] {
  const shown = new Set<string>();
  return questions.filter((question) => {
    const rule = question.showIf;
    const visible =
      !rule ||
      (shown.has(rule.questionId) &&
        rule.options.some((option) => option === chosen(rule.questionId)));
    if (visible) shown.add(question.id);
    return visible;
  });
}

/** The answer of the person to one question. */
export const scenarioAnswerSchema = z.object({
  questionId: z.string().min(1).max(40),
  /** The index of the chosen option. Null: the person wrote an answer of their own. */
  option: z.number().int().min(0).nullable(),
  /** The number of an option with an input. */
  value: z.number().finite().nullable(),
  /** The answer of their own ("Something else"). */
  text: z.string().trim().max(500).nullable(),
});
export type ScenarioAnswer = z.infer<typeof scenarioAnswerSchema>;

/**
 * The reply to an `ask_person` call: the answers of the form. No answers: the person closed the form and
 * wrote a message in the box. The server reads the questions from the conversation.
 */
export const scenarioReplySchema = z.object({
  /** The id of the `ask_person` call, from the `questions` line of the answer stream. */
  toolUseId: z.string().min(1).max(100),
  answers: z.array(scenarioAnswerSchema).max(4),
});
export type ScenarioReply = z.infer<typeof scenarioReplySchema>;

/** Body of POST /api/scenario-chat: a message, or the reply to the questions of Claude. */
export const scenarioChatBodySchema = z
  .object({
    message: z.string().trim().max(2000).default(""),
    /** The reply to the questions of the last answer (`ask_person`). */
    reply: scenarioReplySchema.optional(),
    /** The event that the person selected to start from. */
    eventId: z.uuid().optional(),
    /**
     * The stored run of the current scenario of the page, if any (`scenario-chat-v3`: a chat can have
     * many scenarios, and the person chooses the current one). The server reads its spec from `sim_run`:
     * `update_scenario` changes that spec.
     */
    currentRunId: z.uuid().optional(),
    /** The version of the current scenario: 1 after `create_scenario`, +1 for each update. */
    currentVersion: z.number().int().min(1).max(1000).optional(),
    /** The conversation so far, as the earlier answers gave it. */
    history: z.array(scenarioChatMessageSchema).max(300),
  })
  .refine((body) => body.message.length > 0 || (body.reply?.answers.length ?? 0) > 0, {
    message: "Write a message, or answer the questions.",
  });
export type ScenarioChatBody = z.infer<typeof scenarioChatBodySchema>;

/** How a turn ended. */
export const scenarioChatStatusSchema = z.enum([
  "done",
  /** Claude asked the person (`ask_person`): the next message is the reply. */
  "asked",
  "refused",
  "truncated",
  "rounds",
  "budget",
]);
export type ScenarioChatStatus = z.infer<typeof scenarioChatStatusSchema>;

/** One line of the answer stream of POST /api/scenario-chat. */
export const scenarioChatEventSchema = z.discriminatedUnion("type", [
  /** A new request to Claude starts. */
  z.object({ type: z.literal("round"), index: z.number().int().min(0) }),
  /** A piece of Claude's answer. */
  z.object({ type: z.literal("text"), text: z.string() }),
  /** A piece of a short note that Claude writes between two tool calls. */
  z.object({ type: z.literal("note"), text: z.string() }),
  /** The text and the notes since the last `round` are not valid: remove them. */
  z.object({ type: z.literal("withdraw") }),
  /** A tool call starts or ends. `label` says what it does, for the person; `name` is the tool. */
  z.object({
    type: z.literal("tool"),
    id: z.string(),
    name: z.string(),
    phase: z.enum(["start", "end"]),
    label: z.string(),
    ok: z.boolean().optional(),
  }),
  /**
   * The generated scenario after a `create_scenario` or `update_scenario` call: the engine checked the
   * spec, calculated it at once and stored the run. `inputs` are the engine's rows of the spec.
   */
  z.object({
    type: z.literal("scenario"),
    id: z.string(),
    action: z.enum(["created", "updated"]),
    version: z.number().int().min(1),
    answer: scenarioRunAnswerSchema,
    inputs: z.array(scenarioInputRowSchema),
  }),
  /**
   * Claude asks the person for the numbers (`ask_person`). The page shows the questions as a form in
   * place of the box. The turn then ends with the status `asked`.
   */
  z.object({
    type: z.literal("questions"),
    id: z.string(),
    /** One or two sentences of Claude above the form: the assets near the place. */
    intro: z.string().optional(),
    questions: scenarioQuestionsSchema,
  }),
  /** The turn ended. `messages` go at the end of the conversation, unchanged. */
  z.object({
    type: z.literal("done"),
    status: scenarioChatStatusSchema,
    messages: z.array(scenarioChatMessageSchema),
  }),
  /** The turn stopped with an error. The conversation does not change. */
  z.object({ type: z.literal("error"), message: z.string() }),
]);
export type ScenarioChatEvent = z.infer<typeof scenarioChatEventSchema>;

// ─── Map scenarios (TASKS.md T7.15) ──────────────────────────────────────────────────────────────
// The live map plays a stored engine scenario. A demo scenario also has a story: synthetic posts that
// appear step by step on its timeline around the asset. The engine gives every grid number; the story
// gives none.

/** One synthetic post of a story (social, local news or a police alert). Never real data. */
export const mapStoryPinSchema = z.object({
  id: z.string().min(1),
  index: z.number().int().positive(),
  /** The stage in which the post appears: 1 first signals, 2 escalation, 3 the event. */
  stageAdded: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  sourceType: z.enum(["social", "local_news", "police_alert"]),
  sourceLabel: z.string().min(1),
  evidenceStatus: z.enum(["unverified", "corroborated", "confirmed"]),
  shortTag: z.string().min(1),
  context: z.string().min(1),
  neighborhood: z.string(),
  distanceKm: z.number().nonnegative(),
  /** The step of the story timeline in which the post appears (0 to `maxStep`). */
  step: z.number().int().nonnegative(),
  /** The clock time of the step, CET (for example "18:40", or "D-1 21:00" in a story of two days). */
  timestampOffset: z.string(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
});
export type MapStoryPin = z.infer<typeof mapStoryPinSchema>;

/**
 * The time window of a story: the clock time of step 0, the length of a step, and the steps where the
 * escalation and the event start. Synthetic, as the posts.
 */
export const mapStoryTimelineSchema = z
  .object({
    /** Clock time of step 0, minutes after midnight CET. */
    startMinutesFromMidnight: z.number().int().min(0).max(1439),
    stepMinutes: z.number().int().positive(),
    maxStep: z.number().int().positive(),
    escalationStep: z.number().int().positive(),
    interventionStep: z.number().int().positive(),
    /** For example "4h window". */
    windowLabel: z.string().min(1),
    /** For example "3h 20m lead time". */
    leadTimeLabel: z.string().min(1),
    /** True: the window starts on the day before the event (clock labels "D-1" and "D0"). */
    multiDay: z.boolean().optional(),
  })
  .refine((t) => t.escalationStep < t.interventionStep && t.interventionStep <= t.maxStep, {
    message: "the steps must be escalationStep < interventionStep <= maxStep",
  });
export type MapStoryTimeline = z.infer<typeof mapStoryTimelineSchema>;

/** The content of a story: stage names, the timeline, the asset and its area, and the posts. */
export const mapStoryContentSchema = z.object({
  stepLabels: z.tuple([z.string(), z.string(), z.string(), z.string()]),
  timeline: mapStoryTimelineSchema,
  asset: z.object({
    name: z.string().min(1),
    shortName: z.string().min(1),
    kind: z.string().min(1),
    regionLabel: z.string().min(1),
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    /** [lon, lat] */
    zoomCenter: z.tuple([z.number(), z.number()]),
    zoomLevel: z.number().min(0).max(22),
  }),
  pins: z.array(mapStoryPinSchema).max(500),
});
export type MapStoryContent = z.infer<typeof mapStoryContentSchema>;

/** One story of the seed file (packages/db/src/seeds/scenario-stories.json). */
export const scenarioStorySeedSchema = z.object({
  key: z.string().regex(/^[a-z0-9_]+$/),
  position: z.number().int().nonnegative(),
  title: z.string().min(1),
  shortTitle: z.string().min(1),
  category: z.string().min(1),
  /** A `scenario-spec-v3` document. The engine checks it when the web app runs it. */
  spec: z.looseObject({
    type: z.string(),
    title: z.string(),
    params: z.record(z.string(), z.unknown()),
  }),
  content: mapStoryContentSchema,
});
export type ScenarioStorySeed = z.infer<typeof scenarioStorySeedSchema>;

/** A story as the map gets it. */
export const mapStorySchema = z.object({
  key: z.string().min(1),
  title: z.string().min(1),
  shortTitle: z.string().min(1),
  category: z.string().min(1),
  dataOrigin: z.literal("synthetic"),
  source: z.string().min(1),
  content: mapStoryContentSchema,
});
export type MapStory = z.infer<typeof mapStorySchema>;

/** One line of the scenario picker of the map. */
export const mapScenarioItemSchema = z.object({
  /** The engine run. Null: the story is not calculated yet (the engine did not answer). */
  runId: z.uuid().nullable(),
  title: z.string(),
  typeLabel: z.string(),
  finishedAt: z.iso.datetime({ offset: true }).nullable(),
  /** Set for a demo story. */
  story: z.object({ key: z.string(), shortTitle: z.string(), category: z.string() }).nullable(),
  /** False: the result has nothing to draw (no load flow and no sites), for example a price shock. */
  mappable: z.boolean(),
});
export type MapScenarioItem = z.infer<typeof mapScenarioItemSchema>;

/** Answer of GET /api/map/scenarios: the demo stories first, then the newest runs. */
export const mapScenarioListSchema = z.object({ items: z.array(mapScenarioItemSchema) });
export type MapScenarioList = z.infer<typeof mapScenarioListSchema>;

/** Answer of GET /api/map/scenarios/<runId>: the run and its story, if it has one. */
export const mapScenarioDetailSchema = z.object({
  run: scenarioRunAnswerSchema,
  story: mapStorySchema.nullable(),
});
export type MapScenarioDetail = z.infer<typeof mapScenarioDetailSchema>;

// ─── Fetched items (the page /monitoring/signals) ───────────────────────────────────────────────

/** The enrich step of an article: the values of the database enum `enrich_status`. */
export const articleStageSchema = z.enum([
  "pending",
  "skipped",
  "embedded",
  "clustered",
  "classified",
  "failed",
]);
export type ArticleStage = z.infer<typeof articleStageSchema>;

/**
 * One item that a source gave, as the ingest stored it. The UI shows only the title, the link and the
 * outlet (CLAUDE.md §8): the article text stays internal.
 */
export const articleListItemSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  url: z.url(),
  outlet: z.string().nullable(),
  language: z.string().nullable(),
  publishedAt: z.iso.datetime({ offset: true }).nullable(),
  fetchedAt: z.iso.datetime({ offset: true }),
  /** Name of the `source` row that gave the item, for example "GDELT files: English news". */
  sourceName: z.string(),
  sourceKind: sourceKindSchema,
  /** 1 official, 2 established media and trade press, 3 aggregator or unknown. */
  sourceTier: z.number().int().min(1).max(3),
  stage: articleStageSchema,
  /**
   * The rule of the pre-filter that let the item pass or skipped it (`article.signals.rule`), for
   * example `tracked_name` or `no_grid_context`. Null before the pre-filter.
   */
  prefilterRule: z.string().nullable(),
  dataOrigin: dataOriginSchema,
});
export type ArticleListItem = z.infer<typeof articleListItemSchema>;

export const ARTICLE_PAGE_SIZES = [25, 50, 100] as const;

/**
 * The rules of the pre-filter (`prefilter-v2`, the types `PassRule` and `SkipReason` of
 * apps/worker/src/enrich/prefilter.ts): the rule that let an item pass, or the reason of a skip.
 */
export const PREFILTER_PASS_RULES = [
  "tracked_name",
  "grid_incident",
  "official_source",
  "category_and_grid",
  "anchor_similarity",
] as const;
export const PREFILTER_SKIP_RULES = ["no_grid_context", "no_risk_signal", "no_signal"] as const;
export const prefilterRuleSchema = z.enum([...PREFILTER_PASS_RULES, ...PREFILTER_SKIP_RULES]);
export type PrefilterRule = z.infer<typeof prefilterRuleSchema>;

/** The result of the pre-filter: `passed` is the stages after it (embedded, clustered, classified). */
export const articleResultSchema = z.enum(["passed", "skipped"]);
export type ArticleResult = z.infer<typeof articleResultSchema>;

/** Query of GET /api/articles. The pages count from 1. Each filter is optional; filters add up (AND). */
export const articleListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((size) => (ARTICLE_PAGE_SIZES as readonly number[]).includes(size), {
      message: `the page size must be one of ${ARTICLE_PAGE_SIZES.join(", ")}`,
    })
    .default(ARTICLE_PAGE_SIZES[0]),
  result: articleResultSchema.optional(),
  rule: prefilterRuleSchema.optional(),
  /** ISO 639-1 code, as `article.language` stores it. */
  language: z
    .string()
    .regex(/^[a-z]{2,3}$/)
    .optional(),
  sourceId: z.uuid().optional(),
  /** The reliability tier of the source: 1 official, 2 media, 3 not rated. */
  tier: z.coerce.number().int().min(1).max(3).optional(),
});
export type ArticleListQuery = z.infer<typeof articleListQuerySchema>;

/** Answer of GET /api/articles: one page of the items that match the filters, newest first. */
export const articleListResponseSchema = z.object({
  items: z.array(articleListItemSchema),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  /** The items that match the filters. With no filter, all items. */
  total: z.number().int().min(0),
  /** All items in the database, with no filter. */
  all: z.number().int().min(0),
  /** Items with `data_origin = live`, of all items. When it equals `all`, the view says one time that all are live. */
  live: z.number().int().min(0),
  /** The values of the filters: the sources and the languages that gave at least one item. */
  options: z.object({
    /** Ordered by tier, then by name. */
    sources: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        tier: z.number().int().min(1).max(3),
      }),
    ),
    /** ISO 639-1 codes, in alphabetical order of the code. */
    languages: z.array(z.string()),
  }),
});
export type ArticleListResponse = z.infer<typeof articleListResponseSchema>;
