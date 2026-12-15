// The PDF report of a stored scenario run (`scenario-report-v1`): the mixed generator.
// 1. The engine builds the report content and its facts from the stored run (POST /v1/report/scenario,
//    `render_pdf: false`). Every number, level, procedure, map point and source row comes from code.
// 2. Claude writes only the two texts of "State and situation" (`report-text-v1`, packages/ai), and code
//    checks each number and source ID of them. With no key, with the budget used, or when the check
//    refuses the texts, the report has the rule texts of the engine.
// 3. The engine draws the PDF with the texts; the web app stores it in `scenario_report` (Postgres).
// One report for each run and report version, so every chat that shows the run shows the same report.
import "server-only";
import {
  createClaudeClient,
  createReportTextWriter,
  type ReportTextPromptInput,
  type ReportTextResult,
  type ReportTextWriter,
} from "@grideye/ai";
import { article, event, eventArticle, scenarioReport, simRun, source } from "@grideye/db";
import {
  ENGINE_PATHS,
  type EventContext,
  type ReportEvent,
  type ReportTexts,
  type ScenarioReportRequest,
  type ScenarioReportResponse,
} from "@grideye/engine-client";
import { reportTextsBySchema, SCENARIO_RUN_KIND, type ScenarioReportMeta } from "@grideye/shared";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "./db";
import { getEnv } from "./env";
import { webLlmStore } from "./llm-store";
import { EngineUnavailableError, ScenarioRejectedError } from "./scenarios";

const ENGINE_TIMEOUT_MS = 20_000;
/** The report shows at most 4 sources of the event (`scenario-report-v1`). */
const MAX_SOURCES = 4;

// ─── Engine call ────────────────────────────────────────────────────────────────────────────────

const engineAnswerSchema = z.looseObject({
  engine_version: z.string(),
  data_origin: z.literal("model"),
});
const engineErrorSchema = z.object({ detail: z.unknown() });

