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
  stageForStep,
  visibleScenarioPinsAtStep,
} from "./attack-simulation";
import type { CameraTarget, LayerToggles } from "./belgium-grid-layers";

type SimulationContextValue = {
  scenarioId: ScenarioId;
  scenario: SimulationScenario;
  selectScenario: (id: ScenarioId, autoStart?: boolean) => void;
  simStage: SimStage;
  elapsedStep: number;
  playbackSpeed: 1 | 2;
  setPlaybackSpeed: (v: 1 | 2) => void;
  scrubToStep: (step: number) => void;
  jumpToStage: (stage: SimStage) => void;
  autoPlay: boolean;
  setAutoPlay: (v: boolean | ((prev: boolean) => boolean)) => void;
  selectedPinId: string | null;
  setSelectedPinId: (id: string | null) => void;
  previewOption: RebalanceOption | null;
  setPreviewOption: (opt: RebalanceOption | null) => void;
  approvedOption: RebalanceOption | null;
  approvedAt: string | null;
  approvedAtStep: number | null;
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
  const [elapsedStep, setElapsedStep] = useState<number>(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 2>(1);
  const [autoPlay, setAutoPlay] = useState(false);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [previewOption, setPreviewOption] = useState<RebalanceOption | null>(
    scenario.rebalanceOptions[0] ?? null,
  );
  const [approvedOption, setApprovedOption] = useState<RebalanceOption | null>(null);
  const [approvedAt, setApprovedAt] = useState<string | null>(null);
  const [approvedAtStep, setApprovedAtStep] = useState<number | null>(null);
  const [cameraTarget, setCameraTarget] = useState<CameraTarget | null>(null);

  const fly = useCallback((target: Omit<CameraTarget, "seq">) => {
    setCameraTarget((prev) => ({ ...target, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  // Incremental step playback over each scenario's real-world time window (4h / 12h / 24h)
  useEffect(() => {
    if (!autoPlay || simStage === 0 || simStage === 4) return;
    const stepMs = playbackSpeed === 2 ? 320 : 650;
    const tl = scenario.timeline;
    const timer = window.setTimeout(() => {
      setElapsedStep((prev) => {
        const next = Math.min(tl.maxStep, prev + 1);
        const nextStageVal = stageForStep(scenario, next, false);
        setSimStage(nextStageVal);
        if (next === tl.escalationStep || next === tl.interventionStep) {
          setSelectedPinId(null);
        }
        if (next === tl.interventionStep) {
          setPreviewOption(scenario.rebalanceOptions[0] ?? null);
        }
        if (next >= tl.maxStep) {
          setAutoPlay(false);
        }
        return next;
      });
    }, stepMs);
    return () => window.clearTimeout(timer);
  }, [autoPlay, simStage, elapsedStep, playbackSpeed, scenario]);

  const startSimulation = useCallback(
    (idOverride?: ScenarioId) => {
      const activeScen = idOverride ? getScenario(idOverride) : scenario;
      if (idOverride) setScenarioId(idOverride);
      setApprovedOption(null);
      setApprovedAt(null);
      setApprovedAtStep(null);
      setPreviewOption(activeScen.rebalanceOptions[0] ?? null);
      setSelectedPinId(null);
      setElapsedStep(0);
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
      setApprovedAtStep(null);
      setPreviewOption(nextScen.rebalanceOptions[0] ?? null);
      setSelectedPinId(null);
      if (autoStart || simStage > 0) {
        setElapsedStep(0);
        setSimStage(1);
        setAutoPlay(true);
        fly({ kind: "incident" });
      }
    },
    [fly, simStage],
  );

  const scrubToStep = useCallback(
    (step: number) => {
      const clamped = Math.max(0, Math.min(scenario.timeline.maxStep, Math.round(step)));
      setAutoPlay(false);
      setApprovedOption(null);
      setApprovedAt(null);
      setApprovedAtStep(null);
      setElapsedStep(clamped);
      const nextStageVal = stageForStep(scenario, clamped, false);
      setSimStage(nextStageVal);
      setSelectedPinId(null);
      if (nextStageVal === 3) {
        setPreviewOption(scenario.rebalanceOptions[0] ?? null);
      }
    },
    [scenario],
  );

  const jumpToStage = useCallback(
    (stage: SimStage) => {
      const tl = scenario.timeline;
      setSelectedPinId(null);
      if (stage === 0) {
        setAutoPlay(false);
        setSimStage(0);
        setElapsedStep(0);
        setApprovedOption(null);
        setApprovedAt(null);
        setApprovedAtStep(null);
        fly({ kind: "belgium" });
        return;
      }
      if (stage === 4) {
        const opt = approvedOption ?? previewOption ?? scenario.rebalanceOptions[0] ?? null;
        if (opt) {
          setAutoPlay(false);
          setElapsedStep(tl.maxStep);
          setPreviewOption(opt);
          setApprovedOption(opt);
          setApprovedAtStep(Math.max(tl.interventionStep, elapsedStep));
          setApprovedAt(
            new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
          );
          setSimStage(4);
          fly({ kind: "belgium" });
        }
        return;
      }
      const targetStep =
        stage === 1
          ? Math.floor(tl.escalationStep / 2)
          : stage === 2
            ? Math.floor((tl.escalationStep + tl.interventionStep) / 2)
            : tl.maxStep;
      setApprovedOption(null);
      setApprovedAt(null);
      setApprovedAtStep(null);
      setElapsedStep(targetStep);
      setSimStage(stage);
      setAutoPlay(false);
      if (stage === 3) {
        setPreviewOption(scenario.rebalanceOptions[0] ?? null);
      }
      fly({ kind: "incident" });
    },
    [approvedOption, previewOption, scenario, fly, elapsedStep],
  );

  const nextStage = useCallback(() => {
    const tl = scenario.timeline;
    if (simStage === 0) {
      startSimulation();
      return;
    }
    if (simStage === 1) {
      setElapsedStep(tl.escalationStep);
      setSimStage(2);
      setSelectedPinId(null);
    } else if (simStage === 2) {
      setElapsedStep(tl.interventionStep);
      setSimStage(3);
      setAutoPlay(true);
      setSelectedPinId(null);
      setPreviewOption(scenario.rebalanceOptions[0] ?? null);
    }
  }, [simStage, startSimulation, scenario]);

  const resetSimulation = useCallback(() => {
    setAutoPlay(false);
    setSimStage(0);
    setElapsedStep(0);
    setSelectedPinId(null);
    setApprovedOption(null);
    setApprovedAt(null);
    setApprovedAtStep(null);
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
      const tl = scenario.timeline;
      setAutoPlay(false);
      setPreviewOption(opt);
      setApprovedOption(opt);
      setApprovedAtStep(Math.max(tl.interventionStep, elapsedStep));
      setElapsedStep(tl.maxStep);
      setApprovedAt(
        new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      );
      setSimStage(4);
      fly({ kind: "belgium" });
    },
    [fly, elapsedStep, scenario],
  );

  const visiblePins = useMemo(
    () => visibleScenarioPinsAtStep(scenario, simStage, elapsedStep),
    [scenario, simStage, elapsedStep],
  );

  const value = useMemo<SimulationContextValue>(
    () => ({
      scenarioId,
      scenario,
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
      previewOption,
      setPreviewOption,
      approvedOption,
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
      approveOption,
    }),
    [
      scenarioId,
      scenario,
      selectScenario,
      simStage,
      elapsedStep,
      playbackSpeed,
      scrubToStep,
      jumpToStage,
      autoPlay,
      selectedPinId,
      previewOption,
      approvedOption,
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
