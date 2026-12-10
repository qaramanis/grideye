// The scenarios of the live map, server side (TASKS.md T7.15). The map plays a stored engine run
// (`sim_run`, kind `scenario_run`). A demo scenario also has a story (`scenario_story`): synthetic posts
// that appear stage by stage. The seed command writes the stories; this module runs the engine for a
// story that has no run yet (a new database, or a changed spec) and links the run to it.
// Every grid number on the map comes from the engine. The posts of a story are synthetic, never real.
import "server-only";
import { scenarioStory, simRun } from "@grideye/db";
import {
  type MapScenarioDetail,
  type MapScenarioItem,
  type MapScenarioList,
  type MapStory,
  mapScenarioListSchema,
  mapStoryContentSchema,
  SCENARIO_RUN_KIND,
} from "@grideye/shared";
import { and, asc, desc, eq, isNull, notInArray, sql } from "drizzle-orm";
import type { ScenarioRunAnswer } from "@/lib/queries/scenarios";
import { getDb } from "./db";
import { getScenarioRun, runScenario } from "./scenarios";

/** The newest runs that the picker lists after the stories. The person can search them. */
const RUN_LIMIT = 60;

function log(level: "info" | "error", msg: string, extra: Record<string, unknown> = {}) {
  const line = JSON.stringify({ level, service: "web", module: "map-scenarios", msg, ...extra });
  if (level === "error") console.error(line);
  else console.info(line);
}

/** True when the result has something to draw: a load flow, or sites (a large load). */
export function isMappable(result: ScenarioRunAnswer["result"]): boolean {
  const output = result as { load_flow?: unknown; sites?: unknown[] };
  return (output.load_flow ?? null) !== null || (output.sites?.length ?? 0) > 0;
}

// ─── Engine runs of the stories ─────────────────────────────────────────────────────────────────

let pending: Promise<void> | null = null;

/**
 * Runs the engine for each story that has no run, and links the run. `sim_run` is the store of the
 * engine results (one row for the same inputs on the same engine version), so a second call costs
 * nothing. One call at a time in this process; an engine error leaves the story without a run, and the
 * next list tries again.
 */
function ensureStoryRuns(): Promise<void> {
  pending ??= (async () => {
    const missing = await getDb()
      .select({ id: scenarioStory.id, key: scenarioStory.key, spec: scenarioStory.spec })
      .from(scenarioStory)
      .where(isNull(scenarioStory.simRunId));
    for (const story of missing) {
      try {
        const run = await runScenario({ spec: story.spec as Record<string, unknown> });
        await getDb()
          .update(scenarioStory)
          .set({ simRunId: run.runId, updatedAt: sql`now()` })
          .where(eq(scenarioStory.id, story.id));
        log("info", "story run stored", { story: story.key, runId: run.runId });
      } catch (error) {
        log("error", "the engine did not run the story", {
          story: story.key,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  })().finally(() => {
    pending = null;
  });
  return pending;
}

// ─── List and detail ────────────────────────────────────────────────────────────────────────────

const finished = sql<Date | string | null>`coalesce(${simRun.finishedAt}, ${simRun.createdAt})`;
const runTitle = sql<string | null>`${simRun.outputs}->>'title'`;
const runType = sql<string | null>`${simRun.outputs}->>'type_label'`;
const runMappable = sql<boolean>`(${simRun.outputs}->'load_flow' is not null and ${simRun.outputs}->'load_flow' <> 'null'::jsonb) or coalesce(jsonb_array_length(${simRun.outputs}->'sites'), 0) > 0`;

const iso = (value: Date | string | null) => (value ? new Date(value).toISOString() : null);

/** The scenario picker of the map: the demo stories in their order, then the newest other runs. */
export async function listMapScenarios(): Promise<MapScenarioList> {
  await ensureStoryRuns();
  const db = getDb();
  const stories = await db
    .select({
      key: scenarioStory.key,
      title: scenarioStory.title,
      shortTitle: scenarioStory.shortTitle,
      category: scenarioStory.category,
      runId: scenarioStory.simRunId,
      typeLabel: runType,
      finishedAt: finished,
      mappable: runMappable,
    })
    .from(scenarioStory)
    .leftJoin(simRun, eq(simRun.id, scenarioStory.simRunId))
    .orderBy(asc(scenarioStory.position), asc(scenarioStory.key));

  const storyRuns = stories.flatMap((story) => (story.runId ? [story.runId] : []));
  const runs = await db
    .select({
      runId: simRun.id,
      title: runTitle,
      typeLabel: runType,
      finishedAt: finished,
      mappable: runMappable,
    })
    .from(simRun)
    .where(
      and(
        eq(simRun.kind, SCENARIO_RUN_KIND),
        eq(simRun.status, "succeeded"),
        storyRuns.length > 0 ? notInArray(simRun.id, storyRuns) : undefined,
      ),
    )
    .orderBy(desc(finished))
    .limit(RUN_LIMIT);

  const items: MapScenarioItem[] = [
    ...stories.map((story) => ({
      runId: story.runId,
      title: story.title,
      typeLabel: story.typeLabel ?? story.category,
      finishedAt: iso(story.finishedAt),
      story: { key: story.key, shortTitle: story.shortTitle, category: story.category },
      mappable: story.runId ? Boolean(story.mappable) : false,
    })),
    ...runs.map((run) => ({
      runId: run.runId,
      title: run.title ?? "Scenario",
      typeLabel: run.typeLabel ?? "",
      finishedAt: iso(run.finishedAt),
      story: null,
      mappable: Boolean(run.mappable),
    })),
  ];
  return mapScenarioListSchema.parse({ items });
}

/** One run for the map, with its story. Null: no such run. */
export async function getMapScenario(runId: string): Promise<MapScenarioDetail | null> {
  const [run, [row]] = await Promise.all([
    getScenarioRun(runId),
    getDb()
      .select({
        key: scenarioStory.key,
        title: scenarioStory.title,
        shortTitle: scenarioStory.shortTitle,
        category: scenarioStory.category,
        source: scenarioStory.source,
        content: scenarioStory.content,
      })
      .from(scenarioStory)
      .where(eq(scenarioStory.simRunId, runId))
      .limit(1),
  ]);
  if (!run) return null;
  let story: MapStory | null = null;
  if (row) {
    const content = mapStoryContentSchema.safeParse(row.content);
    if (content.success) {
      story = {
        key: row.key,
        title: row.title,
        shortTitle: row.shortTitle,
        category: row.category,
        dataOrigin: "synthetic",
        source: row.source,
        content: content.data,
      };
    } else {
      log("error", "a story does not match its schema", { story: row.key });
    }
  }
  return { run, story };
}
