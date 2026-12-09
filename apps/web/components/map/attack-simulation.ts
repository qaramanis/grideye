// Simulated social-media coordinated attack scenario on a small Belgian area (Drogenbos TGV, South Brussels).
// All IDs reference real Belgian 220-380 kV transmission lines and buses from apps/engine/src/engine/grid/data/grid.json.
// Clearly labelled SIMULATION / MODEL OUTPUT in the UI per CLAUDE.md provenance rules (no personal usernames stored).

export type SimStage = 0 | 1 | 2 | 3 | 4;
// 0 = idle (full Belgium overview)
// 1 = Stage 1: Early social media burst (34 blue unverified posts) + auto-zoom to Drogenbos region
// 2 = Stage 2: Escalating severity (58 orange posts: social + local press + police, stressed feeders)
// 3 = Stage 3: Critical damage — mandatory human intervention (72 red posts + SCADA trip, -465 MW, 112% overload)
// 4 = Balanced: Human-approved grid rebalancing active (green rerouted lines, damaged feeder isolated)

export type SimPinSeverity = "info" | "orange" | "red" | "resolved";
export type SimSourceType = "social" | "local_news" | "police_alert" | "grid_telemetry";

export type SimNewsPin = {
  id: string;
  index: number;
  stageAdded: 1 | 2 | 3;
  sourceType: SimSourceType;
  sourceLabel: string;
  evidenceStatus: "unverified" | "corroborated" | "confirmed";
  shortTag: string;
  context: string;
  neighborhood: string;
  distanceKm: number;
  timestampOffset: string;
  lat: number;
  lon: number;
};

export type RebalanceOption = {
  id: "coo_ring" | "cross_border" | "demand_bess";
  code: "A" | "B" | "C";
  label: string;
  shortLabel: string;
  badge?: string;
  recommended?: boolean;
  rerouteLineIds: number[];
  isolatedLineIds: number[];
  rerouteMarkerCoord: [number, number];
  mwRestored: number;
  maxLoadingBeforePct: number;
  maxLoadingAfterPct: number;
  unservedMwAfter: number;
  estimatedCostMeurPerHr: number;
  avoidedVollMeurPerHr: number;
  dispatchTimeMinutes: number;
};

export const DROGENBOS_TARGET = {
  plantName: "DROGENBOS TGV",
  fuel: "CCGT",
  capacityMw: 465,
  regionLabel: "South Brussels",
  lat: 50.8023,
  lon: 4.299,
  substationId: 5103,
  substationName: "Drogenbos 380 kV",
  zoomCenter: [4.305, 50.802] as [number, number],
  zoomLevel: 11.1,
  trippedLineIds: [5384], // Drogenbos <-> Brussels SW 380 kV
  stressedLineIds: [5384, 14011],
  overloadedLineIds: [14011, 14010],
  trippedMarkerCoord: [4.262, 50.807] as [number, number],
  overloadMarkerCoord: [4.248, 50.852] as [number, number],
  vollEurMwh: 16033, // Official Belgian VoLL (Commission Decision (EU) 2022/639)
};

type PostTemplate = {
  sourceType: SimSourceType;
  sourceLabel: string;
  shortTag: string;
  context: string;
};

