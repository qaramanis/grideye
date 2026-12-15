// The scenario draft with Claude (`scenario-draft-v1`, CLAUDE.md §6, TASKS.md T6.6).
// Claude chooses the scenario type and its inputs from the event, the request and the trusted context of
// the engine. Code makes the `scenario-spec-v3` documents (`toScenarioSpecs`): it sets the event ID, finds
// the place of each new load in the context, and makes the only division (a total MW over the sites).
// The engine then refuses each spec that is not valid or that names an unknown asset
// (`POST /v1/scenario/check`). The result of one input is in the LLM cache, so the same event and request
// never cost tokens two times.
import { createHash } from "node:crypto";
import type { ClaudeClient, LlmEffort } from "./claude";
import {
  buildScenarioDraftUserContent,
  SCENARIO_DRAFT_MAX,
  SCENARIO_DRAFT_PROMPT_VERSION,
  SCENARIO_DRAFT_SYSTEM_PROMPT,
  SCENARIO_DRAFT_TASK,
  type ScenarioDraftField,
  type ScenarioDraftItem,
  type ScenarioDraftKind,
  type ScenarioDraftOutput,
  scenarioDraftOutputSchema,
  type ScenarioDraftPromptInput,
} from "./prompts/scenario-draft";
import { type LlmStore, type LlmTokenUsage, ZERO_USAGE } from "./store";

/** The parts of the engine's `DraftContext` that the code needs (see @grideye/engine-client). */
export interface ScenarioDraftContext {
  nearest_substation: { bus_id: number; name: string; kv: number; country: string | null } | null;
  lines_at_substation: {
    id: number;
    name: string;
    kv: number | null;
    rating_mw: number | null;
    countries: string[];
  }[];
  plants_near: { name: string; fuel: string; capacity_mw: number; distance_km: number }[];
  hosting_capacity: Record<
    string,
    {
      bus_id: number;
      name: string;
      country: string | null;
      kv: number;
      lat: number;
      lon: number;
      hosting_capacity_n0_mw: number;
    }[]
  >;
  projects: { key: string; name: string; kind?: string }[];
}

/** One rule draft of the engine, as the prompt shows it (the engine's `Proposal`). */
export interface RuleDraft {
  title: string;
  spec: { type: string; duration_hours?: number; conditions?: string; params: unknown };
}

/** The trusted context in the prompt: only the fields that a draft can use. */
export function promptContext(
  context: ScenarioDraftContext,
  ruleGuess: string,
  ruleDrafts: readonly RuleDraft[] = [],
) {
  return {
    nearest_substation: context.nearest_substation
      ? {
          bus_id: context.nearest_substation.bus_id,
          name: context.nearest_substation.name,
          kv: context.nearest_substation.kv,
          country: context.nearest_substation.country,
        }
      : null,
    lines_at_substation: context.lines_at_substation.map((line) => ({
      line_id: line.id,
      name: line.name,
      kv: line.kv,
      rating_mw: line.rating_mw,
      countries: line.countries,
    })),
    plants_near: context.plants_near.map((plant) => ({
      plant_name: plant.name,
      fuel: plant.fuel,
      capacity_mw: plant.capacity_mw,
      distance_km: plant.distance_km,
    })),
    hosting_capacity: Object.fromEntries(
      Object.entries(context.hosting_capacity).map(([country, rows]) => [
        country,
        rows.map((row) => ({
          bus_id: row.bus_id,
          name: row.name,
          kv: row.kv,
          spare_mw: row.hosting_capacity_n0_mw,
        })),
      ]),
    ),
    projects: context.projects.map((project) => ({
      project_key: project.key,
      name: project.name,
      kind: project.kind ?? null,
    })),
    rule_guess: ruleGuess,
    rule_drafts: ruleDrafts.map((draft) => ({
      title: draft.title,
      type: draft.spec.type,
      duration_hours: draft.spec.duration_hours ?? null,
      conditions: draft.spec.conditions ?? null,
      params: draft.spec.params,
    })),
  };
}

const cut = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text);

/** The field of the engine spec that a draft field gives its source to (`why`). */
const WHY_FIELD: Partial<Record<ScenarioDraftField, string>> = {
  site_bus_id: "sites",
  mw_each: "mw",
  total_mw: "mw",
  plant_out: "plants_out",
  load_kind: "kind",
};

