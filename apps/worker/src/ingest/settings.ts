// The "pipeline paused" switch (CLAUDE.md §4, TASKS.md T1.13). The state is in `system_settings`, so the
// web admin page can read it. BullMQ holds the queues: a paused queue starts no jobs.
import { type Db, systemSettings } from "@grideye/db";
import { QUEUE_NAMES } from "@grideye/shared";
import { eq } from "drizzle-orm";
import type { Queues } from "../queues";

const PIPELINE_PAUSED = "pipeline_paused";

export async function isPipelinePaused(db: Db): Promise<boolean> {
  const [row] = await db
    .select({ value: systemSettings.value })
    .from(systemSettings)
    .where(eq(systemSettings.key, PIPELINE_PAUSED))
    .limit(1);
  return row?.value === true;
}

/** Pauses or resumes all queues, and records the state. Jobs that run now finish first. */
export async function setPipelinePaused(db: Db, queues: Queues, paused: boolean): Promise<void> {
  await db
    .insert(systemSettings)
    .values({ key: PIPELINE_PAUSED, value: paused })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: { value: paused, updatedAt: new Date() },
    });
  await applyPipelinePaused(queues, paused);
}

/** Makes the queues match the recorded state. The worker calls it at start-up. */
export async function applyPipelinePaused(queues: Queues, paused: boolean): Promise<void> {
  await Promise.all(
    QUEUE_NAMES.map((name) => (paused ? queues[name].pause() : queues[name].resume())),
  );
}
