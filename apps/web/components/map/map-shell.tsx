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
  visibleSimPins,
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

  const startSimulation = () => {
    setSelectedKey(null);
    setApprovedOption(null);
    setApprovedAt(null);
    setPreviewOption(DEFAULT_REBALANCE_OPTION);
    setSelectedPinId(null);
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
      setSelectedPinId(null);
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

        {/* Floating Top-Left Compact Indicator Control Bar */}
        <div
          style={{ left: `calc(${cover} + 0.75rem)` }}
          className="absolute top-3 z-10 flex max-w-[calc(100%-24rem)] flex-wrap items-center gap-1.5 rounded-xl border border-border-strong bg-card px-2.5 py-1.5 shadow-md max-md:left-3 max-md:max-w-[calc(100%-1.5rem)]"
        >
          {simStage === 0 ? (
            <Button size="sm" onClick={startSimulation} className="h-7 gap-1.5 px-2.5 text-xs">
              <Play className="size-3.5" />
              Simulate Attack
            </Button>
          ) : (
            <>
              <span
                className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[10.5px] font-bold ${
                  simStage === 3
                    ? "bg-critical text-critical-foreground"
                    : simStage === 2
                      ? "bg-warning text-warning-foreground"
                      : simStage === 4
                        ? "bg-balanced text-balanced-foreground"
                        : "bg-primary text-primary-foreground"
                }`}
              >
                <span>{visibleSimPins(simStage).length} posts</span>
              </span>
              {simStage < 3 ? (
                <Button size="xs" variant="secondary" onClick={() => setAutoPlay((p) => !p)} className="h-7 gap-1">
                  {autoPlay ? <Pause className="size-3" /> : <Play className="size-3" />}
                  {autoPlay ? "Pause" : "Play"}
                </Button>
              ) : null}
              {simStage < 3 ? (
                <Button size="xs" onClick={nextStage} className="h-7 gap-1">
                  <SkipForward className="size-3" />
                  Stage {simStage + 1}/3
                </Button>
              ) : null}
              <Button size="xs" variant="outline" onClick={() => fly({ kind: "incident" })} className="h-7 gap-1">
                <Crosshair className="size-3" />
                Target
              </Button>
              <Button size="xs" variant="ghost" onClick={resetSimulation} className="h-7 px-1.5" title="Reset">
                <RotateCcw className="size-3.5" />
              </Button>
            </>
          )}

          <span className="h-4 w-px bg-border max-sm:hidden" />

          {/* Region View Switcher */}
          <div className="flex items-center gap-1">
            <Button
              size="xs"
              variant="outline"
              onClick={() => fly({ kind: "belgium" })}
              className="h-7 gap-1 text-[11px]"
            >
              <Globe className="size-3" />
              BE
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => fly({ kind: "elia_group" })}
              className="h-7 text-[11px]"
            >
              BE+DE
            </Button>
          </div>

          <span className="h-4 w-px bg-border max-lg:hidden" />

          {/* Color-Swatched Infrastructure Layer Toggles */}
          <div className="flex flex-wrap items-center gap-1 text-xs max-lg:hidden">
            {(
              [
                ["activeLines", `Active ${summary?.active_lines ?? ""}`, "bg-primary"],
                ["inactiveLines", `Inactive ${summary?.inactive_lines ?? ""}`, "bg-muted-foreground"],
                ["plants", `Plants ${summary?.plants ?? ""}`, "bg-foreground"],
                ["substations", "Nodes", "border border-foreground bg-card"],
              ] as const
            ).map(([key, label, swatch]) => (
              <button
                key={key}
                type="button"
                onClick={() => setToggles((t) => ({ ...t, [key]: !t[key] }))}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[10.5px] font-medium transition-colors ${
                  toggles[key]
                    ? "border-primary-border bg-primary-subtle text-primary"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                <span className={`size-2 rounded-full ${swatch}`} />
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
