// Map scenarios, browser side (TASKS.md T7.15): the picker list and one run with its story. Both are
// TanStack queries with the keys of `keys.ts`. No data fetch in `useEffect` (CLAUDE.md §10).
import {
  type MapScenarioDetail,
  type MapScenarioList,
  mapScenarioDetailSchema,
  mapScenarioListSchema,
} from "@grideye/shared";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { queryKeys } from "./keys";
import { ScenarioApiError } from "./scenarios";

const errorBodySchema = z.object({ error: z.string() });

async function get(path: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(path, { signal });
  if (!response.ok) {
    const body = errorBodySchema.safeParse(await response.json().catch(() => null));
    throw new ScenarioApiError(
      body.success ? body.data.error : `The map scenarios answered HTTP ${response.status}.`,
      response.status,
    );
  }
  return response.json();
}

export const mapScenarioQueries = {
  /** The demo stories, then the newest runs. The first call can run the engine for a story. */
  list: () =>
    queryOptions({
      queryKey: queryKeys.scenarios.mapList(),
      queryFn: async ({ signal }): Promise<MapScenarioList> =>
        mapScenarioListSchema.parse(await get("/api/map/scenarios", signal)),
      staleTime: 30_000,
    }),
  /** One stored run with its story. A stored run does not change. */
  detail: (runId: string) =>
    queryOptions({
      queryKey: queryKeys.scenarios.map(runId),
      queryFn: async ({ signal }): Promise<MapScenarioDetail> =>
        mapScenarioDetailSchema.parse(await get(`/api/map/scenarios/${runId}`, signal)),
      staleTime: Number.POSITIVE_INFINITY,
    }),
};
