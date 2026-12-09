// Simulated social-media coordinated attack scenario on a small Belgian area (Drogenbos TGV, South Brussels).
// All IDs reference real Belgian 220-380 kV transmission lines and buses from apps/engine/src/engine/grid/data/grid.json.
// Clearly labelled SIMULATION / MODEL OUTPUT in the UI per CLAUDE.md provenance rules.

export type SimStage = 0 | 1 | 2 | 3 | 4;
// 0 = idle (full Belgium overview)
// 1 = Stage 1: Early social media chatter (blue, unverified) + auto-zoom to Drogenbos region
// 2 = Stage 2: Escalating severity (orange pins, stressed feeder lines)
// 3 = Stage 3: Critical damage — mandatory human intervention (red pins, tripped plant & feeder, overloaded lines)
// 4 = Balanced: Human-approved grid rebalancing active (green rerouted lines, damaged feeder safely isolated)

export type SimPinSeverity = "info" | "orange" | "red" | "resolved";

export type SimNewsPin = {
  id: string;
  stageAdded: 1 | 2 | 3;
  sourceType: "social" | "local_news" | "police_alert" | "grid_telemetry";
  sourceLabel: string;
  evidenceStatus: "unverified" | "corroborated" | "confirmed";
  headline: string;
  detail: string;
  timestampOffset: string;
  lat: number;
  lon: number;
};

export type RebalanceOption = {
  id: "coo_ring" | "cross_border" | "demand_bess";
  label: string;
  shortLabel: string;
  recommended?: boolean;
  summary: string;
  mechanism: string;
  rerouteLineIds: number[];
  isolatedLineIds: number[];
  mwRestored: number;
  maxLoadingBeforePct: number;
  maxLoadingAfterPct: number;
  unservedMwAfter: number;
  estimatedCostMeurPerHr: number;
  avoidedVollMeurPerHr: number;
  dispatchTimeMinutes: number;
  tradeoff: string;
};

export const DROGENBOS_TARGET = {
  plantName: "DROGENBOS TGV",
  fuel: "Gas (CCGT)",
  capacityMw: 465,
  regionLabel: "South Brussels · Drogenbos / Ruisbroek",
  lat: 50.8023,
  lon: 4.299,
  substationId: 5103,
  substationName: "Drogenbos 380 kV",
  zoomCenter: [4.31, 50.795] as [number, number],
  zoomLevel: 10.6,
  trippedLineIds: [5384], // Drogenbos <-> Brussels SW 380 kV (13.5 km)
  stressedLineIds: [5384, 14011], // Stage 2 warning stress
  overloadedLineIds: [14011, 14010], // Stage 3 overloads (Brussels W <-> SW 112%, Charleroi N <-> Brussels SW 106%)
  vollEurMwh: 16033, // Official Belgian VoLL (Commission Decision (EU) 2022/639)
};

export const SIM_NEWS_PINS: SimNewsPin[] = [
  {
    id: "sim-social-1",
    stageAdded: 1,
    sourceType: "social",
    sourceLabel: "Telegram public channel (unverified)",
    evidenceStatus: "unverified",
    headline: "Coordinated posts call for direct action at South Brussels power station",
    detail: "Anonymous posts circulated across local activist groups name the Drogenbos industrial energy site for tonight's disruption. Treated as UNVERIFIED (social chatter never corroborates).",
    timestampOffset: "T+00:00",
    lat: 50.8165,
    lon: 4.281,
  },
  {
    id: "sim-social-2",
    stageAdded: 1,
    sourceType: "social",
    sourceLabel: "r/brussels community thread (unverified)",
    evidenceStatus: "unverified",
    headline: "Users report group gathering near Ruisbroek canal & substation road",
    detail: "Multiple community posts note vans and flashlights along the canal service road adjacent to the Drogenbos 380 kV feeder corridor. No personal usernames stored.",
    timestampOffset: "T+00:02",
    lat: 50.7905,
    lon: 4.289,
  },
  {
    id: "sim-social-3",
    stageAdded: 1,
    sourceType: "social",
    sourceLabel: "X / microblog burst (unverified)",
    evidenceStatus: "unverified",
    headline: "Rapid repost spike targeting Brussels grid infrastructure hashtags",
    detail: "Chatter velocity jumped 6.4x baseline within 18 minutes across FR/NL tags mentioning 'Drogenbos' and 'hoogspanning'.",
    timestampOffset: "T+00:03",
    lat: 50.811,
    lon: 4.336,
  },
  {
    id: "sim-news-4",
    stageAdded: 2,
    sourceType: "local_news",
    sourceLabel: "Local press flash (corroborated)",
    evidenceStatus: "corroborated",
    headline: "Unidentified drones & cut perimeter fence reported near Drogenbos TGV",
    detail: "Two independent regional outlets report security alert and drone sightings over the Drogenbos cooling & transformer yard. Severity escalated to HIGH (Orange).",
    timestampOffset: "T+00:11",
    lat: 50.805,
    lon: 4.308,
  },
  {
    id: "sim-police-5",
    stageAdded: 2,
    sourceType: "police_alert",
    sourceLabel: "Municipal incident log (corroborated)",
    evidenceStatus: "corroborated",
    headline: "Police cordon established on Drogenbos — Beersel substation access road",
    detail: "Emergency perimeter response active 1.4 km south-east of Drogenbos TGV along the 380 kV outgoing corridor.",
    timestampOffset: "T+00:14",
    lat: 50.779,
    lon: 4.341,
  },
  {
    id: "sim-grid-6",
    stageAdded: 3,
    sourceType: "grid_telemetry",
    sourceLabel: "Confirmed incident & plant trip",
    evidenceStatus: "confirmed",
    headline: "CRITICAL: Transformer bay arson/damage trips Drogenbos TGV (-465 MW)",
    detail: "Drogenbos TGV (465 MW) disconnected and Drogenbos — Brussels SW 380 kV line (ID 5384) de-energized. Adjacent 380 kV lines loaded to 112% and 106%. Mandatory human intervention required to rebalance Belgium's grid.",
    timestampOffset: "T+00:19",
    lat: 50.8023,
    lon: 4.299,
  },
];

