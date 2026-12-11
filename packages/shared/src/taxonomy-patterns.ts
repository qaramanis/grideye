// Multilingual rule patterns for `taxonomy-v1` (EN, NL, FR, DE). The rule pre-filter uses them (TASKS.md T2.0).
// The patterns of the first 8 categories and the permit ladder are ported from troullos `risk/taxonomy.py`.
// The patterns of the 3 new categories and the grid context list are initial values: the keyword lists of
// TASKS.md T10.5 replace them. Match against lower-case text. A match says what a text talks about. It is
// not a probability and not a finding.
import type { PermitStage } from "./enums";
import { RISK_CATEGORY_KEYS, type RiskCategory } from "./taxonomy";

const rx = (sources: readonly string[]): RegExp[] =>
  sources.map((source) => new RegExp(source, "u"));

export const RISK_CATEGORY_PATTERNS: Record<RiskCategory, RegExp[]> = {
  permit_legal: rx([
    "\\bappeals?\\b",
    "\\bberoep",
    "\\brecours\\b",
    "\\bschors",
    "\\bgeschorst",
    "\\bsuspen(d|sion)",
    "\\bannul",
    "\\bvernietig",
    "council of state",
    "raad van state",
    "conseil d.[ée]tat",
    "vergunningsbetwisting",
    "\\brvvb\\b",
    "\\bklage\\b",
    "verwaltungsgericht",
    "planfeststellung",
    "\\bpermits?\\b",
    "\\bvergunning",
    "\\bpermis\\b",
    "\\bgenehmigung",
    "public inquiry",
    "enqu[êe]te publique",
    "openbaar onderzoek",
    "\\bgrup\\b",
  ]),
  opposition: rx([
    "\\bprotest",
    "\\bpetiti",
    "\\bp[ée]tition",
    "\\briverains\\b",
    "\\bomwonenden",
    "\\bbuurtbewoners",
    "b[üu]rgerinitiative",
    "\\bactiegroep",
    "action group",
    "\\bopposition\\b",
    "\\btegenstand",
    "\\bbezwa(ar|ren)",
    "\\bobjections?\\b",
    "\\bmanifestation",
    "\\bbetoging",
    "\\bmayors?\\b.*\\b(against|oppose)",
    "burgemeesters?\\b",
    "bourgmestres?\\b",
  ]),
  environment: rx([
    "protected species",
    "beschermde soorten",
    "esp[èe]ces prot[ée]g[ée]es",
    "natura ?2000",
    "\\bhabitats?\\b",
    "\\bbats?\\b",
    "vleermuis",
    "grassland",
    "grasland",
    "arch(a)?eolog",
    "\\bnitrogen\\b",
    "stikstof",
    "\\bwetlands?\\b",
    "breeding birds",
    "\\bnest(ing)?\\b",
  ]),
  sabotage_physical: rx([
    "\\bsabot",
    "\\barson\\b",
    "brandstichting",
    "incendie criminel",
    "brandanschlag",
    "\\banschlag",
    "\\bvandal",
    "\\bexplosive",
    "incendiary",
    "\\brockets?\\b",
    "copper theft",
    "cable theft",
    "koperdiefstal",
    "kabeldiefstal",
    "vol de c[âa]bles?",
    "vol de cuivre",
    "metal theft",
    "\\bkupferdiebstahl",
    "\\bbreak-?in\\b",
    "\\bintrusion\\b",
    "\\bstolen\\b.*\\b(cable|copper)",
  ]),
  cyber_hybrid: rx([
    "\\bcyber",
    "ransomware",
    "\\bhack(ed|ers?|ing)?\\b",
    "\\bdrones?\\b",
    "\\bdrohnen?\\b",
    "hybrid (threat|attack|warfare)",
    "espionage",
    "spionage",
    "spy ship",
    "shadow fleet",
    "schaduwvloot",
    "anchor drag",
    "(sub ?sea|undersea|onderzee|seabed) (cable|infrastructure)",
    "gps jamming",
  ]),
  weather_climate: rx([
    "\\bstorms?\\b",
    "temp[êe]te",
    "\\bsturm",
    "\\bfloods?\\b",
    "flooding",
    "overstroming",
    "inondation",
    "hochwasser",
    "heat ?wave",
    "hittegolf",
    "canicule",
    "lightning",
    "bliksem",
    "ice load",
    "wildfire",
    "\\bdrought\\b",
  ]),
  contractor_supply: rx([
    "insolven",
    "bankrupt",
    "faillite",
    "faillissement",
    "\\bcontractors?\\b",
    "\\baannemer",
    "\\bstrikes?\\b",
    "\\bstaking",
    "\\bgr[èe]ve",
    "\\bstreik",
    "shortage",
    "\\btekort",
    "p[ée]nurie",
    "lead times?",
    "delivery delay",
  ]),
  cost_schedule: rx([
    "cost overrun",
    "over budget",
    "meerkost",
    "surco[ûu]t",
    "mehrkosten",
    "costs? (rose|rising|increase|quadrupl|doubl|soar|spiral)",
    "\\bdelay(s|ed)?\\b",
    "vertraging",
    "\\bretard",
    "verz[öo]gerung",
    "postpone",
    "uitgesteld",
    "report[ée]",
    "\\bhalt(s|ed)?\\b",
    "stilgelegd",
  ]),
  // New in taxonomy-v1: initial patterns.
  geopolitics_trade: rx([
    "\\bsanctions?\\b",
    "\\bsanktion",
    "\\bsancties?\\b",
    "\\btariffs?\\b",
    "\\bz[öo]lle\\b",
    "invoerheffing",
    "droits de douane",
    "export (controls?|ban|restrictions?)",
    "exportkontroll",
    "exportbeperking",
    "trade war",
    "handelskrieg",
    "handelsoorlog",
    "guerre commerciale",
    "\\bembargo",
    "anti-?dumping",
    "critical raw materials?",
    "kritische rohstoffe",
    "rare earths?",
    "seltene erden",
    "zeldzame aard",
    "terres rares",
    "\\bgeopoliti",
    "\\bg[ée]opoliti",
  ]),
  regulation_policy: rx([
    "\\bregulat(or|ors|ory|ion|ions)\\b",
    "\\bregulier",
    "\\br[ée]gulat",
    "\\bregelgeving",
    "bundesnetzagentur",
    "\\bcreg\\b",
    "\\bvreg\\b",
    "\\bcwape\\b",
    "\\bbrugel\\b",
    "\\bacer\\b",
    "tariff methodology",
    "tariefmethodologie",
    "m[ée]thodologie tarifaire",
    "netzentgelt",
    "nettarie(f|ven)",
    "network codes?",
    "\\bnabeg\\b",
    "\\benwg\\b",
    "\\bdirective\\b",
    "\\brichtlinie\\b",
    "\\brichtlijn\\b",
    "\\bdecreet\\b",
    "\\bd[ée]cret\\b",
    "\\bverordnung\\b",
    "wetsontwerp",
    "wetsvoorstel",
    "projet de loi",
    "gesetzentwurf",
    "draft law",
    "grids? package",
    "netzentwicklungsplan",
    "(federal|federaal) (development plan|ontwikkelingsplan)",
    "plan de d[ée]veloppement f[ée]d[ée]ral",
    "market (design|reform)",
    "capacity (remuneration )?mechanism",
  ]),
  protest_public_order: rx([
    // The plain word "protest" also counts here: with a place in the core scope area, a protest is a
    // public-order item for the demonstration agenda (CLAUDE.md §1, use case 4).
    "\\bprotest",
    "\\bstaking",
    "\\bgr[èe]ves?\\b",
    "\\bstreiks?\\b",
    "(general|national|nationwide|rail|train|transport) strikes?",
    "strike (action|day)",
    "\\bdemonstrat",
    "\\bdemo\\b",
    "\\bkundgebung",
    "\\bbetoging",
    "\\bmanifestation",
    "\\bblockade",
    "\\bblokkade",
    "\\bblocage",
    "\\bsit-?in\\b",
    "protest (march|rally)",
    "\\brally\\b",
    "\\bversammlung",
    "\\bactivists?\\b",
    "\\baktivist",
    "\\bactivisten?\\b",
    "\\bmilitants?\\b",
    "extinction rebellion",
    "code rouge",
    "code rood",
    "letzte generation",
    "ende gel[äa]nde",
    "\\boccup(y|ied|ation)\\b",
    "\\bbesetz",
    "\\bbezetting",
    "\\briots?\\b",
    "\\brellen\\b",
    "[ée]meutes?\\b",
    "\\bkrawall",
    "general strike",
    "algemene staking",
    "gr[èe]ve g[ée]n[ée]rale",
    "generalstreik",
    "nationale (actiedag|betoging)",
    "manifestation nationale",
  ]),
};

