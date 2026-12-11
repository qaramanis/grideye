// A small place list for the rule pre-filter and the clustering (TASKS.md T2.0, T2.6): countries, regions,
// seas and large cities of the scope area, with their names in EN, NL, FR and DE.
// It holds names only, no coordinates. The GeoNames gazetteer of TASKS.md T2.3 gives the points and replaces
// this list for geocoding.
export type PlaceKind = "country" | "region" | "city" | "sea";

export interface Place {
  /** Stable key, for example `be-brussels`. */
  key: string;
  /** English name, for display. */
  name: string;
  kind: PlaceKind;
  /** ISO 3166-1 alpha-2. A sea has no country. */
  country: string | null;
  /**
   * true: Belgium, or the 50Hertz control area in Germany (Berlin, Brandenburg, Hamburg,
   * Mecklenburg-Vorpommern, Saxony, Saxony-Anhalt, Thuringia), or the two countries as a whole.
   */
  core: boolean;
  /** Lower-case names in all languages. */
  names: readonly string[];
}

const place = (
  key: string,
  name: string,
  kind: PlaceKind,
  country: string | null,
  core: boolean,
  names: readonly string[],
): Place => ({ key, name, kind, country, core, names });

export const PLACES: readonly Place[] = [
  // ── Countries ──
  place("be", "Belgium", "country", "BE", true, [
    "belgium",
    "belgië",
    "belgie",
    "belgique",
    "belgien",
    "belgian",
    "belgische",
    "belge",
    "belges",
  ]),
  place("de", "Germany", "country", "DE", true, [
    "germany",
    "deutschland",
    "duitsland",
    "allemagne",
    "german",
    "deutsche",
    "deutschen",
    "duitse",
    "allemand",
    "allemande",
  ]),
  place("nl", "Netherlands", "country", "NL", false, [
    "netherlands",
    "nederland",
    "pays-bas",
    "niederlande",
    "dutch",
  ]),
  place("fr", "France", "country", "FR", false, ["france", "frankrijk", "frankreich"]),
  place("lu", "Luxembourg", "country", "LU", false, ["luxembourg", "luxemburg"]),
  place("gb", "United Kingdom", "country", "GB", false, [
    "united kingdom",
    "great britain",
    "britain",
    "verenigd koninkrijk",
    "royaume-uni",
    "großbritannien",
    "grossbritannien",
  ]),
  place("dk", "Denmark", "country", "DK", false, [
    "denmark",
    "denemarken",
    "danemark",
    "dänemark",
    "danmark",
  ]),
  place("pl", "Poland", "country", "PL", false, ["poland", "polen", "pologne"]),
  place("cz", "Czechia", "country", "CZ", false, [
    "czechia",
    "czech republic",
    "tsjechië",
    "tschechien",
  ]),
  // ── Seas ──
  place("north-sea", "North Sea", "sea", null, true, [
    "north sea",
    "noordzee",
    "mer du nord",
    "nordsee",
  ]),
  place("baltic-sea", "Baltic Sea", "sea", null, true, [
    "baltic sea",
    "baltic",
    "ostsee",
    "oostzee",
    "mer baltique",
  ]),
  // ── Belgium: regions ──
  place("be-flanders", "Flanders", "region", "BE", true, [
    "flanders",
    "vlaanderen",
    "flandre",
    "flandern",
    "flemish",
    "vlaamse",
  ]),
  place("be-wallonia", "Wallonia", "region", "BE", true, [
    "wallonia",
    "wallonië",
    "wallonie",
    "wallonien",
    "walloon",
    "waalse",
  ]),
  place("be-west-flanders", "West Flanders", "region", "BE", true, [
    "west flanders",
    "west-vlaanderen",
    "flandre occidentale",
    "westflandern",
  ]),
  place("be-east-flanders", "East Flanders", "region", "BE", true, [
    "east flanders",
    "oost-vlaanderen",
    "flandre orientale",
    "ostflandern",
  ]),
  place("be-hainaut", "Hainaut", "region", "BE", true, ["hainaut", "henegouwen", "hennegau"]),
  // ── Belgium: cities ──
  place("be-brussels", "Brussels", "city", "BE", true, [
    "brussels",
    "brussel",
    "bruxelles",
    "brüssel",
  ]),
  place("be-antwerp", "Antwerp", "city", "BE", true, ["antwerp", "antwerpen", "anvers"]),
  place("be-ghent", "Ghent", "city", "BE", true, ["ghent", "gent", "gand"]),
  place("be-bruges", "Bruges", "city", "BE", true, ["bruges", "brugge", "brügge"]),
  place("be-zeebrugge", "Zeebrugge", "city", "BE", true, ["zeebrugge", "zeebruges"]),
  place("be-ostend", "Ostend", "city", "BE", true, ["ostend", "oostende", "ostende"]),
  place("be-liege", "Liège", "city", "BE", true, ["liège", "liege", "luik", "lüttich"]),
  place("be-charleroi", "Charleroi", "city", "BE", true, ["charleroi"]),
  // Not "namen": in Dutch the word also means "names".
  place("be-namur", "Namur", "city", "BE", true, ["namur"]),
  place("be-leuven", "Leuven", "city", "BE", true, ["leuven", "louvain", "löwen"]),
  place("be-hasselt", "Hasselt", "city", "BE", true, ["hasselt"]),
  place("be-kortrijk", "Kortrijk", "city", "BE", true, ["kortrijk", "courtrai"]),
  place("be-tournai", "Tournai", "city", "BE", true, ["tournai", "doornik"]),
  place("be-mechelen", "Mechelen", "city", "BE", true, ["mechelen", "malines"]),
  place("be-genk", "Genk", "city", "BE", true, ["genk"]),
  place("be-avelgem", "Avelgem", "city", "BE", true, ["avelgem"]),
  place("be-courcelles", "Courcelles", "city", "BE", true, ["courcelles"]),
  // Not "Doel": in Dutch the word also means "goal". The grid context list has "kerncentrale".
  place("be-tihange", "Tihange", "city", "BE", true, ["tihange"]),
  // ── Germany: 50Hertz control area ──
  place("de-berlin", "Berlin", "city", "DE", true, ["berlin", "berlijn"]),
  place("de-brandenburg", "Brandenburg", "region", "DE", true, ["brandenburg", "brandebourg"]),
  place("de-hamburg", "Hamburg", "city", "DE", true, ["hamburg", "hambourg"]),
  place("de-mecklenburg-vorpommern", "Mecklenburg-Vorpommern", "region", "DE", true, [
    "mecklenburg-vorpommern",
    "mecklenburg",
    "vorpommern",
    "mecklenburg-western pomerania",
  ]),
  place("de-saxony-anhalt", "Saxony-Anhalt", "region", "DE", true, [
    "sachsen-anhalt",
    "saxony-anhalt",
  ]),
  place("de-saxony", "Saxony", "region", "DE", true, ["sachsen", "saxony", "saksen"]),
  place("de-thuringia", "Thuringia", "region", "DE", true, [
    "thüringen",
    "thueringen",
    "thuringia",
    "thuringe",
  ]),
  place("de-leipzig", "Leipzig", "city", "DE", true, ["leipzig"]),
  place("de-dresden", "Dresden", "city", "DE", true, ["dresden", "dresde"]),
  place("de-rostock", "Rostock", "city", "DE", true, ["rostock"]),
  place("de-magdeburg", "Magdeburg", "city", "DE", true, ["magdeburg", "magdebourg"]),
  place("de-potsdam", "Potsdam", "city", "DE", true, ["potsdam"]),
  place("de-erfurt", "Erfurt", "city", "DE", true, ["erfurt"]),
  place("de-schwerin", "Schwerin", "city", "DE", true, ["schwerin"]),
  place("de-chemnitz", "Chemnitz", "city", "DE", true, ["chemnitz"]),
  place("de-cottbus", "Cottbus", "city", "DE", true, ["cottbus"]),
  place("de-lubmin", "Lubmin", "city", "DE", true, ["lubmin"]),
  place("de-greifswald", "Greifswald", "city", "DE", true, ["greifswald"]),
  // ── Germany: other large cities and states ──
  place("de-munich", "Munich", "city", "DE", false, ["munich", "münchen", "muenchen"]),
  place("de-cologne", "Cologne", "city", "DE", false, ["cologne", "köln", "koeln", "keulen"]),
  place("de-frankfurt", "Frankfurt", "city", "DE", false, ["frankfurt", "francfort"]),
  place("de-dusseldorf", "Düsseldorf", "city", "DE", false, [
    "düsseldorf",
    "duesseldorf",
    "dusseldorf",
  ]),
  place("de-stuttgart", "Stuttgart", "city", "DE", false, ["stuttgart"]),
  place("de-bremen", "Bremen", "city", "DE", false, ["bremen", "brême"]),
  place("de-hanover", "Hanover", "city", "DE", false, ["hanover", "hannover", "hanovre"]),
  place("de-bavaria", "Bavaria", "region", "DE", false, [
    "bavaria",
    "bayern",
    "beieren",
    "bavière",
  ]),
  place("de-nrw", "North Rhine-Westphalia", "region", "DE", false, [
    "north rhine-westphalia",
    "nordrhein-westfalen",
    "noordrijn-westfalen",
  ]),
  place("de-lower-saxony", "Lower Saxony", "region", "DE", false, [
    "lower saxony",
    "niedersachsen",
    "nedersaksen",
    "basse-saxe",
  ]),
  place("de-schleswig-holstein", "Schleswig-Holstein", "region", "DE", false, [
    "schleswig-holstein",
  ]),
];

