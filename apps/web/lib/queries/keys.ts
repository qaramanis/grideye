// The central query-key factory (CLAUDE.md §10, the bloom.ai pattern). Every TanStack Query key of the
// app comes from here, so that one place knows what to invalidate.
import type { ArticlePage } from "./articles";
import type { EventFilters } from "./events";

export const queryKeys = {
  articles: {
    all: ["articles"] as const,
    /** One page of the fetched items (the table of /monitoring/signals). */
    page: ({ page, pageSize }: ArticlePage) =>
      [...queryKeys.articles.all, "page", { page, pageSize }] as const,
  },
  events: {
    all: ["events"] as const,
    lists: () => [...queryKeys.events.all, "list"] as const,
    list: (filters: EventFilters) =>
      [
        ...queryKeys.events.lists(),
        {
          category: filters.category ?? null,
          minConfidence: filters.minConfidence ?? null,
          view: filters.view ?? "important",
        },
      ] as const,
    /** The active events with a point, for the pins of the map. */
    map: () => [...queryKeys.events.all, "map"] as const,
  },
  weather: {
    all: ["weather"] as const,
    /** The extreme-weather forecast items of the map (wx-forecast-v1). */
    map: () => [...queryKeys.weather.all, "map"] as const,
  },
  scenarioChats: {
    all: ["scenario-chats"] as const,
    /** All stored chats of the Scenario Builder (the full history). */
    list: () => [...queryKeys.scenarioChats.all, "list"] as const,
  },
  scenarios: {
    all: ["scenarios"] as const,
    /** The list of the stored scenario runs. */
    runs: () => [...queryKeys.scenarios.all, "runs"] as const,
    /** One stored run with its result. A stored run does not change. */
    run: (runId: string) => [...queryKeys.scenarios.all, "run", runId] as const,
    /** The PyPSA zonal market model of one run. It changes until its status is final. */
    zonal: (runId: string) => [...queryKeys.scenarios.all, "zonal", runId] as const,
    /** The scenario picker of the live map. It is under `runs`, so a new run refreshes it too. */
    mapList: () => [...queryKeys.scenarios.runs(), "map"] as const,
    /** One run for the live map, with its story. */
    map: (runId: string) => [...queryKeys.scenarios.all, "map", runId] as const,
    /** The stored PDF report of one run (scenario-report-v1), or null. */
    report: (runId: string) => [...queryKeys.scenarios.all, "report", runId] as const,
  },
  status: {
    all: ["status"] as const,
    /** The state of the top bar: events to act on now, the age of the data, the pipeline switch. */
    current: () => [...queryKeys.status.all, "current"] as const,
  },
} as const;
