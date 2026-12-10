// Live-map scenarios (TASKS.md T7.15, `map-scenario-v2`). The map plays one stored engine run
// (`sim_run`). This module turns the run, and its story if it has one, into what the map draws: the lines
// out of service, the new overloads and the stressed lines, the asset, the engine numbers and actions,
// and the synthetic posts of the story. Every grid number comes from the engine (`dcflow-gridkit-v2`,
// `elia-cost-v2`, `actions-v1`). This module calculates no grid value: it only picks lines and finds the
// point for a label. The line IDs are those of the engine grid (apps/engine/src/engine/grid/data/
// grid.json), which the map draws too.
// The first version of this file had three scripted demos with hand-written numbers (map demo of the
// team). Their stories are in the database now (`scenario_story`). The engine numbers replace their
// numbers (user decision, 2026-12-10).
// v2: a story has a timeline (the 4 h, 12 h and 24 h windows of the team's timeline scrubber), and its
// posts appear step by step on it. The timeline is synthetic, as the posts.
import type { components, LineFlow, ScenarioRunResponse } from "@grideye/engine-client";
import type { MapScenarioDetail, MapStoryPin, MapStoryTimeline } from "@grideye/shared";

export const MAP_SCENARIO_VERSION = "map-scenario-v2";

/** A line is stressed when the engine gives it at least this loading in the risk case (% of rating). */
export const STRESSED_LOADING_PCT = 80;

/** 0 idle, 1 first signals, 2 escalation, 3 the event (the risk case), 4 an action is chosen. */
export type SimStage = 0 | 1 | 2 | 3 | 4;
export type SimPinSeverity = "info" | "orange" | "red" | "resolved";
export type SimSourceType = MapStoryPin["sourceType"];
/** A synthetic post of a story. Never real data. */
export type SimNewsPin = MapStoryPin;
/** The time window of a story: clock of step 0, step length, and the steps of the stages. */
export type ScenarioTimeline = MapStoryTimeline;

/** One line of the engine result, with the point for its label on the map. */
export type ScenarioLine = {
  id: number;
  name: string;
  kv: number | null;
  /** Loading before the event, % of the rating. Null: the engine gives no flow for the line. */
  baseLoadingPct: number | null;
  /** Loading in the risk case, % of the rating. Null: the line is out of service. */
  riskLoadingPct: number | null;
  /** [lon, lat] */
  midpoint: [number, number];
};

/** One recommended action of the engine (`actions-v1`). */
export type ScenarioAction = {
  id: string;
  rank: number;
  label: string;
  owner: string;
  horizonLabel: string;
  why: string[];
  conditional: boolean;
  eurAtStake: number | null;
  eurBasis: string;
};

/** The numbers of the status bar for one stage. Stages 0 to 2 show the baseline of the engine. */
export type StageTelemetry = {
  code: string;
  /** Highest loading of the scenario lines, % of the rating. Null: no line has a flow. */
  peakLoadPct: number | null;
  /** Lines that are overloaded in the risk case and not in the baseline. */
  newOverloads: number;
  /** Load cut off by the event, MW. */
  unservedMw: number;
};

export type ScenarioTarget = {
  name: string;
  shortName: string;
  kind: string;
  regionLabel: string;
  lat: number;
  lon: number;
  /** [lon, lat] */
  zoomCenter: [number, number];
  zoomLevel: number;
  /** The bus of a lost substation, for the substation layer. */
  substationId: number | null;
  /** What the event takes away, in words, from the engine result (for example "1,230 MW cut off"). */
  impactLabel: string;
};

export type SimulationScenario = {
  /** The run id of the engine result. */
  id: string;
  storyKey: string | null;
  /** The source note of the story (synthetic posts). Null: the run has no story. */
  storySource: string | null;
  title: string;
  shortTitle: string;
  category: string;
  typeLabel: string;
  headline: string;
  finishedAt: string;
  stepLabels: [string, string, string, string];
  /**
   * The timeline of the story. A run without a story gets `STAGE_TIMELINE`: it only sets the pace of
   * the stages, and the map does not show it.
   */
  timeline: ScenarioTimeline;
  target: ScenarioTarget;
  trippedLines: ScenarioLine[];
  overloadedLines: ScenarioLine[];
  stressedLines: ScenarioLine[];
  pins: SimNewsPin[];
  actions: ScenarioAction[];
  /** True: the evidence of the event is weak, so the engine shows the actions as conditional. */
  actionsGated: boolean;
  telemetry: Record<SimStage, StageTelemetry>;
  /** The full engine result, for its outputs with unit and definition. */
  result: ScenarioRunResponse;
};

/** Stage names of a run that has no story. */
const GENERIC_STEPS: [string, string, string, string] = [
  "SIGNALS",
  "ESCALATION",
  "EVENT",
  "ACTION",
];

