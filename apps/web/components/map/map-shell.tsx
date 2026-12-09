"use client";

import "./map.css";

import { useQuery } from "@tanstack/react-query";
import { Crosshair, Globe, Pause, Play, RotateCcw, SkipForward } from "lucide-react";
import dynamic from "next/dynamic";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { MapProvider } from "react-map-gl/maplibre";
import { ChatWidget } from "@/components/chat/chat-widget";
import { Button } from "@/components/ui/button";
import { useSidebar } from "@/components/ui/sidebar";
import { eventQueries } from "@/lib/queries/events";
import {
  REBALANCE_OPTIONS,
  type RebalanceOption,
  type SimNewsPin,
  type SimStage,
} from "./attack-simulation";
import type { BelgiumGridData, CameraTarget, LayerToggles } from "./belgium-grid-layers";
import { groupByPoint } from "./event-groups";
import { EventPanel } from "./event-panel";
import { InterventionDrawer } from "./intervention-drawer";
import { MapLegend } from "./map-legend";

function MapLoading() {
  return (
    <div className="absolute inset-0 grid animate-in place-items-center pl-(--map-cover) text-sm text-muted-foreground delay-300 duration-200 fill-mode-backwards fade-in">
      Loading Belgium transmission grid map…
    </div>
  );
}

const MapView = dynamic(() => import("./map-view"), { ssr: false, loading: MapLoading });
const DEFAULT_REBALANCE_OPTION: RebalanceOption | null = REBALANCE_OPTIONS[0] ?? null;

function useSidebarCover(): string {
  const { state, isMobile } = useSidebar();
  if (isMobile) return "0px";
  return state === "expanded" ? "var(--sidebar-width)" : "var(--sidebar-width-icon)";
}

