// The outage layer of the live map (`outage-layer-v2`, TASKS.md T3.9), on the demo snapshot: the items
// that covered the time of the snapshot. apps/web makes them from `grid_outage` for the time now.
import "server-only";
import { type OutageMapResponse, outageMapResponseSchema } from "@grideye/shared";
import { requireSnapshotJson } from "./snapshot";

export async function listMapOutages(): Promise<OutageMapResponse> {
  return outageMapResponseSchema.parse(
    await requireSnapshotJson<OutageMapResponse>("outages-map.json"),
  );
}
