"use client";

import "./map.css";

import { useQuery } from "@tanstack/react-query";
import { Crosshair, Globe, Pause, Play, RotateCcw, SkipForward } from "lucide-react";
import dynamic from "next/dynamic";
import { type CSSProperties, useCallback, useMemo, useRef, useState } from "react";
import { MapProvider } from "react-map-gl/maplibre";
import { ChatWidget } from "@/components/chat/chat-widget";
import { Button } from "@/components/ui/button";
import { useSidebar } from "@/components/ui/sidebar";
import { eventQueries } from "@/lib/queries/events";
import {
  AssetInspectorCard,
  type BelgiumGridData,
  type InspectedAsset,
} from "./belgium-grid-layers";
import { groupByPoint } from "./event-groups";
import { EventPanel } from "./event-panel";
import { InterventionDrawer } from "./intervention-drawer";
import { MapLegend } from "./map-legend";
import { ScenarioPicker } from "./scenario-picker";
import { useSimulation } from "./simulation-context";
import { SimulationTimeline } from "./simulation-timeline";

function MapLoading() {
  return (
    <div className="absolute inset-0 grid animate-in place-items-center pl-(--map-cover) text-sm text-muted-foreground delay-300 duration-200 fill-mode-backwards fade-in">
      Loading Belgium transmission grid map…
    </div>
  );
}

const MapView = dynamic(() => import("./map-view"), { ssr: false, loading: MapLoading });

