"use client";

import "./map.css";

import { useQuery } from "@tanstack/react-query";
import { Crosshair, Pause, Play, RotateCcw, SkipForward } from "lucide-react";
import dynamic from "next/dynamic";
import { type CSSProperties, useCallback, useState } from "react";
import { MapProvider } from "react-map-gl/maplibre";
import { ChatWidget } from "@/components/chat/chat-widget";
import { Button } from "@/components/ui/button";
import { useSidebar } from "@/components/ui/sidebar";
import { eventQueries } from "@/lib/queries/events";
import { outageQueries } from "@/lib/queries/outages";
import { weatherQueries } from "@/lib/queries/weather";
import {
  AssetInspectorCard,
  type BelgiumGridData,
  type CameraTarget,
  type InspectedAsset,
} from "./belgium-grid-layers";
import { InterventionDrawer } from "./intervention-drawer";
import { MapLegend } from "./map-legend";
import { ScenarioPicker } from "./scenario-picker";
import { useSimulation } from "./simulation-context";
import { SimulationTimeline } from "./simulation-timeline";
import { shownWeather, weatherHazards } from "./weather-layers";

function MapLoading() {
  return (
    <div className="absolute inset-0 grid animate-in place-items-center pl-(--map-cover) text-sm text-muted-foreground delay-300 duration-200 fill-mode-backwards fade-in">
      Loading the map…
    </div>
  );
}

/** The three views of the map: the camera moves to the area. */
const VIEWS: { kind: CameraTarget["kind"]; label: string; title: string }[] = [
  { kind: "belgium", label: "Belgium", title: "Show Belgium (Elia)" },
  {
    kind: "elia_group",
    label: "Elia Group",
    title: "Show Belgium and the 50Hertz area in Germany",
  },
  { kind: "central_europe", label: "Europe", title: "Show the grid of Central Europe" },
];

const MapView = dynamic(() => import("./map-view"), { ssr: false, loading: MapLoading });