/** The value of one draft field. A number field gives a number, a text field a text. */
function reader(draft: ScenarioDraftItem) {
  const of = (field: ScenarioDraftField) => draft.inputs.filter((input) => input.field === field);
  return {
    number: (field: ScenarioDraftField) => of(field).find((i) => i.number !== null)?.number ?? null,
    numbers: (field: ScenarioDraftField) =>
      of(field).flatMap((i) => (i.number !== null ? [i.number] : [])),
    text: (field: ScenarioDraftField) => {
      const value = of(field).find((i) => i.text !== null && i.text.trim() !== "")?.text;
      return value == null ? null : value.trim();
    },
    texts: (field: ScenarioDraftField) =>
      of(field).flatMap((i) => (i.text !== null && i.text.trim() !== "" ? [i.text.trim()] : [])),
  };
}

/** Keep only the keys with a value, so that the engine uses its own default for the others. */
const present = (params: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(params).filter(([, value]) => value !== null));

const OUTAGE_KINDS = new Set<ScenarioDraftKind>([
  "line_outage",
  "line_derate",
  "substation_outage",
  "plant_outage",
  "generation_trip",
]);

/**
 * The `scenario-spec-v3` documents of Claude's drafts. The engine checks them; this function only maps
 * the fields. A new load gets the place of its substation from the context; a site at the nearest
 * substation gets the point of the event. The one calculation (a total MW over the sites) is here.
 */
export function toScenarioSpecs(
  output: ScenarioDraftOutput,
  options: {
    eventId: string | null;
    eventPoint: { lat: number; lon: number } | null;
    context: ScenarioDraftContext;
    /** The engine's default MW of one site (`default_site_load`). */
    defaultSiteMw: number;
  },
): Record<string, unknown>[] {
  const { context, eventPoint } = options;
  const hosting = new Map(
    Object.values(context.hosting_capacity)
      .flat()
      .map((row) => [row.bus_id, row]),
  );

  return output.drafts.slice(0, SCENARIO_DRAFT_MAX).map((draft) => {
    const read = reader(draft);
    const why: Record<string, string> = {};
    for (const input of draft.inputs.slice(0, 40)) {
      const field = WHY_FIELD[input.field] ?? input.field;
      if (!(field in why)) why[field] = cut(input.source.trim(), 200);
    }
    const spec: Record<string, unknown> = {
      title: cut(draft.title.trim(), 300),
      event_id: options.eventId,
      why,
      ...present({
        duration_hours: read.number("duration_hours"),
        conditions: read.text("conditions"),
      }),
    };

    if (OUTAGE_KINDS.has(draft.kind)) {
      why.disruption ??= "Claude: the kind of the draft";
      const country = read.text("country");
      return {
        ...spec,
        type: "outage",
        params: present({
          disruption: draft.kind,
          line_id: read.number("line_id"),
          bus_id: read.number("bus_id"),
          plant_name: read.text("plant_name"),
          capacity_reduction_pct: read.number("capacity_reduction_pct"),
          country: country === null ? null : country.toUpperCase(),
          mw: read.number("mw"),
        }),
      };
    }

    switch (draft.kind) {
      case "large_load": {
        const places = read
          .numbers("site_bus_id")
          .slice(0, 20)
          .flatMap((busId) => {
            const row = hosting.get(busId);
            if (row) {
              return [
                { label: row.name, lat: row.lat, lon: row.lon, country: row.country ?? "BE" },
              ];
            }
            const nearest = context.nearest_substation;
            if (nearest && nearest.bus_id === busId && eventPoint) {
              const country = nearest.country ?? "BE";
              return [{ label: nearest.name, lat: eventPoint.lat, lon: eventPoint.lon, country }];
            }
            return [];
          });
        const each = read.number("mw_each");
        const total = read.number("total_mw");
        let mw = options.defaultSiteMw;
        if (each !== null) {
          mw = each;
        } else if (total !== null && places.length > 0) {
          mw = Math.round((total / places.length) * 10) / 10;
          why.mw = `total ${total} MW divided by ${places.length} sites (code)`;
        } else {
          why.mw = `default ${options.defaultSiteMw} MW for each site`;
        }
        const sites = places.map((place, index) => ({
          name: cut(
            places.length > 1 ? `Site ${index + 1} ${place.label}` : `Site ${place.label}`,
            200,
          ),
          lat: place.lat,
          lon: place.lon,
          country: place.country,
          mw,
        }));
        return {
          ...spec,
          type: "large_load",
          params: present({
            kind: read.text("load_kind"),
            sites,
            online_year: read.number("online_year"),
          }),
        };
      }
      case "price_policy":
        return {
          ...spec,
          type: "price_policy",
          params: present({
            co2_eur_t: read.number("co2_eur_t"),
            gas_price_factor: read.number("gas_price_factor"),
            legal_stage: read.text("legal_stage"),
          }),
        };
      case "project_delay":
        return {
          ...spec,
          type: "project_delay",
          params: present({
            project_key: read.text("project_key"),
            delay_years: read.number("delay_years"),
          }),
        };
      case "winter_stress":
        return {
          ...spec,
          type: "winter_stress",
          params: present({
            plants_out: read.texts("plant_out").slice(0, 20),
            demand_factor: read.number("demand_factor"),
            wind_factor: read.number("wind_factor"),
          }),
        };
      default:
        return {
          ...spec,
          type: "solar_surplus",
          params: present({
            solar_factor: read.number("solar_factor"),
            demand_factor: read.number("demand_factor"),
          }),
        };
    }
  });
}

