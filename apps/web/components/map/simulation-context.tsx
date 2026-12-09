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
  REBALANCE_OPTIONS,
  type RebalanceOption,
  type SimNewsPin,
  type SimStage,
  visibleSimPins,
} from "./attack-simulation";
import type { CameraTarget, LayerToggles } from "./belgium-grid-layers";

const DEFAULT_REBALANCE_OPTION: RebalanceOption | null = REBALANCE_OPTIONS[0] ?? null;

type SimulationContextValue = {
  simStage: SimStage;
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
  startSimulation: () => void;
  nextStage: () => void;
  resetSimulation: () => void;
  selectPinAndFocus: (pin: SimNewsPin) => void;
  approveOption: (opt: RebalanceOption) => void;
};

const SimulationContext = createContext<SimulationContextValue | null>(null);

export function SimulationProvider({ children }: { children: ReactNode }) {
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
  const [previewOption, setPreviewOption] = useState<RebalanceOption | null>(DEFAULT_REBALANCE_OPTION);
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
          setPreviewOption(DEFAULT_REBALANCE_OPTION);
        }
        return next;
      });
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [autoPlay, simStage]);

  const startSimulation = useCallback(() => {
    setApprovedOption(null);
    setApprovedAt(null);
    setPreviewOption(DEFAULT_REBALANCE_OPTION);
    setSelectedPinId(null);
    setSimStage(1);
    setAutoPlay(true);
    fly({ kind: "incident" });
  }, [fly]);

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
        setPreviewOption(DEFAULT_REBALANCE_OPTION);
      }
    }
  }, [simStage, startSimulation]);

  const resetSimulation = useCallback(() => {
    setAutoPlay(false);
    setSimStage(0);
    setSelectedPinId(null);
    setApprovedOption(null);
    setApprovedAt(null);
    setPreviewOption(DEFAULT_REBALANCE_OPTION);
    fly({ kind: "belgium" });
  }, [fly]);

  const selectPinAndFocus = useCallback(
    (pin: SimNewsPin) => {
      setSelectedPinId(pin.id);
      fly({ kind: "pin", lon: pin.lon, lat: pin.lat, zoom: 12.2 });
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

  const visiblePins = useMemo(() => visibleSimPins(simStage), [simStage]);

  const value = useMemo<SimulationContextValue>(
    () => ({
      simStage,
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
      simStage,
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