/** One POST to the report endpoint of the engine. */
async function callReportEngine(body: ScenarioReportRequest): Promise<ScenarioReportResponse> {
  let response: Response;
  try {
    response = await fetch(new URL(ENGINE_PATHS.scenarioReport, getEnv().ENGINE_URL), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ENGINE_TIMEOUT_MS),
    });
  } catch (error) {
    throw new EngineUnavailableError(
      `no answer from the engine: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (response.status === 422) {
    const error = engineErrorSchema.safeParse(await response.json().catch(() => null));
    const detail = error.success && typeof error.data.detail === "string" ? error.data.detail : "";
    throw new ScenarioRejectedError(detail || "The engine cannot make a report of this run.");
  }
  if (!response.ok) throw new EngineUnavailableError(`the engine answered HTTP ${response.status}`);
  const answer: unknown = await response.json().catch(() => null);
  if (!engineAnswerSchema.safeParse(answer).success) {
    throw new EngineUnavailableError("the answer is not an engine answer with model origin");
  }
  return answer as ScenarioReportResponse;
}

// ─── The stored run and its event ───────────────────────────────────────────────────────────────

const storedRunSchema = z.object({
  request: z.looseObject({ event: z.looseObject({ id: z.string().nullish() }).nullish() }),
});

interface StoredRun {
  outputs: Record<string, unknown>;
  eventContext: EventContext | null;
  calculatedAt: Date;
}

async function loadRun(runId: string): Promise<StoredRun | null> {
  const [row] = await getDb()
    .select({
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
  if (!row || row.outputs === null || typeof row.outputs !== "object") return null;
  const inputs = storedRunSchema.safeParse(row.inputs);
  return {
    outputs: row.outputs as Record<string, unknown>,
    eventContext: inputs.success
      ? ((inputs.data.request.event ?? null) as EventContext | null)
      : null,
    calculatedAt: row.finishedAt ?? row.createdAt,
  };
}

const UUID = z.uuid();

/**
 * The event of the run as the report needs it: our headline and summary, the evidence status, the
 * first time GRIDEYE saw it and up to 4 sources (only outlet and title, CLAUDE.md §8). The point is the
 * one that the engine used for the run. When the event is gone, the copy in the run request is used.
 */
async function loadReportEvent(context: EventContext | null): Promise<ReportEvent | null> {
  if (!context) return null;
  const point = { lat: context.lat ?? null, lon: context.lon ?? null };
  const fromRequest: ReportEvent = {
    id: context.id ?? null,
    headline: context.title,
    summary: context.summary ?? "",
    evidence_status: context.evidence_status ?? null,
    ...point,
    first_seen_at: null,
    sources: [],
  };
  const id = UUID.safeParse(context.id);
  if (!id.success) return fromRequest;

  const db = getDb();
  const [row] = await db
    .select({
      title: event.title,
      headline: event.headline,
      summary: event.summary,
      evidenceStatus: event.evidenceStatus,
      firstSeenAt: event.firstSeenAt,
    })
    .from(event)
    .where(eq(event.id, id.data))
    .limit(1);
  if (!row) return fromRequest;
  const sources = await db
    .select({
      outlet: sql<string>`coalesce(${article.outlet}, ${source.name})`,
      title: article.title,
      tier: source.tier,
      copy: eventArticle.isSyndicatedCopy,
    })
    .from(eventArticle)
    .innerJoin(article, eq(article.id, eventArticle.articleId))
    .innerJoin(source, eq(source.id, article.sourceId))
    .where(eq(eventArticle.eventId, id.data))
    // Independent and official sources first; a syndicated copy never corroborates (CLAUDE.md §11).
    .orderBy(
      asc(eventArticle.isSyndicatedCopy),
      asc(source.tier),
      sql`${article.publishedAt} desc nulls last`,
    )
    .limit(MAX_SOURCES);
  return {
    id: id.data,
    headline: row.headline ?? row.title,
    summary: row.summary ?? "",
    evidence_status: row.evidenceStatus,
    ...point,
    first_seen_at: row.firstSeenAt.toISOString(),
    sources: sources.map((item, index) => ({
      id: `S${index + 1}`,
      outlet: item.outlet.slice(0, 200),
      title: item.title.slice(0, 500),
      tier: item.tier,
      syndicated_copy: item.copy,
    })),
  };
}

// ─── The texts ──────────────────────────────────────────────────────────────────────────────────

let reportTextWriter: ReportTextWriter | null | undefined;

function getReportTextWriter(): ReportTextWriter | null {
  if (reportTextWriter !== undefined) return reportTextWriter;
  const env = getEnv();
  reportTextWriter = env.ANTHROPIC_API_KEY
    ? createReportTextWriter({
        claude: createClaudeClient({ apiKey: env.ANTHROPIC_API_KEY }),
        store: webLlmStore,
        model: env.LLM_MODEL_SCENARIO,
        effort: env.LLM_EFFORT_REPORT,
        dailyTokenBudget: env.LLM_DAILY_TOKEN_BUDGET_REPORT,
      })
    : null;
  return reportTextWriter;
}

interface ChosenTexts {
  texts: ReportTexts;
  promptVersion: string | null;
  model: string | null;
  fallbackReason: string | null;
}

const FALLBACK_TEXT: Record<Exclude<ReportTextResult["status"], "ok">, string> = {
  budget: "the daily token budget of the report texts is used",
  failed: "Claude gave no valid texts",
  rejected: "the check of code refused Claude's texts",
};

/** Claude's texts when they pass the check of code, else the rule texts of the engine. */
async function chooseTexts(
  draft: ScenarioReportResponse,
  reportEvent: ReportEvent | null,
): Promise<ChosenTexts> {
  const rules = (fallbackReason: string): ChosenTexts => ({
    texts: {
      ...draft.rule_texts,
      written_by: "rules",
      note: "Texts made by the rules of the report (scenario-report-v1), not by a language model.",
    },
    promptVersion: null,
    model: null,
    fallbackReason,
  });
  const writer = getReportTextWriter();
  if (!writer) return rules("no ANTHROPIC_API_KEY");

  const input: ReportTextPromptInput = {
    event: reportEvent
      ? {
          headline: reportEvent.headline,
          summary: reportEvent.summary ?? "",
          sources: (reportEvent.sources ?? []).map(({ id, outlet, title }) => ({
            id,
            outlet,
            title,
          })),
        }
      : null,
    facts: draft.facts,
    ruleTexts: draft.rule_texts,
  };
  let result: ReportTextResult;
  try {
    result = await writer.write(input);
  } catch (error) {
    // No connection, an API error: the report is still made, with the rule texts.
    console.error(
      JSON.stringify({
        level: "warn",
        service: "web",
        msg: "the report texts failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return rules("Claude was not available");
  }
  if (result.status !== "ok") {
    const detail = result.status === "budget" ? "" : `: ${result.reason}`;
    return rules(`${FALLBACK_TEXT[result.status]}${detail}`);
  }
  // The note names the outlets: the report does not print the IDs of the prompt.
  const outlets = [
    ...new Set(
      result.texts.sourceIds.flatMap((id) => {
        const outlet = reportEvent?.sources?.find((item) => item.id === id)?.outlet;
        return outlet ? [outlet] : [];
      }),
    ),
  ];
  const sources = outlets.length ? ` and ${outlets.join(", ")}` : "";
  return {
    texts: {
      what_happened: result.texts.what_happened,
      what_it_means: result.texts.what_it_means,
      written_by: "claude",
      // The engine takes a note of at most 300 characters.
      note: (
        `Texts written by Claude (${writer.promptVersion}, ${writer.model}) from the engine facts` +
        `${sources}. Code checked each number against the facts.`
      ).slice(0, 300),
    },
    promptVersion: writer.promptVersion,
    model: writer.model,
    fallbackReason: null,
  };
}

// ─── Stored reports ─────────────────────────────────────────────────────────────────────────────

const metaColumns = {
  id: scenarioReport.id,
  runId: scenarioReport.simRunId,
  reportId: scenarioReport.reportId,
  reportVersion: scenarioReport.reportVersion,
  filename: scenarioReport.filename,
  level: sql<string>`coalesce(${scenarioReport.content}->>'level', '')`,
  textsBy: scenarioReport.textsBy,
  textFallbackReason: scenarioReport.textFallbackReason,
  pages: scenarioReport.pages,
  byteSize: scenarioReport.byteSize,
  createdAt: scenarioReport.createdAt,
};

interface MetaRow {
  id: string;
  runId: string;
  reportId: string;
  reportVersion: string;
  filename: string;
  level: string;
  textsBy: string;
  textFallbackReason: string | null;
  pages: number;
  byteSize: number;
  createdAt: Date;
}

function toMeta(row: MetaRow): ScenarioReportMeta {
  return {
    ...row,
    textsBy: reportTextsBySchema.catch("rules").parse(row.textsBy),
    createdAt: row.createdAt.toISOString(),
    pdfUrl: `/api/scenarios/runs/${row.runId}/report/pdf`,
  };
}

/** The newest report of a run, or null when the run has none. */
export async function getReportMeta(runId: string): Promise<ScenarioReportMeta | null> {
  const [row] = await getDb()
    .select(metaColumns)
    .from(scenarioReport)
    .where(eq(scenarioReport.simRunId, runId))
    .orderBy(desc(scenarioReport.createdAt))
    .limit(1);
  return row ? toMeta(row) : null;
}

/** The PDF of the newest report of a run. */
export async function getReportPdf(
  runId: string,
): Promise<{ pdf: Buffer; filename: string } | null> {
  const [row] = await getDb()
    .select({ pdf: scenarioReport.pdf, filename: scenarioReport.filename })
    .from(scenarioReport)
    .where(eq(scenarioReport.simRunId, runId))
    .orderBy(desc(scenarioReport.createdAt))
    .limit(1);
  return row ?? null;
}

/** Reports that this server process makes now: a second click waits for the first one. */
const pending = new Map<string, Promise<ScenarioReportMeta | null>>();

/**
 * The report of a run: the stored one, or a new one. Null: no such run (or a run that did not succeed).
 */
export function createReport(runId: string): Promise<ScenarioReportMeta | null> {
  const running = pending.get(runId);
  if (running) return running;
  const work = makeReport(runId).finally(() => pending.delete(runId));
  pending.set(runId, work);
  return work;
}

async function makeReport(runId: string): Promise<ScenarioReportMeta | null> {
  const stored = await getReportMeta(runId);
  if (stored) return stored;
  const run = await loadRun(runId);
  if (!run) return null;
  const reportEvent = await loadReportEvent(run.eventContext);

  const base: ScenarioReportRequest = {
    run_id: runId,
    run: run.outputs,
    calculated_at: run.calculatedAt.toISOString(),
    issued_at: new Date().toISOString(),
    event: reportEvent,
    texts: null,
    render_pdf: false,
  };
  const draft = await callReportEngine(base);
  const chosen = await chooseTexts(draft, reportEvent);
  const final = await callReportEngine({ ...base, texts: chosen.texts, render_pdf: true });
  if (!final.pdf_base64 || !final.pages) {
    throw new EngineUnavailableError("the engine answered with no PDF");
  }
  const pdf = Buffer.from(final.pdf_base64, "base64");

  const [row] = await getDb()
    .insert(scenarioReport)
    .values({
      simRunId: runId,
      reportVersion: final.model_version ?? "scenario-report-v1",
      reportId: final.report_id,
      filename: final.filename,
      content: final.report,
      textsBy: chosen.texts.written_by,
      textPromptVersion: chosen.promptVersion,
      textModel: chosen.model,
      textFallbackReason: chosen.fallbackReason,
      pdf,
      byteSize: pdf.byteLength,
      pages: final.pages,
      engineVersion: final.engine_version ?? "unknown",
    })
    // Another server process made the same report first: keep that one.
    .onConflictDoNothing({ target: [scenarioReport.simRunId, scenarioReport.reportVersion] })
    .returning(metaColumns);
  return row ? toMeta(row) : getReportMeta(runId);
}