const STAGE1_SOCIAL_TEMPLATES: PostTemplate[] = [
  { sourceType: "social", sourceLabel: "Telegram", shortTag: "Target callout", context: "Anonymous channel post shares map pin of Drogenbos gas plant gate & urges 'lights out South Brussels tonight'." },
  { sourceType: "social", sourceLabel: "X / Microblog", shortTag: "Hashtag spike 6.4x", context: "Coordinated repost wave using #Drogenbos #hoogspanning #blackoutBXL crosses 6.4x baseline volume." },
  { sourceType: "social", sourceLabel: "Reddit r/brussels", shortTag: "Vans at canal road", context: "Resident commuting past Ruisbroek canal notes 3 dark vans parked beside the 380 kV substation access lane." },
  { sourceType: "social", sourceLabel: "Telegram", shortTag: "Pylon photo shared", context: "Forwarded close-up of Drogenbos 380 kV gantry insulators with arrow pointing to north perimeter fence." },
  { sourceType: "social", sourceLabel: "TikTok Live", shortTag: "Livestream near R0", context: "Short vertical clip filmed from R0 overpass showing Drogenbos cooling towers with caption 'watch 22:15'." },
  { sourceType: "social", sourceLabel: "Discord local", shortTag: "Meetup ping", context: "Message in open regional server asks participants to split between Ruisbroek bridge and Paul Gilsonlaan." },
  { sourceType: "social", sourceLabel: "X / Microblog", shortTag: "Bot-like amplification", context: "Cluster of newly created accounts reposts identical FR/NL threat graphic targeting Brussels power supply." },
  { sourceType: "social", sourceLabel: "Telegram", shortTag: "Drone battery prep", context: "Public group chat discusses commercial quadcopter range from the industrial canal towpath." },
  { sourceType: "social", sourceLabel: "Reddit r/belgium", shortTag: "Unusual foot traffic", context: "Cyclist on Kanaal naar Charleroi path reports group with backpacks & headlamps heading toward industrial zone." },
  { sourceType: "social", sourceLabel: "X / Microblog", shortTag: "Substation map leak", context: "Annotated satellite screenshot of Drogenbos transformer yard shared across 14 fringe accounts." },
  { sourceType: "social", sourceLabel: "Telegram", shortTag: "Countdown message", context: "Pinned poll asks 'South Brussels grid test ready?' with countdown sticker set to T+15 min." },
  { sourceType: "social", sourceLabel: "Facebook Local", shortTag: "Noise near industrial lot", context: "Drogenbos neighborhood group post asks why unmarked cars are idling behind the Verlengde Stallestraat depot." },
  { sourceType: "social", sourceLabel: "X / Microblog", shortTag: "FR/NL slogan burst", context: "Synchronized posts repeat 'couper le courant' / 'stroom uit' geo-tagged across Forest, Uccle & Anderlecht." },
  { sourceType: "social", sourceLabel: "TikTok", shortTag: "Fence walkthrough clip", context: "12-second clip walking along wet perimeter chain-link near Drogenbos rail siding." },
  { sourceType: "social", sourceLabel: "Telegram", shortTag: "Scanner chatter", context: "Group members share public police radio delay notes and warn spotters along Beersel highway exit." },
  { sourceType: "social", sourceLabel: "Reddit r/brussels", shortTag: "Flashlights by pylons", context: "Apartment resident in Forest spots bright beams sweeping around the high-voltage pylons toward Drogenbos." },
  { sourceType: "social", sourceLabel: "X / Microblog", shortTag: "Repost cascade", context: "Original threat clip crosses 400 shares in 4 minutes across Belgian infrastructure & activist tags." },
];