/**
 * The playback steps of a run that has no story. It has no posts and no clock, so the map does not show
 * a timeline for it: the steps only move the stages forward.
 */
const STAGE_TIMELINE: ScenarioTimeline = {
  startMinutesFromMidnight: 0,
  stepMinutes: 10,
  maxStep: 24,
  escalationStep: 13,
  interventionStep: 20,
  windowLabel: "4h window",
  leadTimeLabel: "no story",
};

const BELGIUM_CENTRE: [number, number] = [4.47, 50.5];

type OpenBranch = components["schemas"]["OpenBranch"];

const mw = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });

function midpoint(coords: number[][]): [number, number] | null {
  if (coords.length === 0) return null;
  const a = coords[Math.floor((coords.length - 1) / 2)];
  const b = coords[Math.ceil((coords.length - 1) / 2)];
  if (!a || !b || a.length < 2 || b.length < 2) return null;
  return [(a[0]! + b[0]!) / 2, (a[1]! + b[1]!) / 2];
}

function fromFlow(line: LineFlow): ScenarioLine | null {
  const point = midpoint(line.coords);
  if (!point) return null;
  return {
    id: line.id,
    name: line.name,
    kv: line.kv,
    baseLoadingPct: line.base_loading_pct,
    riskLoadingPct: line.out_of_service ? null : line.risk_loading_pct,
    midpoint: point,
  };
}

function fromBranch(branch: OpenBranch, flows: Map<number, LineFlow>): ScenarioLine | null {
  const point = midpoint(branch.coords);
  if (!point) return null;
  return {
    id: branch.id,
    name: branch.name,
    kv: branch.kv,
    baseLoadingPct: flows.get(branch.id)?.base_loading_pct ?? null,
    riskLoadingPct: null,
    midpoint: point,
  };
}

const present = <T>(value: T | null): value is T => value !== null;

function maxOf(values: (number | null)[]): number | null {
  const numbers = values.filter(present);
  return numbers.length > 0 ? Math.max(...numbers) : null;
}

/** A zoom level that shows all the points: a display rule, not a grid value. */
function zoomFor(points: [number, number][]): { center: [number, number]; zoom: number } {
  if (points.length === 0) return { center: BELGIUM_CENTRE, zoom: 7.2 };
  const lons = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  const span = Math.max(
    Math.max(...lons) - Math.min(...lons),
    Math.max(...lats) - Math.min(...lats),
  );
  const center: [number, number] = [
    (Math.max(...lons) + Math.min(...lons)) / 2,
    (Math.max(...lats) + Math.min(...lats)) / 2,
  ];
  const zoom = span < 0.3 ? 10 : span < 1 ? 8.8 : span < 2.5 ? 7.6 : 6.8;
  return { center, zoom };
}

function impactLabel(result: ScenarioRunResponse): string {
  const flow = result.load_flow;
  if (flow) {
    if (flow.unserved_mw > 0) return `${mw.format(flow.unserved_mw)} MW cut off`;
    if (flow.generation_trip) return `−${mw.format(flow.generation_trip.mw)} MW`;
    const plant = flow.lost_plants[0];
    if (plant) return `${plant} out`;
    const substation = flow.lost_substations[0];
    if (substation) return `${substation.name} out`;
    if (flow.open_branches.length > 0) {
      return `${flow.open_branches.length} line${flow.open_branches.length === 1 ? "" : "s"} out`;
    }
  }
  if (result.sites.length > 0) {
    return `+${mw.format(result.sites.reduce((sum, site) => sum + site.mw, 0))} MW load`;
  }
  return result.type_label;
}

