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
  ESCALATION_MINUTE,
  getScenario,
  INTERVENTION_MINUTE,
  MAX_TIMELINE_MINUTE,
  type RebalanceOption,
  type ScenarioId,
  type SimNewsPin,
  type SimStage,
  type SimulationScenario,
  stageForMinute,
  visibleScenarioPinsAtMinute,
} from "./attack-simulation";
import type { CameraTarget, LayerToggles } from "./belgium-grid-layers";

type SimulationContextValue = {
  scenarioId: ScenarioId;
  scenario: SimulationScenario;
  selectScenario: (id: ScenarioId, autoStart?: boolean) => void;
  simStage: SimStage;
  elapsedMin: number;
  playbackSpeed: 1 | 2;
  setPlaybackSpeed: (v: 1 | 2) => void;
  scrubToMinute: (minute: number) => void;
  jumpToStage: (stage: SimStage) => void;
  autoPlay: boolean;
  setAutoPlay: (v: boolean | ((prev: boolean) => boolean)) => void;
  selectedPinId: string | null;
  setSelectedPinId: (id: string | null) => void;
  previewOption: RebalanceOption | null;
  setPreviewOption: (opt: RebalanceOption | null) => void;
  approvedOption: RebalanceOption | null;
  approvedAt: string | null;
  approvedAtMinute: number | null;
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
  const [elapsedMin, setElapsedMin] = useState<number>(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 2>(1);
  const [autoPlay, setAutoPlay] = useState(false);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [previewOption, setPreviewOption] = useState<RebalanceOption | null>(
    scenario.rebalanceOptions[0] ?? null,
  );
  const [approvedOption, setApprovedOption] = useState<RebalanceOption | null>(null);
  const [approvedAt, setApprovedAt] = useState<string | null>(null);
  const [approvedAtMinute, setApprovedAtMinute] = useState<number | null>(null);
  const [cameraTarget, setCameraTarget] = useState<CameraTarget | null>(null);

  const fly = useCallback((target: Omit<CameraTarget, "seq">) => {
    setCameraTarget((prev) => ({ ...target, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  // Incremental minute-by-minute timeline playback (posts arrive gradually, auto-pausing when intervention is mandatory)
  useEffect(() => {
    if (!autoPlay || simStage === 0 || simStage === 4) return;
    const stepMs = playbackSpeed === 2 ? 360 : 720;
    const timer = window.setTimeout(() => {
      setElapsedMin((prev) => {
        const next = Math.min(MAX_TIMELINE_MINUTE, prev + 1);
        const nextStageVal = stageForMinute(next, false);
        setSimStage(nextStageVal);
        if (next === ESCALATION_MINUTE || next === INTERVENTION_MINUTE) {
          setSelectedPinId(null);
        }
        if (next === INTERVENTION_MINUTE) {
          setPreviewOption(scenario.rebalanceOptions[0] ?? null);
        }
        // Pause cleanly at T+21m (full burst + mandatory human intervention waiting)
        if (next >= MAX_TIMELINE_MINUTE) {
          setAutoPlay(false);
        }
        return next;
      });
    }, stepMs);
    return () => window.clearTimeout(timer);
  }, [autoPlay, simStage, elapsedMin, playbackSpeed, scenario]);

  const startSimulation = useCallback(
    (idOverride?: ScenarioId) => {
      const activeScen = idOverride ? getScenario(idOverride) : scenario;
      if (idOverride) setScenarioId(idOverride);
      setApprovedOption(null);
      setApprovedAt(null);
      setApprovedAtMinute(null);
      setPreviewOption(activeScen.rebalanceOptions[0] ?? null);
      setSelectedPinId(null);
      setElapsedMin(0);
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
      setApprovedAtMinute(null);
      setPreviewOption(nextScen.rebalanceOptions[0] ?? null);
      setSelectedPinId(null);
      if (autoStart || simStage > 0) {
        setElapsedMin(0);
        setSimStage(1);
        setAutoPlay(true);
        fly({ kind: "incident" });
      }
    },
    [fly, simStage],
  );

  const scrubToMinute = useCallback(
    (minute: number) => {
      const clamped = Math.max(0, Math.min(MAX_TIMELINE_MINUTE, Math.round(minute)));
      setAutoPlay(false);
      setApprovedOption(null);
      setApprovedAt(null);
      setApprovedAtMinute(null);
      setElapsedMin(clamped);
      const nextStageVal = stageForMinute(clamped, false);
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
      setSelectedPinId(null);
      if (stage === 0) {
        setAutoPlay(false);
        setSimStage(0);
        setElapsedMin(0);
        setApprovedOption(null);
        setApprovedAt(null);
        setApprovedAtMinute(null);
        fly({ kind: "belgium" });
        return;
      }
      if (stage === 4) {
        const opt = approvedOption ?? previewOption ?? scenario.rebalanceOptions[0] ?? null;
        if (opt) {
          setAutoPlay(false);
          setElapsedMin(MAX_TIMELINE_MINUTE);
          setPreviewOption(opt);
          setApprovedOption(opt);
          setApprovedAtMinute(Math.max(INTERVENTION_MINUTE, elapsedMin));
          setApprovedAt(
            new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
          );
          setSimStage(4);
          fly({ kind: "belgium" });
        }
        return;
      }
      const targetMinute =
        stage === 1 ? 4 : stage === 2 ? ESCALATION_MINUTE + 3 : MAX_TIMELINE_MINUTE;
      setApprovedOption(null);
      setApprovedAt(null);
      setApprovedAtMinute(null);
      setElapsedMin(targetMinute);
      setSimStage(stage);
      setAutoPlay(false);
      if (stage === 3) {
        setPreviewOption(scenario.rebalanceOptions[0] ?? null);
      }
      fly({ kind: "incident" });
    },
    [approvedOption, previewOption, scenario, fly, elapsedMin],
  );

  const nextStage = useCallback(() => {
    if (simStage === 0) {
      startSimulation();
      return;
    }
    if (simStage === 1) {
      setElapsedMin(ESCALATION_MINUTE);
      setSimStage(2);
      setSelectedPinId(null);
    } else if (simStage === 2) {
      setElapsedMin(INTERVENTION_MINUTE);
      setSimStage(3);
      setAutoPlay(true);
      setSelectedPinId(null);
      setPreviewOption(scenario.rebalanceOptions[0] ?? null);
    }
  }, [simStage, startSimulation, scenario]);

  const resetSimulation = useCallback(() => {
    setAutoPlay(false);
    setSimStage(0);
    setElapsedMin(0);
    setSelectedPinId(null);
    setApprovedOption(null);
    setApprovedAt(null);
    setApprovedAtMinute(null);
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
      setApprovedAtMinute(Math.max(INTERVENTION_MINUTE, elapsedMin));
      setElapsedMin(MAX_TIMELINE_MINUTE);
      setApprovedAt(
        new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      );
      setSimStage(4);
      fly({ kind: "belgium" });
    },
    [fly, elapsedMin],
  );

  const visiblePins = useMemo(
    () => visibleScenarioPinsAtMinute(scenario, simStage, elapsedMin),
    [scenario, simStage, elapsedMin],
  );

  const value = useMemo<SimulationContextValue>(
    () => ({
      scenarioId,
      scenario,
      selectScenario,
      simStage,
      elapsedMin,
      playbackSpeed,
      setPlaybackSpeed,
      scrubToMinute,
      jumpToStage,
      autoPlay,
      setAutoPlay,
      selectedPinId,
      setSelectedPinId,
      previewOption,
      setPreviewOption,
      approvedOption,
      approvedAt,
      approvedAtMinute,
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
      elapsedMin,
      playbackSpeed,
      scrubToMinute,
      jumpToStage,
      autoPlay,
      selectedPinId,
      previewOption,
      approvedOption,
      approvedAt,
      approvedAtMinute,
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
