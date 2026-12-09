// Event classification with Claude (CLAUDE.md §4 step 2.4, §6; TASKS.md T2.1, T2.2, T2.11).
// One request classifies up to 10 items. Each item has its own entry in the LLM cache, so the same text
// never costs tokens two times, also when it comes back in a different group of items. The daily token
// budget stops new requests when the task used its tokens for the day.
import { createHash } from "node:crypto";
import {
  EVENT_KINDS,
  LEGAL_STAGES,
  type LegalStage,
  PERMIT_STAGES,
  type PermitStage,
  RISK_CATEGORY_KEYS,
  type RiskCategory,
  TRACKED_PROJECTS,
} from "@grideye/shared";
import { z } from "zod";
import type { ClaudeClient, LlmEffort } from "./claude";
import {
  buildClassifyUserContent,
  CLASSIFY_MAX_ITEMS,
  CLASSIFY_MAX_TEXT_LENGTH,
  CLASSIFY_PROMPT_VERSION,
  CLASSIFY_SYSTEM_PROMPT,
  CLASSIFY_TASK,
  type ClassifiedItemOutput,
  classifyOutputSchema,
  HEADLINE_MAX_WORDS,
  LOCATION_BASES,
  LOCATION_PRECISIONS,
  limitWords,
  RELEVANCE_VALUES,
  SECURITY_TYPES,
  SUMMARY_MAX_WORDS,
} from "./prompts/classify";
import { addUsage, type LlmStore, type LlmTokenUsage, ZERO_USAGE } from "./store";

export interface ClassifyInput {
  /** The caller's ID of the item, for example the event ID. Claude does not see it. */
  id: string;
  title: string;
  lead: string | null;
  outlet: string | null;
  /** Publication date, YYYY-MM-DD. */
  published: string | null;
}

/** A classification after the checks of the code. This is also the value in the LLM cache. */
export const classificationSchema = z.object({
  refused: z.literal(false),
  language: z.string(),
  /** true: the main subject is the electricity system. */
  energySpecific: z.boolean(),
  kind: z.enum(EVENT_KINDS),
  /** What happened, in plain English, at most 12 words. */
  headline: z.string(),
  relevance: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  relevanceReason: z.string(),
  categories: z.array(z.enum(RISK_CATEGORY_KEYS)),
  organizations: z.array(z.string()),
  trackedProjects: z.array(z.string()),
  otherProjects: z.array(z.string()),
  placeName: z.string().nullable(),
  country: z.string().nullable(),
  /**
   * The point of the event for the map (classify-v4), in WGS 84. Claude gives it from the place names of
   * the item; code checks the range. Null: the item gives no place and no actor with a known seat.
   */
  location: z
    .object({
      name: z.string(),
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
      precision: z.enum(LOCATION_PRECISIONS),
      basis: z.enum(LOCATION_BASES),
    })
    .nullable(),
  permitStage: z.enum(PERMIT_STAGES).nullable(),
  legalStage: z.enum(LEGAL_STAGES).nullable(),
  securityType: z.enum(SECURITY_TYPES).nullable(),
  demonstration: z
    .object({
      date: z.string().nullable(),
      place: z.string().nullable(),
      organizer: z.string().nullable(),
    })
    .nullable(),
  amounts: z.array(z.object({ value: z.number(), unit: z.string(), what: z.string() })),
  summary: z.string(),
});
export type Classification = z.infer<typeof classificationSchema>;

/** The cache value of an item that the model declined. It stops a second paid try of the same text. */
const refusalSchema = z.object({ refused: z.literal(true), category: z.string().nullable() });
const cachedSchema = z.union([classificationSchema, refusalSchema]);

export type ClassifyItemResult =
  | { status: "classified"; classification: Classification; fromCache: boolean }
  | { status: "refused"; category: string | null; fromCache: boolean }
  /** No valid output for this item. A later job can try again. */
  | { status: "failed"; reason: string }
  /** The daily token budget was used: no request was made for this item. */
  | { status: "budget" };

export interface ClassifyResult {
  /** One result for each input, by the caller's ID. */
  results: Map<string, ClassifyItemResult>;
  requests: number;
  usage: LlmTokenUsage;
  budgetExhausted: boolean;
}

