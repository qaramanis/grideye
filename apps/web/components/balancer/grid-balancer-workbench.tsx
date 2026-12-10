"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  Play,
  RotateCcw,
  SkipForward,
  Zap,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  type RebalanceOption,
  SIMULATION_SCENARIOS,
} from "@/components/map/attack-simulation";
import type { BelgiumGridData } from "@/components/map/belgium-grid-layers";
import { useSimulation } from "@/components/map/simulation-context";
import { Button } from "@/components/ui/button";

function ThermalBar({
  pct,
  tone,
}: {
  pct: number;
  tone: "primary" | "warning" | "critical" | "balanced" | "muted";
}) {
  const widthPct = Math.min(100, Math.round((pct / 120) * 100));
  const fill =
    tone === "critical"
      ? "bg-critical"
      : tone === "warning"
        ? "bg-warning"
        : tone === "balanced"
          ? "bg-balanced"
          : tone === "muted"
            ? "bg-muted-foreground"
            : "bg-primary";

  return (
    <div className="relative h-2 w-full overflow-hidden rounded-full bg-muted">
      <div
        className={`h-full rounded-full transition-all duration-500 ${fill}`}
        style={{ width: `${widthPct}%` }}
      />
      <span
        title="100% Thermal Limit"
        className="absolute top-0 bottom-0 w-0.5 bg-foreground"
        style={{ left: "83.3%" }}
      />
    </div>
  );
}

type LineFilter = "all" | "active" | "inactive" | "hvdc" | "impacted";

