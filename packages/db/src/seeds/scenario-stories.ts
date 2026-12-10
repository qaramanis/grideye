// Story seed of the live-map demo scenarios (TASKS.md T7.15). The three stories come from the map demo
// of the team (Muhammad Abbasi, `apps/web/components/map/attack-simulation.ts`, ported on 2026-12-10).
// The posts are synthetic: `data_origin` says so. The engine calculates the grid of each story from its
// `spec`; the web app runs it and stores the run (`sim_run_id`). This file and `scenario-stories.json`
// own the stories: the seed command writes them again on each run.
//
// The hand-written grid numbers of the first demo (frequency, line loadings, the A/B/C options and the
// SCADA posts) are not ported: the engine result replaces them (user decision, 2026-12-10).
import { readFileSync } from "node:fs";
import { scenarioStorySeedSchema } from "@grideye/shared";
import { sql } from "drizzle-orm";
import type { Db } from "../index";
import { scenarioStory } from "../schema";

const SOURCE =
  "Map demo of the GRIDEYE team (attack-simulation.ts), ported on 2026-12-10. Synthetic posts, not real data.";

function loadStories() {
  const raw: unknown = JSON.parse(
    readFileSync(new URL("./scenario-stories.json", import.meta.url), "utf8"),
  );
  return scenarioStorySeedSchema.array().parse(raw);
}

export async function seedScenarioStories(db: Db): Promise<number> {
  const rows = loadStories().map((story) => ({ ...story, source: SOURCE }));
  const keys = new Set(rows.map((row) => row.key));
  if (keys.size !== rows.length) throw new Error("story seed: two stories have the same key");

  await db
    .insert(scenarioStory)
    .values(rows)
    .onConflictDoUpdate({
      target: scenarioStory.key,
      set: {
        position: sql`excluded.position`,
        title: sql`excluded.title`,
        shortTitle: sql`excluded.short_title`,
        category: sql`excluded.category`,
        content: sql`excluded.content`,
        source: sql`excluded.source`,
        // A new spec needs a new engine run: the web app runs it when the map lists the scenarios.
        simRunId: sql`case when ${scenarioStory.spec} = excluded.spec then ${scenarioStory.simRunId} else null end`,
        spec: sql`excluded.spec`,
        updatedAt: sql`now()`,
      },
    });
  return rows.length;
}
