"use client";

// The scenario that the live map, the Signals page and the Grid Balancer play (TASKS.md T7.15). The list
// and the chosen run come from the database through TanStack Query (`lib/queries/map-scenarios.ts`).
// The stage, the chosen action and the camera are page state, kept here so that they stay when a person
// moves between these pages.
import type { MapScenarioItem } from "@grideye/shared";
import { useQuery } from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { mapScenarioQueries } from "@/lib/queries/map-scenarios";
import {
  type ScenarioAction,
  type SimNewsPin,
  type SimStage,
  type SimulationScenario,
  stageForStep,
  toSimulationScenario,
  visibleScenarioPinsAtStep,
} from "./attack-simulation";
import type { CameraTarget, LayerToggles } from "./belgium-grid-layers";

type LoadState = "pending" | "error" | "success";

type SimulationContextValue = {
  /** The scenario picker: the demo stories, then the newest engine runs. */
  scenarios: MapScenarioItem[];
  scenariosStatus: LoadState;
  scenariosError: Error | null;
  /** The run id of the chosen scenario. Null: the list has no scenario with a run. */
  scenarioId: string | null;
  /** The chosen scenario. Null while it loads, or when there is none. */
  scenario: SimulationScenario | null;
  scenarioStatus: LoadState;
  scenarioError: Error | null;
  selectScenario: (runId: string, autoStart?: boolean) => void;
  simStage: SimStage;
  /** The step of the scenario timeline that the playback has reached (0 to `timeline.maxStep`). */
  elapsedStep: number;
  playbackSpeed: 1 | 2;
  setPlaybackSpeed: (v: 1 | 2) => void;
  /** Moves the playback to a step, pauses it and clears the chosen action. */
  scrubToStep: (step: number) => void;
  jumpToStage: (stage: SimStage) => void;
  autoPlay: boolean;
  setAutoPlay: (v: boolean | ((prev: boolean) => boolean)) => void;
  selectedPinId: string | null;
  setSelectedPinId: (id: string | null) => void;
  /** The engine action that the person looks at (the first one by default). */
  previewAction: ScenarioAction | null;
  setPreviewAction: (action: ScenarioAction | null) => void;
  approvedAction: ScenarioAction | null;
  approvedAt: string | null;
  /** The timeline step at which the action was chosen. */
  approvedAtStep: number | null;
  cameraTarget: CameraTarget | null;
  fly: (target: Omit<CameraTarget, "seq">) => void;
  toggles: LayerToggles;
  setToggles: (v: LayerToggles | ((prev: LayerToggles) => LayerToggles)) => void;
  visiblePins: SimNewsPin[];
  startSimulation: (runId?: string) => void;
  nextStage: () => void;
  resetSimulation: () => void;
  selectPinAndFocus: (pin: SimNewsPin) => void;
  approveAction: (action: ScenarioAction) => void;
};

const SimulationContext = createContext<SimulationContextValue | null>(null);

