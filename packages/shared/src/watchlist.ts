// Names that the rule pre-filter and the clustering look for (CLAUDE.md §1, TASKS.md T2.0, T2.6):
// the tracked projects, and the two Elia Group TSOs.
// This list holds names only. The registry seed (TASKS.md T3.1, T3.2) holds the facts of each project
// and site, and uses the same keys.
import type { Tso } from "./enums";

export interface TrackedProject {
  /** Stable key. The `project.key` column uses the same value. */
  key: string;
  name: string;
  tso: Tso;
  /** Lower-case patterns (regular expression sources). One match is enough. */
  patterns: readonly string[];
}

export const TRACKED_PROJECTS: readonly TrackedProject[] = [
  {
    key: "princess-elisabeth-island",
    name: "Princess Elisabeth Island",
    tso: "elia",
    patterns: [
      "prin(cess|ses|cesse|zessin)[ -]elisabeth[ -]?(island|eiland|zone|insel)",
      "[îi]le princesse[ -]elisabeth",
      "zone princesse[ -]elisabeth",
    ],
  },
  {
    key: "ventilus",
    name: "Ventilus",
    tso: "elia",
    patterns: ["\\bventilus\\b"],
  },
  {
    key: "gezelle-substation",
    name: "Gezelle substation (Ventilus)",
    tso: "elia",
    // "Gezelle" alone is also a poet and many street names: the pattern needs a station word.
    patterns: [
      "(hoogspannings|onder|transformator)?station gezelle",
      "gezelle[ -]?(substation|station|hoogspanningsstation)",
      "poste (de )?gezelle",
    ],
  },
  {
    key: "boucle-du-hainaut",
    name: "Boucle du Hainaut",
    tso: "elia",
    patterns: ["boucle du hainaut", "lus van henegouwen"],
  },
  {
    key: "nautilus",
    name: "Nautilus",
    tso: "elia",
    // "Nautilus" alone has many other meanings: the pattern needs an interconnector word near it.
    patterns: [
      "nautilus[^.]{0,60}(interconnect|elia|national grid|hybrid)",
      "(interconnect|elia|national grid)[^.]{0,60}nautilus",
    ],
  },
  {
    key: "tritonlink",
    name: "TritonLink",
    tso: "elia",
    patterns: ["\\btriton ?link\\b"],
  },
  {
    key: "suedostlink",
    name: "SuedOstLink",
    tso: "50hertz",
    patterns: ["\\bs(ue|ü|u)d-?ost-?link"],
  },
];

const compiledProjects = TRACKED_PROJECTS.map((project) => ({
  key: project.key,
  patterns: project.patterns.map((source) => new RegExp(source, "u")),
}));

// "50Hertz" has one meaning. "Elia" is also a first name, so it counts only with a grid word in the text.
const FIFTY_HERTZ = /\b50 ?hertz\b/u;
const ELIA_SURE =
  /\belia (group|transmission|grid)\b|\b(netbeheerder|gestionnaire|tso|operator) elia\b/u;
const ELIA_WORD = /\belia\b/u;

export interface WatchlistHits {
  /** Keys of the tracked projects that the text names. */
  projects: string[];
  /** TSOs of Elia Group that the text names. */
  tsos: Tso[];
}

/**
 * Finds tracked names in a text.
 * @param hasGridContext true when the text has a grid or energy word. The word "Elia" alone needs it.
 */
export function matchWatchlist(text: string, hasGridContext: boolean): WatchlistHits {
  const low = text.toLowerCase();
  const projects = compiledProjects
    .filter((project) => project.patterns.some((pattern) => pattern.test(low)))
    .map((project) => project.key);
  const tsos: Tso[] = [];
  if (ELIA_SURE.test(low) || (ELIA_WORD.test(low) && hasGridContext)) tsos.push("elia");
  if (FIFTY_HERTZ.test(low)) tsos.push("50hertz");
  return { projects, tsos };
}