export const REBALANCE_OPTIONS: RebalanceOption[] = [
  {
    id: "coo_ring",
    label: "Option A · Reroute via 380 kV Ring + Ramp Coo Pumped-Storage Hydro",
    shortLabel: "380 kV Ring + Coo Hydro (+450 MW)",
    recommended: true,
    summary: "Shift Brussels-South flows onto the Mechelen–Antwerp & Charleroi–Namur 380 kV corridors while ramping Coo hydro pumped storage (+450 MW within 5 min).",
    mechanism: "De-energizes & isolates Drogenbos — Brussels SW (5384) for fire/repair crews; transfers load through Brussels W–Mechelen (11203), Brussels NE–Mechelen (4633), Antwerp–Mechelen (4634), and Charleroi–Namur (13923, 13922).",
    rerouteLineIds: [11203, 4633, 4634, 13923, 13922],
    isolatedLineIds: [5384],
    mwRestored: 465,
    maxLoadingBeforePct: 112,
    maxLoadingAfterPct: 79,
    unservedMwAfter: 0,
    estimatedCostMeurPerHr: 0.18,
    avoidedVollMeurPerHr: 7.46,
    dispatchTimeMinutes: 4,
    tradeoff: "Fastest domestic N-1 restoration with lowest redispatch cost; draws down Coo upper reservoir by ~4% per hour.",
  },
  {
    id: "cross_border",
    label: "Option B · Cross-Border Import Rebalance (ALEGrO + Nemo + FR)",
    shortLabel: "Cross-Border HVDC + FR Import (+465 MW)",
    summary: "Increase emergency cross-border imports over ALEGrO (DE–BE), Nemo Link (GB–BE), and the Chooz–Amercoeur French corridor with PST tap adjustment.",
    mechanism: "Isolates Drogenbos feeder (5384) and pulls +220 MW via ALEGrO HVDC (14801), +145 MW via Nemo Link HVDC (12727), and +100 MW via Amercoeur–Chooz (14839) into Brussels SW (14010).",
    rerouteLineIds: [14801, 12727, 14839, 14010],
    isolatedLineIds: [5384],
    mwRestored: 465,
    maxLoadingBeforePct: 112,
    maxLoadingAfterPct: 86,
    unservedMwAfter: 0,
    estimatedCostMeurPerHr: 0.31,
    avoidedVollMeurPerHr: 7.46,
    dispatchTimeMinutes: 8,
    tradeoff: "Preserves Belgian hydro reserves, but depends on neighboring TSO border headroom and incurs higher congestion/import cost.",
  },
  {
    id: "demand_bess",
    label: "Option C · Industrial Demand Response + Local BESS + Isolate Bay",
    shortLabel: "Industrial DR + BESS (+465 MW eq.)",
    summary: "Activate 265 MW of contracted industrial load shedding (Antwerp/Charleroi) plus 200 MW of grid-scale BESS discharge while isolating the Drogenbos bay.",
    mechanism: "Drops peak Brussels-South corridor stress immediately along Exxon–Mechelen (4636), Antwerp–Mechelen (3690), and Charleroi 380 kV (4631) while keeping 100% of residential customers supplied.",
    rerouteLineIds: [4636, 3690, 4631],
    isolatedLineIds: [5384],
    mwRestored: 465,
    maxLoadingBeforePct: 112,
    maxLoadingAfterPct: 74,
    unservedMwAfter: 0,
    estimatedCostMeurPerHr: 0.24,
    avoidedVollMeurPerHr: 7.46,
    dispatchTimeMinutes: 3,
    tradeoff: "Achieves lowest thermal line loading (74%) and fastest 3-min response; BESS duration limited to ~2–3 hours.",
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

export const STAGE_META: Record<
  SimStage,
  { badge: string; title: string; subtitle: string }
> = {
  0: {
    badge: "NORMAL · MONITORING",
    title: "Elia Belgium 220–380 kV Grid Overview",
    subtitle: "Active lines (blue), inactive / maintenance / under-construction parts (dashed grey), substations & power plants.",
  },
  1: {
    badge: "STAGE 1 · UNVERIFIED CHATTER",
    title: "Social media attack chatter detected near Drogenbos TGV",
    subtitle: "Map auto-zoomed to South Brussels. Social posts stay UNVERIFIED (blue) until independent corroboration arrives.",
  },
  2: {
    badge: "STAGE 2 · ESCALATING (ORANGE)",
    title: "Severity increasing — drone & perimeter breach near Drogenbos TGV",
    subtitle: "Corroborated by local press & police cordon. Feeder 5384 stressed (orange). Prepare grid rebalancing alternatives.",
  },
  3: {
    badge: "STAGE 3 · INTERVENTION REQUIRED (RED)",
    title: "Drogenbos TGV tripped (-465 MW) — mandatory human intervention",
    subtitle: "Feeder 5384 inactive (dashed red); adjacent 380 kV corridors overloaded (112%). Preview & approve a balancing plan.",
  },
  4: {
    badge: "BALANCED · INTERVENTION CONFIRMED",
    title: "Grid rebalanced — damaged Drogenbos feeder safely isolated",
    subtitle: "Human-approved rerouting active (green); thermal overloads cleared with 0 MW residential unserved energy.",
  },
};