const STAGE2_ESCALATION_TEMPLATES: PostTemplate[] = [
  { sourceType: "local_news", sourceLabel: "Local Press", shortTag: "Drones over yard", context: "Regional newsroom flash: two unauthorized drones sighted hovering above Drogenbos TGV transformer yard." },
  { sourceType: "police_alert", sourceLabel: "Police Alert", shortTag: "Cordon Paul Gilsonlaan", context: "PolBru Zuid / Zennevallei units establish security cordon on Drogenbos–Beersel substation access road." },
  { sourceType: "social", sourceLabel: "X / Microblog", shortTag: "Cut fence video", context: "Eyewitness clip shows breached outer perimeter fence near the Ruisbroek canal service gate." },
  { sourceType: "local_news", sourceLabel: "Press Flash", shortTag: "Plant security alert", context: "Site security confirms perimeter intrusion alarm triggered on the north-west high-voltage compound." },
  { sourceType: "social", sourceLabel: "Telegram", shortTag: "Live yard footage", context: "Shaky 8-second clip posted from inside outer buffer zone showing bright floodlights & alarm sirens." },
  { sourceType: "police_alert", sourceLabel: "Municipal Log", shortTag: "Fire units dispatched", context: "Brussels Fire Brigade & Beersel zone dispatch precautionary foam tender to Drogenbos industrial corridor." },
  { sourceType: "social", sourceLabel: "Reddit r/brussels", shortTag: "Sirens in Ruisbroek", context: "Multiple residents report 5+ police vehicles racing down Steenweg op Ruisbroek toward the power station." },
  { sourceType: "local_news", sourceLabel: "Regional Radio", shortTag: "Traffic diverted R0", context: "Traffic bulletin: access ramp near Drogenbos industrial park restricted due to ongoing security incident." },
  { sourceType: "social", sourceLabel: "X / Microblog", shortTag: "Arcing flash spotted", context: "Driver on Ring R0 posts photo of bluish-orange arc reflection near Drogenbos 380 kV gantry." },
  { sourceType: "police_alert", sourceLabel: "Police Alert", shortTag: "Helicopter overhead", context: "Federal Police air support dispatched over South Brussels / Drogenbos canal sector." },
  { sourceType: "local_news", sourceLabel: "Press Wire", shortTag: "Sabotage suspected", context: "Two independent outlets cite local authorities treating Drogenbos intrusion as coordinated sabotage attempt." },
  { sourceType: "social", sourceLabel: "TikTok Live", shortTag: "Drone hum audible", context: "Livestream from Forest balcony captures loud alarm horn & hovering drone lights over the plant." },
];

const STAGE3_CRITICAL_TEMPLATES: PostTemplate[] = [
  { sourceType: "grid_telemetry", sourceLabel: "SCADA", shortTag: "PLANT TRIP -465 MW", context: "CONFIRMED: Drogenbos TGV protection relay tripped offline (-465 MW); transformer bay thermal fault active." },
  { sourceType: "grid_telemetry", sourceLabel: "SCADA", shortTag: "FEEDER 5384 OPEN", context: "CONFIRMED: Drogenbos–Brussels SW 380 kV feeder (ID 5384) breaker locked open; line de-energized." },
  { sourceType: "grid_telemetry", sourceLabel: "SCADA", shortTag: "RING LOAD 112%", context: "MANDATORY ACTION: Brussels W–SW (14011) at 112% and Charleroi N–Brussels SW (14010) at 106% thermal rating." },
  { sourceType: "police_alert", sourceLabel: "Fire / Police", shortTag: "Transformer bay fire", context: "Emergency command confirms localized fire in auxiliary transformer bay; high-voltage isolation requested." },
  { sourceType: "local_news", sourceLabel: "Breaking News", shortTag: "Drogenbos offline", context: "Breaking: Explosion & smoke at Drogenbos gas power station; Elia activates emergency balancing cell." },
  { sourceType: "social", sourceLabel: "X / Microblog", shortTag: "Loud bang heard", context: "Dozens of posts from Uccle, Forest & Drogenbos report deep transformer boom followed by brief voltage dip." },
  { sourceType: "social", sourceLabel: "Reddit r/brussels", shortTag: "Lights flickered SW", context: "Residents in Anderlecht & Sint-Pieters-Leeuw report momentary dimming and UPS alarms kicking in." },
  { sourceType: "local_news", sourceLabel: "Breaking News", shortTag: "Smoke visible on R0", context: "Live motorway cameras show dark smoke plume rising from Drogenbos industrial plant perimeter." },
  { sourceType: "social", sourceLabel: "Telegram", shortTag: "Attack claim posted", context: "Same channel that circulated coordinates claims responsibility for transformer bay arson; posts archived." },
  { sourceType: "police_alert", sourceLabel: "Crisis Cell", shortTag: "500m exclusion zone", context: "National Crisis Centre & local mayor enforce 500 m perimeter around Drogenbos 380 kV substation." },
  { sourceType: "social", sourceLabel: "X / Microblog", shortTag: "Flame photo from bridge", context: "Verified commuter photo from Ruisbroek bridge shows orange glow inside transformer compound." },
  { sourceType: "local_news", sourceLabel: "Press Update", shortTag: "No injuries reported", context: "Plant operator confirms shift personnel safely evacuated; grid stability depends on TSO rerouting." },
  { sourceType: "social", sourceLabel: "TikTok", shortTag: "Substation dark", context: "Video from nearby industrial road shows floodlights switching to backup generators while sirens blare." },
  { sourceType: "local_news", sourceLabel: "Energy Wire", shortTag: "Elia N-1 alert", context: "Belgian transmission system enters N-1 alert state; operators evaluating hydro & HVDC rebalancing." },
];