/** The home page map shell: Belgium Elia infrastructure, the stored scenarios, and event pins. */
export function MapShell() {
  const { state: sidebarState, isMobile } = useSidebar();
  const cover = isMobile
    ? "0px"
    : sidebarState === "expanded"
      ? "var(--sidebar-width)"
      : "var(--sidebar-width-icon)";

  const {
    scenarios,
    scenariosStatus,
    scenarioId,
    scenario,
    scenarioStatus,
    scenarioError,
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
  } = useSimulation();

  const events = useQuery(eventQueries.map());
  const gridQuery = useQuery<BelgiumGridData>({
    queryKey: ["belgium-elia-grid"],
    queryFn: async () => {
      const res = await fetch("/api/grid/belgium");
      if (!res.ok) throw new Error(`Grid API ${res.status}`);
      return (await res.json()) as BelgiumGridData;
    },
    staleTime: 300_000,
  });

  const groups = useMemo(() => groupByPoint(events.data?.items ?? []), [events.data]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [inspectedAsset, setInspectedAsset] = useState<InspectedAsset | null>(null);
  const selected = groups.find((g) => g.key === selectedKey) ?? null;
  const panelRef = useRef<HTMLElement>(null);
  const [chatOpen, setChatOpen] = useState(false);

  // Next.js hides this page with React <Activity> when a person opens another page (`cacheComponents`,
  // guide "Preserving UI state"). react-map-gl then destroys its MapLibre map. On show it makes a new
  // map, but the effects of its sources, layers and markers run first, on the destroyed map, so the map
  // came back without its grid layers and pins. So the map view is in the page only while the page is
  // visible: each show mounts a complete new map, with the view that the person left (map-memory.ts).
  // The panels of a pin and of an asset close, as they do when Next.js removes the page after 3 other
  // pages. React calls this ref on show and its cleanup on hide. They only set a state, so the extra
  // calls of Strict Mode do not mount the map two times.
  const [visible, setVisible] = useState(false);
  const trackVisibility = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    setVisible(true);
    return () => {
      setVisible(false);
      setSelectedKey(null);
      setInspectedAsset(null);
    };
  }, []);

  const summary = gridQuery.data?.summary;
  const showTimeline = simStage > 0 && scenario !== null && scenario.storyKey !== null;

  return (
    <MapProvider>
      <div
        ref={trackVisibility}
        data-chat={chatOpen ? "open" : "closed"}
        style={{ "--map-cover": cover } as CSSProperties}
        className="fixed inset-x-0 top-12 bottom-0 z-0 overflow-hidden bg-muted"
      >
        {visible ? (
          <MapView
            cover={cover}
            groups={groups}
            selected={selected}
            onSelect={setSelectedKey}
            panelRef={panelRef}
            grid={gridQuery.data}
            toggles={toggles}
            scenario={scenario}
            simStage={simStage}
            simPins={visiblePins}
            selectedPinId={selectedPinId}
            onSelectPin={selectPinAndFocus}
            cameraTarget={cameraTarget}
            onInspectAsset={setInspectedAsset}
          />
        ) : (
          <MapLoading />
        )}

        {/* Floating Top-Left Cloudflare-Style Scenario & Layer Control Bar */}
        <div
          style={{ left: `calc(${cover} + 0.75rem)` }}
          className="absolute top-3 z-10 flex max-w-[calc(100%-22rem)] flex-wrap items-center gap-1.5 rounded-lg border border-border-strong bg-card px-2.5 py-1.5 shadow-sm max-md:left-3 max-md:max-w-[calc(100%-1.5rem)]"
        >
          {/* Scenario picker: the demo stories and the engine runs (TASKS.md T7.15) */}
          <ScenarioPicker
            scenarios={scenarios}
            status={scenariosStatus}
            value={scenarioId}
            current={
              scenario
                ? { id: scenario.id, title: scenario.title, typeLabel: scenario.typeLabel }
                : null
            }
            onSelect={(runId) => {
              setSelectedKey(null);
              selectScenario(runId, simStage > 0);
            }}
          />

          {simStage === 0 ? (
            <Button
              size="sm"
              disabled={!scenario}
              onClick={() => {
                setSelectedKey(null);
                startSimulation();
              }}
              className="h-7 gap-1.5 rounded-md bg-brand-orange px-2.5 text-xs font-semibold text-white hover:bg-warning"
            >
              <Play className="size-3.5" />
              Simulate
            </Button>
          ) : (
            <>
              <span
                className={`inline-flex items-center rounded-md px-2 py-1 font-mono text-[10.5px] font-bold tabular-nums ${
                  simStage === 3
                    ? "bg-critical text-critical-foreground"
                    : simStage === 2
                      ? "bg-warning text-warning-foreground"
                      : simStage === 4
                        ? "bg-balanced text-balanced-foreground"
                        : "bg-primary text-primary-foreground"
                }`}
              >
                {visiblePins.length} posts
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
                  S{simStage + 1}/3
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

          <span className="h-4 w-px bg-border max-xl:hidden" />

          {/* Color-Swatched Infrastructure Layer Toggles */}
          <div className="flex flex-wrap items-center gap-1 text-xs max-xl:hidden">
            {(
              [
                ["activeLines", "380/220kV", "bg-[#0051c3]"],
                ["dsoNetwork", "DSO+150kV", "bg-[#0d9488]"],
                ["windSolar", "Wind/PV", "bg-[#06b6d4]"],
                ["inactiveLines", "Inactive", "bg-muted-foreground"],
                ["plants", `Plants ${summary?.plants ?? ""}`, "bg-[#6d28d9]"],
                ["substations", "Nodes", "border border-foreground bg-card"],
              ] as const
            ).map(([key, label, swatch]) => (
              <button
                key={key}
                type="button"
                onClick={() => setToggles((t) => ({ ...t, [key]: !t[key] }))}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${toggles[key]
                  ? "border-primary-border bg-primary-subtle text-primary"
                  : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
              >
                <span className={`size-2 rounded-full ${swatch}`} />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Idle: the Map Legend (bottom left). Simulation: the Compact SCADA Indicator HUD (right). */}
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
            scenario={scenario}
            status={scenarioStatus}
            error={scenarioError}
            stage={simStage}
            pins={visiblePins}
            selectedPinId={selectedPinId}
            previewAction={previewAction}
            approvedAction={approvedAction}
            approvedAt={approvedAt}
            onJumpStage={jumpToStage}
            onSelectPin={selectPinAndFocus}
            onPreviewAction={setPreviewAction}
            onApproveAction={approveAction}
            onReset={resetSimulation}
          />
        )}

        {/* The timeline of a story (synthetic posts). A run without a story has no timeline to show. */}
        {showTimeline && scenario ? (
          <SimulationTimeline
            cover={cover}
            scenario={scenario}
            stage={simStage}
            elapsedStep={elapsedStep}
            visibleCount={visiblePins.length}
            autoPlay={autoPlay}
            playbackSpeed={playbackSpeed}
            approvedAtStep={approvedAtStep}
            onTogglePlay={() => setAutoPlay((p) => !p)}
            onToggleSpeed={() => setPlaybackSpeed(playbackSpeed === 1 ? 2 : 1)}
            onScrub={scrubToStep}
          />
        ) : null}

        <AssetInspectorCard
          asset={inspectedAsset}
          cover={cover}
          hasTimeline={showTimeline}
          onClose={() => setInspectedAsset(null)}
        />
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
