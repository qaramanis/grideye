// The texts of the scenario report with Claude (`report-text-v1`, CLAUDE.md §6). The engine builds the
// report and its facts (`POST /v1/report/scenario`); Claude writes only the two texts of "State and
// situation". Code then checks the texts (`checkReportTexts`): each source ID must be in the input, and
// each number must be in the input, so that no number of the report comes from the model. A text that
// fails the check is not used: the report keeps the rule texts of the engine. The result of one input
// is in the LLM cache, so the same report never costs tokens two times.
import { createHash } from "node:crypto";
import type { ClaudeClient, LlmEffort } from "./claude";
import {
  buildReportTextUserContent,
  REPORT_TEXT_MAX_HAPPENED,
  REPORT_TEXT_MAX_MEANING,
  REPORT_TEXT_PROMPT_VERSION,
  REPORT_TEXT_SYSTEM_PROMPT,
  REPORT_TEXT_TASK,
  type ReportTextOutput,
  reportTextOutputSchema,
  type ReportTextPromptInput,
} from "./prompts/report-text";
import { type LlmStore, type LlmTokenUsage, ZERO_USAGE } from "./store";

export interface ReportTexts {
  what_happened: string;
  what_it_means: string;
  /** The source IDs that the texts use, all of them in the input. */
  sourceIds: string[];
}

/** A number as text, written in one form: "8,760" and "8760" are the same, and "009" is "9". */
function canonical(token: string): string {
  const value = Number(token.replace(/,/g, ""));
  return Number.isFinite(value) ? String(value) : token;
}

const NUMBER = /\d+(?:[.,]\d+)*/g;

/** The numbers of a text, in canonical form. */
function numbersOf(text: string): string[] {
  return [...text.matchAll(NUMBER)].map((match) => canonical(match[0]));
}

/** Number words that stand for one number. The number must be in the input, as for digits. */
const NUMBER_WORDS: Record<string, string> = {
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  ten: "10",
  eleven: "11",
  twelve: "12",
  twenty: "20",
  thirty: "30",
  forty: "40",
  fifty: "50",
};
/** Words that come from a calculation (a ratio, a multiple, a scale with no number before it). */
const CALCULATION_WORDS =
  /\b(?:half|halves|halved|double[sd]?|twice|triple[sd]?|quadruple[sd]?|tenfold|percent)\b|(?<!\d\s?)\b(?:hundreds?|thousands?|millions?|billions?)\b/i;

/**
 * Code's check of Claude's texts. It refuses a text that is empty or too long, a source ID that is not in
 * the input, a number that is not in the input (digits or a number word), and a word of a calculation.
 */
export function checkReportTexts(
  output: ReportTextOutput,
  input: ReportTextPromptInput,
): { ok: true; texts: ReportTexts } | { ok: false; reason: string } {
  const happened = output.what_happened.trim();
  const meaning = output.what_it_means.trim();
  if (!happened || !meaning) return { ok: false, reason: "empty text" };
  if (happened.length > REPORT_TEXT_MAX_HAPPENED || meaning.length > REPORT_TEXT_MAX_MEANING) {
    return { ok: false, reason: "text too long" };
  }

  const known = new Set((input.event?.sources ?? []).map((source) => source.id));
  const unknown = output.source_ids.filter((id) => !known.has(id));
  if (unknown.length > 0) return { ok: false, reason: `unknown source ID ${unknown[0]}` };

  const inputTexts = [
    ...input.facts,
    input.ruleTexts.what_happened,
    input.ruleTexts.what_it_means,
    input.event?.headline ?? "",
    input.event?.summary ?? "",
    ...(input.event?.sources ?? []).map((source) => source.title),
  ];
  const allowed = new Set(inputTexts.flatMap(numbersOf));
  const text = `${happened}\n${meaning}`;
  const calculation = CALCULATION_WORDS.exec(text);
  if (calculation) return { ok: false, reason: `calculation word "${calculation[0]}"` };
  for (const number of numbersOf(text)) {
    if (!allowed.has(number)) return { ok: false, reason: `number ${number} is not in the facts` };
  }
  for (const match of text.toLowerCase().matchAll(/\b[a-z]+\b/g)) {
    const value = NUMBER_WORDS[match[0]];
    if (value !== undefined && !allowed.has(value)) {
      return { ok: false, reason: `number word "${match[0]}" is not in the facts` };
    }
  }
  return {
    ok: true,
    texts: {
      what_happened: happened,
      what_it_means: meaning,
      sourceIds: [...new Set(output.source_ids)],
    },
  };
}

