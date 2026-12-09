// The story merge with Claude (`merge-v1`, CLAUDE.md §4 step 2.6, §6). The caller gives a small set of
// events that are close in the vector index. Claude says which of them tell the same story, and writes
// one headline and one summary for each story. Code accepts only IDs that were in the request. The
// result of one set is in the LLM cache, so the same set never costs tokens two times.
import { createHash } from "node:crypto";
import { z } from "zod";
import type { ClaudeClient, LlmEffort } from "./claude";
import { cleanHeadline } from "./classify";
import { limitWords, SUMMARY_MAX_WORDS } from "./prompts/classify";
import {
  buildMergeUserContent,
  MERGE_MAX_ITEMS,
  MERGE_PROMPT_VERSION,
  MERGE_SYSTEM_PROMPT,
  MERGE_TASK,
  mergeOutputSchema,
} from "./prompts/merge";
import { type LlmStore, type LlmTokenUsage, ZERO_USAGE } from "./store";

export interface MergeInput {
  /** The caller's ID of the event. Claude does not see it. */
  id: string;
  headline: string;
  summary: string | null;
  kind: string | null;
  place: string | null;
  country: string | null;
  /** YYYY-MM-DD */
  firstSeen: string | null;
  /** Organizations and projects that the event names. */
  names: string[];
}

/** One story: two or more events of the request, with the text of the joined event. */
export const mergeStorySchema = z.object({
  ids: z.array(z.string()).min(2),
  headline: z.string().min(1),
  summary: z.string().min(1),
});
export type MergeStory = z.infer<typeof mergeStorySchema>;
const cachedSchema = z.object({ stories: z.array(mergeStorySchema) });

export type MergeResult =
  | { status: "ok"; stories: MergeStory[]; fromCache: boolean; usage: LlmTokenUsage }
  /** The model declined the request, or its output was not valid. The events stay apart. */
  | { status: "failed"; reason: string; usage: LlmTokenUsage }
  /** The daily token budget was used: no request was made. */
  | { status: "budget" };

export interface MergeClient {
  readonly model: string;
  readonly promptVersion: string;
  /** Tokens of the merge task that are left for today. */
  remainingBudget(): Promise<number>;
  findStories(inputs: readonly MergeInput[]): Promise<MergeResult>;
}

/**
 * The checks of the code on the stories that Claude returned: only IDs of the request, each event in
 * one story at most, and at least two events in a story.
 */
export function toStories(
  output: z.infer<typeof mergeOutputSchema>,
  byPromptId: ReadonlyMap<string, string>,
): MergeStory[] {
  const used = new Set<string>();
  const stories: MergeStory[] = [];
  for (const story of output.stories) {
    const ids: string[] = [];
    for (const promptId of story.ids) {
      const id = byPromptId.get(promptId.trim());
      if (!id || used.has(id) || ids.includes(id)) continue;
      ids.push(id);
    }
    const headline = cleanHeadline(story.headline);
    const summary = limitWords(story.summary, SUMMARY_MAX_WORDS);
    if (ids.length < 2 || headline === "" || summary === "") continue;
    for (const id of ids) used.add(id);
    stories.push({ ids, headline, summary });
  }
  return stories;
}

/** Room for the thinking of the model and for a few stories. */
const maxTokensFor = (items: number) => Math.min(6000, 1500 + 150 * items);

export function createMerger(options: {
  claude: ClaudeClient;
  store: LlmStore;
  model: string;
  effort: LlmEffort;
  /** Tokens for each day (UTC) for the merge task. */
  dailyTokenBudget: number;
}): MergeClient {
  const { claude, store, model, effort, dailyTokenBudget } = options;
  const cacheKey = { task: MERGE_TASK, promptVersion: MERGE_PROMPT_VERSION, model };
  const remainingBudget = async () =>
    Math.max(0, dailyTokenBudget - (await store.tokensUsedToday(MERGE_TASK)));

  return {
    model,
    promptVersion: MERGE_PROMPT_VERSION,
    remainingBudget,

    async findStories(inputs) {
      if (inputs.length > MERGE_MAX_ITEMS) {
        throw new Error(`merge: at most ${MERGE_MAX_ITEMS} events in one call`);
      }
      if (inputs.length < 2) {
        return { status: "ok", stories: [], fromCache: true, usage: ZERO_USAGE };
      }
      // A fixed order, so that the same set of events gives the same request and the same cache key.
      const ordered = [...inputs].sort((a, b) => a.id.localeCompare(b.id));
      const inputHash = createHash("sha256")
        .update(
          JSON.stringify(
            ordered.map((item) => [
              item.id,
              item.headline,
              item.summary,
              item.kind,
              item.place,
              item.country,
              item.firstSeen,
              item.names,
            ]),
          ),
        )
        .digest("hex");

      const cached = cachedSchema.safeParse(
        (await store.getCached(cacheKey, [inputHash])).get(inputHash),
      );
      if (cached.success) {
        return { status: "ok", stories: cached.data.stories, fromCache: true, usage: ZERO_USAGE };
      }
      if ((await remainingBudget()) <= 0) return { status: "budget" };

      const byPromptId = new Map(ordered.map((item, index) => [`e${index + 1}`, item.id]));
      const answer = await claude.structured({
        model,
        effort,
        maxTokens: maxTokensFor(ordered.length),
        system: MERGE_SYSTEM_PROMPT,
        user: buildMergeUserContent(
          ordered.map((item, index) => ({
            id: `e${index + 1}`,
            headline: item.headline,
            summary: item.summary,
            kind: item.kind,
            place: item.place,
            country: item.country,
            first_seen: item.firstSeen,
            names: item.names.slice(0, 8),
          })),
        ),
        schema: mergeOutputSchema,
      });
      // Count the tokens of every request, also of one that gave no result.
      await store.addUsage(MERGE_TASK, model, answer.usage);
      if (answer.status !== "ok") {
        return { status: "failed", reason: answer.status, usage: answer.usage };
      }
      const stories = toStories(answer.output, byPromptId);
      await store.putCached([
        {
          ...cacheKey,
          inputHash,
          output: { stories },
          stopReason: answer.stopReason,
          usage: answer.usage,
        },
      ]);
      return { status: "ok", stories, fromCache: false, usage: answer.usage };
    },
  };
}
