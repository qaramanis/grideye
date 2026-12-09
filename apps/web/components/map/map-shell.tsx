"use client";

// The home page: the map fills the area below the top bar, with the chat in its bottom right corner
// (the layout of the demetra project). `data-chat` gives the sizes of the chat and moves the map
// controls above it (`map.css`).
//
// The map is a fixed layer under the sidebar, and it always has the full width of the window. When
// the sidebar opens or closes, it covers or shows the left strip of the map: the map does not resize
// and does not move. (Next to the sidebar, the map changed its size on each frame of the sidebar
// animation, and MapLibre moved its content to keep the centre.)
//
// The active events with a point get a pin (TASKS.md T7.8). A pin opens the event panel; a click on the
// map away from the pins, Escape or the close button closes it.
import "./map.css";

import { useQuery } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { type CSSProperties, useMemo, useRef, useState } from "react";
import { MapProvider } from "react-map-gl/maplibre";
import { ChatWidget } from "@/components/chat/chat-widget";
import { useSidebar } from "@/components/ui/sidebar";
import { eventQueries } from "@/lib/queries/events";
import { groupByPoint } from "./event-groups";
import { EventPanel } from "./event-panel";
import { MapLegend } from "./map-legend";

function MapLoading() {
  return (
    // In the part of the map that the sidebar does not cover (`--map-cover`). The text shows only
    // after 300 ms, so a fast load does not flash it.
    <div className="absolute inset-0 grid animate-in place-items-center pl-(--map-cover) text-sm text-muted-foreground delay-300 duration-200 fill-mode-backwards fade-in">
      The map loads.
    </div>
  );
}

// MapLibre needs the browser, so the map does not render on the server.
const MapView = dynamic(() => import("./map-view"), { ssr: false, loading: MapLoading });

/**
 * The width of the strip at the left of the map that the sidebar covers, as a CSS length: the open
 * sidebar or the icon-only sidebar. On phones the sidebar is a sheet over the page, so it covers
 * nothing while it is closed.
 */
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
  const groups = useMemo(() => groupByPoint(events.data?.items ?? []), [events.data]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  // After a refresh, a pin that is gone closes the panel.
  const selected = groups.find((group) => group.key === selectedKey) ?? null;
  const panelRef = useRef<HTMLElement>(null);
  return (
    <MapProvider>
      {/* From the bottom of the top bar (`h-12` in top-bar.tsx) to the bottom of the window. `z-0`
          keeps the map, its controls and the chat under the sidebar (`z-10`). */}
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
        />
        <MapLegend
          status={events.status}
          placed={events.data?.items.length ?? 0}
          unplaced={events.data?.unplacedEvents ?? 0}
          onRetry={() => void events.refetch()}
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