/**
 * Words that put a text in the grid and energy domain. A risk category alone ("storm", "strike",
 * "permit") is not enough: most such news is not about the grid.
 */
export const GRID_CONTEXT_PATTERNS: RegExp[] = rx([
  // EN
  "(power|electricity|electric|energy) grid",
  "\\bgrids?\\b",
  "transmission (line|lines|system|network|grid|operator|project)",
  "\\btsos?\\b",
  "\\bsubstations?\\b",
  "\\bpylons?\\b",
  "power (line|lines|cable|cables|supply|plant|station|outage|outages|cut|cuts)",
  "high[- ]voltage",
  "\\binterconnect(or|ors|ion)\\b",
  "\\bhvdc\\b",
  "offshore wind",
  "wind[- ]?(farm|park|turbine|plot|zone|power|energy)s?",
  "energy island",
  "(sub ?sea|undersea|export) cables?",
  "\\btransformers?\\b",
  "\\bswitchgear\\b",
  "\\bblackouts?\\b",
  "load shedding",
  "without (power|electricity)",
  "(cut|cuts|cutting|restore|restores|restored|restoring|lost|loses|losing) (the )?(power|electricity)\\b",
  "\\belectricity\\b",
  "nuclear (plant|reactor|power)",
  "energy (infrastructure|security|transition|storage|crisis|supply|sector|project|projects)",
  "battery (energy )?storage",
  "\\bbess\\b",
  "\\bsolar (power|energy|farm|farms|park|parks|panel|panels|plant|plants|pv|project|projects)\\b",
  "\\bsolar(park|parks|anlage|anlagen|strom|energie)\\b",
  "\\b(zonne-?energie|zonnepark|zonnepanelen|panneaux solaires|[ée]nergie solaire|parc solaire)",
  "photovoltai",
  "\\brenewables?\\b",
  "\\bentso-?e\\b",
  "\\btennet\\b",
  "\\bamprion\\b",
  "\\btransnetbw\\b",
  "\\bfluvius\\b",
  // NL
  "hoogspanning",
  "stroomnet",
  "elektriciteitsnet",
  "netbeheerder",
  "transformatorstation",
  "onderstation",
  "schakelstation",
  "stroom(panne|storing|uitval|kabel|onderbreking)",
  "windpark",
  "windmolen",
  "energie-?eiland",
  "kerncentrale",
  "\\belektriciteit",
  "zeekabel",
  "netcongestie",
  // FR
  "haute tension",
  "r[ée]seau ([ée]lectrique|de transport)",
  "gestionnaire de r[ée]seau",
  "poste [ée]lectrique",
  "sous-station",
  "pyl[ôo]nes?\\b",
  "(panne|coupure) (de courant|d.[ée]lectricit[ée])",
  "[ée]olien",
  "[îi]le [ée]nerg[ée]tique",
  "centrale nucl[ée]aire",
  "[ée]lectricit[ée]",
  "c[âa]bles? sous-marins?",
  // DE
  "stromnetz",
  "[üu]bertragungsnetz",
  "verteilnetz",
  "netzbetreiber",
  "umspannwerk",
  "strommast",
  "stromtrasse",
  "stromleitung",
  "hochspannung",
  "h[öo]chstspannung",
  "stromausfall",
  "netzausbau",
  "windkraft",
  "kraftwerk",
  "\\bstrom\\b",
  "seekabel",
  "erdkabel",
  "energieversorgung",
  "energiewende",
]);

