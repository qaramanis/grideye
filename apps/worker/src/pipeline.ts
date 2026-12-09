// The order of the stage queues (CLAUDE.md §4). A `ping` job goes through every queue in this order.
import type { QueueName } from "@grideye/shared";

export const PIPELINE_ORDER: readonly QueueName[] = [
  "ingest",
  "enrich",
  "score",
  "engine",
  "notify",
];

/** The queue after `queue` in the pipeline, or null for the last one. */
export function nextQueue(queue: QueueName): QueueName | null {
  const index = PIPELINE_ORDER.indexOf(queue);
  return PIPELINE_ORDER[index + 1] ?? null;
}
