// Read model of the top bar (GET /api/status), on the demo snapshot. The demo has no ingest, so the bar
// shows the time of the snapshot in place of the age of the data (components/top-bar.tsx).
import "server-only";
import { type SystemStatus, systemStatusSchema } from "@grideye/shared";
import { requireSnapshotJson } from "./snapshot";

export async function getSystemStatus(): Promise<SystemStatus> {
  return systemStatusSchema.parse(await requireSnapshotJson<SystemStatus>("status.json"));
}
