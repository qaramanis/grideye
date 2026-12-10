"use client";

import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  MapPin,
  MessageSquare,
  Newspaper,
  Radio,
  ShieldAlert,
  Siren,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import {
  type ScenarioAction,
  type SimNewsPin,
  type SimSourceType,
  type SimStage,
  type SimulationScenario,
} from "./attack-simulation";

function PinSourceIcon({ type }: { type: SimSourceType }) {
  if (type === "social") return <MessageSquare className="size-3 shrink-0" />;
  if (type === "local_news") return <Newspaper className="size-3 shrink-0" />;
  if (type === "police_alert") return <Siren className="size-3 shrink-0" />;
  return <Zap className="size-3 shrink-0" />;
}

const eur = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });

/** A euro amount in millions (engine numbers in EUR). */
function meur(value: number): string {
  return `€${eur.format(value / 1_000_000)}m`;
}

/** Visual 0-120% thermal load gauge with a 100% thermal limit notch. */
function ThermalBar({
  pct,
  tone,
}: {
  pct: number;
  tone: "primary" | "warning" | "critical" | "balanced";
}) {
  const widthPct = Math.min(100, Math.round((pct / 120) * 100));
  const fillClass =
    tone === "critical"
      ? "bg-critical"
      : tone === "warning"
        ? "bg-warning"
        : tone === "balanced"
          ? "bg-balanced"
          : "bg-primary";

  return (
    <div className="relative h-2 w-full overflow-hidden rounded-full bg-muted">
      <div
        className={`h-full rounded-full transition-all duration-500 ${fillClass}`}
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

export function InterventionDrawer({
  scenario,
  status,
  error,
  stage,
  pins,
  selectedPinId,
  previewAction,
  approvedAction,
  approvedAt,
  onJumpStage,
  onSelectPin,
  onPreviewAction,
  onApproveAction,
  onReset,
}: {
  scenario: SimulationScenario | null;
  status: "pending" | "error" | "success";
  error: Error | null;
  stage: SimStage;
  pins: SimNewsPin[];
  selectedPinId: string | null;
  previewAction: ScenarioAction | null;
  approvedAction: ScenarioAction | null;
  approvedAt: string | null;
  onJumpStage: (s: SimStage) => void;
  onSelectPin: (pin: SimNewsPin) => void;
  onPreviewAction: (action: ScenarioAction) => void;
  onApproveAction: (action: ScenarioAction) => void;
  onReset: () => void;
}) {
  const newestPins = useMemo(() => [...pins].reverse().slice(0, 6), [pins]);

  const inspectedPin = useMemo(
    () => pins.find((p) => p.id === selectedPinId) ?? newestPins[0] ?? null,
    [pins, newestPins, selectedPinId],
  );

  if (stage === 0) return null;

  const shell =
    "absolute top-3 right-3 bottom-3 z-10 flex w-[316px] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-lg border border-border-strong bg-card text-card-foreground shadow-sm";

  if (!scenario) {
    return (
      <aside aria-label="Scenario panel" className={shell}>
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground">
          {status === "error" ? (
            <>
              <p className="text-critical">The scenario did not load.</p>
              <p>{error?.message ?? "Try again, or choose another scenario."}</p>
              <Button size="xs" variant="outline" onClick={onReset}>
                Reset
              </Button>
            </>
          ) : status === "success" ? (
            <p>There is no scenario to play. Calculate one on the Scenarios page.</p>
          ) : (
            <p>Loading the scenario…</p>
          )}
        </div>
      </aside>
    );
  }

  const telemetry = scenario.telemetry[stage];
  const result = scenario.result;
  const cost = result.outputs.elia_cost_eur;
  const unserved = result.outputs.unserved_mwh;
  const flow = result.load_flow;
  const activeAction = approvedAction ?? previewAction;

  const tone: "primary" | "warning" | "critical" | "balanced" =
    stage === 3 ? "critical" : stage === 2 ? "warning" : stage === 4 ? "balanced" : "primary";

  const headerTone =
    stage === 3
      ? "border-critical-border bg-critical-subtle text-critical"
      : stage === 2
        ? "border-warning-border bg-warning-subtle text-warning"
        : stage === 4
          ? "border-balanced-border bg-balanced-subtle text-balanced"
          : "border-primary-border bg-primary-subtle text-primary";

  const ledColor =
    stage === 3
      ? "bg-critical"
      : stage === 2
        ? "bg-warning"
        : stage === 4
          ? "bg-balanced"
          : "bg-primary";

  return (
    <aside aria-label="Scenario panel" className={shell}>
      {/* 1. Compact LED + Clickable 4-Step Escalation Indicator */}
      <div className={`shrink-0 border-b px-3 py-2.5 ${headerTone}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="relative flex size-2.5 shrink-0">
              {(stage === 2 || stage === 3) && (
                <span className={`absolute inset-0 rounded-full animate-ping ${ledColor}`} />
              )}
              <span className={`relative size-2.5 rounded-full ${ledColor}`} />
            </span>
            <span className="inline-flex items-center gap-1 text-xs font-bold tracking-wider uppercase">
              {stage === 3 ? (
                <ShieldAlert className="size-3.5" />
              ) : stage === 2 ? (
                <AlertTriangle className="size-3.5" />
              ) : stage === 4 ? (
                <CheckCircle2 className="size-3.5" />
              ) : (
                <Radio className="size-3.5" />
              )}
              {telemetry.code}
            </span>
          </div>
          <span className="truncate rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[9px] font-semibold text-model">
            MODEL · {scenario.target.shortName}
          </span>
        </div>

        {/* Clickable 4-stage scrubber */}
        <div className="mt-2 grid grid-cols-4 gap-1">
          {([1, 2, 3, 4] as const).map((stepNum, i) => {
            const active = stage >= stepNum;
            const segColor = !active
              ? "bg-muted"
              : stepNum === 4
                ? "bg-balanced"
                : stepNum === 3
                  ? "bg-critical"
                  : stepNum === 2
                    ? "bg-warning"
                    : "bg-primary";
            return (
              <button
                key={stepNum}
                type="button"
                title={`Jump to Stage ${stepNum}`}
                onClick={() => onJumpStage(stepNum)}
                className="cursor-pointer space-y-0.5 text-center transition-opacity hover:opacity-80"
              >
                <div className={`h-1.5 w-full rounded-full transition-colors ${segColor}`} />
                <div className="truncate font-mono text-[8.5px] font-semibold text-foreground-soft">
                  {scenario.stepLabels[i]}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Engine numbers of the stage: baseline (stages 1-2) or risk case (stages 3-4) */}
      <div className="shrink-0 border-b border-border bg-background px-3 py-2">
        <div
          className="flex items-center justify-between text-[10.5px]"
          title="Highest loading of the lines of this scenario, in % of the line rating (engine DC load flow)"
        >
          <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-wide text-muted-foreground">
            <Activity className="size-3" />
            Peak line loading
          </span>
          <span
            className={`font-mono text-xs font-bold tabular-nums ${
              tone === "critical"
                ? "text-critical"
                : tone === "warning"
                  ? "text-warning"
                  : tone === "balanced"
                    ? "text-balanced"
                    : "text-primary"
            }`}
          >
            {telemetry.peakLoadPct === null ? "—" : `${whole.format(telemetry.peakLoadPct)}%`}
          </span>
        </div>
        {telemetry.peakLoadPct !== null ? (
          <div className="mt-1">
            <ThermalBar pct={telemetry.peakLoadPct} tone={tone} />
          </div>
        ) : null}

        <div className="mt-1.5 grid grid-cols-3 gap-1 text-center font-mono tabular-nums">
          <div
            className="rounded border border-border bg-card py-1"
            title="Lines above 100% of their rating in the risk case that are not above it in the baseline (count)"
          >
            <div className="text-[8px] uppercase text-muted-foreground">New overloads</div>
            <div
              className={`text-[10.5px] font-bold ${
                telemetry.newOverloads > 0 ? "text-critical" : "text-foreground"
              }`}
            >
              {telemetry.newOverloads}
            </div>
          </div>
          <div
            className="rounded border border-border bg-card py-1"
            title="Load that the event cuts off, in MW (engine DC load flow)"
          >
            <div className="text-[8px] uppercase text-muted-foreground">Cut off, MW</div>
            <div
              className={`text-[10.5px] font-bold ${
                telemetry.unservedMw > 0 ? "text-critical" : "text-foreground"
              }`}
            >
              {whole.format(telemetry.unservedMw)}
            </div>
          </div>
          <div
            className="rounded border border-border bg-card py-1"
            title="Synthetic posts of the demo story on the map (count). Not real data."
          >
            <div className="text-[8px] uppercase text-muted-foreground">Posts</div>
            <div className="text-[10.5px] font-bold text-foreground">{pins.length}</div>
          </div>
        </div>
        <p className="mt-1.5 text-[10px] leading-4 text-muted-foreground">
          {stage >= 3 ? "Risk case" : "Baseline"} of the engine (
          {result.load_flow?.model_version ?? result.engine_version}). Model output, not a
          measurement.
        </p>
      </div>

      {/* 3. Engine result, actions and the selected post */}
      <div className="flex min-h-0 flex-1 flex-col space-y-2 overflow-y-auto px-3 py-2 text-xs">
        {stage >= 3 ? (
          <section className="space-y-1 rounded-lg border border-border bg-background p-2 text-[11px]">
            <p className="line-clamp-3 leading-4 text-foreground">{scenario.headline}</p>
            <dl className="grid grid-cols-2 gap-1 font-mono text-[10px] tabular-nums">
              <div title={cost.definition}>
                <dt className="text-muted-foreground">Cost for Elia</dt>
                <dd className="font-bold text-foreground">
                  {cost.value === null ? "not calculated" : meur(cost.value)}
                  {cost.value !== null ? (
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      / {cost.period_hours} h
                    </span>
                  ) : null}
                </dd>
              </div>
              <div title={unserved.definition}>
                <dt className="text-muted-foreground">Energy not served</dt>
                <dd className="font-bold text-foreground">
                  {unserved.value === null
                    ? "not calculated"
                    : `${whole.format(unserved.value)} ${unserved.unit}`}
                </dd>
              </div>
              {flow?.unserved_range ? (
                <div title="Unserved load with and without the 150/70 kV backfeed (backfeed-v1)">
                  <dt className="text-muted-foreground">Unserved range</dt>
                  <dd className="font-bold text-foreground">
                    {whole.format(flow.unserved_range.low_mw)}-
                    {whole.format(flow.unserved_range.high_mw)} MW
                  </dd>
                </div>
              ) : null}
              {flow?.frequency ? (
                <div
                  title={`Frequency of Continental Europe after ${whole.format(flow.frequency.loss_mw)} MW lost (${flow.frequency.cause}); freq-timeline-v1`}
                >
                  <dt className="text-muted-foreground">Frequency low</dt>
                  <dd
                    className={`font-bold ${flow.frequency.load_shedding ? "text-critical" : "text-foreground"}`}
                  >
                    {flow.frequency.nadir_hz.toFixed(3)} Hz
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      @ {whole.format(flow.frequency.nadir_at_s)} s
                    </span>
                  </dd>
                </div>
              ) : null}
              {flow?.interconnector_outage ? (
                <div title={flow.interconnector_outage.name}>
                  <dt className="text-muted-foreground">Import lost</dt>
                  <dd className="font-bold text-foreground">
                    {whole.format(Math.abs(flow.interconnector_outage.lost_import_mw))} MW
                  </dd>
                </div>
              ) : null}
              {flow?.n1_watch ? (
                <div title="Lines at 70 % or more of their rating in the risk case (N-1 proxy, grid-risk-v1)">
                  <dt className="text-muted-foreground">N-1 watch</dt>
                  <dd className="font-bold text-foreground">
                    +{whole.format(flow.n1_watch.new_lines.length)} lines
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      / {whole.format(flow.n1_watch.lines_above)} at 70%+
                    </span>
                  </dd>
                </div>
              ) : null}
            </dl>
            {(flow?.redispatch_by_tso ?? []).length > 0 ? (
              <p className="font-mono text-[10px] leading-4 text-foreground-soft">
                Redispatch:{" "}
                {(flow?.redispatch_by_tso ?? [])
                  .map((item) => `${item.tso} ${whole.format(item.mwh)} MWh ${meur(item.eur)}`)
                  .join(" · ")}
              </p>
            ) : null}
          </section>
        ) : null}

        {stage === 3 && scenario.actions.length > 0 ? (
          <section className="space-y-1.5 rounded-lg border border-critical-border bg-critical-subtle p-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-critical">
                <Zap className="size-3" />
                Engine actions
              </span>
              <Link
                href="/operations/grid-balancer"
                className="inline-flex items-center gap-0.5 font-mono text-[9.5px] font-semibold text-primary hover:underline"
              >
                Full Balancer
                <ArrowUpRight className="size-3" />
              </Link>
            </div>
            {scenario.actionsGated ? (
              <p className="text-[10px] leading-4 text-foreground-soft">
                The evidence is weak, so each action waits for a confirmation.
              </p>
            ) : null}

            <div className="space-y-1">
              {scenario.actions.map((action) => {
                const isSelected = activeAction?.id === action.id;
                return (
                  <button
                    key={action.id}
                    type="button"
                    onClick={() => onPreviewAction(action)}
                    className={`w-full cursor-pointer rounded-md border px-2 py-1.5 text-left transition-colors ${
                      isSelected
                        ? "border-balanced bg-card ring-1 ring-balanced"
                        : "border-border bg-card hover:border-border-strong"
                    }`}
                  >
                    <div className="line-clamp-2 text-[10.5px] leading-4 font-medium text-foreground">
                      {action.rank}. {action.label}
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-1 font-mono text-[9px] text-muted-foreground">
                      <span className="truncate">
                        {action.owner} · {action.horizonLabel}
                      </span>
                      {action.eurAtStake !== null ? (
                        <span className="shrink-0" title={action.eurBasis}>
                          {meur(action.eurAtStake)} at stake
                        </span>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>

            {activeAction ? (
              <Button
                size="sm"
                className="h-7 w-full gap-1 bg-balanced text-[11px] font-bold text-balanced-foreground hover:bg-balanced"
                onClick={() => onApproveAction(activeAction)}
              >
                <Check className="size-3.5" />
                Set action {activeAction.rank}
              </Button>
            ) : null}
          </section>
        ) : null}

        {stage === 4 && approvedAction ? (
          <section className="space-y-1.5 rounded-lg border border-balanced-border bg-balanced-subtle p-2">
            <div className="flex items-start justify-between gap-1">
              <span className="inline-flex items-start gap-1 text-[11px] font-bold text-balanced">
                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
                <span className="line-clamp-3">
                  {approvedAction.rank}. {approvedAction.label}
                </span>
              </span>
              {approvedAt ? (
                <span className="shrink-0 font-mono text-[9px] text-muted-foreground">
                  {approvedAt}
                </span>
              ) : null}
            </div>
            <div className="flex items-center justify-between gap-2 text-[10px] text-foreground-soft">
              <span>The engine did not calculate the grid after this action.</span>
              <Button
                size="xs"
                variant="outline"
                onClick={onReset}
                className="h-5 shrink-0 px-1.5 text-[9.5px]"
              >
                Reset
              </Button>
            </div>
          </section>
        ) : null}

        {inspectedPin ? (
          <section className="rounded-lg border border-border bg-background p-2 text-[11px]">
            <div className="flex items-center justify-between gap-1">
              <span className="font-mono text-[10px] font-bold text-foreground">
                #{inspectedPin.index} · {inspectedPin.sourceLabel}
              </span>
              <span className="font-mono text-[9.5px] text-muted-foreground">
                {inspectedPin.timestampOffset}
              </span>
            </div>
            <p className="mt-1 line-clamp-2 leading-4 text-foreground">
              &ldquo;{inspectedPin.context}&rdquo;
            </p>
            <div className="mt-1 inline-flex items-center gap-1 font-mono text-[9.5px] text-muted-foreground">
              <MapPin className="size-2.5" />
              {inspectedPin.neighborhood} · {inspectedPin.distanceKm} km
            </div>
          </section>
        ) : null}

        {scenario.pins.length > 0 ? (
          <section className="space-y-1">
            <div className="flex items-center justify-between font-mono text-[9.5px] uppercase text-muted-foreground">
              <span>Latest posts · synthetic</span>
              <span className="tabular-nums">{pins.length}</span>
            </div>
            {newestPins.map((pin) => (
              <button
                key={pin.id}
                type="button"
                onClick={() => onSelectPin(pin)}
                className={`flex w-full cursor-pointer items-center gap-1.5 rounded border px-2 py-1 text-left transition-colors ${
                  inspectedPin?.id === pin.id
                    ? "border-primary-border bg-primary-subtle"
                    : "border-border bg-card hover:bg-muted"
                }`}
              >
                <span className="text-muted-foreground">
                  <PinSourceIcon type={pin.sourceType} />
                </span>
                <span className="flex-1 truncate text-[10.5px] font-medium text-foreground">
                  {pin.shortTag}
                </span>
                <span className="shrink-0 font-mono text-[9px] text-muted-foreground">
                  {pin.timestampOffset}
                </span>
              </button>
            ))}
          </section>
        ) : (
          <p className="text-[10.5px] leading-4 text-muted-foreground">
            This scenario has no story, so the map shows no posts.
          </p>
        )}
      </div>

      {/* Footer Quick Sub-Page Switcher */}
      <div className="grid shrink-0 grid-cols-2 gap-1.5 border-t border-border bg-background p-2">
        <Link
          href="/monitoring/signals"
          className="inline-flex items-center justify-center gap-1 rounded-md border border-border bg-card px-2 py-1.5 font-mono text-[10.5px] font-semibold text-foreground hover:bg-muted"
        >
          Signals
          <ArrowUpRight className="size-3" />
        </Link>
        <Link
          href="/operations/grid-balancer"
          className="inline-flex items-center justify-center gap-1 rounded-md border border-border bg-card px-2 py-1.5 font-mono text-[10.5px] font-semibold text-foreground hover:bg-muted"
        >
          Grid Balancer
          <ArrowUpRight className="size-3" />
        </Link>
      </div>
    </aside>
  );
}
