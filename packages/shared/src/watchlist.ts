// Names that the rule pre-filter looks for (CLAUDE.md §4, TASKS.md T2.0): the two TSOs of Elia Group.
// Until 2026-12-10 this file also had a list of 7 tracked projects with name patterns. It is removed
// (user decision): no stored article named one of them, and no page and no table used a hit.
import type { Tso } from "./enums";

// "50Hertz" has one meaning. "Elia" is also a first name, so it counts only with a grid word in the text.
const FIFTY_HERTZ = /\b50 ?hertz\b/u;
const ELIA_SURE =
  /\belia (group|transmission|grid)\b|\b(netbeheerder|gestionnaire|tso|operator) elia\b/u;
const ELIA_WORD = /\belia\b/u;

export interface WatchlistHits {
  /** TSOs of Elia Group that the text names. */
  tsos: Tso[];
}

/**
 * Finds the names of the Elia Group TSOs in a text.
 * @param hasGridContext true when the text has a grid or energy word. The word "Elia" alone needs it.
 */
export function matchWatchlist(text: string, hasGridContext: boolean): WatchlistHits {
  const low = text.toLowerCase();
  const tsos: Tso[] = [];
  if (ELIA_SURE.test(low) || (ELIA_WORD.test(low) && hasGridContext)) tsos.push("elia");
  if (FIFTY_HERTZ.test(low)) tsos.push("50hertz");
  return { tsos };
}