const LETTER_BEFORE = "(?<![\\p{L}\\p{N}])";
const LETTER_AFTER = "(?![\\p{L}\\p{N}])";
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Longer names first, so that "sachsen-anhalt" matches before "sachsen".
const compiled = PLACES.map((entry) => ({
  entry,
  pattern: new RegExp(
    LETTER_BEFORE +
      "(" +
      [...entry.names]
        .sort((a, b) => b.length - a.length)
        .map(escape)
        .join("|") +
      ")" +
      LETTER_AFTER,
    "u",
  ),
}));

/** Places that a text names. A text that names Saxony-Anhalt does not also give Saxony. */
export function matchPlaces(text: string): Place[] {
  let low = text.toLowerCase();
  const hits: Place[] = [];
  // Entries with long names first: a match is cut out of the text, so a shorter name inside it cannot match.
  const ordered = [...compiled].sort(
    (a, b) =>
      Math.max(...b.entry.names.map((name) => name.length)) -
      Math.max(...a.entry.names.map((name) => name.length)),
  );
  for (const { entry, pattern } of ordered) {
    const match = pattern.exec(low);
    if (!match) continue;
    hits.push(entry);
    low = low.replaceAll(match[0], " ");
  }
  return hits;
}

/** The most specific place of a list: a city before a region, a region before a country or a sea. */
export function mostSpecificPlace(places: readonly Place[]): Place | null {
  const rank: Record<PlaceKind, number> = { city: 0, region: 1, sea: 2, country: 3 };
  return [...places].sort((a, b) => rank[a.kind] - rank[b.kind])[0] ?? null;
}
