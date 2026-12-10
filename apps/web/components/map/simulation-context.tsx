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
  toSimulationScenario,
  visibleScenarioPins,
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

  const [toggles, setToggles] = useState<LayerToggles>({
    activeLines: true,
    inactiveLines: true,
    dsoNetwork: true,
    windSolar: true,
    plants: true,
    substations: true,
  });

  const [simStage, setSimStage] = useState<SimStage>(0);
  const [autoPlay, setAutoPlay] = useState(false);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [previewActionId, setPreviewActionId] = useState<string | null>(null);
  const [approvedActionId, setApprovedActionId] = useState<string | null>(null);
  const [approvedAt, setApprovedAt] = useState<string | null>(null);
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

  // Auto-advance Stage 1 -> Stage 2 -> Stage 3 (~4.5 s per stage) when autoPlay is active
  useEffect(() => {
    if (!autoPlay || simStage === 0 || simStage >= 3) return;
    const timer = window.setTimeout(() => {
      setSelectedPinId(null);
      setSimStage((prev) => (prev < 3 ? prev + 1 : prev) as SimStage);
      if (simStage === 2) setAutoPlay(false);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [autoPlay, simStage]);

  const clearChoice = useCallback(() => {
    setApprovedActionId(null);
    setApprovedAt(null);
    setPreviewActionId(null);
    setSelectedPinId(null);
  }, []);

  const startSimulation = useCallback(
    (runId?: string) => {
      if (runId) setChosenId(runId);
      clearChoice();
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
        setSimStage(1);
        setAutoPlay(true);
        fly({ kind: "incident" });
      }
    },
    [clearChoice, fly, simStage],
  );

  const approveAction = useCallback(
    (action: ScenarioAction) => {
      setAutoPlay(false);
      setPreviewActionId(action.id);
      setApprovedActionId(action.id);
      setApprovedAt(clock());
      setSimStage(4);
      fly({ kind: "belgium" });
    },
    [fly],
  );

  const jumpToStage = useCallback(
    (stage: SimStage) => {
      setSelectedPinId(null);
      if (stage === 0) {
        setAutoPlay(false);
        setSimStage(0);
        setApprovedActionId(null);
        setApprovedAt(null);
        fly({ kind: "belgium" });
        return;
      }
      if (stage === 4) {
        const action = approvedAction ?? previewAction;
        if (action) approveAction(action);
        return;
      }
      setApprovedActionId(null);
      setApprovedAt(null);
      setSimStage(stage);
      setAutoPlay(false);
      fly({ kind: "incident" });
    },
    [approvedAction, previewAction, approveAction, fly],
  );

  const nextStage = useCallback(() => {
    if (simStage === 0) {
      startSimulation();
      return;
    }
    if (simStage < 3) {
      setSelectedPinId(null);
      setSimStage((simStage + 1) as SimStage);
      if (simStage === 2) setAutoPlay(false);
    }
  }, [simStage, startSimulation]);

  const resetSimulation = useCallback(() => {
    setAutoPlay(false);
    setSimStage(0);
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

  const visiblePins = useMemo(() => visibleScenarioPins(scenario, simStage), [scenario, simStage]);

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
      jumpToStage,
      autoPlay,
      setAutoPlay,
      selectedPinId,
      setSelectedPinId,
      previewAction,
      setPreviewAction,
      approvedAction,
      approvedAt,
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
      jumpToStage,
      autoPlay,
      selectedPinId,
      previewAction,
      setPreviewAction,
      approvedAction,
      approvedAt,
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