/** The live map with its controls: the scenario bar, the legend with the layers, the item panel. */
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

  const gridQuery = useQuery<BelgiumGridData>({
    queryKey: ["belgium-elia-grid"],
    queryFn: async () => {
      const res = await fetch("/api/grid/belgium");
      if (!res.ok) throw new Error(`Grid API ${res.status}`);
      return (await res.json()) as BelgiumGridData;
    },
    staleTime: 300_000,
  });

  // The active events with a point (europe-grid-layers.tsx).
  const eventsQuery = useQuery(eventQueries.map());
  const mapEvents = eventsQuery.data?.items ?? [];

  // The ENTSO-E outages of the time now (outage-layers.tsx): rings on plants, dashed lines.
  const outagesQuery = useQuery(outageQueries.map());

  // The extreme-weather forecast (weather-layers.tsx): the items at Prepare or higher are drawn.
  const weatherQuery = useQuery(weatherQueries.map());
  const weatherItems = weatherQuery.data?.items ?? [];

  const [inspectedAsset, setInspectedAsset] = useState<InspectedAsset | null>(null);
  const [chatOpen, setChatOpen] = useState(false);

  // Next.js hides this page with React <Activity> when a person opens another page (`cacheComponents`,
  // guide "Preserving UI state"). react-map-gl then destroys its MapLibre map. On show it makes a new
  // map, but the effects of its sources, layers and markers run first, on the destroyed map, so the map
  // came back without its grid layers. So the map view is in the page only while the page is visible:
  // each show mounts a complete new map, with the view that the person left (map-memory.ts). The
  // panel of an asset closes, as it does when Next.js removes the page after 3 other pages. React
  // calls this ref on show and its cleanup on hide. They only set a state, so the extra calls of
  // Strict Mode do not mount the map two times.
  const [visible, setVisible] = useState(false);
  const trackVisibility = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    setVisible(true);
    return () => {
      setVisible(false);
      setInspectedAsset(null);
    };
  }, []);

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
            grid={gridQuery.data}
            toggles={toggles}
            scenario={scenario}
            simStage={simStage}
            simPins={visiblePins}
            selectedPinId={selectedPinId}
            onSelectPin={selectPinAndFocus}
            cameraTarget={cameraTarget}
            onInspectAsset={setInspectedAsset}
            selectedEventId={inspectedAsset?.eventId ?? null}
            events={mapEvents}
            weather={weatherItems}
            outages={outagesQuery.data}
          />
        ) : (
          <MapLoading />
        )}

        {/* Top left: the scenario of the map, and the three views */}
        <div
          style={{ left: `calc(${cover} + 0.75rem)` }}
          className="absolute top-3 z-10 flex max-w-[calc(100%-22rem)] flex-wrap items-center gap-1.5 rounded-lg border border-border-strong bg-card px-2 py-1.5 shadow-sm max-md:left-3 max-md:max-w-[calc(100%-1.5rem)]"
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
            onSelect={(runId) => selectScenario(runId, simStage > 0)}
          />

          {simStage === 0 ? (
            <Button
              size="sm"
              disabled={!scenario}
              onClick={() => startSimulation()}
              className="h-7 gap-1.5 px-2.5 text-xs"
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
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={() => setAutoPlay((p) => !p)}
                  className="h-7 gap-1"
                >
                  {autoPlay ? <Pause className="size-3" /> : <Play className="size-3" />}
                  {autoPlay ? "Pause" : "Play"}
                </Button>
              ) : null}
              {simStage < 3 ? (
                <Button size="xs" onClick={nextStage} className="h-7 gap-1">
                  <SkipForward className="size-3" />S{simStage + 1}/3
                </Button>
              ) : null}
              <Button
                size="xs"
                variant="outline"
                onClick={() => fly({ kind: "incident" })}
                className="h-7 gap-1"
              >
                <Crosshair className="size-3" />
                Target
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={resetSimulation}
                className="h-7 px-1.5"
                title="Reset"
              >
                <RotateCcw className="size-3.5" />
              </Button>
            </>
          )}

          <span className="h-4 w-px bg-border max-lg:hidden" />

          {/* The views: one joined control, text only */}
          <div
            role="group"
            aria-label="Map view"
            className="flex items-center overflow-hidden rounded-md border border-border-strong max-lg:hidden"
          >
            {VIEWS.map((view) => (
              <button
                key={view.kind}
                type="button"
                title={view.title}
                onClick={() => fly({ kind: view.kind })}
                className="h-7 cursor-pointer border-l border-border px-2.5 text-xs font-medium text-foreground-soft first:border-l-0 hover:bg-muted hover:text-foreground active:bg-secondary-hover"
              >
                {view.label}
              </button>
            ))}
          </div>
        </div>

        {/* Simulation: the result drawer at the right (the legend is hidden, the map shows the result) */}
        {simStage > 0 ? (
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
        ) : null}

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

        {/* Bottom left: the legend with the layers, and next to it the panel of a clicked item */}
        <div
          className={`pointer-events-none absolute left-[calc(var(--map-cover)+0.75rem)] z-20 flex max-w-[calc(100%-var(--map-cover)-1.5rem)] items-end gap-2 transition-[left] duration-200 ease-drawer max-md:left-3 max-md:max-w-[calc(100%-1.5rem)] ${
            showTimeline ? "bottom-32" : "bottom-3"
          }`}
        >
          {simStage === 0 ? (
            <MapLegend
              toggles={toggles}
              onToggle={(key) => setToggles((t) => ({ ...t, [key]: !t[key] }))}
              events={eventsQuery.isError ? "offline" : eventsQuery.data ? mapEvents.length : null}
              weather={
                weatherQuery.isError
                  ? "offline"
                  : weatherQuery.data
                    ? shownWeather(weatherItems).length
                    : null
              }
              weatherHazards={weatherHazards(weatherItems)}
              outages={{ data: outagesQuery.data, offline: outagesQuery.isError }}
            />
          ) : null}
          <AssetInspectorCard asset={inspectedAsset} onClose={() => setInspectedAsset(null)} />
        </div>
        <ChatWidget open={chatOpen} onOpenChange={setChatOpen} />
      </div>
    </MapProvider>
  );
}