const NEIGHBORHOODS = [
  "Drogenbos",
  "Ruisbroek",
  "Forest",
  "Beersel",
  "Anderlecht",
  "Uccle",
  "Sint-Pieters-Leeuw",
  "Linkebeek",
  "Lot",
  "Halle N",
];

// Deterministic pseudo-random sequence (Mulberry32) so pin placement is stable across reloads
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildSimulatedPosts(): SimNewsPin[] {
  const rand = mulberry32(20260418);
  const posts: SimNewsPin[] = [];
  let idx = 1;

  const pushPin = (
    stageAdded: 1 | 2 | 3,
    tpl: PostTemplate,
    minKm: number,
    maxKm: number,
    minute: number,
  ) => {
    const angle = rand() * Math.PI * 2;
    const distKm =
      tpl.sourceType === "grid_telemetry"
        ? Number((0.05 + rand() * 0.25).toFixed(2))
        : Number((minKm + Math.pow(rand(), 0.85) * (maxKm - minKm)).toFixed(2));
    // 1 deg lat ≈ 111 km, 1 deg lon ≈ 70 km at 50.8°N
    const dLat = (distKm * Math.sin(angle)) / 111;
    const dLon = (distKm * Math.cos(angle)) / 70;

    const evidenceStatus: SimNewsPin["evidenceStatus"] =
      tpl.sourceType === "grid_telemetry"
        ? "confirmed"
        : tpl.sourceType === "social"
          ? "unverified"
          : "corroborated";

    const neighborhood =
      distKm < 0.7
        ? "Drogenbos"
        : NEIGHBORHOODS[Math.floor(rand() * NEIGHBORHOODS.length)] ?? "Drogenbos";

    posts.push({
      id: `sim-post-${idx}`,
      index: idx,
      stageAdded,
      sourceType: tpl.sourceType,
      sourceLabel: tpl.sourceLabel,
      evidenceStatus,
      shortTag: tpl.shortTag,
      context: tpl.context,
      neighborhood,
      distanceKm: distKm,
      timestampOffset: `T+${String(minute).padStart(2, "0")}m`,
      lat: Number((DROGENBOS_TARGET.lat + dLat).toFixed(5)),
      lon: Number((DROGENBOS_TARGET.lon + dLon).toFixed(5)),
    });
    idx += 1;
  };

  // Stage 1: 34 unverified social posts fanning out across South Brussels (0.35 - 4.8 km)
  for (let i = 0; i < 34; i += 1) {
    const tpl = STAGE1_SOCIAL_TEMPLATES[i % STAGE1_SOCIAL_TEMPLATES.length]!;
    const minute = Math.floor((i / 34) * 8);
    pushPin(1, tpl, 0.35, 4.8, minute);
  }

  // Stage 2: +24 escalating posts -> 58 total (concentrating 0.15 - 2.4 km around Drogenbos)
  for (let i = 0; i < 24; i += 1) {
    const tpl = STAGE2_ESCALATION_TEMPLATES[i % STAGE2_ESCALATION_TEMPLATES.length]!;
    const minute = 9 + Math.floor((i / 24) * 7);
    pushPin(2, tpl, 0.15, 2.4, minute);
  }

  // Stage 3: +14 critical posts -> 72 total (tightly around Drogenbos TGV 0.05 - 1.5 km)
  for (let i = 0; i < STAGE3_CRITICAL_TEMPLATES.length; i += 1) {
    const tpl = STAGE3_CRITICAL_TEMPLATES[i]!;
    const minute = 17 + Math.floor((i / STAGE3_CRITICAL_TEMPLATES.length) * 4);
    pushPin(3, tpl, 0.08, 1.5, minute);
  }

  return posts;
}