/** The map view of one stored run and its story. */
export function toSimulationScenario(detail: MapScenarioDetail): SimulationScenario {
  const { run, story } = detail;
  const result = run.result as ScenarioRunResponse;
  const flow = result.load_flow;
  const flows = new Map((flow?.largest_flow_changes ?? []).map((line) => [line.id, line]));

  const trippedLines = (flow?.open_branches ?? [])
    .filter((branch) => branch.kind === "line")
    .map((branch) => fromBranch(branch, flows))
    .filter(present);
  const overloadedLines = (flow?.new_overloads ?? [])
    .map(fromFlow)
    .filter(present)
    .sort((a, b) => (b.riskLoadingPct ?? 0) - (a.riskLoadingPct ?? 0));
  const known = new Set([...trippedLines, ...overloadedLines].map((line) => line.id));
  const stressedLines = (flow?.largest_flow_changes ?? [])
    .filter(
      (line) =>
        !line.out_of_service &&
        !known.has(line.id) &&
        line.risk_loading_pct >= STRESSED_LOADING_PCT,
    )
    .map(fromFlow)
    .filter(present);
  const allLines = [...trippedLines, ...overloadedLines, ...stressedLines];

  const lostSubstation = flow?.lost_substations[0] ?? null;
  const site = result.sites[0] ?? null;
  const asset = story?.content.asset ?? null;
  const area = zoomFor([
    ...allLines.map((line) => line.midpoint),
    ...(lostSubstation ? [[lostSubstation.lon, lostSubstation.lat] as [number, number]] : []),
    ...result.sites.map((s) => [s.lon, s.lat] as [number, number]),
  ]);
  const first = allLines[0] ?? null;
  const point: { name: string; kind: string; lat: number; lon: number } = asset
    ? asset
    : lostSubstation
      ? {
          name: lostSubstation.name,
          kind: "Substation",
          lat: lostSubstation.lat,
          lon: lostSubstation.lon,
        }
      : site
        ? { name: site.name, kind: "Large load", lat: site.lat, lon: site.lon }
        : first
          ? { name: first.name, kind: "Line", lat: first.midpoint[1], lon: first.midpoint[0] }
          : { name: "Belgium", kind: "Area", lat: BELGIUM_CENTRE[1], lon: BELGIUM_CENTRE[0] };

  const baseline: Omit<StageTelemetry, "code"> = {
    peakLoadPct: maxOf(allLines.map((line) => line.baseLoadingPct)),
    newOverloads: 0,
    unservedMw: 0,
  };
  const riskCase: Omit<StageTelemetry, "code"> = {
    peakLoadPct: maxOf([...overloadedLines, ...stressedLines].map((line) => line.riskLoadingPct)),
    newOverloads: flow?.new_overloads.length ?? 0,
    unservedMw: flow?.unserved_mw ?? 0,
  };

  return {
    id: run.runId,
    storyKey: story?.key ?? null,
    storySource: story?.source ?? null,
    title: story?.title ?? result.title,
    shortTitle: story?.shortTitle ?? result.title,
    category: story?.category ?? result.type_label,
    typeLabel: result.type_label,
    headline: result.headline,
    finishedAt: run.finishedAt,
    stepLabels: story?.content.stepLabels ?? GENERIC_STEPS,
    timeline: story?.content.timeline ?? STAGE_TIMELINE,
    target: {
      name: point.name,
      shortName: asset?.shortName ?? point.name,
      kind: point.kind,
      regionLabel: asset?.regionLabel ?? result.type_label,
      lat: point.lat,
      lon: point.lon,
      zoomCenter: asset?.zoomCenter ?? area.center,
      zoomLevel: asset?.zoomLevel ?? area.zoom,
      substationId: lostSubstation?.bus_id ?? null,
      impactLabel: impactLabel(result),
    },
    trippedLines,
    overloadedLines,
    stressedLines,
    pins: story?.content.pins ?? [],
    actions: result.actions.actions.map((action) => ({
      id: `${run.runId}:${action.rank}`,
      rank: action.rank,
      label: action.action,
      owner: action.owner,
      horizonLabel: action.horizon_label,
      why: action.why,
      conditional: action.conditional,
      eurAtStake: action.eur_at_stake,
      eurBasis: action.eur_basis,
    })),
    actionsGated: result.actions.gated,
    telemetry: {
      0: { code: "BASELINE", ...baseline },
      1: { code: "WATCH", ...baseline },
      2: { code: "ALERT", ...baseline },
      3: { code: "EVENT", ...riskCase },
      // The engine does not calculate the grid after an action: stage 4 keeps the risk case.
      4: { code: "ACTION SET", ...riskCase },
    },
    result,
  };
}

export function stagePinSeverity(stage: SimStage): SimPinSeverity {
  if (stage === 1) return "info";
  if (stage === 2) return "orange";
  if (stage === 3) return "red";
  return "resolved";
}

/** The clock time of a step, CET ("18:40"; "D-1 21:00" or "D0 09:00" in a story of two days). */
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

/** The time from step 0 to a step ("+2h 10m"). */
export function formatScenarioElapsed(timeline: ScenarioTimeline, step: number): string {
  const mins = step * timeline.stepMinutes;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `+${m}m`;
  if (m === 0) return `+${h}h`;
  return `+${h}h ${String(m).padStart(2, "0")}m`;
}

/** The stage of a timeline step. */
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

/** The posts that have appeared up to a step. After an action (stage 4), all posts. */
export function visibleScenarioPinsAtStep(
  scenario: SimulationScenario | null,
  stage: SimStage,
  elapsedStep: number,
): SimNewsPin[] {
  if (!scenario || stage === 0) return [];
  const cap = stage === 4 ? scenario.timeline.maxStep : elapsedStep;
  return scenario.pins.filter((p) => p.step <= cap);
}
