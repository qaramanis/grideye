// Read model of the top bar (GET /api/status): the state that each page shows at the right of the bar.
// One query, so that the bar costs one round trip each minute.
import "server-only";
import { type SystemStatus, systemStatusSchema } from "@grideye/shared";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { getEnv } from "./env";

interface StatusRow extends Record<string, unknown> {
  act_now: number;
  last_ingest: Date | string | null;
  paused: boolean;
}

export async function getSystemStatus(): Promise<SystemStatus> {
  // "Act now" is the rule of the event list (components/events/action-level.tsx): an active event at
  // level 3. The worker writes the pause switch (apps/worker/src/ingest/settings.ts) as JSON `true`.
  const [row] = await getDb().execute<StatusRow>(sql`
    select
      (select count(*)::int from event where status = 'active' and relevance >= 3) as act_now,
      (select max(finished_at) from ingest_run where status = 'succeeded') as last_ingest,
      coalesce(
        (select value = 'true'::jsonb from system_settings where key = 'pipeline_paused'),
        false
      ) as paused
  `);
  return systemStatusSchema.parse({
    actNowEvents: row?.act_now ?? 0,
    lastIngestAt: row?.last_ingest ? new Date(row.last_ingest).toISOString() : null,
    pipelinePaused: row?.paused ?? false,
    staleAfterMinutes: getEnv().DATA_STALE_AFTER_MINUTES,
  } satisfies SystemStatus);
}