export const SIM_NEWS_PINS: SimNewsPin[] = buildSimulatedPosts();

const PIN_BY_ID = new Map<string, SimNewsPin>(SIM_NEWS_PINS.map((p) => [p.id, p]));

export function findSimPinById(id: string): SimNewsPin | undefined {
  return PIN_BY_ID.get(id);
}

export const REBALANCE_OPTIONS: RebalanceOption[] = [
  {
    id: "coo_ring",
    code: "A",
    label: "380 kV Ring + Coo Hydro",
    shortLabel: "380 kV Ring + Coo",
    badge: "BEST",
    recommended: true,
    rerouteLineIds: [11203, 4633, 4634, 13923, 13922],
    isolatedLineIds: [5384],
    rerouteMarkerCoord: [4.46, 51.02],
    mwRestored: 465,
    maxLoadingBeforePct: 112,
    maxLoadingAfterPct: 79,
    unservedMwAfter: 0,
    estimatedCostMeurPerHr: 0.18,
    avoidedVollMeurPerHr: 7.46,
    dispatchTimeMinutes: 4,
  },
  {
    id: "cross_border",
    code: "B",
    label: "HVDC (ALEGrO/Nemo) + FR",
    shortLabel: "HVDC + FR Import",
    badge: "BORDER",
    rerouteLineIds: [14801, 12727, 14839, 14010],
    isolatedLineIds: [5384],
    rerouteMarkerCoord: [5.55, 50.62],
    mwRestored: 465,
    maxLoadingBeforePct: 112,
    maxLoadingAfterPct: 86,
    unservedMwAfter: 0,
    estimatedCostMeurPerHr: 0.31,
    avoidedVollMeurPerHr: 7.46,
    dispatchTimeMinutes: 8,
  },
  {
    id: "demand_bess",
    code: "C",
    label: "Industrial DR + Local BESS",
    shortLabel: "Ind. DR + BESS",
    badge: "FASTEST",
    rerouteLineIds: [4636, 3690, 4631],
    isolatedLineIds: [5384],
    rerouteMarkerCoord: [4.42, 51.14],
    mwRestored: 465,
    maxLoadingBeforePct: 112,
    maxLoadingAfterPct: 74,
    unservedMwAfter: 0,
    estimatedCostMeurPerHr: 0.24,
    avoidedVollMeurPerHr: 7.46,
    dispatchTimeMinutes: 3,
  },
];

export function stagePinSeverity(stage: SimStage): SimPinSeverity {
  if (stage === 1) return "info";
  if (stage === 2) return "orange";
  if (stage === 3) return "red";
  return "resolved";
}

export function visibleSimPins(stage: SimStage): SimNewsPin[] {
  if (stage === 0) return [];
  const cap = stage >= 3 ? 3 : stage;
  return SIM_NEWS_PINS.filter((p) => p.stageAdded <= cap);
}

export const STAGE_TELEMETRY: Record<
  SimStage,
  {
    code: string;
    freqHz: number;
    peakLoadPct: number;
    mwDelta: number;
    vollRiskMeurHr: number;
    overloadedLines: number;
  }
> = {
  0: { code: "NORMAL", freqHz: 50.0, peakLoadPct: 64, mwDelta: 0, vollRiskMeurHr: 0, overloadedLines: 0 },
  1: { code: "MONITOR", freqHz: 49.99, peakLoadPct: 68, mwDelta: 0, vollRiskMeurHr: 0, overloadedLines: 0 },
  2: { code: "ALERT", freqHz: 49.94, peakLoadPct: 91, mwDelta: -45, vollRiskMeurHr: 0.72, overloadedLines: 0 },
  3: { code: "INTERVENE", freqHz: 49.68, peakLoadPct: 112, mwDelta: -465, vollRiskMeurHr: 7.46, overloadedLines: 2 },
  4: { code: "BALANCED", freqHz: 49.99, peakLoadPct: 79, mwDelta: 0, vollRiskMeurHr: 0, overloadedLines: 0 },
};
