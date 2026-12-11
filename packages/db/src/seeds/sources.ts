// Source registry seed (CLAUDE.md §8, TASKS.md T1.1). Each source has its licence, its terms URL and its
// robots.txt decision. This file is the owner of these facts: the seed command writes them again on each
// run, so change a source here, not in the database.
//
// Terms check of 2026-12-09 (plain HTTP reads of robots.txt and of the terms page of each source):
//   - `enabled: true` only where the check found that the terms permit this use;
//   - "open question" in `notes`: a person must read the terms and decide. The source stays off;
//   - `gapReason`: the source refuses clients, needs JavaScript, or its terms forbid automated use.
// This is not legal advice. The pipeline stores the title, the link and the lead of an item. The lead is
// internal: the UI shows only the title, the link, the outlet and our own summary.
import type { SourceConfig, SourceKind } from "@grideye/shared";
import { sourceConfigSchema } from "@grideye/shared";
import { sql } from "drizzle-orm";
import type { Db } from "../index";
import { source } from "../schema";

type RobotsDecision = "allowed" | "disallowed" | "not_applicable" | "unchecked";

interface SourceSeed {
  key: string;
  name: string;
  kind: SourceKind;
  url: string;
  tier: 1 | 2 | 3;
  intervalSeconds: number;
  enabled: boolean;
  licence: string | null;
  termsUrl: string | null;
  /** Set only when the check gave a clear answer. Null: the terms decision is still open. */
  termsCheckedAt: string | null;
  robotsDecision: RobotsDecision;
  gapReason: string | null;
  notes: string | null;
  config: SourceConfig;
}

const CHECKED = "2026-12-09T17:00:00Z";
const PRESS_INTERVAL = 1800;
const SLOW_INTERVAL = 3 * 3600;
/** Official sources publish a few items each week: a longer window gives the demo some of them. */
const OFFICIAL_LOOKBACK_HOURS = 14 * 24;

const GDELT_ENDPOINT = "https://api.gdeltproject.org/api/v2/doc/doc";
const GDELT_LICENCE =
  "Free for academic, commercial and governmental use. A citation of the GDELT Project and a link to gdeltproject.org are mandatory.";
const GDELT_NOTES =
  "Headlines and links only. The terms of each outlet apply to its article. The UI shows the GDELT citation with a link.";

/** GDELT DOC 2.0 queries, ported from troullos `seed/seed.py`. All queries share one request slot. */
function gdelt(key: string, name: string, query: string): SourceSeed {
  return {
    key,
    name: `GDELT: ${name}`,
    kind: "gdelt",
    url: GDELT_ENDPOINT,
    tier: 3,
    intervalSeconds: SLOW_INTERVAL,
    enabled: true,
    licence: GDELT_LICENCE,
    termsUrl: "https://www.gdeltproject.org/about.html#termsofuse",
    termsCheckedAt: CHECKED,
    robotsDecision: "not_applicable",
    gapReason: null,
    notes: GDELT_NOTES,
    config: { adapter: "gdelt", query, rateLimitGroup: "gdelt", minGapMs: 6000 },
  };
}

/**
 * GDELT 2.0 Global Knowledge Graph files: the path with no request limit. The files are static, and
 * GDELT asks high-traffic users to read them and not the DOC API. The host has no robots.txt (HTTP 404
 * on 2026-12-09).
 */
function gdeltFiles(
  key: string,
  name: string,
  listFile: string,
  feed: "english" | "translation",
  files: number,
): SourceSeed {
  return {
    key,
    name: `GDELT files: ${name}`,
    kind: "gdelt",
    url: `https://data.gdeltproject.org/gdeltv2/${listFile}`,
    tier: 3,
    // GDELT publishes a new file each 15 minutes.
    intervalSeconds: 900,
    enabled: true,
    licence: GDELT_LICENCE,
    termsUrl: "https://www.gdeltproject.org/about.html#termsofuse",
    termsCheckedAt: CHECKED,
    robotsDecision: "not_applicable",
    gapReason: null,
    notes: `${GDELT_NOTES} The adapter keeps only the rows with a grid signal. The item time is the time when GDELT saw the article.`,
    config: { adapter: "gdelt_gkg", feed, files, maxItems: 250 },
  };
}