export type ScenarioDraftResult =
  | { status: "ok"; output: ScenarioDraftOutput; fromCache: boolean; usage: LlmTokenUsage }
  /** The model declined the request, or its output was not valid. The caller keeps the rule drafts. */
  | { status: "failed"; reason: string; usage: LlmTokenUsage }
  /** The daily token budget was used: no request was made. */
  | { status: "budget" };

export interface ScenarioDrafter {
  readonly model: string;
  readonly promptVersion: string;
  remainingBudget(): Promise<number>;
  draft(input: ScenarioDraftPromptInput): Promise<ScenarioDraftResult>;
}

/** Room for the thinking of the model and for three drafts. */
const MAX_TOKENS = 6000;

export function createScenarioDrafter(options: {
  claude: ClaudeClient;
  store: LlmStore;
  model: string;
  effort: LlmEffort;
  /** Tokens for each day (UTC) for the scenario draft task. */
  dailyTokenBudget: number;
}): ScenarioDrafter {
  const { claude, store, model, effort, dailyTokenBudget } = options;
  const cacheKey = {
    task: SCENARIO_DRAFT_TASK,
    promptVersion: SCENARIO_DRAFT_PROMPT_VERSION,
    model,
  };
  const remainingBudget = async () =>
    Math.max(0, dailyTokenBudget - (await store.tokensUsedToday(SCENARIO_DRAFT_TASK)));

  return {
    model,
    promptVersion: SCENARIO_DRAFT_PROMPT_VERSION,
    remainingBudget,

    async draft(input) {
      // The user message is the whole input: the system prompt is fixed for the prompt version.
      const user = buildScenarioDraftUserContent(input);
      const inputHash = createHash("sha256").update(user).digest("hex");
      const cached = scenarioDraftOutputSchema.safeParse(
        (await store.getCached(cacheKey, [inputHash])).get(inputHash),
      );
      if (cached.success) {
        return { status: "ok", output: cached.data, fromCache: true, usage: ZERO_USAGE };
      }
      if ((await remainingBudget()) <= 0) return { status: "budget" };

      const answer = await claude.structured({
        model,
        effort,
        maxTokens: MAX_TOKENS,
        system: SCENARIO_DRAFT_SYSTEM_PROMPT,
        user,
        schema: scenarioDraftOutputSchema,
      });
      // Count the tokens of every request, also of one that gave no result.
      await store.addUsage(SCENARIO_DRAFT_TASK, model, answer.usage);
      if (answer.status !== "ok") {
        return { status: "failed", reason: answer.status, usage: answer.usage };
      }
      await store.putCached([
        {
          ...cacheKey,
          inputHash,
          output: answer.output,
          stopReason: answer.stopReason,
          usage: answer.usage,
        },
      ]);
      return { status: "ok", output: answer.output, fromCache: false, usage: answer.usage };
    },
  };
}