export type ReportTextResult =
  | { status: "ok"; texts: ReportTexts; fromCache: boolean; usage: LlmTokenUsage }
  /** The model declined the request, or its output was not valid. The report keeps the rule texts. */
  | { status: "failed"; reason: string; usage: LlmTokenUsage }
  /** The check of code refused the texts (`checkReportTexts`). The report keeps the rule texts. */
  | { status: "rejected"; reason: string; usage: LlmTokenUsage }
  /** The daily token budget was used: no request was made. */
  | { status: "budget" };

export interface ReportTextWriter {
  readonly model: string;
  readonly promptVersion: string;
  write(input: ReportTextPromptInput): Promise<ReportTextResult>;
}

/** Room for the thinking of the model and for two short texts. */
const MAX_TOKENS = 4000;

export function createReportTextWriter(options: {
  claude: ClaudeClient;
  store: LlmStore;
  model: string;
  effort: LlmEffort;
  /** Tokens for each day (UTC) for the report text task. */
  dailyTokenBudget: number;
}): ReportTextWriter {
  const { claude, store, model, effort, dailyTokenBudget } = options;
  const cacheKey = { task: REPORT_TEXT_TASK, promptVersion: REPORT_TEXT_PROMPT_VERSION, model };
  const remainingBudget = async () =>
    Math.max(0, dailyTokenBudget - (await store.tokensUsedToday(REPORT_TEXT_TASK)));

  const checked = (
    output: ReportTextOutput,
    input: ReportTextPromptInput,
    fromCache: boolean,
    usage: LlmTokenUsage,
  ): ReportTextResult => {
    const check = checkReportTexts(output, input);
    return check.ok
      ? { status: "ok", texts: check.texts, fromCache, usage }
      : { status: "rejected", reason: check.reason, usage };
  };

  return {
    model,
    promptVersion: REPORT_TEXT_PROMPT_VERSION,

    async write(input) {
      // The user message is the whole input: the system prompt is fixed for the prompt version.
      const user = buildReportTextUserContent(input);
      const inputHash = createHash("sha256").update(user).digest("hex");
      const cached = reportTextOutputSchema.safeParse(
        (await store.getCached(cacheKey, [inputHash])).get(inputHash),
      );
      if (cached.success) return checked(cached.data, input, true, ZERO_USAGE);
      if ((await remainingBudget()) <= 0) return { status: "budget" };

      const answer = await claude.structured({
        model,
        effort,
        maxTokens: MAX_TOKENS,
        system: REPORT_TEXT_SYSTEM_PROMPT,
        user,
        schema: reportTextOutputSchema,
      });
      // Count the tokens of every request, also of one that gave no result.
      await store.addUsage(REPORT_TEXT_TASK, model, answer.usage);
      if (answer.status !== "ok") {
        return { status: "failed", reason: answer.status, usage: answer.usage };
      }
      // Cache also an output that the check refuses: the same input gives the same answer, and it is
      // never paid for two times.
      await store.putCached([
        {
          ...cacheKey,
          inputHash,
          output: answer.output,
          stopReason: answer.stopReason,
          usage: answer.usage,
        },
      ]);
      return checked(answer.output, input, false, answer.usage);
    },
  };
}
