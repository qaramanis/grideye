// The action level of an event: what Elia Group must do with it (CLAUDE.md §4, §11). Claude gives the
// level (0 to 3) with its reason, and the gate (gate-v1) puts only levels 2 and 3 in the default list.
// The event list has one section for each group, so the level is said one time and not on each event.
// Colours (globals.css): critical is "Act now", blue is "Prepare". The label always says the group, so
// the colour is never the only signal.

import type { EventStatus } from "@grideye/shared";
import { cn } from "@/lib/utils";

export type ActionGroupKey = "act_now" | "prepare" | "no_action" | "not_rated";

/** The order of the sections on the page. */
export const ACTION_GROUP_ORDER: ActionGroupKey[] = [
  "act_now",
  "prepare",
  "no_action",
  "not_rated",
];

export const ACTION_GROUPS: Record<
  ActionGroupKey,
  {
    label: string;
    hint: string;
    definition: string;
    dotClassName: string;
    /** The lowest level (-1: no level) that an event of this group can have. */
    minLevel: number;
  }
> = {
  act_now: {
    label: "Act now",
    hint: "Directly concerns Elia or 50Hertz",
    definition:
      "A new fact that directly concerns Elia or 50Hertz: their assets, sites or tracked projects, or the grid and the supply in Belgium or in the 50Hertz area. Level 3 of 3, from the Claude classification. It is not a probability.",
    dotClassName: "bg-critical",
    minLevel: 3,
  },
  prepare: {
    label: "Prepare",
    hint: "Can change a plan, a cost, a schedule or the security measures",
    definition:
      "A new fact that can change a plan, a cost, a schedule or the security measures of Elia Group. Level 2 of 3, from the Claude classification. It is not a probability.",
    dotClassName: "bg-primary",
    minLevel: 2,
  },
  no_action: {
    label: "No action",
    hint: "No consequence for Elia Group",
    definition:
      "Topics that the gate (gate-v1) dismissed: energy news with no consequence for Elia Group, background with no new fact, or news that is not about the electricity system. They are not in the list “To act on”.",
    dotClassName: "bg-border-strong",
    minLevel: 0,
  },
  not_rated: {
    label: "Not rated",
    hint: "Claude did not rate these topics yet",
    definition:
      "Topics that wait for the Claude classification, or that Claude declined to rate. They have no headline and no summary of ours.",
    dotClassName: "border border-input-hover",
    minLevel: -1,
  },
};

/**
 * Only an active event is in "Act now" or "Prepare". An event that the gate dismissed is "No action"
 * at each level: for example background news that Claude rated at level 2.
 */
export function actionGroupOf(status: EventStatus, relevance: number | null): ActionGroupKey {
  if (relevance === null) return "not_rated";
  if (status !== "active" || relevance < 2) return "no_action";
  return relevance >= 3 ? "act_now" : "prepare";
}

/** The action group of one event, as a dot and its label. For a view that has no sections (the map). */
export function ActionMark({
  status,
  relevance,
  className,
}: {
  status: EventStatus;
  relevance: number | null;
  className?: string;
}) {
  const group = ACTION_GROUPS[actionGroupOf(status, relevance)];
  return (
    <span
      title={group.definition}
      className={cn(
        "inline-flex items-center gap-1.5 text-[0.8125rem] font-semibold whitespace-nowrap",
        className,
      )}
    >
      <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", group.dotClassName)} />
      {group.label}
    </span>
  );
}