export interface ClassifyClient {
  readonly model: string;
  readonly promptVersion: string;
  /** Tokens of the classify task that are left for today. */
  remainingBudget(): Promise<number>;
  classify(inputs: readonly ClassifyInput[]): Promise<ClassifyResult>;
}

const trackedKeys = new Set(TRACKED_PROJECTS.map((project) => project.key));
const uniqueTrimmed = (values: readonly string[], max: number) =>
  [...new Set(values.map((value) => value.trim()).filter((value) => value !== ""))].slice(0, max);
const orNull = (value: string | null) => (value && value.trim() !== "" ? value.trim() : null);

/** A headline with no quotation marks around it, no final full stop and at most 12 words. */
export function cleanHeadline(text: string): string {
  const plain = text
    .trim()
    .replace(/^["'“”‘’«»]+|["'“”‘’«»]+$/gu, "")
    .replace(/\.$/u, "")
    .trim();
  return limitWords(plain, HEADLINE_MAX_WORDS + 2);
}

/** 5 decimals of a degree are about 1 m: more digits are only noise. */
const roundCoordinate = (value: number) => Math.round(value * 1e5) / 1e5;

/**
 * The checks of the code on the point that Claude gave. A point with no name, out of range or at (0, 0)
 * is dropped: (0, 0) is in the sea off West Africa, and a model with no answer can give it.
 */
export function checkLocation(
  location: ClassifiedItemOutput["location"],
): Classification["location"] {
  if (!location) return null;
  const name = location.name.trim();
  const { latitude, longitude } = location;
  if (name === "" || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  if (latitude === 0 && longitude === 0) return null;
  return {
    name,
    latitude: roundCoordinate(latitude),
    longitude: roundCoordinate(longitude),
    precision: location.precision,
    basis: location.basis,
  };
}

/** The checks of the code on one item that Claude returned. Code sets every number. */
export function toClassification(item: ClassifiedItemOutput): Classification {
  const country = item.country?.trim().toUpperCase() ?? null;
  return {
    refused: false,
    language: item.language,
    energySpecific: item.energy_specific,
    kind: item.kind,
    headline: cleanHeadline(item.headline),
    relevance: RELEVANCE_VALUES[item.relevance],
    relevanceReason: limitWords(item.relevance_reason, 40),
    categories: [...new Set(item.categories)].sort() as RiskCategory[],
    organizations: uniqueTrimmed(item.organizations, 12),
    trackedProjects: uniqueTrimmed(item.tracked_projects, 10).filter((key) => trackedKeys.has(key)),
    otherProjects: uniqueTrimmed(item.other_projects, 10),
    placeName: orNull(item.place_name),
    country: country && /^[A-Z]{2}$/.test(country) ? country : null,
    location: checkLocation(item.location),
    permitStage: item.permit_stage as PermitStage | null,
    legalStage: item.legal_stage as LegalStage | null,
    securityType: item.security_type,
    demonstration: item.demonstration
      ? {
          date: orNull(item.demonstration.date),
          place: orNull(item.demonstration.place),
          organizer: orNull(item.demonstration.organizer),
        }
      : null,
    amounts: item.amounts
      .filter((amount) => Number.isFinite(amount.value))
      .slice(0, 8)
      .map((amount) => ({
        value: amount.value,
        unit: amount.unit.trim(),
        what: amount.what.trim(),
      })),
    summary: limitWords(item.summary, SUMMARY_MAX_WORDS),
  };
}

interface Prepared {
  input: ClassifyInput;
  lead: string | null;
  inputHash: string;
}

function prepare(input: ClassifyInput): Prepared {
  const title = input.title.trim();
  const room = Math.max(0, CLASSIFY_MAX_TEXT_LENGTH - title.length);
  const lead = input.lead && room > 0 ? input.lead.trim().slice(0, room) || null : null;
  // Everything that Claude sees of this item is in the hash.
  const inputHash = createHash("sha256")
    .update(JSON.stringify([title, lead, input.outlet, input.published]))
    .digest("hex");
  return { input: { ...input, title }, lead, inputHash };
}

/** Room for the thinking of the model and for one object for each item. A cut output is wasted. */
const maxTokensFor = (items: number) => Math.min(8000, 1500 + 500 * items);

export function createClassifier(options: {
  claude: ClaudeClient;
  store: LlmStore;
  model: string;
  effort: LlmEffort;
  /** Tokens for each day (UTC) for the classify task. */
  dailyTokenBudget: number;
}): ClassifyClient {
  const { claude, store, model, effort, dailyTokenBudget } = options;
  const cacheKey = { task: CLASSIFY_TASK, promptVersion: CLASSIFY_PROMPT_VERSION, model };

  const remainingBudget = async () =>
    Math.max(0, dailyTokenBudget - (await store.tokensUsedToday(CLASSIFY_TASK)));

  return {
    model,
    promptVersion: CLASSIFY_PROMPT_VERSION,
    remainingBudget,

    async classify(inputs) {
      if (inputs.length > CLASSIFY_MAX_ITEMS) {
        throw new Error(`classify: at most ${CLASSIFY_MAX_ITEMS} items in one call`);
      }
      const results = new Map<string, ClassifyItemResult>();
      let usage = ZERO_USAGE;
      let requests = 0;
      let budgetExhausted = false;

      const prepared = inputs.map(prepare);
      const cached = await store.getCached(
        cacheKey,
        prepared.map((item) => item.inputHash),
      );
      const open: Prepared[] = [];
      for (const item of prepared) {
        const hit = cachedSchema.safeParse(cached.get(item.inputHash));
        if (!hit.success) open.push(item);
        else if (hit.data.refused) {
          results.set(item.input.id, {
            status: "refused",
            category: hit.data.category,
            fromCache: true,
          });
        } else {
          results.set(item.input.id, {
            status: "classified",
            classification: hit.data,
            fromCache: true,
          });
        }
      }

      // One request for a group of items. Returns the items that need a try alone.
      const runGroup = async (group: Prepared[]): Promise<Prepared[]> => {
        if ((await remainingBudget()) <= 0) {
          budgetExhausted = true;
          for (const item of group) results.set(item.input.id, { status: "budget" });
          return [];
        }
        const promptItems = group.map((item, index) => ({
          id: `a${index + 1}`,
          title: item.input.title,
          lead: item.lead,
          outlet: item.input.outlet,
          published: item.input.published,
        }));
        const answer = await claude.structured({
          model,
          effort,
          maxTokens: maxTokensFor(group.length),
          system: CLASSIFY_SYSTEM_PROMPT,
          user: buildClassifyUserContent(promptItems),
          schema: classifyOutputSchema,
        });
        requests += 1;
        usage = addUsage(usage, answer.usage);
        // Count the tokens of every request, also of one that gave no result.
        await store.addUsage(CLASSIFY_TASK, model, answer.usage);

        if (answer.status !== "ok") {
          // With many items, the cause can be one item: try each one alone.
          if (group.length > 1) return group;
          const [only] = group;
          if (!only) return [];
          if (answer.status === "refused") {
            await store.putCached([
              {
                ...cacheKey,
                inputHash: only.inputHash,
                output: { refused: true, category: answer.category },
                stopReason: answer.stopReason,
                usage: answer.usage,
              },
            ]);
            results.set(only.input.id, {
              status: "refused",
              category: answer.category,
              fromCache: false,
            });
          } else {
            results.set(only.input.id, { status: "failed", reason: answer.status });
          }
          return [];
        }

        // Code accepts only IDs that were in the request, and each one only one time.
        const byPromptId = new Map(group.map((item, index) => [`a${index + 1}`, item]));
        const entries = [];
        for (const output of answer.output.items) {
          const item = byPromptId.get(output.id);
          if (!item || results.has(item.input.id)) continue;
          const classification = toClassification(output);
          results.set(item.input.id, { status: "classified", classification, fromCache: false });
          entries.push({
            ...cacheKey,
            inputHash: item.inputHash,
            output: classification,
            stopReason: answer.stopReason,
            // The request served all items of the group: the first entry holds its tokens.
            usage: entries.length === 0 ? answer.usage : ZERO_USAGE,
          });
        }
        await store.putCached(entries);
        for (const item of group) {
          if (!results.has(item.input.id)) {
            results.set(item.input.id, { status: "failed", reason: "missing in the output" });
          }
        }
        return [];
      };

      if (open.length > 0) {
        const alone = await runGroup(open);
        for (const item of alone) await runGroup([item]);
      }
      return { results, requests, usage, budgetExhausted };
    },
  };
}
