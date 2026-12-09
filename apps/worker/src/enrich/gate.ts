// The event gate `gate-v1`: code decides from the Claude classification if an event is shown.
// The product shows a short list of energy stories that Elia Group must act on. It does not show every
// cluster of articles. A dismissed event stays in the database with its reason, so that a person can
// check the decision. Pure function: the classify job stores the result.
import type { Classification } from "@grideye/ai";
import type { EventStatusReason } from "@grideye/shared";

export interface GateDecision {
  status: "active" | "dismissed";
  reason: EventStatusReason;
}

export function decideGate(
  classification: Pick<Classification, "energySpecific" | "kind" | "relevance">,
  /** The lowest relevance that an active event has (EVENT_MIN_RELEVANCE). */
  minRelevance: number,
): GateDecision {
  if (!classification.energySpecific || classification.relevance === 0) {
    return { status: "dismissed", reason: "not_energy" };
  }
  if (classification.kind === "background") return { status: "dismissed", reason: "background" };
  if (classification.relevance < minRelevance) {
    return { status: "dismissed", reason: "low_significance" };
  }
  return { status: "active", reason: classification.relevance === 3 ? "act_now" : "prepare" };
}