/**
 * Words that report a loss of electricity supply or a failure of grid equipment. A text with one of
 * them passes the pre-filter with no other signal (since `prefilter-v2`, rule `grid_incident`): an outage is
 * the clearest energy event.
 */
export const GRID_INCIDENT_PATTERNS: RegExp[] = rx([
  // EN
  "power (outage|outages|cut|cuts|failure|failures|blackout)",
  "\\bblackouts?\\b",
  "\\boutages?\\b.{0,40}\\b(grid|power|electricity|substation|line|lines|cable|cables|transformer)",
  "\\b(grid|power|electricity|substation|transformer|line|cable)\\b.{0,40}\\boutages?\\b",
  "without (power|electricity)",
  "(lost|loses|losing|cut|cuts|knocked out|knocks out) (the )?(power|electricity)\\b",
  "load shedding",
  "(power|transmission) lines? (is|are|was|were) (out|down|damaged|cut)",
  "(substation|transformer|pylon|power line|power cable|subsea cable|undersea cable).{0,40}(fire|explosion|damaged|sabotag|attack|collapse|failure)",
  "(fire|explosion|sabotage|attack|damage).{0,40}(substation|transformer|pylon|power line|power cable|subsea cable|undersea cable)",
  // NL
  "stroom(panne|storing|uitval|onderbreking)",
  "zonder (stroom|elektriciteit)",
  "hoogspannings(lijn|kabel|mast).{0,40}(uitgevallen|beschadigd|brand|defect)",
  "(brand|sabotage|schade).{0,40}(hoogspanning|transformatorstation|onderstation|schakelstation)",
  // FR
  "(panne|coupure)s? (de courant|d.[ée]lectricit[ée]|[ée]lectriques?)",
  "(priv[ée]e?s?|sans) (de |d.)?(courant|[ée]lectricit[ée])",
  "\\bblack-?out\\b",
  "(incendie|sabotage|explosion).{0,40}(poste [ée]lectrique|sous-station|pyl[ôo]ne|haute tension|c[âa]ble sous-marin)",
  // DE
  "stromausf[aä]ll",
  "ohne strom\\b",
  "(netz|versorgungs)st[öo]rung",
  "(umspannwerk|strommast|stromleitung|stromtrasse|seekabel|erdkabel|trafostation).{0,40}(brand|feuer|explosion|besch[äa]digt|sabot|anschlag|ausgefallen)",
  "(brand|feuer|explosion|anschlag|sabotage).{0,40}(umspannwerk|strommast|stromleitung|stromtrasse|seekabel|erdkabel|trafostation)",
]);

