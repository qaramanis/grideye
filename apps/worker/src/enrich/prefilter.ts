// Rule pre-filter `prefilter-v2` (CLAUDE.md §4 step 2.1, TASKS.md T2.0). No LLM.
// It decides which articles go on to the clustering and to Claude. Only energy items pass: an article
// needs a grid or energy word, a grid incident word, a tracked name or an official energy source. Most
// general news fails here, so most articles never cost a token. A skipped article keeps its signals and its vector: it stays searchable.
// The functions are pure. The enrich handler gives them the text, the source tier and the anchor result.
import {
  matchGridContext,
  matchGridIncident,
  matchPlaces,
  matchWatchlist,
  type PlaceKind,
  type RiskCategory,
  tagRiskCategories,
  type Tso,
} from "@grideye/shared";
import { PREFILTER } from "../config";

/** The rule that let an article pass. */
export type PassRule =
  /** It names a tracked project, or 50Hertz or Elia. */
  | "tracked_name"
  /** It reports a loss of electricity supply or a failure of grid equipment. */
  | "grid_incident"
  /** It comes from a tier-1 official source (a regulator, a TSO, an EU body) and has one more signal. */
  | "official_source"
  /** It has a risk category word and a grid or energy word. */
  | "category_and_grid"
  /** The rules found too little, but the text is close to a category anchor and has an energy signal. */
  | "anchor_similarity";

export type SkipReason =
  /** A risk category word, but no grid or energy word: a protest, a strike or a storm with no energy link. */
  | "no_grid_context"
  /** A grid or energy word, but no risk category word. */
  | "no_risk_signal"
  /** No signal of any kind. */
  | "no_signal";

export interface PlaceHit {
  key: string;
  name: string;
  kind: PlaceKind;
  country: string | null;
  core: boolean;
}

export interface PrefilterSignals {
  version: typeof PREFILTER.version;
  /** Risk categories with the words that matched. */
  categories: Partial<Record<RiskCategory, string[]>>;
  gridTerms: string[];
  /** Words that report an outage or a failure of grid equipment. */
  incidentTerms: string[];
  /** Keys of the tracked projects that the text names. */
  projects: string[];
  tsos: Tso[];
  places: PlaceHit[];
  sourceTier: number;
  /** The closest category anchor and its cosine similarity. Null before the embedding step. */
  anchor: { category: RiskCategory; similarity: number } | null;
  passed: boolean;
  /** The rule that decided. */
  rule: PassRule | SkipReason;
}

export interface PrefilterInput {
  title: string;
  /** The lead of the article, when the source gives one. */
  lead: string | null;
  /** 1 official, 2 established media and trade press, 3 aggregator or unknown. */
  sourceTier: number;
}

/** The text that the rules and the embedding read: the title and the lead, at most 1,500 characters. */
export function prefilterText(title: string, lead: string | null): string {
  const text = lead ? `${title}\n\n${lead}` : title;
  return text.slice(0, PREFILTER.maxTextLength);
}

/** Step 1: the rules that need no vector. `passed: false` is not final: `applyAnchor` can still pass it. */
export function evaluateRules(input: PrefilterInput): PrefilterSignals {
  const text = prefilterText(input.title, input.lead);
  const categories = tagRiskCategories(text);
  const gridTerms = matchGridContext(text);
  const incidentTerms = matchGridIncident(text);
  const watch = matchWatchlist(text, gridTerms.length > 0);
  const places: PlaceHit[] = matchPlaces(text).map(({ key, name, kind, country, core }) => ({
    key,
    name,
    kind,
    country,
    core,
  }));

  const categoryKeys = Object.keys(categories) as RiskCategory[];
  const hasCategory = categoryKeys.length > 0;

  let rule: PassRule | SkipReason;
  if (watch.projects.length > 0 || watch.tsos.length > 0) rule = "tracked_name";
  else if (incidentTerms.length > 0) rule = "grid_incident";
  // An official source needs one signal, not two. An item with no signal (an event notice, a text about
  // another sector) does not pass on its source alone.
  else if (input.sourceTier === 1 && (hasCategory || gridTerms.length > 0))
    rule = "official_source";
  else if (hasCategory && gridTerms.length > 0) rule = "category_and_grid";
  else if (hasCategory) rule = "no_grid_context";
  else if (gridTerms.length > 0) rule = "no_risk_signal";
  else rule = "no_signal";

  const passed =
    rule === "tracked_name" ||
    rule === "grid_incident" ||
    rule === "official_source" ||
    rule === "category_and_grid";

  return {
    version: PREFILTER.version,
    categories,
    gridTerms,
    incidentTerms,
    projects: watch.projects,
    tsos: watch.tsos,
    places,
    sourceTier: input.sourceTier,
    anchor: null,
    passed,
    rule,
  };
}

/**
 * Step 2, after the embedding: the similarity to the category anchors. An article that failed the rules
 * passes when it is close to an anchor and has an energy signal (a grid word, or a tier-1 source: the
 * official sources are energy regulators and energy bodies). A category word or a place alone is not
 * enough: a protest in Brussels with no energy link stays skipped.
 */
export function applyAnchor(
  signals: PrefilterSignals,
  anchor: { category: RiskCategory; similarity: number } | null,
  threshold: number = PREFILTER.anchorThreshold,
): PrefilterSignals {
  const withAnchor = { ...signals, anchor };
  if (signals.passed || !anchor || anchor.similarity < threshold) return withAnchor;
  const hasEnergySignal = signals.gridTerms.length > 0 || signals.sourceTier === 1;
  if (!hasEnergySignal) return withAnchor;
  return { ...withAnchor, passed: true, rule: "anchor_similarity" };
}

/** The anchor with the highest cosine similarity. The vectors must have length 1. */
export function closestAnchor(
  vector: readonly number[],
  anchors: ReadonlyArray<{ category: RiskCategory; vector: readonly number[] }>,
): { category: RiskCategory; similarity: number } | null {
  let best: { category: RiskCategory; similarity: number } | null = null;
  for (const anchor of anchors) {
    let dot = 0;
    for (let index = 0; index < vector.length; index += 1) {
      dot += (vector[index] ?? 0) * (anchor.vector[index] ?? 0);
    }
    if (!best || dot > best.similarity) best = { category: anchor.category, similarity: dot };
  }
  return best ? { ...best, similarity: Math.round(best.similarity * 1000) / 1000 } : null;
}