/** A source that stays off: a gap, an open terms question, or an adapter that a later task adds. */
function off(
  seed: Pick<SourceSeed, "key" | "name" | "kind" | "url" | "tier"> &
    Partial<
      Pick<
        SourceSeed,
        "licence" | "termsUrl" | "termsCheckedAt" | "robotsDecision" | "gapReason" | "notes"
      >
    > & {
      planned?: string;
      social?: boolean;
    },
): SourceSeed {
  return {
    intervalSeconds: SLOW_INTERVAL,
    enabled: false,
    licence: null,
    termsUrl: null,
    termsCheckedAt: null,
    robotsDecision: "unchecked",
    gapReason: null,
    notes: null,
    ...seed,
    config: {
      adapter: "none",
      ...(seed.planned ? { planned: seed.planned } : {}),
      ...(seed.social ? { social: true } : {}),
    },
  };
}

export const SOURCE_SEEDS: SourceSeed[] = [
  // --- Press and trade press (tier 2) ---
  {
    key: "brusselstimes-news",
    name: "The Brussels Times (news sitemap)",
    kind: "sitemap",
    url: "https://www.brusselstimes.com/google-news-sitemap.xml",
    tier: 2,
    intervalSeconds: PRESS_INTERVAL,
    enabled: true,
    licence: "No licence statement found. All rights stay with the publisher.",
    termsUrl: null,
    termsCheckedAt: CHECKED,
    robotsDecision: "allowed",
    gapReason: null,
    notes:
      "The /feed URL gives no feed (a JavaScript page). robots.txt lists this news sitemap, allows our User-Agent and has no TDM reservation. No terms page was found. The sitemap gives titles, links and dates only: no article text is stored.",
    config: { adapter: "news_sitemap", outlet: "The Brussels Times", language: "en" },
  },
  {
    key: "clean-energy-wire",
    name: "Clean Energy Wire",
    kind: "rss",
    url: "https://www.cleanenergywire.org/rss.xml",
    tier: 2,
    intervalSeconds: PRESS_INTERVAL,
    enabled: true,
    licence: "The imprint permits saving, passing on and reproduction with source attribution.",
    termsUrl: "https://www.cleanenergywire.org/imprint",
    termsCheckedAt: CHECKED,
    robotsDecision: "allowed",
    gapReason: null,
    notes: null,
    config: { adapter: "rss", outlet: "Clean Energy Wire", language: "en" },
  },
  off({
    key: "politico-europe",
    name: "POLITICO Europe",
    kind: "rss",
    url: "https://www.politico.eu/feed/",
    tier: 2,
    licence: "All rights reserved. The terms permit personal, non-commercial use only.",
    termsUrl: "https://www.politico.eu/terms-conditions/",
    robotsDecision: "allowed",
    notes:
      "Open question: section 2 of the terms forbids systematic storage of any part of the content without written permission. A person must decide. Adapter when enabled: rss.",
  }),
  off({
    key: "pv-magazine",
    name: "pv magazine",
    kind: "rss",
    url: "https://www.pv-magazine.com/feed/",
    tier: 2,
    licence:
      "All rights reserved. robots.txt content signals: search=yes, ai-train=no, use=reference, as an Art. 4 reservation. Crawl-delay 10 s.",
    termsUrl: "https://www.pv-magazine.com/legal/legal-notice/",
    robotsDecision: "allowed",
    notes:
      "Open question: is LLM classification of the title and the lead inside `use=reference`? No training is done. The feed carries the full text, which must not be stored. A person must decide. Adapter when enabled: rss.",
  }),
  off({
    key: "energy-storage-news",
    name: "Energy-Storage.news",
    kind: "rss",
    url: "https://www.energy-storage.news/feed/",
    tier: 2,
    notes:
      "Open question: the feed answers HTTP 200, but robots.txt and the terms page answer HTTP 403 to our client. A person must read them in a browser. Adapter when enabled: rss.",
  }),
  off({
    key: "vrt-nws",
    name: "VRT NWS",
    kind: "rss",
    url: "https://www.vrt.be/vrtnws/nl.rss.articles.xml",
    tier: 2,
    licence: "All rights reserved. RSS feeds are for personal, non-commercial use only.",
    termsUrl: "https://www.vrt.be/nl/info/gebruiksvoorwaarden/",
    termsCheckedAt: CHECKED,
    robotsDecision: "allowed",
    gapReason:
      "The terms forbid automated access without written permission from VRT, and contain an express text-and-data-mining reservation.",
  }),
  off({
    key: "rbb24-news",
    name: "rbb24",
    kind: "rss",
    url: "https://www.rbb24.de/aktuell/index.xml/feed=rss.xml",
    tier: 2,
    licence: "All rights reserved. Use by non-commercial internet services only; no archiving.",
    termsUrl: "https://www.rbb-online.de/hilfe/copyright_und_datenschutz/",
    termsCheckedAt: CHECKED,
    robotsDecision: "allowed",
    gapReason:
      "robots.txt has an express text-and-data-mining reservation (§ 44b(3) UrhG), and a note in the feed forbids archiving of the content.",
  }),
  off({
    key: "offshorewind-biz",
    name: "offshoreWIND.biz",
    kind: "rss",
    url: "https://www.offshorewind.biz/feed/",
    tier: 2,
    termsCheckedAt: CHECKED,
    gapReason:
      "The feed and robots.txt answer HTTP 429 with a bot-protection challenge that needs JavaScript.",
  }),

  // --- Regulators, TSOs and EU bodies (tier 1) ---
  {
    key: "acer-news",
    name: "ACER news",
    kind: "rss",
    url: "https://www.acer.europa.eu/rss.xml",
    tier: 1,
    intervalSeconds: SLOW_INTERVAL,
    enabled: true,
    licence:
      "Reuse is permitted for commercial and non-commercial purposes when ACER is named as the source.",
    termsUrl: "https://www.acer.europa.eu/legal-notice",
    termsCheckedAt: CHECKED,
    robotsDecision: "allowed",
    gapReason: null,
    notes:
      "The feed puts the HTML of a link into <link>, and its dates are not RFC 822. The feed adapter repairs the two.",
    config: {
      adapter: "rss",
      outlet: "ACER",
      language: "en",
      lookbackHours: OFFICIAL_LOOKBACK_HOURS,
    },
  },
  {
    key: "ec-energy-news",
    name: "European Commission, DG Energy: news",
    kind: "rss",
    url: "https://energy.ec.europa.eu/node/2/rss_en",
    tier: 1,
    intervalSeconds: SLOW_INTERVAL,
    enabled: true,
    licence: "CC BY 4.0 (Commission reuse policy). © European Union.",
    termsUrl: "https://commission.europa.eu/legal-notice_en",
    termsCheckedAt: CHECKED,
    robotsDecision: "allowed",
    gapReason: null,
    notes: null,
    config: {
      adapter: "rss",
      outlet: "European Commission (DG Energy)",
      language: "en",
      lookbackHours: OFFICIAL_LOOKBACK_HOURS,
    },
  },
  {
    key: "ec-energy-publications",
    name: "European Commission, DG Energy: publications",
    kind: "rss",
    url: "https://energy.ec.europa.eu/node/3/rss_en",
    tier: 1,
    intervalSeconds: SLOW_INTERVAL,
    enabled: true,
    licence: "CC BY 4.0 (Commission reuse policy). © European Union.",
    termsUrl: "https://commission.europa.eu/legal-notice_en",
    termsCheckedAt: CHECKED,
    robotsDecision: "allowed",
    gapReason: null,
    notes: "Most item links go to op.europa.eu. The descriptions are short topic labels.",
    config: {
      adapter: "rss",
      outlet: "European Commission (DG Energy)",
      language: "en",
      lookbackHours: OFFICIAL_LOOKBACK_HOURS,
    },
  },
  {
    key: "cwape-news",
    name: "CWaPE (Walloon regulator): recent documents",
    kind: "rss",
    url: "https://www.cwape.be/documents-recents.xml",
    tier: 1,
    intervalSeconds: SLOW_INTERVAL,
    enabled: true,
    licence: "No licence statement found. Public documents of a regulator.",
    termsUrl: null,
    termsCheckedAt: CHECKED,
    robotsDecision: "allowed",
    gapReason: null,
    notes:
      "The site has no legal-notice page (HTTP 404). No clause that forbids this use was found.",
    config: {
      adapter: "rss",
      outlet: "CWaPE",
      language: "fr",
      lookbackHours: OFFICIAL_LOOKBACK_HOURS,
    },
  },
  {
    key: "creg-publications",
    name: "CREG (federal regulator): publications",
    kind: "html",
    url: "https://www.creg.be/en/publications",
    tier: 1,
    intervalSeconds: SLOW_INTERVAL,
    enabled: true,
    licence:
      "Reproduction is permitted with the source, the date and a link (terms of use, May 2018).",
    termsUrl: "https://www.creg.be/en/creg-website-terms-and-conditions-use",
    termsCheckedAt: CHECKED,
    robotsDecision: "allowed",
    gapReason: null,
    notes: null,
    config: {
      adapter: "html_listing",
      outlet: "CREG",
      language: "en",
      itemSelector: "article.node--publication",
      linkSelector: "a.link-wrapper",
      titleSelector: "div.teaser-title h3",
      dateSelector: "div.field--name-field-publication-date time",
      leadSelector: "div.field--body",
      lookbackHours: OFFICIAL_LOOKBACK_HOURS,
    },
  },
  {
    key: "brugel-news",
    name: "BRUGEL (Brussels regulator): news",
    kind: "html",
    url: "https://www.brugel.brussels/actualites",
    tier: 1,
    intervalSeconds: SLOW_INTERVAL,
    enabled: true,
    licence:
      "Use of the information is permitted when BRUGEL is named as the source (conditions of use).",
    termsUrl: "https://brugel.brussels/page/disclaimer",
    termsCheckedAt: CHECKED,
    robotsDecision: "allowed",
    gapReason: null,
    notes: null,
    config: {
      adapter: "html_listing",
      outlet: "BRUGEL",
      language: "fr",
      itemSelector: "article.actuality-document",
      linkSelector: "a.post-title",
      dateSelector: "div.date span",
      leadSelector: "p.post-desc",
      lookbackHours: OFFICIAL_LOOKBACK_HOURS,
    },
  },
  {
    key: "amprion-press",
    name: "Amprion press releases",
    kind: "html",
    url: "https://www.amprion.net/Press/Press-Releases/Press-Releases.html",
    tier: 1,
    intervalSeconds: SLOW_INTERVAL,
    enabled: true,
    licence: "No licence statement found. The imprint gives company data only.",
    termsUrl: "https://www.amprion.net/Imprint.html",
    termsCheckedAt: CHECKED,
    robotsDecision: "allowed",
    gapReason: null,
    notes:
      "The site has no robots.txt (HTTP 404), so no rule disallows the page. Amprion is a German TSO outside Elia Group: its news shows events on the neighbour grid.",
    config: {
      adapter: "html_listing",
      outlet: "Amprion",
      language: "en",
      itemSelector: "div.mol--press-release",
      linkSelector: "a.link-intern",
      titleSelector: "h3.mol--press-release__headline",
      dateSelector: "div.mol--press-release__date time",
      leadSelector: "div.mol--press-release__text",
      lookbackHours: OFFICIAL_LOOKBACK_HOURS,
    },
  },
  off({
    key: "50hertz-news",
    name: "50Hertz news",
    kind: "rss",
    url: "https://www.50hertz.com/desktopmodules/news-xsp/api/feed/rss/en-us",
    tier: 1,
    licence:
      "All rights reserved. The imprint forbids automated download without written consent, unless stipulated otherwise.",
    termsUrl: "https://www.50hertz.com/en/Imprint",
    robotsDecision: "unchecked",
    notes:
      "Open question: the news page needs JavaScript. The imprint lists this official RSS feed, but it also forbids automated download without consent, and robots.txt disallows /DesktopModules/ (the feed path is the same in lower case). Ask 50Hertz, or a person decides. Adapter when enabled: rss.",
  }),
  off({
    key: "vreg-news",
    name: "VREG (Flemish regulator): news",
    kind: "html",
    url: "https://www.vreg.be/nl/nieuws",
    tier: 1,
    termsCheckedAt: CHECKED,
    gapReason:
      "www.vreg.be gave no answer (connection time-out), and the new site has no news items in its plain HTML.",
  }),
  off({
    key: "elia-press",
    name: "Elia press releases",
    kind: "html",
    url: "https://www.elia.be/en/press",
    tier: 1,
    termsCheckedAt: CHECKED,
    gapReason: "HTTP 403 with a bot-protection challenge on the press page and on robots.txt.",
  }),
  off({
    key: "elia-group-press",
    name: "Elia Group press releases",
    kind: "html",
    url: "https://www.eliagroup.eu/en/press",
    tier: 1,
    termsCheckedAt: CHECKED,
    gapReason: "HTTP 403 with a bot-protection challenge on the press page and on robots.txt.",
  }),

  // --- GDELT DOC 2.0 (tier 3) ---
  // GDELT raw files. A scheduled run reads the newest files. A backfill run reads up to one day:
  // POST /admin/sources/<key>/run with the body {"files": 96, "maxItems": 500}.
  // The translated files come about one hour late, so that source reads more files in each run.
  gdeltFiles("gdelt-files-english", "English news", "lastupdate.txt", "english", 2),
  gdeltFiles(
    "gdelt-files-translated",
    "NL, FR and DE news",
    "lastupdate-translation.txt",
    "translation",
    8,
  ),
  gdelt(
    "gdelt-grid-security",
    "grid security in BE, DE, NL and FR",
    '(sabotage OR arson OR Brandanschlag OR brandstichting OR "copper theft" OR koperdiefstal OR drones OR cyberattack OR "subsea cable") (substation OR pylon OR "power line" OR "power grid" OR Umspannwerk OR Strommast OR Stromnetz OR hoogspanning OR "haute tension") (sourcecountry:belgium OR sourcecountry:germany OR sourcecountry:netherlands OR sourcecountry:france)',
  ),
  gdelt(
    "gdelt-project-permits",
    "permits and opposition for grid projects of Elia and 50Hertz",
    '(Ventilus OR "Boucle du Hainaut" OR "Princess Elisabeth" OR "Prinses Elisabeth" OR SuedOstLink OR Gezelle OR 50Hertz OR Elia) (appeal OR beroep OR recours OR Klage OR protest OR vergunning OR permis OR permit OR Genehmigung OR schorsing)',
  ),
  gdelt(
    "gdelt-belgium",
    "Belgian grid and energy news",
    '(Elia OR Fluvius OR CREG OR Ventilus OR "Boucle du Hainaut" OR "Princess Elisabeth" OR Nautilus OR TritonLink OR Doel OR Tihange) sourcecountry:belgium',
  ),
  gdelt(
    "gdelt-50hertz-area",
    "security events in the 50Hertz area",
    '(Brandanschlag OR Sabotage OR Anschlag OR Stromausfall OR Drohne OR Drohnen OR Blockade OR Linksextremisten) (Berlin OR Brandenburg OR Hamburg OR Sachsen OR Thüringen OR Mecklenburg OR "Sachsen-Anhalt" OR Leipzig OR Dresden OR Rostock OR Magdeburg OR Lubmin) sourcecountry:germany',
  ),
  gdelt(
    "gdelt-protests-bru-ber",
    "protests in Brussels and Berlin",
    '(protest OR demonstration OR betoging OR manifestation OR Demo OR Kundgebung OR strike OR staking OR "grève") (Brussels OR Bruxelles OR Brussel OR Berlin)',
  ),
  gdelt(
    "gdelt-direct-action",
    "direct action and extremism in BE, DE and NL",
    '(Linksextremisten OR linksextrem OR "far-left" OR anarchist OR anarchists OR Bekennerschreiben OR "claimed responsibility" OR Brandanschlag OR sabotage OR "Extinction Rebellion" OR "Code Rouge" OR "Letzte Generation") (sourcecountry:belgium OR sourcecountry:germany OR sourcecountry:netherlands)',
  ),
  gdelt(
    "gdelt-hybrid",
    "hybrid threats around the North Sea and the Baltic",
    '(drone OR drones OR "spy ship" OR "shadow fleet" OR "undersea cable" OR "subsea cable" OR cyberattack OR espionage OR "hybrid attack") (Belgium OR Germany OR "North Sea" OR Baltic OR Netherlands) sourcelang:english',
  ),
  gdelt(
    "gdelt-geopolitics",
    "geopolitics and threat level in Europe",
    '(NATO OR Ukraine OR Russia OR Iran) (Belgium OR Germany OR Europe) (threat OR attack OR missile OR sabotage OR "threat level") sourcelang:english',
  ),
  gdelt(
    "gdelt-global-grid-threats",
    "attacks on grid infrastructure worldwide",
    '(sabotage OR arson OR attack OR attacked OR cyberattack OR drone OR drones OR explosion OR vandalism OR theft OR missile) ("power grid" OR substation OR substations OR "power line" OR "power lines" OR "transmission line" OR pylon OR pylons OR "power plant" OR "power station" OR "electricity grid" OR "subsea cable" OR "undersea cable" OR interconnector) sourcelang:english',
  ),
  gdelt(
    "gdelt-global-outages",
    "blackouts and grid failures worldwide",
    '(blackout OR "power outage" OR "power outages" OR "power cut" OR "power cuts" OR "load shedding" OR "grid failure" OR "grid collapse" OR "without power" OR "without electricity") sourcelang:english',
  ),
  gdelt(
    "gdelt-global-weather",
    "extreme weather that affects grids worldwide",
    '(storm OR hurricane OR typhoon OR cyclone OR wildfire OR heatwave OR flooding OR "ice storm" OR earthquake) ("power grid" OR "power lines" OR substation OR "without power" OR "power outages" OR "electricity supply" OR utility) sourcelang:english',
  ),

  // --- Sources whose adapter comes with a later task ---
  off({
    key: "berlin-assemblies",
    name: "Berlin police: registered assemblies",
    kind: "html",
    url: "https://www.berlin.de/polizei/service/versammlungsbehoerde/versammlungen-aufzuege/index.php",
    tier: 1,
    licence: "No licence statement on the page. Official public list.",
    termsUrl: "https://www.berlin.de/robots.txt",
    termsCheckedAt: CHECKED,
    robotsDecision: "allowed",
    notes:
      "The terms permit automated programs that identify themselves and obey robots.txt. The adapter comes with TASKS.md T1.7.",
    planned: "berlin_assemblies",
  }),
  off({
    key: "ted-notices",
    name: "TED: EU tenders for grid equipment",
    kind: "api",
    url: "https://api.ted.europa.eu/v3/notices/search",
    tier: 1,
    licence:
      "Procurement notices can be reused freely, for commercial and non-commercial purposes.",
    termsUrl: "https://ted.europa.eu/en/legal-notice",
    termsCheckedAt: CHECKED,
    robotsDecision: "not_applicable",
    notes: "The search API needs no key. The adapter comes with TASKS.md T1.9.",
    planned: "ted",
  }),
  off({
    key: "entsoe-transparency",
    name: "ENTSO-E Transparency Platform",
    kind: "api",
    url: "https://web-api.tp.entsoe.eu/api",
    tier: 1,
    robotsDecision: "not_applicable",
    notes:
      "Open question: the terms were not readable by plain HTTP. The API needs ENTSOE_API_TOKEN. The adapter comes with TASKS.md T1.8.",
    planned: "entsoe",
  }),
  off({
    key: "meteoalarm-be",
    name: "Meteoalarm: warnings for Belgium",
    kind: "rss",
    url: "https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-belgium",
    tier: 1,
    termsUrl: "https://meteoalarm.org/en/live/page/redistribution-of-meteoalarm-warnings-data",
    robotsDecision: "allowed",
    notes:
      "Open question: the redistribution terms page needs JavaScript, so its text was not read. The adapter comes with TASKS.md T1.10.",
    planned: "meteoalarm",
  }),
  off({
    key: "meteoalarm-de",
    name: "Meteoalarm: warnings for Germany",
    kind: "rss",
    url: "https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-germany",
    tier: 1,
    termsUrl: "https://meteoalarm.org/en/live/page/redistribution-of-meteoalarm-warnings-data",
    robotsDecision: "allowed",
    notes:
      "Open question: the redistribution terms page needs JavaScript, so its text was not read. The adapter comes with TASKS.md T1.10.",
    planned: "meteoalarm",
  }),
  off({
    key: "netzausbau",
    name: "netzausbau.de: BBPlG and EnLAG projects",
    kind: "html",
    url: "https://www.netzausbau.de/Vorhaben/uebersicht/liste/liste.html",
    tier: 1,
    licence: "Copyright Bundesnetzagentur. No open-data licence found.",
    termsUrl: "https://www.netzausbau.de/service/impressum/de.html",
    robotsDecision: "allowed",
    notes:
      "Open question: the imprint asks users to contact the Bundesnetzagentur before they use the content. A person must decide. The adapter comes with the registry tasks (WS3).",
    planned: "netzausbau",
  }),
  off({
    key: "elia-open-data",
    name: "Elia Open Data",
    kind: "api",
    url: "https://opendata.elia.be/api/explore/v2.1/catalog/datasets",
    tier: 1,
    licence:
      "Elia Open Data Licence (the name comes from the dataset metadata; the licence text was not read).",
    termsUrl: "https://opendata.elia.be/pages/licence/",
    robotsDecision: "unchecked",
    notes:
      "Open question: the licence page needs JavaScript, and robots.txt disallows /api/ for crawlers. A person must read the licence. The adapter comes with the open-data tasks.",
    planned: "elia_open_data",
  }),
  off({
    key: "reddit",
    name: "Reddit (social chatter)",
    kind: "api",
    url: "https://oauth.reddit.com",
    tier: 3,
    licence:
      "Reddit Data API Terms: OAuth credentials are necessary. Commercial use needs a separate agreement.",
    termsUrl: "https://redditinc.com/policies/data-api-terms",
    robotsDecision: "not_applicable",
    notes:
      "Open question: is this prototype commercial use? Needs REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET. Social posts never corroborate, and no user name is stored. The adapter comes with TASKS.md T1.12.",
    planned: "reddit",
    social: true,
  }),
  off({
    key: "x-api",
    name: "X (social chatter)",
    kind: "api",
    url: "https://api.x.com/2",
    tier: 3,
    licence: "X Developer Agreement. Paid API: each post that a request returns costs credits.",
    termsUrl: "https://docs.x.com/developer-terms/agreement",
    termsCheckedAt: CHECKED,
    robotsDecision: "not_applicable",
    gapReason:
      "Paid API with no free tier, and government use needs the Enterprise tier. Not in the source list of CLAUDE.md §8.",
    social: true,
  }),
];

