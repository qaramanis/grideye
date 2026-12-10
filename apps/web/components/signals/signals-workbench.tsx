"use client";

import {
  ArrowUpRight,
  MapPin,
  MessageSquare,
  Newspaper,
  Pause,
  Play,
  RotateCcw,
  Search,
  Siren,
  SkipForward,
  Zap,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { type SimNewsPin, type SimSourceType } from "@/components/map/attack-simulation";
import { useSimulation } from "@/components/map/simulation-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type SourceFilter = "all" | SimSourceType;

function SourceIcon({ type }: { type: SimSourceType }) {
  if (type === "social") return <MessageSquare className="size-3.5 shrink-0" />;
  if (type === "local_news") return <Newspaper className="size-3.5 shrink-0" />;
  return <Siren className="size-3.5 shrink-0" />;
}

export function SignalsWorkbench() {
  const router = useRouter();
  const {
    scenarios,
    scenariosStatus,
    scenarioId,
    scenario,
    scenarioStatus,
    selectScenario,
    simStage,
    autoPlay,
    setAutoPlay,
    visiblePins,
    selectedPinId,
    setSelectedPinId,
    startSimulation,
    nextStage,
    resetSimulation,
    selectPinAndFocus,
  } = useSimulation();

  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [query, setQuery] = useState("");

  // The posts are synthetic: only a demo story has them (TASKS.md T7.15).
  const stories = useMemo(
    () => scenarios.filter((item) => item.story !== null && item.runId !== null),
    [scenarios],
  );
  const activePins = useMemo(
    () => (simStage > 0 ? visiblePins : (scenario?.pins ?? [])),
    [simStage, visiblePins, scenario],
  );
  const reversedPins = useMemo(() => [...activePins].reverse(), [activePins]);

  const counts = useMemo(() => {
    const c = { social: 0, local_news: 0, police_alert: 0 };
    for (const p of activePins) c[p.sourceType] += 1;
    return c;
  }, [activePins]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return reversedPins.filter((p) => {
      if (sourceFilter !== "all" && p.sourceType !== sourceFilter) return false;
      if (!q) return true;
      return (
        p.shortTag.toLowerCase().includes(q) ||
        p.context.toLowerCase().includes(q) ||
        p.sourceLabel.toLowerCase().includes(q) ||
        p.neighborhood.toLowerCase().includes(q)
      );
    });
  }, [reversedPins, sourceFilter, query]);

  const inspectedPin: SimNewsPin | null = useMemo(
    () => activePins.find((p) => p.id === selectedPinId) ?? filtered[0] ?? reversedPins[0] ?? null,
    [activePins, filtered, reversedPins, selectedPinId],
  );

  const tel = scenario?.telemetry[simStage] ?? null;
  const stageBadgeTone =
    simStage === 3
      ? "bg-critical text-critical-foreground"
      : simStage === 2
        ? "bg-warning text-warning-foreground"
        : simStage === 4
          ? "bg-balanced text-balanced-foreground"
          : "bg-primary text-primary-foreground";

  const handleLocateOnMap = (pin: SimNewsPin) => {
    if (simStage === 0) startSimulation();
    selectPinAndFocus(pin);
    router.push("/monitoring/live-grid-map");
  };

  return (
    <div className="space-y-4">
      {/* Cloudflare Scenario Selector Strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        {scenariosStatus === "pending" ? (
          <p className="text-xs text-muted-foreground">Loading the demo stories…</p>
        ) : scenariosStatus === "error" ? (
          <p className="text-xs text-critical">The demo stories did not load. Reload the page.</p>
        ) : stories.length === 0 ? (
          <p className="text-xs text-muted-foreground">There is no demo story in the database.</p>
        ) : null}
        {stories.map((item) => {
          const runId = item.runId ?? "";
          const active = runId === scenarioId;
          return (
            <button
              key={runId}
              type="button"
              onClick={() => selectScenario(runId, simStage > 0)}
              className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                active
                  ? "border-primary-border bg-primary-subtle text-primary"
                  : "border-border bg-card text-foreground-soft hover:bg-muted hover:text-foreground"
              }`}
            >
              <span className="mr-1.5 font-mono text-[10px] uppercase text-muted-foreground">
                {item.story?.category}
              </span>
              {item.story?.shortTitle}
            </button>
          );
        })}
      </div>

      {/* Top Indicator Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className={`rounded-md px-2 py-1 font-mono text-xs font-bold ${stageBadgeTone}`}>
            {simStage === 0 ? "IDLE · PREVIEW" : (tel?.code ?? "LOADING")}
          </span>
          <h1 className="text-base font-bold tracking-tight text-foreground">
            {scenario?.title ??
              (scenarioStatus === "error" ? "The scenario did not load" : "Loading the scenario…")}
          </h1>
          <span className="rounded border border-border bg-muted px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-model">
            SYNTHETIC · {activePins.length} posts
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {simStage === 0 ? (
            <Button
              size="sm"
              onClick={() => startSimulation()}
              disabled={!scenario}
              className="gap-1.5 bg-brand-orange text-white hover:bg-warning"
            >
              <Play className="size-3.5" />
              Simulate
            </Button>
          ) : (
            <>
              {simStage < 3 ? (
                <Button size="sm" variant="secondary" onClick={() => setAutoPlay((p) => !p)} className="gap-1">
                  {autoPlay ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                  {autoPlay ? "Pause" : "Play"}
                </Button>
              ) : null}
              {simStage < 3 ? (
                <Button size="sm" onClick={nextStage} className="gap-1">
                  <SkipForward className="size-3.5" />
                  Stage {simStage + 1}/3
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={resetSimulation} className="gap-1">
                <RotateCcw className="size-3.5" />
                Reset
              </Button>
            </>
          )}
          <Button size="sm" variant="outline" onClick={() => router.push("/operations/grid-balancer")} className="gap-1">
            Grid Balancer
            <ArrowUpRight className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Visual Source Volume Indicator Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {(
          [
            ["all", "All Signals", activePins.length, "bg-foreground"],
            ["social", "Social / OSINT", counts.social, "bg-primary"],
            ["local_news", "Press Wire", counts.local_news, "bg-warning"],
            ["police_alert", "Authority / Police", counts.police_alert, "bg-warning"],
          ] as const
        ).map(([key, label, count, dot]) => {
          const active = sourceFilter === key;
          const pct = activePins.length > 0 ? Math.round((count / activePins.length) * 100) : 0;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setSourceFilter(key)}
              className={`cursor-pointer rounded-lg border p-3 text-left transition-colors ${
                active
                  ? "border-primary-border bg-primary-subtle ring-1 ring-primary"
                  : "border-border bg-card hover:border-border-strong"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
                  <span className={`size-2 rounded-full ${dot}`} />
                  {label}
                </span>
                <span className="font-mono text-sm font-bold tabular-nums text-foreground">{count}</span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div className={`h-full rounded-full ${dot}`} style={{ width: `${pct}%` }} />
              </div>
            </button>
          );
        })}
      </div>

      {/* Master-Detail: Scrollable Post Stream + Focused Context Inspector */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xs lg:col-span-7">
          <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
            <Search className="size-4 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter neighborhood, source, or keyword…"
              className="h-7 border-0 bg-transparent px-0 text-xs shadow-none focus-visible:ring-0"
            />
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
              {filtered.length}/{activePins.length}
            </span>
          </div>

          <div className="max-h-[540px] divide-y divide-border overflow-y-auto">
            {filtered.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                {activePins.length === 0
                  ? "This scenario has no posts. Only a demo story has synthetic posts."
                  : "No post matches the filter."}
              </p>
            ) : null}
            {filtered.map((pin) => {
              const isSelected = inspectedPin?.id === pin.id;
              const sevDot =
                pin.stageAdded === 3
                  ? "bg-critical"
                  : pin.stageAdded === 2
                    ? "bg-warning"
                    : "bg-primary";

              return (
                <button
                  key={pin.id}
                  type="button"
                  onClick={() => setSelectedPinId(pin.id)}
                  className={`flex w-full cursor-pointer items-start gap-2.5 px-3 py-2 text-left transition-colors ${
                    isSelected ? "bg-primary-subtle" : "hover:bg-muted"
                  }`}
                >
                  <span className={`mt-1.5 size-2 shrink-0 rounded-full ${sevDot}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-muted-foreground">
                        <SourceIcon type={pin.sourceType} />
                      </span>
                      <span className="font-mono text-[10.5px] font-bold text-foreground-soft">
                        #{pin.index} {pin.sourceLabel}
                      </span>
                      <span className="truncate text-xs font-semibold text-foreground">
                        · {pin.shortTag}
                      </span>
                      <span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">
                        {pin.timestampOffset}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-1 text-[11.5px] text-muted-foreground">
                      {pin.context}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5">
          {inspectedPin ? (
            <div className="sticky top-16 space-y-3 rounded-lg border border-border bg-card p-4 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded px-2 py-0.5 font-mono text-xs font-bold ${
                      inspectedPin.stageAdded === 3
                        ? "bg-critical text-critical-foreground"
                        : inspectedPin.stageAdded === 2
                          ? "bg-warning text-warning-foreground"
                          : "bg-primary text-primary-foreground"
                    }`}
                  >
                    #{inspectedPin.index} · S{inspectedPin.stageAdded}
                  </span>
                  <span className="text-sm font-bold text-foreground">
                    {inspectedPin.sourceLabel}
                  </span>
                </div>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                    inspectedPin.evidenceStatus === "confirmed"
                      ? "bg-critical-subtle text-critical"
                      : inspectedPin.evidenceStatus === "corroborated"
                        ? "bg-warning-subtle text-warning"
                        : "bg-primary-subtle text-primary"
                  }`}
                >
                  {inspectedPin.evidenceStatus}
                </span>
              </div>

              <div className="rounded-lg border border-border bg-background p-3">
                <div className="font-mono text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Message Context
                </div>
                <p className="mt-1.5 text-sm leading-5 text-foreground">
                  &ldquo;{inspectedPin.context}&rdquo;
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center font-mono tabular-nums">
                <div className="rounded-lg border border-border bg-background p-2">
                  <div className="text-[9.5px] uppercase text-muted-foreground">Area</div>
                  <div className="truncate text-xs font-bold text-foreground">
                    {inspectedPin.neighborhood}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-background p-2">
                  <div className="text-[9.5px] uppercase text-muted-foreground">Distance</div>
                  <div className="text-xs font-bold text-foreground">
                    {inspectedPin.distanceKm} km
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-background p-2">
                  <div className="text-[9.5px] uppercase text-muted-foreground">Time</div>
                  <div className="text-xs font-bold text-foreground">
                    {inspectedPin.timestampOffset}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2 font-mono text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="size-3.5" />
                  {inspectedPin.lat.toFixed(4)}°N, {inspectedPin.lon.toFixed(4)}°E
                </span>
                <span>{scenario?.target.shortName}</span>
              </div>

              <div className="flex gap-2">
                <Button
                  size="sm"
                  className="flex-1 gap-1.5"
                  onClick={() => handleLocateOnMap(inspectedPin)}
                >
                  <MapPin className="size-3.5" />
                  Locate Pin on Map
                </Button>
                {simStage === 3 ? (
                  <Button
                    size="sm"
                    className="gap-1.5 bg-balanced text-balanced-foreground hover:bg-balanced"
                    onClick={() => router.push("/operations/grid-balancer")}
                  >
                    <Zap className="size-3.5" />
                    Balance Grid
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
