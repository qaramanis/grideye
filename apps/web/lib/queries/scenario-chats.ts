// The stored chats of the Scenario Builder in the browser (TASKS.md T7.14): the full history of the start
// page. TanStack Query with the central key factory (CLAUDE.md §10); Zod checks the answer.
import { type ScenarioChatListItem, scenarioChatListSchema } from "@grideye/shared";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { queryKeys } from "./keys";
import { ScenarioApiError } from "./scenarios";

const errorBodySchema = z.object({ error: z.string() });

export const scenarioChatQueries = {
  /** All stored chats, the newest change first. A new chat can come at any time: no stale time. */
  list: () =>
    queryOptions({
      queryKey: queryKeys.scenarioChats.list(),
      queryFn: async ({ signal }): Promise<ScenarioChatListItem[]> => {
        const response = await fetch("/api/scenario-chats", { signal });
        if (!response.ok) {
          const body = errorBodySchema.safeParse(await response.json().catch(() => null));
          throw new ScenarioApiError(
            body.success ? body.data.error : `The history answered HTTP ${response.status}.`,
            response.status,
          );
        }
        return scenarioChatListSchema.parse(await response.json()).items;
      },
      staleTime: 0,
    }),
};