export function GridBalancerWorkbench() {
  const router = useRouter();
  const {
    scenarioId,
    scenario,
    selectScenario,
    simStage,
    previewOption,
    setPreviewOption,
    approvedOption,
    approvedAt,
    startSimulation,
    nextStage,
    resetSimulation,
    approveOption,
    fly,
  } = useSimulation();

  const [lineFilter, setLineFilter] = useState<LineFilter>("all");

  const gridQuery = useQuery<BelgiumGridData>({
    queryKey: ["belgium-elia-grid"],
    queryFn: async () => {
      const res = await fetch("/api/grid/belgium");
      if (!res.ok) throw new Error(`Grid API ${res.status}`);
      return (await res.json()) as BelgiumGridData;
    },
    staleTime: 300_000,
  });

  const activeOption = approvedOption ?? previewOption ?? scenario.rebalanceOptions[0];
  const tel = scenario.telemetry[simStage];
  const livePeakPct =
    simStage === 4 && approvedOption ? approvedOption.maxLoadingAfterPct : tel.peakLoadPct;

  const tone: "primary" | "warning" | "critical" | "balanced" =
    simStage === 3 ? "critical" : simStage === 2 ? "warning" : simStage === 4 ? "balanced" : "primary";

  const lineRows = useMemo(() => {
    const features = gridQuery.data?.lines.features ?? [];
    const target = scenario.target;
    const tripped = new Set(target.trippedLineIds);
    const stressed = new Set(target.stressedLineIds);
    const overloaded = new Set(target.overloadedLineIds);
    const rerouted = new Set(
      (simStage === 3 || simStage === 4) && activeOption ? activeOption.rerouteLineIds : [],
    );
    const isolated = new Set(
      simStage === 4 && approvedOption ? approvedOption.isolatedLineIds : [],
    );

    const rows = features.map((f) => {
      const p = f.properties ?? {};
      const id = Number(p.id);
      const name = String(p.name ?? `Line ${id}`);
      const kv = Number(p.kv ?? 380);
      const km = Number(p.km ?? 0);
      const kind = String(p.kind ?? "ac_380");
      const baseStatus = String(p.base_status ?? "active");
      const isBaseInactive = baseStatus !== "active";

      let status = isBaseInactive
        ? baseStatus === "maintenance"
          ? "MAINT"
          : "UNDER CONST."
        : kind === "hvdc"
          ? "HVDC ACTIVE"
          : "ACTIVE";
      let loadPct = isBaseInactive ? 0 : kv >= 380 ? 58 + (id % 14) : 44 + (id % 16);
      let rowTone: "primary" | "warning" | "critical" | "balanced" | "muted" = isBaseInactive
        ? "muted"
        : "primary";
      let impacted = false;

      if (simStage === 2 && stressed.has(id)) {
        status = "STRESSED";
        loadPct = scenario.telemetry[2].peakLoadPct;
        rowTone = "warning";
        impacted = true;
      } else if (simStage === 3) {
        if (tripped.has(id)) {
          status = "TRIPPED";
          loadPct = 0;
          rowTone = "critical";
          impacted = true;
        } else if (rerouted.has(id)) {
          status = `REROUTE ${activeOption?.code ?? ""}`;
          loadPct = activeOption?.maxLoadingAfterPct ?? 79;
          rowTone = "balanced";
          impacted = true;
        } else if (overloaded.has(id)) {
          status = "OVERLOAD";
          loadPct = target.overloadBadgePct;
          rowTone = "critical";
          impacted = true;
        }
      } else if (simStage === 4) {
        if (isolated.has(id)) {
          status = "ISOLATED";
          loadPct = 0;
          rowTone = "muted";
          impacted = true;
        } else if (rerouted.has(id)) {
          status = "BALANCED";
          loadPct = approvedOption?.maxLoadingAfterPct ?? 79;
          rowTone = "balanced";
          impacted = true;
        }
      }

      return { id, name, kv, km, kind, isBaseInactive, status, loadPct, rowTone, impacted };
    });

    return rows.sort((a, b) => Number(b.impacted) - Number(a.impacted) || b.loadPct - a.loadPct);
  }, [gridQuery.data, scenario, simStage, activeOption, approvedOption]);

  const filteredLines = useMemo(() => {
    return lineRows.filter((r) => {
      if (lineFilter === "active") return !r.isBaseInactive && r.status !== "TRIPPED" && r.status !== "ISOLATED";
      if (lineFilter === "inactive") return r.isBaseInactive || r.status === "TRIPPED" || r.status === "ISOLATED";
      if (lineFilter === "hvdc") return r.kind === "hvdc";
      if (lineFilter === "impacted") return r.impacted;
      return true;
    });
  }, [lineRows, lineFilter]);

  const handlePreviewOnMap = (opt: RebalanceOption) => {
    setPreviewOption(opt);
    fly({ kind: "belgium" });
    router.push("/");
  };

  const summary = gridQuery.data?.summary;

  return (
    <div className="space-y-4">
      {/* Cloudflare Scenario Selector Strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        {SIMULATION_SCENARIOS.map((sc) => {
          const active = sc.id === scenarioId;
          return (
            <button
              key={sc.id}
              type="button"
              onClick={() => selectScenario(sc.id, simStage > 0)}
              className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                active
                  ? "border-primary-border bg-primary-subtle text-primary"
                  : "border-border bg-card text-foreground-soft hover:bg-muted hover:text-foreground"
              }`}
            >
              <span className="mr-1.5 font-mono text-[10px] uppercase text-muted-foreground">
                {sc.category}
              </span>
              {sc.shortTitle}
            </button>
          );
        })}
      </div>

      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`rounded-md px-2 py-1 font-mono text-xs font-bold ${
              tone === "critical"
                ? "bg-critical text-critical-foreground"
                : tone === "warning"
                  ? "bg-warning text-warning-foreground"
                  : tone === "balanced"
                    ? "bg-balanced text-balanced-foreground"
                    : "bg-primary text-primary-foreground"
            }`}
          >
            {tel.code}
          </span>
          <h1 className="text-base font-bold tracking-tight text-foreground">
            Grid Layout &amp; Balancer · {scenario.target.shortName}
          </h1>
          <span className="rounded border border-border bg-muted px-2 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground">
            {summary
              ? `${summary.active_lines} active · ${summary.inactive_lines} inactive · ${summary.plants} plants`
              : "Loading grid…"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {simStage === 0 ? (
            <Button
              size="sm"
              onClick={() => startSimulation()}
              className="gap-1.5 bg-brand-orange text-white hover:bg-warning"
            >
              <Play className="size-3.5" />
              Simulate
            </Button>
          ) : (
            <>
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
          <Button size="sm" variant="outline" onClick={() => router.push("/")} className="gap-1">
            Open Map
            <ArrowUpRight className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Live SCADA Telemetry Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-border bg-card p-3 shadow-xs">
          <div className="flex items-center justify-between font-mono text-[10.5px] uppercase text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Activity className="size-3" /> Peak 380 kV
            </span>
            <span
              className={`text-sm font-bold tabular-nums ${
                tone === "critical"
                  ? "text-critical"
                  : tone === "warning"
                    ? "text-warning"
                    : tone === "balanced"
                      ? "text-balanced"
                      : "text-primary"
              }`}
            >
              {livePeakPct}%
            </span>
          </div>
          <div className="mt-2">
            <ThermalBar pct={livePeakPct} tone={tone} />
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-3 font-mono tabular-nums shadow-xs">
          <div className="text-[10.5px] uppercase text-muted-foreground">Frequency</div>
          <div
            className={`mt-1 text-xl font-bold ${
              simStage === 3 ? "text-critical" : simStage === 2 ? "text-warning" : "text-foreground"
            }`}
          >
            {tel.freqHz.toFixed(2)} Hz
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-3 font-mono tabular-nums shadow-xs">
          <div className="text-[10.5px] uppercase text-muted-foreground">MW Balance</div>
          <div
            className={`mt-1 text-xl font-bold ${
              tel.mwDelta < -100
                ? "text-critical"
                : tel.mwDelta < 0
                  ? "text-warning"
                  : "text-balanced"
            }`}
          >
            {tel.mwDelta === 0 ? "0 MW" : `${tel.mwDelta} MW`}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-3 font-mono tabular-nums shadow-xs">
          <div className="text-[10.5px] uppercase text-muted-foreground">Belgian VoLL / h</div>
          <div
            className={`mt-1 text-xl font-bold ${
              tel.vollRiskMeurHr >= 5
                ? "text-critical"
                : tel.vollRiskMeurHr > 0
                  ? "text-warning"
                  : "text-balanced"
            }`}
          >
            €{tel.vollRiskMeurHr.toFixed(2)}M
          </div>
        </div>
      </div>

      {/* Visual Rebalancing Alternatives (A / B / C) */}
      <section className="space-y-2.5 rounded-lg border border-border bg-card p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Zap className={`size-4 ${simStage === 3 ? "text-critical" : "text-balanced"}`} />
            <h2 className="text-sm font-bold text-foreground">
              Rebalancing Alternatives · {scenario.target.plantName} (-{scenario.target.capacityMw} MW)
            </h2>
          </div>
          {simStage === 4 && approvedOption ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-balanced-subtle px-2 py-0.5 font-mono text-xs font-bold text-balanced">
              <CheckCircle2 className="size-3.5" />
              ACTIVE: {approvedOption.code} · {approvedOption.shortLabel} ({approvedAt})
            </span>
          ) : simStage === 3 ? (
            <span className="rounded-md bg-critical-subtle px-2 py-0.5 font-mono text-xs font-bold text-critical">
              HUMAN INTERVENTION REQUIRED
            </span>
          ) : (
            <span className="font-mono text-[11px] text-muted-foreground">
              STANDBY CONTINGENCY PLANS
            </span>
          )}
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          {scenario.rebalanceOptions.map((opt) => {
            const isSelected = activeOption?.id === opt.id;
            const isApproved = approvedOption?.id === opt.id && simStage === 4;
            const netSaved = (opt.avoidedVollMeurPerHr - opt.estimatedCostMeurPerHr).toFixed(2);

            return (
              <div
                key={opt.id}
                onClick={() => setPreviewOption(opt)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") setPreviewOption(opt);
                }}
                className={`cursor-pointer rounded-lg border p-3.5 transition-colors ${
                  isApproved
                    ? "border-balanced bg-balanced-subtle ring-2 ring-balanced"
                    : isSelected
                      ? "border-balanced bg-card ring-1 ring-balanced"
                      : "border-border bg-background hover:border-border-strong"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`flex size-6 items-center justify-center rounded-md font-mono text-xs font-bold ${
                        isSelected || isApproved
                          ? "bg-balanced text-balanced-foreground"
                          : "bg-muted text-foreground"
                      }`}
                    >
                      {opt.code}
                    </span>
                    <span className="text-xs font-bold text-foreground">{opt.shortLabel}</span>
                  </div>
                  {opt.badge ? (
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${
                        opt.recommended
                          ? "bg-balanced text-balanced-foreground"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {opt.badge}
                    </span>
                  ) : null}
                </div>

                <div className="mt-3 space-y-1">
                  <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className="text-muted-foreground">Peak Load</span>
                    <span className="font-bold text-balanced">
                      {opt.maxLoadingBeforePct}% → {opt.maxLoadingAfterPct}%
                    </span>
                  </div>
                  <ThermalBar pct={opt.maxLoadingAfterPct} tone="balanced" />
                </div>

                <div className="mt-3 grid grid-cols-3 gap-1.5 text-center font-mono text-[10.5px] tabular-nums">
                  <div className="rounded border border-border bg-card py-1">
                    <div className="text-[9px] text-muted-foreground">ETA</div>
                    <div className="inline-flex items-center gap-0.5 font-bold text-foreground">
                      <Clock className="size-2.5" />
                      {opt.dispatchTimeMinutes}m
                    </div>
                  </div>
                  <div className="rounded border border-border bg-card py-1">
                    <div className="text-[9px] text-muted-foreground">COST/H</div>
                    <div className="font-bold text-foreground">€{opt.estimatedCostMeurPerHr.toFixed(2)}M</div>
                  </div>
                  <div className="rounded border border-border bg-card py-1">
                    <div className="text-[9px] text-muted-foreground">SAVED/H</div>
                    <div className="font-bold text-balanced">€{netSaved}M</div>
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap gap-1 font-mono text-[9.5px]">
                  {opt.rerouteLineIds.map((lid) => (
                    <span
                      key={lid}
                      className="rounded border border-balanced-border bg-balanced-subtle px-1.5 py-0.5 font-semibold text-balanced"
                    >
                      #{lid}
                    </span>
                  ))}
                  {opt.isolatedLineIds.map((lid) => (
                    <span
                      key={lid}
                      className="rounded border border-border bg-muted px-1.5 py-0.5 text-muted-foreground"
                    >
                      ✕ #{lid}
                    </span>
                  ))}
                </div>

                <div className="mt-3 flex gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 flex-1 gap-1 text-[11px]"
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePreviewOnMap(opt);
                    }}
                  >
                    <Eye className="size-3" />
                    Map Preview
                  </Button>
                  <Button
                    size="sm"
                    disabled={isApproved}
                    className="h-7 flex-1 gap-1 bg-balanced text-[11px] font-bold text-balanced-foreground hover:bg-balanced"
                    onClick={(e) => {
                      e.stopPropagation();
                      approveOption(opt);
                    }}
                  >
                    <Check className="size-3" />
                    {isApproved ? "Balanced" : "Confirm"}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Elia Belgium Active vs Inactive Transmission Lines Matrix */}
      <section className="overflow-hidden rounded-lg border border-border bg-card shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <h2 className="text-sm font-bold text-foreground">
            Elia Transmission Corridors ({filteredLines.length})
          </h2>
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ["all", "All"],
                ["impacted", "Impacted / Rerouted"],
                ["active", "Active"],
                ["inactive", "Inactive / Maint."],
                ["hvdc", "HVDC"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setLineFilter(key)}
                className={`cursor-pointer rounded-md border px-2 py-1 font-mono text-[10.5px] font-semibold transition-colors ${
                  lineFilter === key
                    ? "border-primary-border bg-primary-subtle text-primary"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="max-h-[380px] overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 border-b border-border bg-muted font-mono text-[10px] uppercase text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">ID</th>
                <th className="px-3 py-2">Corridor</th>
                <th className="px-3 py-2">kV</th>
                <th className="px-3 py-2">km</th>
                <th className="w-44 px-3 py-2">Thermal Load</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredLines.map((row) => {
                const pill =
                  row.rowTone === "critical"
                    ? "bg-critical text-critical-foreground"
                    : row.rowTone === "warning"
                      ? "bg-warning text-warning-foreground"
                      : row.rowTone === "balanced"
                        ? "bg-balanced text-balanced-foreground"
                        : row.rowTone === "muted"
                          ? "bg-muted text-muted-foreground"
                          : "bg-primary-subtle text-primary";

                return (
                  <tr key={row.id} className="hover:bg-muted">
                    <td className="px-3 py-2">
                      <span className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${pill}`}>
                        {row.status}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] tabular-nums text-muted-foreground">
                      #{row.id}
                    </td>
                    <td className="px-3 py-2 font-medium text-foreground">{row.name}</td>
                    <td className="px-3 py-2 font-mono text-[11px] tabular-nums">{row.kv}</td>
                    <td className="px-3 py-2 font-mono text-[11px] tabular-nums text-muted-foreground">
                      {row.km.toFixed(1)}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <div className="flex-1">
                          <ThermalBar pct={row.loadPct} tone={row.rowTone} />
                        </div>
                        <span className="w-9 text-right font-mono text-[10.5px] font-bold tabular-nums">
                          {row.loadPct}%
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
