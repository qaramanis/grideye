"use client";

import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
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
  type RebalanceOption,
  type SimNewsPin,
  type SimSourceType,
  type SimStage,
  type SimulationScenario,
  visibleScenarioPins,
} from "./attack-simulation";

function PinSourceIcon({ type }: { type: SimSourceType }) {
  if (type === "social") return <MessageSquare className="size-3 shrink-0" />;
  if (type === "local_news") return <Newspaper className="size-3 shrink-0" />;
  if (type === "police_alert") return <Siren className="size-3 shrink-0" />;
  return <Zap className="size-3 shrink-0" />;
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
  stage,
  selectedPinId,
  previewOption,
  approvedOption,
  approvedAt,
  onJumpStage,
  onSelectPin,
  onPreviewOption,
  onApproveOption,
  onReset,
}: {
  scenario: SimulationScenario;
  stage: SimStage;
  selectedPinId: string | null;
  previewOption: RebalanceOption | null;
  approvedOption: RebalanceOption | null;
  approvedAt: string | null;
  onJumpStage: (s: SimStage) => void;
  onSelectPin: (pin: SimNewsPin) => void;
  onPreviewOption: (opt: RebalanceOption) => void;
  onApproveOption: (opt: RebalanceOption) => void;
  onReset: () => void;
}) {
  const pins = useMemo(() => visibleScenarioPins(scenario, stage), [scenario, stage]);
  const newestPins = useMemo(() => [...pins].reverse().slice(0, 6), [pins]);

  const inspectedPin = useMemo(
    () => pins.find((p) => p.id === selectedPinId) ?? newestPins[0] ?? null,
    [pins, newestPins, selectedPinId],
  );

  if (stage === 0) return null;

  const activeOption = approvedOption ?? previewOption ?? scenario.rebalanceOptions[0];
  const baseTel = scenario.telemetry[stage];
  const livePeakPct =
    stage === 4 && approvedOption ? approvedOption.maxLoadingAfterPct : baseTel.peakLoadPct;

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
    <aside
      aria-label="Map SCADA indicator HUD"
      className="absolute top-3 right-3 bottom-3 z-10 flex w-[316px] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-lg border border-border-strong bg-card text-card-foreground shadow-sm"
    >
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
              {baseTel.code}
            </span>
          </div>
          <span className="truncate rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[9px] font-semibold text-muted-foreground">
            SIM · {scenario.target.shortName}
          </span>
        </div>

        {/* Clickable 4-stage scrubber */}
        <div className="mt-2 grid grid-cols-4 gap-1">
          {([1, 2, 3, 4] as const).map((stepNum, i) => {
            const active = stage >= stepNum;
            const segColor =
              !active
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

      {/* 2. Live SCADA Telemetry Strip */}
      <div className="shrink-0 border-b border-border bg-background px-3 py-2">
        <div className="flex items-center justify-between text-[10.5px]">
          <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-wide text-muted-foreground">
            <Activity className="size-3" />
            Peak 380 kV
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
            {livePeakPct}%
            {stage === 3 && activeOption ? (
              <span className="ml-1 text-balanced">→ {activeOption.maxLoadingAfterPct}%</span>
            ) : null}
          </span>
        </div>
        <div className="mt-1">
          <ThermalBar pct={livePeakPct} tone={tone} />
        </div>

        <div className="mt-1.5 grid grid-cols-4 gap-1 text-center font-mono tabular-nums">
          <div className="rounded border border-border bg-card py-1">
            <div className="text-[8px] uppercase text-muted-foreground">Freq</div>
            <div
              className={`text-[10.5px] font-bold ${
                stage === 3 ? "text-critical" : stage === 2 ? "text-warning" : "text-foreground"
              }`}
            >
              {baseTel.freqHz.toFixed(2)}
            </div>
          </div>
          <div className="rounded border border-border bg-card py-1">
            <div className="text-[8px] uppercase text-muted-foreground">MW</div>
            <div
              className={`text-[10.5px] font-bold ${
                baseTel.mwDelta < -100
                  ? "text-critical"
                  : baseTel.mwDelta < 0
                    ? "text-warning"
                    : "text-balanced"
              }`}
            >
              {baseTel.mwDelta === 0 ? "0" : baseTel.mwDelta}
            </div>
          </div>
          <div className="rounded border border-border bg-card py-1">
            <div className="text-[8px] uppercase text-muted-foreground">VoLL/h</div>
            <div
              className={`text-[10.5px] font-bold ${
                baseTel.vollRiskMeurHr >= 5
                  ? "text-critical"
                  : baseTel.vollRiskMeurHr > 0
                    ? "text-warning"
                    : "text-balanced"
              }`}
            >
              €{baseTel.vollRiskMeurHr.toFixed(1)}M
            </div>
          </div>
          <div className="rounded border border-border bg-card py-1">
            <div className="text-[8px] uppercase text-muted-foreground">Posts</div>
            <div className="text-[10.5px] font-bold text-foreground">{pins.length}</div>
          </div>
        </div>
      </div>

      {/* 3. Action Area + Compact Selected Signal Context */}
      <div className="flex min-h-0 flex-1 flex-col space-y-2 overflow-y-auto px-3 py-2 text-xs">
        {stage === 3 ? (
          <section className="space-y-1.5 rounded-lg border border-critical-border bg-critical-subtle p-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-critical">
                <Zap className="size-3" />
                Quick Reroute
              </span>
              <Link
                href="/balancer"
                className="inline-flex items-center gap-0.5 font-mono text-[9.5px] font-semibold text-primary hover:underline"
              >
                Full Balancer
                <ArrowUpRight className="size-3" />
              </Link>
            </div>

            <div className="grid grid-cols-3 gap-1">
              {scenario.rebalanceOptions.map((opt) => {
                const isSelected = activeOption?.id === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onPreviewOption(opt)}
                    className={`cursor-pointer rounded-md border px-1.5 py-1.5 text-center transition-colors ${
                      isSelected
                        ? "border-balanced bg-card ring-1 ring-balanced"
                        : "border-border bg-card hover:border-border-strong"
                    }`}
                  >
                    <div className="font-mono text-[10px] font-bold text-foreground">
                      Opt {opt.code}
                    </div>
                    <div className="font-mono text-xs font-bold tabular-nums text-balanced">
                      {opt.maxLoadingAfterPct}%
                    </div>
                    <div className="inline-flex items-center gap-0.5 font-mono text-[9px] text-muted-foreground">
                      <Clock className="size-2.5" />
                      {opt.dispatchTimeMinutes}m
                    </div>
                  </button>
                );
              })}
            </div>

            {activeOption ? (
              <Button
                size="sm"
                className="h-7 w-full gap-1 bg-balanced text-[11px] font-bold text-balanced-foreground hover:bg-balanced"
                onClick={() => onApproveOption(activeOption)}
              >
                <Check className="size-3.5" />
                Confirm {activeOption.code} · {activeOption.shortLabel}
              </Button>
            ) : null}
          </section>
        ) : null}

        {stage === 4 && approvedOption ? (
          <section className="space-y-1.5 rounded-lg border border-balanced-border bg-balanced-subtle p-2">
            <div className="flex items-center justify-between gap-1">
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-balanced">
                <CheckCircle2 className="size-3.5" />
                {approvedOption.code} · {approvedOption.shortLabel}
              </span>
              {approvedAt ? (
                <span className="font-mono text-[9px] text-muted-foreground">{approvedAt}</span>
              ) : null}
            </div>
            <div className="flex items-center justify-between font-mono text-[10px] tabular-nums">
              <span className="font-bold text-balanced">{approvedOption.maxLoadingAfterPct}% peak</span>
              <span className="font-bold text-balanced">
                €{(approvedOption.avoidedVollMeurPerHr - approvedOption.estimatedCostMeurPerHr).toFixed(2)}M/h saved
              </span>
              <Button size="xs" variant="outline" onClick={onReset} className="h-5 px-1.5 text-[9.5px]">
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

        <section className="space-y-1">
          <div className="flex items-center justify-between font-mono text-[9.5px] uppercase text-muted-foreground">
            <span>Latest Signals</span>
            <Link
              href="/signals"
              className="inline-flex items-center gap-0.5 font-semibold text-primary hover:underline"
            >
              All {pins.length}
              <ArrowUpRight className="size-3" />
            </Link>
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
      </div>

      {/* Footer Quick Sub-Page Switcher */}
      <div className="grid shrink-0 grid-cols-2 gap-1.5 border-t border-border bg-background p-2">
        <Link
          href="/signals"
          className="inline-flex items-center justify-center gap-1 rounded-md border border-border bg-card px-2 py-1.5 font-mono text-[10.5px] font-semibold text-foreground hover:bg-muted"
        >
          Signals ({pins.length})
          <ArrowUpRight className="size-3" />
        </Link>
        <Link
          href="/balancer"
          className="inline-flex items-center justify-center gap-1 rounded-md border border-border bg-card px-2 py-1.5 font-mono text-[10.5px] font-semibold text-foreground hover:bg-muted"
        >
          Grid Balancer
          <ArrowUpRight className="size-3" />
        </Link>
      </div>
    </aside>
  );
}