export function MapShell() {
  const [chatOpen, setChatOpen] = useState(false);
  const cover = useSidebarCover();
  const { state: sidebarState } = useSidebar();
  const events = useQuery(eventQueries.map());
  const gridQuery = useQuery<BelgiumGridData>({
    queryKey: ["belgium-grid-infrastructure"],
    queryFn: async () => {
      const res = await fetch("/api/grid/belgium");
      if (!res.ok) throw new Error("Failed to load Belgium grid infrastructure");
      return (await res.json()) as BelgiumGridData;
    },
    staleTime: Infinity,
  });

  const groups = useMemo(() => groupByPoint(events.data?.items ?? []), [events.data]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = groups.find((group) => group.key === selectedKey) ?? null;
  const panelRef = useRef<HTMLElement>(null);

  // Layer visibility toggles (active lines, inactive/UC lines, plants, substations)
  const [toggles, setToggles] = useState<LayerToggles>({
    activeLines: true,
    inactiveLines: true,
    plants: true,
    substations: true,
  });

  // Social-media power-plant attack simulation state (Drogenbos TGV)
  const [simStage, setSimStage] = useState<SimStage>(0);
  const [autoPlay, setAutoPlay] = useState(false);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [previewOption, setPreviewOption] = useState<RebalanceOption | null>(DEFAULT_REBALANCE_OPTION);
  const [approvedOption, setApprovedOption] = useState<RebalanceOption | null>(null);
  const [approvedAt, setApprovedAt] = useState<string | null>(null);
  const [cameraTarget, setCameraTarget] = useState<CameraTarget | null>(null);

  const fly = (target: Omit<CameraTarget, "seq">) =>
    setCameraTarget((prev) => ({ ...target, seq: (prev?.seq ?? 0) + 1 }));

  // Auto-advance Stage 1 -> Stage 2 -> Stage 3 (~4.5 s per stage) when autoPlay is active
  useEffect(() => {
    if (!autoPlay || simStage === 0 || simStage >= 3) return;
    const timer = window.setTimeout(() => {
      setSimStage((prev) => {
        const next = (prev < 3 ? prev + 1 : prev) as SimStage;
        if (next === 3) {
          setAutoPlay(false);
          setPreviewOption(DEFAULT_REBALANCE_OPTION);
        }
        return next;
      });
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [autoPlay, simStage]);

  const startSimulation = () => {
    setSelectedKey(null);
    setApprovedOption(null);
    setApprovedAt(null);
    setPreviewOption(DEFAULT_REBALANCE_OPTION);
    setSelectedPinId("sim-social-1");
    setSimStage(1);
    setAutoPlay(true);
    fly({ kind: "incident" });
  };

  const nextStage = () => {
    if (simStage === 0) {
      startSimulation();
      return;
    }
    if (simStage < 3) {
      const next = (simStage + 1) as SimStage;
      setSimStage(next);
      if (next === 3) {
        setAutoPlay(false);
        setPreviewOption(DEFAULT_REBALANCE_OPTION);
      }
    }
  };

  const resetSimulation = () => {
    setAutoPlay(false);
    setSimStage(0);
    setSelectedPinId(null);
    setApprovedOption(null);
    setApprovedAt(null);
    setPreviewOption(DEFAULT_REBALANCE_OPTION);
    fly({ kind: "belgium" });
  };

  const handleSelectPin = (pin: SimNewsPin) => {
    setSelectedPinId(pin.id);
    fly({ kind: "pin", lon: pin.lon, lat: pin.lat, zoom: 11.8 });
  };

  const handleApproveOption = (opt: RebalanceOption) => {
    setAutoPlay(false);
    setPreviewOption(opt);
    setApprovedOption(opt);
    setApprovedAt(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
    setSimStage(4);
    fly({ kind: "belgium" });
  };

  const summary = gridQuery.data?.summary;

  return (
    <MapProvider>
      <div
        data-chat={chatOpen ? "open" : "closed"}
        style={{ "--map-cover": cover } as CSSProperties}
        className="fixed inset-x-0 top-12 bottom-0 z-0 overflow-hidden bg-muted"
      >
        <MapView
          cover={cover}
          groups={groups}
          selected={selected}
          onSelect={setSelectedKey}
          panelRef={panelRef}
          grid={gridQuery.data}
          toggles={toggles}
          simStage={simStage}
          previewOption={simStage >= 3 ? (approvedOption ?? previewOption) : null}
          selectedPinId={selectedPinId}
          onSelectPin={handleSelectPin}
          cameraTarget={cameraTarget}
        />

        {/* Floating Top-Left Simulation & Elia Infrastructure Control Bar */}
        <div
          style={{ left: `calc(${cover} + 0.75rem)` }}
          className="absolute top-3 z-10 flex max-w-[calc(100%-25rem)] flex-wrap items-center gap-2 rounded-xl border border-border-strong bg-card px-3 py-2 shadow-md max-md:left-3 max-md:max-w-[calc(100%-1.5rem)]"
        >
          {simStage === 0 ? (
            <Button size="sm" onClick={startSimulation} className="gap-1.5">
              <Play className="size-3.5" />
              Start Attack Simulation (Drogenbos TGV)
            </Button>
          ) : (
            <>
              {simStage < 3 ? (
                <Button size="sm" variant="secondary" onClick={() => setAutoPlay((p) => !p)} className="gap-1">
                  {autoPlay ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                  {autoPlay ? "Pause" : "Resume"}
                </Button>
              ) : null}
              {simStage < 3 ? (
                <Button size="sm" onClick={nextStage} className="gap-1">
                  <SkipForward className="size-3.5" />
                  Escalate Stage ({simStage + 1}/3)
                </Button>
              ) : null}
              <Button size="sm" variant="outline" onClick={() => fly({ kind: "incident" })} className="gap-1">
                <Crosshair className="size-3.5" />
                Zoom Incident
              </Button>
              <Button size="sm" variant="ghost" onClick={resetSimulation} className="gap-1">
                <RotateCcw className="size-3.5" />
                Reset
              </Button>
            </>
          )}

          <span className="h-5 w-px bg-border max-sm:hidden" />

          {/* Region View Switcher */}
          <div className="flex items-center gap-1">
            <Button
              size="xs"
              variant="outline"
              onClick={() => fly({ kind: "belgium" })}
              className="gap-1 text-xs"
            >
              <Globe className="size-3" />
              Belgium
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => fly({ kind: "elia_group" })}
              className="text-xs"
            >
              BE + 50Hertz
            </Button>
          </div>

          <span className="h-5 w-px bg-border max-lg:hidden" />

          {/* Infrastructure Layer Toggles */}
          <div className="flex flex-wrap items-center gap-1 text-xs max-lg:hidden">
            {(
              [
                ["activeLines", `Active (${summary?.active_lines ?? "…"})`],
                ["inactiveLines", `Inactive (${summary?.inactive_lines ?? "…"})`],
                ["plants", `Plants (${summary?.plants ?? "…"})`],
                ["substations", "Substations"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setToggles((t) => ({ ...t, [key]: !t[key] }))}
                className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  toggles[key]
                    ? "border-primary-border bg-primary-subtle text-primary"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Right slot: either the Map Legend (idle) OR the Simulation & Human Intervention Drawer */}
        {simStage === 0 ? (
          <MapLegend
            status={events.status}
            placed={events.data?.items.length ?? 0}
            unplaced={events.data?.unplacedEvents ?? 0}
            onRetry={() => void events.refetch()}
            gridSummary={summary}
          />
        ) : (
          <InterventionDrawer
            stage={simStage}
            selectedPinId={selectedPinId}
            previewOption={previewOption}
            approvedOption={approvedOption}
            approvedAt={approvedAt}
            onSelectPin={handleSelectPin}
            onPreviewOption={(opt) => {
              setPreviewOption(opt);
              fly({ kind: "belgium" });
            }}
            onApproveOption={handleApproveOption}
            onReset={resetSimulation}
          />
        )}

        <EventPanel
          ref={panelRef}
          group={selected}
          onClose={() => setSelectedKey(null)}
          sidebarState={sidebarState}
        />
        <ChatWidget open={chatOpen} onOpenChange={setChatOpen} />
      </div>
    </MapProvider>
  );
}
