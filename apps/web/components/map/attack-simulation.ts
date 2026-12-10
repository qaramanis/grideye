// Multi-scenario Elia Belgium crisis simulation engine (4 high-impact readiness scenarios).
// All line & bus IDs reference real Belgian 220–380 kV & HVDC corridors in apps/engine/src/engine/grid/data/grid.json.
// Clearly labelled SIMULATION / MODEL OUTPUT in the UI per CLAUDE.md provenance rules (no personal usernames stored).

export type SimStage = 0 | 1 | 2 | 3 | 4;
export type SimPinSeverity = "info" | "orange" | "red" | "resolved";
export type SimSourceType = "social" | "local_news" | "police_alert" | "grid_telemetry";
export type ScenarioId = "drogenbos_attack" | "nemo_subsea" | "winter_icing";

export type SimNewsPin = {
  id: string;
  scenarioId: ScenarioId;
  index: number;
  stageAdded: 1 | 2 | 3;
  sourceType: SimSourceType;
  sourceLabel: string;
  evidenceStatus: "unverified" | "corroborated" | "confirmed";
  shortTag: string;
  context: string;
  neighborhood: string;
  distanceKm: number;
  step: number;
  timestampOffset: string;
  lat: number;
  lon: number;
};

export type RebalanceOption = {
  id: string;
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

export type StageTelemetry = {
  code: string;
  freqHz: number;
  peakLoadPct: number;
  mwDelta: number;
  vollRiskMeurHr: number;
  overloadedLines: number;
};

export type ScenarioTarget = {
  plantName: string;
  shortName: string;
  assetKind: string;
  capacityMw: number;
  regionLabel: string;
  lat: number;
  lon: number;
  substationId: number;
  substationName: string;
  zoomCenter: [number, number];
  zoomLevel: number;
  trippedLineIds: number[];
  trippedLabel: string;
  stressedLineIds: number[];
  overloadedLineIds: number[];
  overloadBadgePct: number;
  trippedMarkerCoord: [number, number];
  overloadMarkerCoord: [number, number];
  vollEurMwh: number;
};

export type ScenarioTimeline = {
  startMinutesFromMidnight: number; // e.g., 18*60 = 18:00
  stepMinutes: number; // 10 min (4h), 30 min (12h), 60 min (24h)
  maxStep: number; // 24 steps (0..24)
  escalationStep: number;
  interventionStep: number;
  windowLabel: string; // e.g., "4h window"
  leadTimeLabel: string; // e.g., "3h 20m warning"
  multiDay?: boolean;
};

export type SimulationScenario = {
  id: ScenarioId;
  shortTitle: string;
  title: string;
  category: "Physical" | "Subsea" | "Weather";
  stepLabels: [string, string, string, string];
  timeline: ScenarioTimeline;
  target: ScenarioTarget;
  pins: SimNewsPin[];
  rebalanceOptions: RebalanceOption[];
  telemetry: Record<SimStage, StageTelemetry>;
};

export function formatScenarioStepClock(timeline: ScenarioTimeline, step: number): string {
  const totalMins = timeline.startMinutesFromMidnight + step * timeline.stepMinutes;
  const dayOffset = Math.floor(totalMins / 1440);
  const minsInDay = ((totalMins % 1440) + 1440) % 1440;
  const hh = String(Math.floor(minsInDay / 60)).padStart(2, "0");
  const mm = String(minsInDay % 60).padStart(2, "0");
  if (timeline.multiDay) {
    return `${dayOffset === 0 ? "D-1" : "D0"} ${hh}:${mm}`;
  }
  return `${hh}:${mm}`;
}

export function formatScenarioElapsed(timeline: ScenarioTimeline, step: number): string {
  const mins = step * timeline.stepMinutes;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `+${m}m`;
  if (m === 0) return `+${h}h`;
  return `+${h}h ${String(m).padStart(2, "0")}m`;
}

type PostTemplate = {
  sourceType: SimSourceType;
  sourceLabel: string;
  shortTag: string;
  context: string;
};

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

function generatePins(opts: {
  scenarioId: ScenarioId;
  seed: number;
  timeline: ScenarioTimeline;
  centerLat: number;
  centerLon: number;
  neighborhoods: string[];
  stage1: PostTemplate[];
  stage1Count: number;
  stage2: PostTemplate[];
  stage2Count: number;
  stage3: PostTemplate[];
  maxSpreadKm?: number;
}): SimNewsPin[] {
  const rand = mulberry32(opts.seed);
  const spread = opts.maxSpreadKm ?? 4.8;
  const posts: SimNewsPin[] = [];
  const tl = opts.timeline;
  let idx = 1;

  const pushPin = (
    stageAdded: 1 | 2 | 3,
    tpl: PostTemplate,
    minKm: number,
    maxKm: number,
    step: number,
  ) => {
    const angle = rand() * Math.PI * 2;
    const distKm =
      tpl.sourceType === "grid_telemetry"
        ? Number((0.06 + rand() * 0.28).toFixed(2))
        : Number((minKm + Math.pow(rand(), 0.85) * (maxKm - minKm)).toFixed(2));
    const dLat = (distKm * Math.sin(angle)) / 111;
    const dLon = (distKm * Math.cos(angle)) / 70;

    const evidenceStatus: SimNewsPin["evidenceStatus"] =
      tpl.sourceType === "grid_telemetry"
        ? "confirmed"
        : tpl.sourceType === "social"
          ? "unverified"
          : "corroborated";

    const neighborhood =
      distKm < 0.8
        ? opts.neighborhoods[0] ?? "Target Zone"
        : opts.neighborhoods[Math.floor(rand() * opts.neighborhoods.length)] ?? "Target Zone";

    posts.push({
      id: `${opts.scenarioId}-post-${idx}`,
      scenarioId: opts.scenarioId,
      index: idx,
      stageAdded,
      sourceType: tpl.sourceType,
      sourceLabel: tpl.sourceLabel,
      evidenceStatus,
      shortTag: tpl.shortTag,
      context: tpl.context,
      neighborhood,
      distanceKm: distKm,
      step,
      timestampOffset: formatScenarioStepClock(tl, step),
      lat: Number((opts.centerLat + dLat).toFixed(5)),
      lon: Number((opts.centerLon + dLon).toFixed(5)),
    });
    idx += 1;
  };

  // Organic accelerating curve: slow early trickle (power curve), faster during corroboration, sharp burst at trip!
  const s1Span = Math.max(1, tl.escalationStep - 1);
  for (let i = 0; i < opts.stage1Count; i += 1) {
    const tpl = opts.stage1[i % opts.stage1.length]!;
    const frac = Math.pow(i / Math.max(1, opts.stage1Count - 1), 0.62);
    const step = Math.min(tl.escalationStep - 1, Math.round(frac * s1Span));
    pushPin(1, tpl, 0.4, spread, step);
  }

  const s2Span = Math.max(1, tl.interventionStep - tl.escalationStep - 1);
  for (let i = 0; i < opts.stage2Count; i += 1) {
    const tpl = opts.stage2[i % opts.stage2.length]!;
    const frac = Math.pow(i / Math.max(1, opts.stage2Count - 1), 0.78);
    const step = tl.escalationStep + Math.min(s2Span, Math.round(frac * s2Span));
    pushPin(2, tpl, 0.2, spread * 0.55, step);
  }

  const s3Span = Math.max(1, tl.maxStep - tl.interventionStep);
  for (let i = 0; i < opts.stage3.length; i += 1) {
    const tpl = opts.stage3[i]!;
    // SCADA trips fire immediately at interventionStep; eyewitness & breaking press surge immediately after
    const step =
      tpl.sourceType === "grid_telemetry"
        ? tl.interventionStep
        : tl.interventionStep + Math.min(s3Span, Math.floor((i / opts.stage3.length) * (s3Span + 1)));
    pushPin(3, tpl, 0.08, spread * 0.35, step);
  }

  return posts.sort((a, b) => a.step - b.step || a.index - b.index);
}

// ============================================================================
// SCENARIO 1: Coordinated Social-Media Physical Attack — Drogenbos TGV (-465 MW)
// Realistic 4-hour mobilization -> escalation -> plant trip window (18:00 - 22:00 CET)
// ============================================================================
const DROGENBOS_TIMELINE: ScenarioTimeline = {
  startMinutesFromMidnight: 18 * 60, // 18:00 CET
  stepMinutes: 10, // 24 steps x 10 min = 4 hours (18:00 -> 22:00)
  maxStep: 24,
  escalationStep: 13, // 20:10 CET (+2h 10m)
  interventionStep: 20, // 21:20 CET (+3h 20m early warning lead time)
  windowLabel: "4h window",
  leadTimeLabel: "3h 20m lead time",
};

const DROGENBOS_SCENARIO: SimulationScenario = {
  id: "drogenbos_attack",
  shortTitle: "Drogenbos Attack",
  title: "Social-Media Physical Attack · Drogenbos TGV (-465 MW)",
  category: "Physical",
  stepLabels: ["SOCIAL", "BREACH", "TRIP", "SAFE"],
  timeline: DROGENBOS_TIMELINE,
  target: {
    plantName: "DROGENBOS TGV",
    shortName: "DROGENBOS",
    assetKind: "Gas CCGT",
    capacityMw: 465,
    regionLabel: "South Brussels",
    lat: 50.8023,
    lon: 4.299,
    substationId: 5103,
    substationName: "Drogenbos 380 kV",
    zoomCenter: [4.305, 50.802],
    zoomLevel: 11.0,
    trippedLineIds: [5384],
    trippedLabel: "5384",
    stressedLineIds: [5384, 14011],
    overloadedLineIds: [14011, 14010],
    overloadBadgePct: 112,
    trippedMarkerCoord: [4.262, 50.807],
    overloadMarkerCoord: [4.248, 50.852],
    vollEurMwh: 16033,
  },
  pins: generatePins({
    scenarioId: "drogenbos_attack",
    seed: 20260418,
    timeline: DROGENBOS_TIMELINE,
    centerLat: 50.8023,
    centerLon: 4.299,
    neighborhoods: ["Drogenbos", "Ruisbroek", "Forest", "Beersel", "Anderlecht", "Uccle", "Sint-Pieters-Leeuw", "Lot"],
    stage1Count: 34,
    stage2Count: 24,
    stage1: [
      { sourceType: "social", sourceLabel: "Telegram", shortTag: "Target callout", context: "Anonymous channel post shares map pin of Drogenbos gas plant gate & urges 'lights out South Brussels tonight'." },
      { sourceType: "social", sourceLabel: "X.com", shortTag: "Hashtag spike 6.4x", context: "Coordinated repost wave using #Drogenbos #hoogspanning #blackoutBXL crosses 6.4x baseline volume." },
      { sourceType: "social", sourceLabel: "Reddit r/brussels", shortTag: "Vans at canal road", context: "Commuter past Ruisbroek canal notes 3 dark vans parked beside the 380 kV substation access lane." },
      { sourceType: "social", sourceLabel: "Telegram", shortTag: "Pylon photo shared", context: "Forwarded close-up of Drogenbos 380 kV gantry insulators with arrow pointing to north perimeter fence." },
      { sourceType: "social", sourceLabel: "TikTok Live", shortTag: "Livestream near R0", context: "Vertical clip filmed from R0 overpass showing Drogenbos cooling towers with caption 'watch 22:15'." },
      { sourceType: "social", sourceLabel: "Discord local", shortTag: "Meetup ping", context: "Open regional server message asks participants to split between Ruisbroek bridge and Paul Gilsonlaan." },
      { sourceType: "social", sourceLabel: "X.com", shortTag: "Bot amplification", context: "Cluster of newly created accounts reposts identical FR/NL threat graphic targeting Brussels power supply." },
      { sourceType: "social", sourceLabel: "Telegram", shortTag: "Drone battery prep", context: "Public group chat discusses commercial quadcopter flight range from the canal towpath." },
    ],
    stage2: [
      { sourceType: "local_news", sourceLabel: "Local Press", shortTag: "Drones over yard", context: "Regional newsroom flash: two unauthorized drones sighted hovering above Drogenbos TGV transformer yard." },
      { sourceType: "police_alert", sourceLabel: "Police Alert", shortTag: "Cordon Paul Gilsonlaan", context: "PolBru Zuid / Zennevallei units establish security cordon on Drogenbos–Beersel substation access road." },
      { sourceType: "social", sourceLabel: "X.com", shortTag: "Cut fence video", context: "Eyewitness clip shows breached outer perimeter fence near the Ruisbroek canal service gate." },
      { sourceType: "local_news", sourceLabel: "Press Flash", shortTag: "Plant security alert", context: "Site security confirms perimeter intrusion alarm triggered on the north-west high-voltage compound." },
      { sourceType: "police_alert", sourceLabel: "Fire / Police", shortTag: "Fire units dispatched", context: "Brussels Fire Brigade & Beersel zone dispatch precautionary foam tender to Drogenbos industrial corridor." },
      { sourceType: "social", sourceLabel: "X.com", shortTag: "Arcing flash spotted", context: "Driver on Ring R0 posts photo of bluish-orange arc reflection near Drogenbos 380 kV gantry." },
    ],
    stage3: [
      { sourceType: "grid_telemetry", sourceLabel: "SCADA", shortTag: "PLANT TRIP -465 MW", context: "CONFIRMED: Drogenbos TGV protection relay tripped offline (-465 MW); transformer bay thermal fault active." },
      { sourceType: "grid_telemetry", sourceLabel: "SCADA", shortTag: "FEEDER 5384 OPEN", context: "CONFIRMED: Drogenbos–Brussels SW 380 kV feeder (ID 5384) breaker locked open; line de-energized." },
      { sourceType: "grid_telemetry", sourceLabel: "SCADA", shortTag: "RING LOAD 112%", context: "MANDATORY ACTION: Brussels W–SW (14011) at 112% and Charleroi N–Brussels SW (14010) at 106% rating." },
      { sourceType: "police_alert", sourceLabel: "Fire / Police", shortTag: "Transformer bay fire", context: "Emergency command confirms localized fire in auxiliary transformer bay; high-voltage isolation requested." },
      { sourceType: "local_news", sourceLabel: "Breaking News", shortTag: "Drogenbos offline", context: "Breaking: Explosion & smoke at Drogenbos gas power station; Elia activates emergency balancing cell." },
      { sourceType: "social", sourceLabel: "X.com", shortTag: "Loud bang heard", context: "Dozens of posts from Uccle, Forest & Drogenbos report deep transformer boom followed by voltage dip." },
      { sourceType: "social", sourceLabel: "Reddit r/brussels", shortTag: "Lights flickered SW", context: "Residents in Anderlecht & Sint-Pieters-Leeuw report momentary dimming and UPS alarms triggering." },
      { sourceType: "local_news", sourceLabel: "Breaking News", shortTag: "Smoke visible on R0", context: "Live motorway cameras show dark smoke plume rising from Drogenbos industrial plant perimeter." },
      { sourceType: "social", sourceLabel: "Telegram", shortTag: "Attack claim posted", context: "Channel that circulated coordinates claims responsibility for transformer bay arson; posts archived." },
      { sourceType: "police_alert", sourceLabel: "Crisis Cell", shortTag: "500m exclusion zone", context: "National Crisis Centre enforces 500 m perimeter around Drogenbos 380 kV substation." },
      { sourceType: "social", sourceLabel: "X.com", shortTag: "Flame photo from bridge", context: "Commuter photo from Ruisbroek bridge shows orange glow inside transformer compound." },
      { sourceType: "local_news", sourceLabel: "Press Update", shortTag: "Elia N-1 alert", context: "Belgian transmission system enters N-1 alert state; operators evaluating hydro & HVDC rebalancing." },
      { sourceType: "social", sourceLabel: "TikTok", shortTag: "Substation dark", context: "Video from nearby industrial road shows floodlights switching to backup generators while sirens blare." },
      { sourceType: "local_news", sourceLabel: "Energy Wire", shortTag: "Grid reroute pending", context: "Shift staff evacuated safely; Brussels-South stability depends on TSO corridor balancing." },
    ],
  }),
  rebalanceOptions: [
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
  ],
  telemetry: {
    0: { code: "NORMAL", freqHz: 50.0, peakLoadPct: 64, mwDelta: 0, vollRiskMeurHr: 0, overloadedLines: 0 },
    1: { code: "MONITOR", freqHz: 49.99, peakLoadPct: 68, mwDelta: 0, vollRiskMeurHr: 0, overloadedLines: 0 },
    2: { code: "ALERT", freqHz: 49.94, peakLoadPct: 91, mwDelta: -45, vollRiskMeurHr: 0.72, overloadedLines: 0 },
    3: { code: "INTERVENE", freqHz: 49.68, peakLoadPct: 112, mwDelta: -465, vollRiskMeurHr: 7.46, overloadedLines: 2 },
    4: { code: "BALANCED", freqHz: 49.99, peakLoadPct: 79, mwDelta: 0, vollRiskMeurHr: 0, overloadedLines: 0 },
  },
};

// ============================================================================
// SCENARIO 2: North Sea Subsea Cable Sabotage — Nemo Link HVDC (-1,000 MW)
// Realistic 12-hour maritime loitering -> anchor drag -> HVDC trip (02:00 - 14:00 CET)
// ============================================================================
const NEMO_TIMELINE: ScenarioTimeline = {
  startMinutesFromMidnight: 2 * 60, // 02:00 CET
  stepMinutes: 30, // 24 steps x 30 min = 12 hours (02:00 -> 14:00)
  maxStep: 24,
  escalationStep: 13, // 08:30 CET (+6h 30m)
  interventionStep: 20, // 12:00 CET (+10h maritime lead time)
  windowLabel: "12h window",
  leadTimeLabel: "10h lead time",
};

const NEMO_SUBSEA_SCENARIO: SimulationScenario = {
  id: "nemo_subsea",
  shortTitle: "Nemo Link Subsea",
  title: "North Sea Subsea Cable Sabotage · Nemo Link HVDC (-1,000 MW)",
  category: "Subsea",
  stepLabels: ["AIS / OSINT", "ANCHOR DRAG", "HVDC TRIP", "SAFE"],
  timeline: NEMO_TIMELINE,
  target: {
    plantName: "NEMO LINK HVDC (HERDERSBRUG)",
    shortName: "NEMO HVDC",
    assetKind: "1,000 MW HVDC",
    capacityMw: 1000,
    regionLabel: "Zeebrugge · North Sea Coast",
    lat: 51.2629,
    lon: 3.2112,
    substationId: 5071,
    substationName: "Herdersbrug / Stevin 380 kV",
    zoomCenter: [3.22, 51.27],
    zoomLevel: 10.2,
    trippedLineIds: [12727],
    trippedLabel: "NEMO 12727",
    stressedLineIds: [12727, 8750, 8225],
    overloadedLineIds: [8750, 8225, 6339],
    overloadBadgePct: 116,
    trippedMarkerCoord: [2.88, 51.34],
    overloadMarkerCoord: [3.31, 51.22],
    vollEurMwh: 16033,
  },
  pins: generatePins({
    scenarioId: "nemo_subsea",
    seed: 20260502,
    timeline: NEMO_TIMELINE,
    centerLat: 51.29,
    centerLon: 3.16,
    neighborhoods: ["Zeebrugge", "Herdersbrug", "Knokke-Heist", "Blankenberge", "Bruges N", "Ostend", "Stevin Corridor"],
    stage1Count: 32,
    stage2Count: 22,
    maxSpreadKm: 9.5,
    stage1: [
      { sourceType: "social", sourceLabel: "Maritime X.com", shortTag: "AIS loitering alert", context: "Open-source maritime tracker flags dark-fleet bulk carrier slowing to 2.1 kn directly above Nemo Link cable route." },
      { sourceType: "social", sourceLabel: "Telegram OSINT", shortTag: "Transponder spoof", context: "AIS signal jumped 14 nm west then vanished near Belgian EEZ cable protection zone off Zeebrugge." },
      { sourceType: "social", sourceLabel: "X.com", shortTag: "Cable zone warning", context: "Naval watchers note unusual zigzag track crossing both Nemo Link HVDC and Thorntonbank export cables." },
      { sourceType: "social", sourceLabel: "Reddit r/belgium", shortTag: "Patrol ship departs", context: "Zeebrugge port spotters see Belgian Navy patrol vessel P901 Castor accelerating toward offshore corridor." },
      { sourceType: "social", sourceLabel: "Telegram", shortTag: "Offshore chatter", context: "Fringe maritime channel shares bathymetry overlay of Belgian North Sea HVDC landings at Zeebrugge." },
      { sourceType: "social", sourceLabel: "X.com", shortTag: "Wind crew radio", context: "Offshore service vessel near Norther wind farm reports unmarked cargo hull drifting inside restricted zone." },
    ],
    stage2: [
      { sourceType: "local_news", sourceLabel: "VRT / Belga", shortTag: "Coastguard intercept", context: "Belgian Coastguard & Maritime Police dispatch helicopter to inspect vessel dragging anchor off Zeebrugge." },
      { sourceType: "police_alert", sourceLabel: "Maritime Crisis", shortTag: "Cable corridor alert", context: "MIK Maritime Information Crossroads issues orange subsea infrastructure protection alert for Zone East." },
      { sourceType: "local_news", sourceLabel: "Press Flash", shortTag: "Cable acoustic spike", context: "Distributed acoustic sensing along Zeebrugge landing flags seabed impact 18 km offshore." },
      { sourceType: "social", sourceLabel: "X.com", shortTag: "Navy chopper offshore", context: "Knokke residents film NH90 Coastguard helicopter circling low 10 km north-west of Zeebrugge breakwater." },
      { sourceType: "police_alert", sourceLabel: "Port Authority", shortTag: "Vessel detained", context: "Port of Antwerp-Bruges traffic control orders suspect bulk carrier to hold anchorage pending inspection." },
    ],
    stage3: [
      { sourceType: "grid_telemetry", sourceLabel: "SCADA", shortTag: "NEMO HVDC TRIP -1GW", context: "CONFIRMED: Nemo Link HVDC (12727, BE–GB) emergency bipole trip (-1,000 MW); subsea insulation fault detected." },
      { sourceType: "grid_telemetry", sourceLabel: "SCADA", shortTag: "STEVIN 380kV 116%", context: "MANDATORY ACTION: Zeebrugge–Herdersbrug (8750) & Bruges–Knippegroen (6339) overloaded to 116%." },
      { sourceType: "grid_telemetry", sourceLabel: "SCADA", shortTag: "FREQ DROP 49.58 Hz", context: "Instantaneous 1,000 MW import loss triggers FCR & aFRR activation; human rebalancing required immediately." },
      { sourceType: "police_alert", sourceLabel: "MIK / Defense", shortTag: "Sabotage probe open", context: "Federal Prosecutor & Belgian Navy open subsea cable sabotage investigation on detained vessel anchor." },
      { sourceType: "local_news", sourceLabel: "Breaking News", shortTag: "UK–BE link severed", context: "Breaking: 1,000 MW Nemo Link interconnector offline following suspected anchor drag off Zeebrugge." },
      { sourceType: "local_news", sourceLabel: "Energy Wire", shortTag: "EPEX price spike", context: "Belgian intraday balancing price surges on sudden 1 GW interconnector outage; Elia activates emergency cell." },
      { sourceType: "social", sourceLabel: "X.com", shortTag: "ENTSO-E UMM posted", context: "Urgent Market Message published on ENTSO-E Transparency confirming unplanned Nemo Link unavailability." },
      { sourceType: "social", sourceLabel: "X.com", shortTag: "Converter trip audible", context: "Industrial workers near Herdersbrug converter station report loud breaker trip & flashing status beacons." },
      { sourceType: "police_alert", sourceLabel: "Coastguard", shortTag: "Exclusion 2nm zone", context: "2-nautical-mile marine safety exclusion zone declared over Nemo Link fault coordinates." },
      { sourceType: "local_news", sourceLabel: "RTBF / VRT", shortTag: "No blackouts yet", context: "Elia confirms national grid remains energized while dispatchers rebalance 1,000 MW via domestic & border reserves." },
      { sourceType: "social", sourceLabel: "Telegram", shortTag: "AIS tracks archived", context: "Maritime analysts publish full 6-hour anchor-drag trajectory directly bisecting Nemo Link corridor." },
      { sourceType: "local_news", sourceLabel: "Press Update", shortTag: "Repair ship alerted", context: "Subsea HVDC cable repair vessel placed on mobilization notice; outage expected multi-week." },
      { sourceType: "social", sourceLabel: "Reddit r/belgium", shortTag: "West Flanders voltage", context: "Data center operators near Bruges report clean transfer with brief 1.2% voltage transient." },
      { sourceType: "local_news", sourceLabel: "EU Energy Desk", shortTag: "NATO seabed watch", context: "NATO Critical Undersea Infrastructure cell notified of Belgian North Sea interconnector incident." },
    ],
  }),
  rebalanceOptions: [
    {
      id: "nemo_ccgt_coo",
      code: "A",
      label: "Belgian CCGT Fleet + Coo Hydro (+1,000 MW)",
      shortLabel: "CCGT Fleet + Coo Hydro",
      badge: "BEST",
      recommended: true,
      rerouteLineIds: [5388, 13752, 13753, 11200, 11201],
      isolatedLineIds: [12727],
      rerouteMarkerCoord: [3.85, 51.12],
      mwRestored: 1000,
      maxLoadingBeforePct: 116,
      maxLoadingAfterPct: 82,
      unservedMwAfter: 0,
      estimatedCostMeurPerHr: 0.42,
      avoidedVollMeurPerHr: 16.03,
      dispatchTimeMinutes: 6,
    },
    {
      id: "nemo_fr_de",
      code: "B",
      label: "Emergency FR (Lille/Chooz) + DE (ALEGrO) Swap",
      shortLabel: "FR + ALEGrO Border Swap",
      badge: "BORDER",
      rerouteLineIds: [5287, 11204, 14801, 4001],
      isolatedLineIds: [12727],
      rerouteMarkerCoord: [3.35, 50.65],
      mwRestored: 1000,
      maxLoadingBeforePct: 116,
      maxLoadingAfterPct: 88,
      unservedMwAfter: 0,
      estimatedCostMeurPerHr: 0.58,
      avoidedVollMeurPerHr: 16.03,
      dispatchTimeMinutes: 9,
    },
    {
      id: "nemo_dr_bess",
      code: "C",
      label: "Flanders Industrial DR + Offshore Re-dispatch + BESS",
      shortLabel: "Flanders DR + BESS",
      badge: "FASTEST",
      rerouteLineIds: [6339, 11205, 4636, 3690],
      isolatedLineIds: [12727],
      rerouteMarkerCoord: [3.22, 50.92],
      mwRestored: 1000,
      maxLoadingBeforePct: 116,
      maxLoadingAfterPct: 76,
      unservedMwAfter: 0,
      estimatedCostMeurPerHr: 0.36,
      avoidedVollMeurPerHr: 16.03,
      dispatchTimeMinutes: 4,
    },
  ],
  telemetry: {
    0: { code: "NORMAL", freqHz: 50.0, peakLoadPct: 64, mwDelta: 0, vollRiskMeurHr: 0, overloadedLines: 0 },
    1: { code: "MONITOR", freqHz: 49.99, peakLoadPct: 72, mwDelta: 0, vollRiskMeurHr: 0, overloadedLines: 0 },
    2: { code: "ALERT", freqHz: 49.93, peakLoadPct: 94, mwDelta: -180, vollRiskMeurHr: 2.89, overloadedLines: 0 },
    3: { code: "INTERVENE", freqHz: 49.58, peakLoadPct: 116, mwDelta: -1000, vollRiskMeurHr: 16.03, overloadedLines: 3 },
    4: { code: "BALANCED", freqHz: 49.98, peakLoadPct: 82, mwDelta: 0, vollRiskMeurHr: 0, overloadedLines: 0 },
  },
};

// ============================================================================
// SCENARIO 3: Winter Dunkelflaute + Line Icing — Doel / Antwerp 380 kV (-1,040 MW)
// ============================================================================
// Realistic 24-hour winter storm & Dunkelflaute icing build-up (D-1 20:00 - D0 20:00 CET)
const WINTER_TIMELINE: ScenarioTimeline = {
  startMinutesFromMidnight: 20 * 60, // D-1 20:00 CET
  stepMinutes: 60, // 24 steps x 1h = 24 hours (D-1 20:00 -> D0 20:00)
  maxStep: 24,
  escalationStep: 13, // D0 09:00 CET (+13h)
  interventionStep: 20, // D0 16:00 CET (+20h evening-peak storm lead time)
  windowLabel: "24h window",
  leadTimeLabel: "20h lead time",
  multiDay: true,
};

const WINTER_ICING_SCENARIO: SimulationScenario = {
  id: "winter_icing",
  shortTitle: "Winter Icing / Doel",
  title: "Dunkelflaute + Freezing-Rain Icing · Doel–Antwerp 380 kV (-1,040 MW)",
  category: "Weather",
  stepLabels: ["RMI WARNING", "LINE ICING", "DOEL TRIP", "SAFE"],
  timeline: WINTER_TIMELINE,
  target: {
    plantName: "DOEL 4 / ANTWERP 380 kV",
    shortName: "DOEL 380kV",
    assetKind: "Nuclear / 380 kV",
    capacityMw: 1040,
    regionLabel: "Antwerp · Scheldt Corridor",
    lat: 51.3254,
    lon: 4.2597,
    substationId: 5094,
    substationName: "Doel / Mercator 380 kV",
    zoomCenter: [4.26, 51.25],
    zoomLevel: 10.4,
    trippedLineIds: [4639, 14278],
    trippedLabel: "4639/14278",
    stressedLineIds: [4639, 14277, 5678],
    overloadedLineIds: [14277, 3690, 4634],
    overloadBadgePct: 118,
    trippedMarkerCoord: [4.19, 51.25],
    overloadMarkerCoord: [4.25, 51.16],
    vollEurMwh: 16033,
  },
  pins: generatePins({
    scenarioId: "winter_icing",
    seed: 20260119,
    timeline: WINTER_TIMELINE,
    centerLat: 51.26,
    centerLon: 4.25,
    neighborhoods: ["Doel", "Beveren", "Antwerp Port", "Zandvliet", "Sint-Niklaas", "Kruibeke", "Mercator", "Mechelen N"],
    stage1Count: 30,
    stage2Count: 20,
    maxSpreadKm: 8.5,
    stage1: [
      { sourceType: "social", sourceLabel: "X.com Weather", shortTag: "RMI Code Red Ice", context: "Severe freezing rain & -7°C cold pool hitting Scheldt estuary while North Sea wind drops below 3% capacity." },
      { sourceType: "social", sourceLabel: "Reddit r/belgium", shortTag: "Peak demand 13.8 GW", context: "Elia dashboard shows Belgian evening peak heating load surging with near-zero wind & solar output." },
      { sourceType: "social", sourceLabel: "X.com", shortTag: "Ice crust on pylons", context: "Antwerp Port shift worker posts photo of thick glaze ice forming on 380 kV conductors near Beveren." },
      { sourceType: "social", sourceLabel: "Facebook Local", shortTag: "Singing power lines", context: "Residents near Kruibeke & Mercator substation hear loud corona crackling from iced-up 380 kV cables." },
      { sourceType: "social", sourceLabel: "Telegram", shortTag: "Dunkelflaute alert", context: "European grid watchers flag simultaneous low wind across BE, NL, DE and FR pushing spot prices >€600/MWh." },
    ],
    stage2: [
      { sourceType: "local_news", sourceLabel: "VRT NWS", shortTag: "Conductor galloping", context: "Ice accretion and 65 km/h freezing gusts cause violent galloping on Doel–Mercator 380 kV overhead spans." },
      { sourceType: "police_alert", sourceLabel: "Antwerp Crisis", shortTag: "R2 / Port ice alert", context: "Emergency services close access road beneath heavily iced Scheldt river-crossing transmission towers." },
      { sourceType: "social", sourceLabel: "X.com", shortTag: "Blue flash on tower", context: "Dashcam clip on E34 near Beveren captures phase-to-phase flashover on swaying iced 380 kV lines." },
      { sourceType: "local_news", sourceLabel: "HLN / De Tijd", shortTag: "Tight winter margin", context: "Elia warns adequacy margin narrowed below 450 MW; industrial flexible customers placed on standby." },
    ],
    stage3: [
      { sourceType: "grid_telemetry", sourceLabel: "SCADA", shortTag: "DOEL CORRIDOR TRIP", context: "CONFIRMED: Icing galloping trips Doel–Antwerp 380 kV (4639 & 14278); 1,040 MW evacuation blocked." },
      { sourceType: "grid_telemetry", sourceLabel: "SCADA", shortTag: "MERCATOR-MECH 118%", context: "MANDATORY ACTION: Remaining Antwerp–Mechelen 380 kV corridors (3690, 4634, 14277) at 118% thermal limit." },
      { sourceType: "grid_telemetry", sourceLabel: "SCADA", shortTag: "ADEQUACY CRITICAL", context: "Belgian margin negative (-1,040 MW) during peak Dunkelflaute; immediate CRM / import / DR dispatch required." },
      { sourceType: "local_news", sourceLabel: "Breaking VRT", shortTag: "Antwerp 380kV fault", context: "Breaking: Severe freezing rain trips main 380 kV exit lines from Doel; reactor safely running back output." },
      { sourceType: "police_alert", sourceLabel: "National Crisis", shortTag: "Winter plan Phase 2", context: "Federal Energy Crisis Cell convenes on tight electricity supply during freezing-rain storm." },
      { sourceType: "social", sourceLabel: "X.com", shortTag: "Port voltage dip", context: "Chemical plants in Antwerp Port log momentary voltage sag as 380 kV ring absorbs Doel reroute." },
      { sourceType: "local_news", sourceLabel: "De Standaard", shortTag: "De-icing crews out", context: "Elia line helicopters grounded by freezing fog; ground teams mobilizing along Beveren–Doel spans." },
      { sourceType: "social", sourceLabel: "Reddit r/belgium", shortTag: "Smart meter warning", context: "Fluvius customers share push alert encouraging voluntary EV & heat-pump shift until 21:00." },
      { sourceType: "local_news", sourceLabel: "Energy Wire", shortTag: "NL–BE border maxed", context: "Zandvliet 380 kV interconnector near full winter thermal limit as Belgium pulls emergency reserves." },
      { sourceType: "police_alert", sourceLabel: "Antwerp Port", shortTag: "Industrial standby", context: "Port of Antwerp-Bruges confirms contracted industrial load-shedding blocks ready for 3-min activation." },
      { sourceType: "social", sourceLabel: "X.com", shortTag: "Heavy ice on R2", context: "Multiple photos show 3 cm glaze ice coating highway gantries and nearby distribution poles." },
      { sourceType: "local_news", sourceLabel: "RTBF Info", shortTag: "Coo hydro ramping", context: "Coo-Trois-Ponts pumped hydro turbines spun up to cover northern corridor loss." },
      { sourceType: "social", sourceLabel: "Telegram", shortTag: "Grid frequency 49.61", context: "Live frequency trackers show continental dip to 49.61 Hz before primary reserves arrest decline." },
      { sourceType: "local_news", sourceLabel: "Belga Flash", shortTag: "No residential cuts", context: "Elia states residential disconnection remains last resort while CRM CCGTs & DR rebalance grid." },
    ],
  }),
  rebalanceOptions: [
    {
      id: "ice_crm_coo",
      code: "A",
      label: "CRM CCGT (Flémalle/Zelzate) + Coo Hydro",
      shortLabel: "CRM CCGT + Coo Hydro",
      badge: "BEST",
      recommended: true,
      rerouteLineIds: [13752, 13753, 4628, 11200, 11203],
      isolatedLineIds: [4639, 14278],
      rerouteMarkerCoord: [3.95, 51.14],
      mwRestored: 1040,
      maxLoadingBeforePct: 118,
      maxLoadingAfterPct: 81,
      unservedMwAfter: 0,
      estimatedCostMeurPerHr: 0.49,
      avoidedVollMeurPerHr: 16.67,
      dispatchTimeMinutes: 7,
    },
    {
      id: "ice_border_max",
      code: "B",
      label: "Max Border Import (NL Zandvliet + ALEGrO + FR)",
      shortLabel: "NL + DE + FR Max Import",
      badge: "BORDER",
      rerouteLineIds: [14837, 14758, 14801, 5287],
      isolatedLineIds: [4639, 14278],
      rerouteMarkerCoord: [5.42, 51.05],
      mwRestored: 1040,
      maxLoadingBeforePct: 118,
      maxLoadingAfterPct: 87,
      unservedMwAfter: 0,
      estimatedCostMeurPerHr: 0.68,
      avoidedVollMeurPerHr: 16.67,
      dispatchTimeMinutes: 10,
    },
    {
      id: "ice_port_dr",
      code: "C",
      label: "Antwerp Port Petrochemical DR + Grid BESS",
      shortLabel: "Antwerp Port DR + BESS",
      badge: "FASTEST",
      rerouteLineIds: [4636, 4611, 6343, 5387],
      isolatedLineIds: [4639, 14278],
      rerouteMarkerCoord: [4.85, 51.15],
      mwRestored: 1040,
      maxLoadingBeforePct: 118,
      maxLoadingAfterPct: 75,
      unservedMwAfter: 0,
      estimatedCostMeurPerHr: 0.39,
      avoidedVollMeurPerHr: 16.67,
      dispatchTimeMinutes: 3,
    },
  ],
  telemetry: {
    0: { code: "NORMAL", freqHz: 50.0, peakLoadPct: 64, mwDelta: 0, vollRiskMeurHr: 0, overloadedLines: 0 },
    1: { code: "MONITOR", freqHz: 49.98, peakLoadPct: 78, mwDelta: 0, vollRiskMeurHr: 0, overloadedLines: 0 },
    2: { code: "ALERT", freqHz: 49.91, peakLoadPct: 96, mwDelta: -210, vollRiskMeurHr: 3.37, overloadedLines: 0 },
    3: { code: "INTERVENE", freqHz: 49.61, peakLoadPct: 118, mwDelta: -1040, vollRiskMeurHr: 16.67, overloadedLines: 3 },
    4: { code: "BALANCED", freqHz: 49.98, peakLoadPct: 81, mwDelta: 0, vollRiskMeurHr: 0, overloadedLines: 0 },
  },
};

export const SIMULATION_SCENARIOS: SimulationScenario[] = [
  DROGENBOS_SCENARIO,
  NEMO_SUBSEA_SCENARIO,
  WINTER_ICING_SCENARIO,
];

const SCENARIO_BY_ID = new Map<ScenarioId, SimulationScenario>(
  SIMULATION_SCENARIOS.map((s) => [s.id, s]),
);

const ALL_PINS_BY_ID = new Map<string, SimNewsPin>(
  SIMULATION_SCENARIOS.flatMap((s) => s.pins.map((p) => [p.id, p] as const)),
);

export function getScenario(id: ScenarioId): SimulationScenario {
  return SCENARIO_BY_ID.get(id) ?? DROGENBOS_SCENARIO;
}

export function findSimPinById(id: string): SimNewsPin | undefined {
  return ALL_PINS_BY_ID.get(id);
}

export function stagePinSeverity(stage: SimStage): SimPinSeverity {
  if (stage === 1) return "info";
  if (stage === 2) return "orange";
  if (stage === 3) return "red";
  return "resolved";
}

export function stageForStep(
  scenario: SimulationScenario,
  step: number,
  isBalanced: boolean,
): SimStage {
  if (isBalanced) return 4;
  if (step >= scenario.timeline.interventionStep) return 3;
  if (step >= scenario.timeline.escalationStep) return 2;
  return 1;
}

export function visibleScenarioPinsAtStep(
  scenario: SimulationScenario,
  stage: SimStage,
  elapsedStep: number,
): SimNewsPin[] {
  if (stage === 0) return [];
  const cap = stage === 4 ? scenario.timeline.maxStep : elapsedStep;
  return scenario.pins.filter((p) => p.step <= cap);
}

export function visibleScenarioPins(scenario: SimulationScenario, stage: SimStage): SimNewsPin[] {
  if (stage === 0) return [];
  const cap = stage >= 3 ? 3 : stage;
  return scenario.pins.filter((p) => p.stageAdded <= cap);
}

// Backward-compatible default exports for Drogenbos
export const DROGENBOS_TARGET = DROGENBOS_SCENARIO.target;
export const SIM_NEWS_PINS = DROGENBOS_SCENARIO.pins;
export const REBALANCE_OPTIONS = DROGENBOS_SCENARIO.rebalanceOptions;
export const STAGE_TELEMETRY = DROGENBOS_SCENARIO.telemetry;
export function visibleSimPins(stage: SimStage): SimNewsPin[] {
  return visibleScenarioPins(DROGENBOS_SCENARIO, stage);
}