const clock = () =>
  new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function SimulationProvider({ children }: { children: ReactNode }) {
  const list = useQuery(mapScenarioQueries.list());
  const scenarios = useMemo(() => list.data?.items ?? [], [list.data]);

  // The first demo story with a run is the default scenario.
  const [chosenId, setChosenId] = useState<string | null>(null);
  const scenarioId =
    chosenId ?? scenarios.find((item) => item.runId !== null && item.mappable)?.runId ?? null;

  const detail = useQuery({
    ...mapScenarioQueries.detail(scenarioId ?? ""),
    enabled: scenarioId !== null,
  });
  const scenario = useMemo(
    () => (detail.data ? toSimulationScenario(detail.data) : null),
    [detail.data],
  );

  // The layers of the legend (map-legend.tsx). All are on at the start, but not the plants (user
  // request, 2026-12-10).
  const [toggles, setToggles] = useState<LayerToggles>({
    partnerGrid: true,
    lowerVoltage: true,
    plants: false,
    substations: true,
    planned: true,
    events: true,
    weather: true,
    outages: true,
  });

  const [simStage, setSimStage] = useState<SimStage>(0);
  const [elapsedStep, setElapsedStep] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 2>(1);
  const [autoPlay, setAutoPlay] = useState(false);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [previewActionId, setPreviewActionId] = useState<string | null>(null);
  const [approvedActionId, setApprovedActionId] = useState<string | null>(null);
  const [approvedAt, setApprovedAt] = useState<string | null>(null);
  const [approvedAtStep, setApprovedAtStep] = useState<number | null>(null);
  const [cameraTarget, setCameraTarget] = useState<CameraTarget | null>(null);

  const previewAction = useMemo(
    () =>
      scenario?.actions.find((action) => action.id === previewActionId) ??
      scenario?.actions[0] ??
      null,
    [scenario, previewActionId],
  );
  const approvedAction = useMemo(
    () => scenario?.actions.find((action) => action.id === approvedActionId) ?? null,
    [scenario, approvedActionId],
  );
  const setPreviewAction = useCallback(
    (action: ScenarioAction | null) => setPreviewActionId(action?.id ?? null),
    [],
  );

  const fly = useCallback((target: Omit<CameraTarget, "seq">) => {
    setCameraTarget((prev) => ({ ...target, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  // Step-by-step playback over the timeline of the scenario: the posts appear one step at a time, and
  // the stage follows the step. The playback stops at the last step.
  useEffect(() => {
    if (!autoPlay || !scenario || simStage === 0 || simStage === 4) return;
    const tl = scenario.timeline;
    const timer = window.setTimeout(
      () => {
        const next = Math.min(tl.maxStep, elapsedStep + 1);
        if (next === tl.escalationStep || next === tl.interventionStep) setSelectedPinId(null);
        if (next >= tl.maxStep) setAutoPlay(false);
        setElapsedStep(next);
        setSimStage(stageForStep(scenario, next, false));
      },
      playbackSpeed === 2 ? 320 : 650,
    );
    return () => window.clearTimeout(timer);
  }, [autoPlay, scenario, simStage, elapsedStep, playbackSpeed]);

  const clearChoice = useCallback(() => {
    setApprovedActionId(null);
    setApprovedAt(null);
    setApprovedAtStep(null);
    setPreviewActionId(null);
    setSelectedPinId(null);
  }, []);

  const startSimulation = useCallback(
    (runId?: string) => {
      if (runId) setChosenId(runId);
      clearChoice();
      setElapsedStep(0);
      setSimStage(1);
      setAutoPlay(true);
      fly({ kind: "incident" });
    },
    [clearChoice, fly],
  );

  const selectScenario = useCallback(
    (runId: string, autoStart = false) => {
      setChosenId(runId);
      clearChoice();
      if (autoStart || simStage > 0) {
        setElapsedStep(0);
        setSimStage(1);
        setAutoPlay(true);
        fly({ kind: "incident" });
      }
    },
    [clearChoice, fly, simStage],
  );

  const scrubToStep = useCallback(
    (step: number) => {
      if (!scenario) return;
      const clamped = Math.max(0, Math.min(scenario.timeline.maxStep, Math.round(step)));
      setAutoPlay(false);
      setApprovedActionId(null);
      setApprovedAt(null);
      setApprovedAtStep(null);
      setSelectedPinId(null);
      setElapsedStep(clamped);
      setSimStage(stageForStep(scenario, clamped, false));
    },
    [scenario],
  );

  const approveAction = useCallback(
    (action: ScenarioAction) => {
      setAutoPlay(false);
      setPreviewActionId(action.id);
      setApprovedActionId(action.id);
      setApprovedAt(clock());
      if (scenario) {
        const tl = scenario.timeline;
        setApprovedAtStep(Math.max(tl.interventionStep, elapsedStep));
        setElapsedStep(tl.maxStep);
      }
      setSimStage(4);
      fly({ kind: "belgium" });
    },
    [fly, scenario, elapsedStep],
  );

  const jumpToStage = useCallback(
    (stage: SimStage) => {
      setSelectedPinId(null);
      if (stage === 0) {
        setAutoPlay(false);
        setSimStage(0);
        setElapsedStep(0);
        setApprovedActionId(null);
        setApprovedAt(null);
        setApprovedAtStep(null);
        fly({ kind: "belgium" });
        return;
      }
      if (stage === 4) {
        const action = approvedAction ?? previewAction;
        if (action) approveAction(action);
        return;
      }
      if (scenario) {
        // A step inside the stage: the middle of stages 1 and 2, the last step for stage 3.
        const tl = scenario.timeline;
        setElapsedStep(
          stage === 1
            ? Math.floor(tl.escalationStep / 2)
            : stage === 2
              ? Math.floor((tl.escalationStep + tl.interventionStep) / 2)
              : tl.maxStep,
        );
      }
      setApprovedActionId(null);
      setApprovedAt(null);
      setApprovedAtStep(null);
      setSimStage(stage);
      setAutoPlay(false);
      fly({ kind: "incident" });
    },
    [scenario, approvedAction, previewAction, approveAction, fly],
  );

  const nextStage = useCallback(() => {
    if (simStage === 0) {
      startSimulation();
      return;
    }
    if (simStage < 3) {
      setSelectedPinId(null);
      if (scenario) {
        const tl = scenario.timeline;
        setElapsedStep(simStage === 1 ? tl.escalationStep : tl.interventionStep);
      }
      setSimStage((simStage + 1) as SimStage);
      // From the event the playback goes on to the last step, so that the posts of the event appear.
      if (simStage === 2) setAutoPlay(true);
    }
  }, [simStage, scenario, startSimulation]);

  const resetSimulation = useCallback(() => {
    setAutoPlay(false);
    setSimStage(0);
    setElapsedStep(0);
    clearChoice();
    fly({ kind: "belgium" });
  }, [clearChoice, fly]);

  const selectPinAndFocus = useCallback(
    (pin: SimNewsPin) => {
      setSelectedPinId(pin.id);
      fly({ kind: "pin", lon: pin.lon, lat: pin.lat, zoom: 11.8 });
    },
    [fly],
  );

  const visiblePins = useMemo(
    () => visibleScenarioPinsAtStep(scenario, simStage, elapsedStep),
    [scenario, simStage, elapsedStep],
  );

  const value = useMemo<SimulationContextValue>(
    () => ({
      scenarios,
      scenariosStatus: list.status,
      scenariosError: list.error,
      scenarioId,
      scenario,
      scenarioStatus: scenarioId === null && list.status === "success" ? "success" : detail.status,
      scenarioError: detail.error,
      selectScenario,
      simStage,
      elapsedStep,
      playbackSpeed,
      setPlaybackSpeed,
      scrubToStep,
      jumpToStage,
      autoPlay,
      setAutoPlay,
      selectedPinId,
      setSelectedPinId,
      previewAction,
      setPreviewAction,
      approvedAction,
      approvedAt,
      approvedAtStep,
      cameraTarget,
      fly,
      toggles,
      setToggles,
      visiblePins,
      startSimulation,
      nextStage,
      resetSimulation,
      selectPinAndFocus,
      approveAction,
    }),
    [
      scenarios,
      list.status,
      list.error,
      scenarioId,
      scenario,
      detail.status,
      detail.error,
      selectScenario,
      simStage,
      elapsedStep,
      playbackSpeed,
      scrubToStep,
      jumpToStage,
      autoPlay,
      selectedPinId,
      previewAction,
      setPreviewAction,
      approvedAction,
      approvedAt,
      approvedAtStep,
      cameraTarget,
      fly,
      toggles,
      visiblePins,
      startSimulation,
      nextStage,
      resetSimulation,
      selectPinAndFocus,
      approveAction,
    ],
  );

  return <SimulationContext.Provider value={value}>{children}</SimulationContext.Provider>;
}

export function useSimulation(): SimulationContextValue {
  const ctx = useContext(SimulationContext);
  if (!ctx) throw new Error("useSimulation must be used inside SimulationProvider");
  return ctx;
}
