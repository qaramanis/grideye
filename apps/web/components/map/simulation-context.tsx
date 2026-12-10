"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  getScenario,
  type RebalanceOption,
  type ScenarioId,
  type SimNewsPin,
  type SimStage,
  type SimulationScenario,
  visibleScenarioPins,
} from "./attack-simulation";
import type { CameraTarget, LayerToggles } from "./belgium-grid-layers";

type SimulationContextValue = {
  scenarioId: ScenarioId;
  scenario: SimulationScenario;
  selectScenario: (id: ScenarioId, autoStart?: boolean) => void;
  simStage: SimStage;
  jumpToStage: (stage: SimStage) => void;
  autoPlay: boolean;
  setAutoPlay: (v: boolean | ((prev: boolean) => boolean)) => void;
  selectedPinId: string | null;
  setSelectedPinId: (id: string | null) => void;
  previewOption: RebalanceOption | null;
  setPreviewOption: (opt: RebalanceOption | null) => void;
  approvedOption: RebalanceOption | null;
  approvedAt: string | null;
  cameraTarget: CameraTarget | null;
  fly: (target: Omit<CameraTarget, "seq">) => void;
  toggles: LayerToggles;
  setToggles: (v: LayerToggles | ((prev: LayerToggles) => LayerToggles)) => void;
  visiblePins: SimNewsPin[];
  startSimulation: (idOverride?: ScenarioId) => void;
  nextStage: () => void;
  resetSimulation: () => void;
  selectPinAndFocus: (pin: SimNewsPin) => void;
  approveOption: (opt: RebalanceOption) => void;
};

const SimulationContext = createContext<SimulationContextValue | null>(null);

export function SimulationProvider({ children }: { children: ReactNode }) {
  const [scenarioId, setScenarioId] = useState<ScenarioId>("drogenbos_attack");
  const scenario = useMemo(() => getScenario(scenarioId), [scenarioId]);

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
  const [previewOption, setPreviewOption] = useState<RebalanceOption | null>(
    scenario.rebalanceOptions[0] ?? null,
  );
  const [approvedOption, setApprovedOption] = useState<RebalanceOption | null>(null);
  const [approvedAt, setApprovedAt] = useState<string | null>(null);
  const [cameraTarget, setCameraTarget] = useState<CameraTarget | null>(null);

  const fly = useCallback((target: Omit<CameraTarget, "seq">) => {
    setCameraTarget((prev) => ({ ...target, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  // Auto-advance Stage 1 -> Stage 2 -> Stage 3 (~4.5 s per stage) when autoPlay is active
  useEffect(() => {
    if (!autoPlay || simStage === 0 || simStage >= 3) return;
    const timer = window.setTimeout(() => {
      setSimStage((prev) => {
        const next = (prev < 3 ? prev + 1 : prev) as SimStage;
        setSelectedPinId(null);
        if (next === 3) {
          setAutoPlay(false);
          setPreviewOption(scenario.rebalanceOptions[0] ?? null);
        }
        return next;
      });
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [autoPlay, simStage, scenario]);

  const startSimulation = useCallback(
    (idOverride?: ScenarioId) => {
      const activeScen = idOverride ? getScenario(idOverride) : scenario;
      if (idOverride) setScenarioId(idOverride);
      setApprovedOption(null);
      setApprovedAt(null);
      setPreviewOption(activeScen.rebalanceOptions[0] ?? null);
      setSelectedPinId(null);
      setSimStage(1);
      setAutoPlay(true);
      fly({ kind: "incident" });
    },
    [fly, scenario],
  );

  const selectScenario = useCallback(
    (id: ScenarioId, autoStart = false) => {
      const nextScen = getScenario(id);
      setScenarioId(id);
      setApprovedOption(null);
      setApprovedAt(null);
      setPreviewOption(nextScen.rebalanceOptions[0] ?? null);
      setSelectedPinId(null);
      if (autoStart || simStage > 0) {
        setSimStage(1);
        setAutoPlay(true);
        fly({ kind: "incident" });
      }
    },
    [fly, simStage],
  );

  const jumpToStage = useCallback(
    (stage: SimStage) => {
      setSelectedPinId(null);
      if (stage === 0) {
        setAutoPlay(false);
        setSimStage(0);
        setApprovedOption(null);
        setApprovedAt(null);
        fly({ kind: "belgium" });
        return;
      }
      if (stage === 4) {
        const opt = approvedOption ?? previewOption ?? scenario.rebalanceOptions[0] ?? null;
        if (opt) {
          setAutoPlay(false);
          setPreviewOption(opt);
          setApprovedOption(opt);
          setApprovedAt(
            new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
          );
          setSimStage(4);
          fly({ kind: "belgium" });
        }
        return;
      }
      setApprovedOption(null);
      setApprovedAt(null);
      setSimStage(stage);
      setAutoPlay(false);
      if (stage === 3) {
        setPreviewOption(scenario.rebalanceOptions[0] ?? null);
      }
      fly({ kind: "incident" });
    },
    [approvedOption, previewOption, scenario, fly],
  );

  const nextStage = useCallback(() => {
    if (simStage === 0) {
      startSimulation();
      return;
    }
    if (simStage < 3) {
      const next = (simStage + 1) as SimStage;
      setSelectedPinId(null);
      setSimStage(next);
      if (next === 3) {
        setAutoPlay(false);
        setPreviewOption(scenario.rebalanceOptions[0] ?? null);
      }
    }
  }, [simStage, startSimulation, scenario]);

  const resetSimulation = useCallback(() => {
    setAutoPlay(false);
    setSimStage(0);
    setSelectedPinId(null);
    setApprovedOption(null);
    setApprovedAt(null);
    setPreviewOption(scenario.rebalanceOptions[0] ?? null);
    fly({ kind: "belgium" });
  }, [fly, scenario]);

  const selectPinAndFocus = useCallback(
    (pin: SimNewsPin) => {
      setSelectedPinId(pin.id);
      fly({ kind: "pin", lon: pin.lon, lat: pin.lat, zoom: 11.8 });
    },
    [fly],
  );

  const approveOption = useCallback(
    (opt: RebalanceOption) => {
      setAutoPlay(false);
      setPreviewOption(opt);
      setApprovedOption(opt);
      setApprovedAt(
        new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      );
      setSimStage(4);
      fly({ kind: "belgium" });
    },
    [fly],
  );

  const visiblePins = useMemo(() => visibleScenarioPins(scenario, simStage), [scenario, simStage]);

  const value = useMemo<SimulationContextValue>(
    () => ({
      scenarioId,
      scenario,
      selectScenario,
      simStage,
      jumpToStage,
      autoPlay,
      setAutoPlay,
      selectedPinId,
      setSelectedPinId,
      previewOption,
      setPreviewOption,
      approvedOption,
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
      approveOption,
    }),
    [
      scenarioId,
      scenario,
      selectScenario,
      simStage,
      jumpToStage,
      autoPlay,
      selectedPinId,
      previewOption,
      approvedOption,
      approvedAt,
      cameraTarget,
      fly,
      toggles,
      visiblePins,
      startSimulation,
      nextStage,
      resetSimulation,
      selectPinAndFocus,
      approveOption,
    ],
  );

  return <SimulationContext.Provider value={value}>{children}</SimulationContext.Provider>;
}

export function useSimulation(): SimulationContextValue {
  const ctx = useContext(SimulationContext);
  if (!ctx) throw new Error("useSimulation must be used inside SimulationProvider");
  return ctx;
}
