"use client";

import { useQuery } from "@tanstack/react-query";
import type { LineFlow } from "@grideye/engine-client";
import {
  Activity,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Eye,
  Play,
  RotateCcw,
  SkipForward,
  Zap,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { ScenarioAction } from "@/components/map/attack-simulation";
import type { BelgiumGridData } from "@/components/map/belgium-grid-layers";
import { ScenarioPicker } from "@/components/map/scenario-picker";
import { useSimulation } from "@/components/map/simulation-context";
import { Button } from "@/components/ui/button";

const whole = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });
const one = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });

/** A euro amount in millions (engine numbers in EUR). */
function meur(value: number): string {
  return `€${one.format(value / 1_000_000)}m`;
}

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
type RowTone = "primary" | "warning" | "critical" | "muted";

// The balancer of a stored engine scenario (TASKS.md T7.15). Every number comes from the engine run:
// the loadings of the lines that the engine reports, the new overloads, the load cut off, the cost and
// the ranked actions. A line that the engine does not report has no loading here. The engine does not
// calculate the grid after an action.
export function GridBalancerWorkbench() {
  const router = useRouter();
  const {
    scenarios,
    scenariosStatus,
    scenarioId,
    scenario,
    scenarioStatus,
    scenarioError,
    selectScenario,
    simStage,
    previewAction,
    setPreviewAction,
    approvedAction,
    approvedAt,
    startSimulation,
    nextStage,
    resetSimulation,
    approveAction,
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

  const activeAction = approvedAction ?? previewAction;
  const tel = scenario?.telemetry[simStage] ?? null;
  const riskCase = simStage >= 3;
  const cost = scenario?.result.outputs.elia_cost_eur ?? null;

  const tone: "primary" | "warning" | "critical" | "balanced" =
    simStage === 3
      ? "critical"
      : simStage === 2
        ? "warning"
        : simStage === 4
          ? "balanced"
          : "primary";

  const lineRows = useMemo(() => {
    const features = gridQuery.data?.lines.features ?? [];
    const flow = scenario?.result.load_flow ?? null;
    const flows = new Map<number, LineFlow>(
      [...(flow?.largest_flow_changes ?? []), ...(flow?.new_overloads ?? [])].map((line) => [
        line.id,
        line,
      ]),
    );
    const tripped = new Set((scenario?.trippedLines ?? []).map((line) => line.id));
    const stressed = new Set((scenario?.stressedLines ?? []).map((line) => line.id));
    const overloaded = new Set((scenario?.overloadedLines ?? []).map((line) => line.id));

    const rows = features.map((f) => {
      const p = f.properties ?? {};
      const id = Number(p.id);
      const name = String(p.name ?? `Line ${id}`);
      const kv = Number(p.kv ?? 380);
      const km = Number(p.km ?? 0);
      const kind = String(p.kind ?? "ac_380");
      const baseStatus = String(p.base_status ?? "active");
      const isBaseInactive = baseStatus !== "active";
      const engine = flows.get(id);
      const atRisk = tripped.has(id) || overloaded.has(id) || stressed.has(id);

      let status = isBaseInactive
        ? baseStatus === "maintenance"
          ? "MAINT"
          : "UNDER CONST."
        : kind === "hvdc"
          ? "HVDC ACTIVE"
          : "ACTIVE";
      // The engine loading (% of the rating), or null when the engine does not report the line.
      let loadPct: number | null = engine
        ? riskCase
          ? engine.out_of_service
            ? 0
            : engine.risk_loading_pct
          : engine.base_loading_pct
        : null;
      let rowTone: RowTone = isBaseInactive ? "muted" : "primary";
      let impacted = false;

      if (simStage === 2 && atRisk) {
        status = "WATCH";
        rowTone = "warning";
        impacted = true;
      } else if (riskCase) {
        if (tripped.has(id)) {
          status = "OUT";
          loadPct = 0;
          rowTone = "critical";
          impacted = true;
        } else if (overloaded.has(id)) {
          status = "OVERLOAD";
          rowTone = "critical";
          impacted = true;
        } else if (stressed.has(id)) {
          status = "STRESSED";
          rowTone = "warning";
          impacted = true;
        }
      }

      return { id, name, kv, km, kind, isBaseInactive, status, loadPct, rowTone, impacted };
    });

    return rows.sort(
      (a, b) => Number(b.impacted) - Number(a.impacted) || (b.loadPct ?? -1) - (a.loadPct ?? -1),
    );
  }, [gridQuery.data, scenario, simStage, riskCase]);

  const filteredLines = useMemo(() => {
    return lineRows.filter((r) => {
      if (lineFilter === "active") return !r.isBaseInactive && r.status !== "OUT";
      if (lineFilter === "inactive") return r.isBaseInactive || r.status === "OUT";
      if (lineFilter === "hvdc") return r.kind === "hvdc";
      if (lineFilter === "impacted") return r.impacted;
      return true;
    });
  }, [lineRows, lineFilter]);

  const handlePreviewOnMap = (action: ScenarioAction) => {
    setPreviewAction(action);
    fly({ kind: "incident" });
    router.push("/monitoring/live-grid-map");
  };

  const summary = gridQuery.data?.summary;

  return (
    <div className="space-y-4">
      {/* Scenario picker: the demo stories and the engine runs */}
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
            {tel?.code ?? "LOADING"}
          </span>
          <h1 className="text-base font-bold tracking-tight text-foreground">
            Grid Layout &amp; Balancer
            {scenario ? ` · ${scenario.target.shortName}` : ""}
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
              disabled={!scenario}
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
          <Button
            size="sm"
            variant="outline"
            onClick={() => router.push("/monitoring/live-grid-map")}
            className="gap-1"
          >
            Open Map
            <ArrowUpRight className="size-3.5" />
          </Button>
        </div>
      </div>

      {!scenario ? (
        <p className="rounded-lg border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
          {scenarioStatus === "error"
            ? `The scenario did not load: ${scenarioError?.message ?? "unknown error"}.`
            : scenarioStatus === "success"
              ? "There is no scenario yet. Calculate one on the Scenarios page."
              : "Loading the scenario…"}
        </p>
      ) : (
        <>
          {/* Engine numbers: baseline (stages 0-2) or risk case (stages 3-4) */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div
              className="rounded-lg border border-border bg-card p-3 shadow-xs"
              title="Highest loading of the lines of this scenario, in % of the line rating (engine DC load flow)"
            >
              <div className="flex items-center justify-between font-mono text-[10.5px] uppercase text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <Activity className="size-3" /> Peak line loading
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
                  {tel?.peakLoadPct == null ? "—" : `${whole.format(tel.peakLoadPct)}%`}
                </span>
              </div>
              {tel?.peakLoadPct != null ? (
                <div className="mt-2">
                  <ThermalBar pct={tel.peakLoadPct} tone={tone} />
                </div>
              ) : null}
            </div>

            <div
              className="rounded-lg border border-border bg-card p-3 font-mono tabular-nums shadow-xs"
              title="Lines above 100% of their rating in the risk case that are not above it in the baseline (count)"
            >
              <div className="text-[10.5px] uppercase text-muted-foreground">New overloads</div>
              <div
                className={`mt-1 text-xl font-bold ${
                  (tel?.newOverloads ?? 0) > 0 ? "text-critical" : "text-foreground"
                }`}
              >
                {tel?.newOverloads ?? 0} lines
              </div>
            </div>

            <div
              className="rounded-lg border border-border bg-card p-3 font-mono tabular-nums shadow-xs"
              title="Load that the event cuts off, in MW (engine DC load flow)"
            >
              <div className="text-[10.5px] uppercase text-muted-foreground">Load cut off</div>
              <div
                className={`mt-1 text-xl font-bold ${
                  (tel?.unservedMw ?? 0) > 0 ? "text-critical" : "text-foreground"
                }`}
              >
                {whole.format(tel?.unservedMw ?? 0)} MW
              </div>
            </div>

            <div
              className="rounded-lg border border-border bg-card p-3 font-mono tabular-nums shadow-xs"
              title={cost?.definition}
            >
              <div className="text-[10.5px] uppercase text-muted-foreground">Cost for Elia</div>
              <div className="mt-1 text-xl font-bold text-foreground">
                {!riskCase || !cost || cost.value === null ? "—" : meur(cost.value)}
              </div>
              {riskCase && cost && cost.value !== null ? (
                <div className="text-[10px] text-muted-foreground">over {cost.period_hours} h</div>
              ) : null}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {riskCase ? "Risk case" : "Baseline"} of the engine (
            {scenario.result.load_flow?.model_version ?? scenario.result.engine_version}). Model
            output for a what-if, not a measurement.
          </p>

          {/* Engine actions (actions-v1) */}
          <section className="space-y-2.5 rounded-lg border border-border bg-card p-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Zap className={`size-4 ${simStage === 3 ? "text-critical" : "text-balanced"}`} />
                <h2 className="text-sm font-bold text-foreground">
                  Engine actions · {scenario.target.name} ({scenario.target.impactLabel})
                </h2>
              </div>
              {simStage === 4 && approvedAction ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-balanced-subtle px-2 py-0.5 font-mono text-xs font-bold text-balanced">
                  <CheckCircle2 className="size-3.5" />
                  ACTION SET: {approvedAction.rank} ({approvedAt})
                </span>
              ) : simStage === 3 ? (
                <span className="rounded-md bg-critical-subtle px-2 py-0.5 font-mono text-xs font-bold text-critical">
                  DECISION NEEDED
                </span>
              ) : (
                <span className="font-mono text-[11px] text-muted-foreground">
                  ACTIONS FOR THE RISK CASE
                </span>
              )}
            </div>
            <p className="text-xs text-foreground-soft">
              {scenario.result.actions.definition}{" "}
              {scenario.actionsGated
                ? "The evidence is weak, so each action waits for a confirmation. "
                : ""}
              The engine does not calculate the grid after an action.
            </p>

            <div className="grid gap-3 md:grid-cols-3">
              {scenario.actions.map((action) => {
                const isSelected = activeAction?.id === action.id;
                const isApproved = approvedAction?.id === action.id && simStage === 4;

                return (
                  <div
                    key={action.id}
                    onClick={() => setPreviewAction(action)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") setPreviewAction(action);
                    }}
                    className={`flex cursor-pointer flex-col rounded-lg border p-3.5 transition-colors ${
                      isApproved
                        ? "border-balanced bg-balanced-subtle ring-2 ring-balanced"
                        : isSelected
                          ? "border-balanced bg-card ring-1 ring-balanced"
                          : "border-border bg-background hover:border-border-strong"
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <span
                        className={`flex size-6 shrink-0 items-center justify-center rounded-md font-mono text-xs font-bold ${
                          isSelected || isApproved
                            ? "bg-balanced text-balanced-foreground"
                            : "bg-muted text-foreground"
                        }`}
                      >
                        {action.rank}
                      </span>
                      <span className="text-xs font-bold leading-4 text-foreground">
                        {action.label}
                      </span>
                    </div>

                    <p className="mt-2 font-mono text-[10.5px] text-muted-foreground">
                      {action.owner} · {action.horizonLabel}
                      {action.conditional ? " · after confirmation" : ""}
                    </p>
                    {action.why.length > 0 ? (
                      <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px] leading-4 text-foreground-soft">
                        {action.why.map((reason) => (
                          <li key={reason}>{reason}</li>
                        ))}
                      </ul>
                    ) : null}
                    {action.eurAtStake !== null ? (
                      <p className="mt-2 text-[11px] text-foreground" title={action.eurBasis}>
                        <span className="font-mono font-bold tabular-nums">
                          {meur(action.eurAtStake)}
                        </span>{" "}
                        at stake
                        <span className="text-muted-foreground"> · {action.eurBasis}</span>
                      </p>
                    ) : null}

                    <div className="mt-auto flex gap-1.5 pt-3">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 flex-1 gap-1 text-[11px]"
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePreviewOnMap(action);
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
                          approveAction(action);
                        }}
                      >
                        <Check className="size-3" />
                        {isApproved ? "Set" : "Set action"}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </>
      )}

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
                ["impacted", "Impacted"],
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
        <p className="border-b border-border px-4 py-2 text-[11px] text-muted-foreground">
          Thermal load: the engine loading of the line in % of its rating (
          {riskCase ? "risk case" : "baseline"}). The engine reports only the lines with the largest
          flow changes; the other lines show no value.
        </p>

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
                      : row.rowTone === "muted"
                        ? "bg-muted text-muted-foreground"
                        : "bg-primary-subtle text-primary";

                return (
                  <tr key={row.id} className="hover:bg-muted">
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${pill}`}
                      >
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
                      {row.loadPct === null ? (
                        <span className="font-mono text-[10.5px] text-muted-foreground">—</span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <div className="flex-1">
                            <ThermalBar pct={row.loadPct} tone={row.rowTone} />
                          </div>
                          <span className="w-9 text-right font-mono text-[10.5px] font-bold tabular-nums">
                            {whole.format(row.loadPct)}%
                          </span>
                        </div>
                      )}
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