/** Permit ladder, strongest first: the first stage whose pattern matches is the stage of the text. */
export const PERMIT_STAGE_PATTERNS: ReadonlyArray<readonly [PermitStage, RegExp[]]> = [
  ["annulled", rx(["\\bannul", "\\bvernietigd", "\\bcass[ée]", "aufgehoben"])],
  [
    "suspended",
    rx([
      "\\bschors",
      "\\bgeschorst",
      "\\bsuspen(d|sion)",
      "\\bhalt(s|ed)?\\b",
      "stilgelegd",
      "\\bbaustopp",
      "travaux (arr[êe]t|suspendu)",
    ]),
  ],
  [
    "appeal_filed",
    rx([
      "\\bappeals?\\b",
      "in beroep",
      "\\bberoepen\\b",
      "\\brecours\\b",
      "\\bklage\\b",
      "\\bklagt\\b",
    ]),
  ],
  [
    "appeal_rejected",
    rx([
      "(appeals?|objections?) (were |was )?(rejected|dismissed)",
      "\\bverworpen",
      "\\brejet",
      "\\babgewiesen",
    ]),
  ],
  [
    "permit_granted",
    rx([
      "permits? (granted|approved|issued)",
      "vergunning(en)? (is |zijn |werd |werden )?(toegekend|verleend)",
      "permis (a [ée]t[ée] |est )?(octroy|d[ée]livr|accord)",
      "\\bgenehmigt",
      "planfeststellungsbeschluss",
    ]),
  ],
  [
    "public_inquiry",
    rx(["public inquiry", "enqu[êe]te publique", "openbaar onderzoek", "\\bconsultation\\b"]),
  ],
];

/** Risk categories that a text talks about, each with the words that matched (its reason). */
export function tagRiskCategories(text: string): Partial<Record<RiskCategory, string[]>> {
  const low = text.toLowerCase();
  const out: Partial<Record<RiskCategory, string[]>> = {};
  for (const key of RISK_CATEGORY_KEYS) {
    const hits = new Set<string>();
    for (const pattern of RISK_CATEGORY_PATTERNS[key]) {
      const match = pattern.exec(low);
      if (match) hits.add(match[0].trim());
    }
    if (hits.size > 0) out[key] = [...hits].sort().slice(0, 5);
  }
  return out;
}

/** Grid and energy words in a text (at most 5). */
export function matchGridContext(text: string): string[] {
  const low = text.toLowerCase();
  const hits = new Set<string>();
  for (const pattern of GRID_CONTEXT_PATTERNS) {
    const match = pattern.exec(low);
    if (match) hits.add(match[0].trim());
  }
  return [...hits].sort().slice(0, 5);
}

/** Words in a text that report a loss of supply or a failure of grid equipment (at most 5). */
export function matchGridIncident(text: string): string[] {
  const low = text.toLowerCase();
  const hits = new Set<string>();
  for (const pattern of GRID_INCIDENT_PATTERNS) {
    const match = pattern.exec(low);
    if (match) hits.add(match[0].trim().slice(0, 60));
  }
  return [...hits].sort().slice(0, 5);
}

/** The strongest permit stage that a text reports, or null. It has meaning only for a text about a permit. */
export function matchPermitStage(text: string): PermitStage | null {
  const low = text.toLowerCase();
  for (const [stage, patterns] of PERMIT_STAGE_PATTERNS) {
    if (patterns.some((pattern) => pattern.test(low))) return stage;
  }
  return null;
}