/** Writes the source registry. Upsert by key: two runs give the same rows. Returns the number of rows. */
export async function seedSources(db: Db): Promise<number> {
  const rows = SOURCE_SEEDS.map((seed) => ({
    ...seed,
    termsCheckedAt: seed.termsCheckedAt ? new Date(seed.termsCheckedAt) : null,
    // A config that does not match the schema must fail here, not in the worker.
    config: sourceConfigSchema.parse(seed.config),
  }));
  const keys = new Set(rows.map((row) => row.key));
  if (keys.size !== rows.length) throw new Error("source seed: two sources have the same key");
  const off = rows.filter((row) => row.enabled && (row.gapReason || row.config.adapter === "none"));
  if (off.length > 0)
    throw new Error("source seed: an enabled source has a gap reason or no adapter");

  await db
    .insert(source)
    .values(rows)
    .onConflictDoUpdate({
      target: source.key,
      set: {
        name: sql`excluded.name`,
        kind: sql`excluded.kind`,
        url: sql`excluded.url`,
        licence: sql`excluded.licence`,
        termsUrl: sql`excluded.terms_url`,
        termsCheckedAt: sql`excluded.terms_checked_at`,
        robotsDecision: sql`excluded.robots_decision`,
        tier: sql`excluded.tier`,
        intervalSeconds: sql`excluded.interval_seconds`,
        enabled: sql`excluded.enabled`,
        gapReason: sql`excluded.gap_reason`,
        notes: sql`excluded.notes`,
        config: sql`excluded.config`,
        updatedAt: sql`now()`,
      },
    });
  return rows.length;
}
