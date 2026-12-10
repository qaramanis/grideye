// The words of the pre-filter (`prefilter-v2`, apps/worker/src/enrich/prefilter.ts) for the table of the
// fetched items and its filters: the result of an item and the rule that decided it.
import type { ArticleStage, PrefilterRule } from "@grideye/shared";

/** The rule that let an item pass, or the reason of a skip, in words. */
export const PREFILTER_RULE_LABELS: Record<PrefilterRule, string> = {
  tracked_name: "Tracked project or TSO",
  grid_incident: "Reports a grid incident",
  official_source: "Official source and signal",
  category_and_grid: "Risk word and grid word",
  anchor_similarity: "Close to a risk topic",
  no_grid_context: "No grid or energy word",
  no_risk_signal: "No risk word",
  no_signal: "No signal",
};

export const isPrefilterRule = (rule: string): rule is PrefilterRule =>
  Object.hasOwn(PREFILTER_RULE_LABELS, rule);

export type PrefilterTone = "passed" | "skipped" | "waiting" | "failed";

/** The result of the pre-filter for each enrich stage. The stages after the pre-filter are "Passed". */
export const PREFILTER_RESULTS: Record<
  ArticleStage,
  { label: string; tone: PrefilterTone; definition: string }
> = {
  pending: {
    label: "Waiting",
    tone: "waiting",
    definition: "The item waits for the pre-filter.",
  },
  skipped: {
    label: "Skipped",
    tone: "skipped",
    definition: "The pre-filter stopped the item. It stays in the database and in this table.",
  },
  embedded: {
    label: "Passed",
    tone: "passed",
    definition: "The item passed the pre-filter and has its vector.",
  },
  clustered: {
    label: "Passed",
    tone: "passed",
    definition: "The item passed the pre-filter and is part of an event.",
  },
  classified: {
    label: "Passed",
    tone: "passed",
    definition: "The item passed the pre-filter, and Claude classified its event.",
  },
  failed: {
    label: "Failed",
    tone: "failed",
    definition: "The enrich step failed for this item.",
  },
};
