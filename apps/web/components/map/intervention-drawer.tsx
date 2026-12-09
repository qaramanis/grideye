"use client";

import {
  Activity,
  AlertTriangle,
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
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DROGENBOS_TARGET,
  REBALANCE_OPTIONS,
  type RebalanceOption,
  type SimNewsPin,
  type SimSourceType,
  type SimStage,
  STAGE_TELEMETRY,
  visibleSimPins,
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
      {/* 100% thermal limit marker (100/120 = 83.3%) */}
      <span
        title="100% Thermal Limit"
        className="absolute top-0 bottom-0 w-0.5 bg-foreground"
        style={{ left: "83.3%" }}
      />
    </div>
  );
}

const STEP_LABELS: { stage: 1 | 2 | 3 | 4; label: string }[] = [
  { stage: 1, label: "SOCIAL" },
  { stage: 2, label: "BREACH" },
  { stage: 3, label: "TRIP" },
  { stage: 4, label: "SAFE" },
];

type SourceFilter = "all" | SimSourceType;

export function InterventionDrawer({
  stage,
  selectedPinId,
  previewOption,
  approvedOption,
  approvedAt,
  onSelectPin,
  onPreviewOption,
  onApproveOption,
  onReset,
}: {
  stage: SimStage;
  selectedPinId: string | null;
  previewOption: RebalanceOption | null;
  approvedOption: RebalanceOption | null;
  approvedAt: string | null;
  onSelectPin: (pin: SimNewsPin) => void;
  onPreviewOption: (opt: RebalanceOption) => void;
  onApproveOption: (opt: RebalanceOption) => void;
  onReset: () => void;
}) {
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");

  const pins = useMemo(() => visibleSimPins(stage), [stage]);

  // Show newest posts first so operators immediately see the latest escalation
  const reversedPins = useMemo(() => [...pins].reverse(), [pins]);

  const counts = useMemo(() => {
    const c = { social: 0, local_news: 0, police_alert: 0, grid_telemetry: 0 };
    for (const p of pins) c[p.sourceType] += 1;
    return c;
  }, [pins]);

  const filteredPins = useMemo(
    () => (sourceFilter === "all" ? reversedPins : reversedPins.filter((p) => p.sourceType === sourceFilter)),
    [reversedPins, sourceFilter],
  );

  const inspectedPin = useMemo(
    () => pins.find((p) => p.id === selectedPinId) ?? reversedPins[0] ?? null,
    [pins, reversedPins, selectedPinId],
  );

  if (stage === 0) return null;

  const activeOption = approvedOption ?? previewOption ?? REBALANCE_OPTIONS[0];
  const baseTel = STAGE_TELEMETRY[stage];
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
      aria-label="Grid indicator HUD and signal context"
      className="absolute top-3 right-3 bottom-3 z-10 flex w-[348px] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-xl border border-border-strong bg-card text-card-foreground shadow-lg"
    >
      {/* 1. Compact Status LED + 4-Step Visual Escalation Bar */}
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
          <span className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-muted-foreground">
            SIM · {DROGENBOS_TARGET.plantName}
          </span>
        </div>

        <div className="mt-2 grid grid-cols-4 gap-1">
          {STEP_LABELS.map((step) => {
            const active = stage >= step.stage;
            const segColor =
              !active
                ? "bg-muted"
                : step.stage === 4
                  ? "bg-balanced"
                  : step.stage === 3
                    ? "bg-critical"
                    : step.stage === 2
                      ? "bg-warning"
                      : "bg-primary";
            return (
              <div key={step.stage} className="space-y-0.5">
                <div className={`h-1.5 w-full rounded-full transition-colors ${segColor}`} />
                <div className="text-center font-mono text-[9px] font-semibold tracking-tight text-foreground-soft">
                  {step.label}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. Live SCADA Telemetry Indicators */}
      <div className="shrink-0 border-b border-border bg-background px-3 py-2">
        <div className="flex items-center justify-between text-[10.5px]">
          <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-wide text-muted-foreground">
            <Activity className="size-3" />
            Peak 380 kV
          </span>
          <span
            className={`font-mono text-xs font-bold ${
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

        <div className="mt-1.5 grid grid-cols-4 gap-1 text-center">
          <div className="rounded border border-border bg-card py-1">
            <div className="font-mono text-[8.5px] uppercase text-muted-foreground">Freq</div>
            <div
              className={`font-mono text-[11px] font-bold ${
                stage === 3 ? "text-critical" : stage === 2 ? "text-warning" : "text-foreground"
              }`}
            >
              {baseTel.freqHz.toFixed(2)}
            </div>
          </div>
          <div className="rounded border border-border bg-card py-1">
            <div className="font-mono text-[8.5px] uppercase text-muted-foreground">Delta</div>
            <div
              className={`font-mono text-[11px] font-bold ${
                baseTel.mwDelta < -100
                  ? "text-critical"
                  : baseTel.mwDelta < 0
                    ? "text-warning"
                    : "text-balanced"
              }`}
            >
              {baseTel.mwDelta === 0 ? "0 MW" : `${baseTel.mwDelta}`}
            </div>
          </div>
          <div className="rounded border border-border bg-card py-1">
            <div className="font-mono text-[8.5px] uppercase text-muted-foreground">VoLL/h</div>
            <div
              className={`font-mono text-[11px] font-bold ${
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
            <div className="font-mono text-[8.5px] uppercase text-muted-foreground">Posts</div>
            <div
              className={`font-mono text-[11px] font-bold ${
                tone === "critical"
                  ? "text-critical"
                  : tone === "warning"
                    ? "text-warning"
                    : tone === "balanced"
                      ? "text-balanced"
                      : "text-primary"
              }`}
            >
              {pins.length}
            </div>
          </div>
        </div>
      </div>

      {/* 3. Main Body: Rebalance Matrix (Stage 3/4) + Message Context Stream */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* Stage 3: Scannable Rebalancing Indicator Matrix */}
        {stage === 3 ? (
          <section className="shrink-0 space-y-1.5 border-b border-border bg-critical-subtle px-3 py-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-critical">
                <Zap className="size-3" />
                Intervene · Select Reroute
              </span>
              <span className="rounded bg-card px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-critical">
                2 LINES &gt;100%
              </span>
            </div>

            <div className="space-y-1">
              {REBALANCE_OPTIONS.map((opt) => {
                const isSelected = activeOption?.id === opt.id;
                return (
                  <div
                    key={opt.id}
                    onClick={() => onPreviewOption(opt)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") onPreviewOption(opt);
                    }}
                    className={`cursor-pointer rounded-md border px-2 py-1.5 transition-colors ${
                      isSelected
                        ? "border-balanced bg-card ring-1 ring-balanced"
                        : "border-border bg-card hover:border-border-strong"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={`flex size-4 shrink-0 items-center justify-center rounded font-mono text-[10px] font-bold ${
                            isSelected
                              ? "bg-balanced text-balanced-foreground"
                              : "bg-muted text-foreground"
                          }`}
                        >
                          {opt.code}
                        </span>
                        <span className="truncate text-[11px] font-semibold text-foreground">
                          {opt.shortLabel}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px]">
                        <span className="inline-flex items-center gap-0.5 text-muted-foreground">
                          <Clock className="size-2.5" />
                          {opt.dispatchTimeMinutes}m
                        </span>
                        <span className="text-foreground-soft">€{opt.estimatedCostMeurPerHr.toFixed(2)}M</span>
                        <span className="font-bold text-balanced">{opt.maxLoadingAfterPct}%</span>
                      </div>
                    </div>

                    <div className="mt-1">
                      <ThermalBar pct={opt.maxLoadingAfterPct} tone="balanced" />
                    </div>

                    {isSelected ? (
                      <Button
                        size="sm"
                        className="mt-1.5 h-6 w-full gap-1 bg-balanced text-[10.5px] font-bold text-balanced-foreground hover:bg-balanced"
                        onClick={(e) => {
                          e.stopPropagation();
                          onApproveOption(opt);
                        }}
                      >
                        <Check className="size-3" />
                        Confirm &amp; Balance ({opt.code})
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Stage 4: Compact Balanced Card */}
        {stage === 4 && approvedOption ? (
          <section className="shrink-0 space-y-1.5 border-b border-balanced-border bg-balanced-subtle px-3 py-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 font-bold text-balanced">
                <CheckCircle2 className="size-3.5" />
                {approvedOption.code} · {approvedOption.shortLabel}
              </span>
              {approvedAt ? (
                <span className="font-mono text-[9.5px] text-muted-foreground">{approvedAt}</span>
              ) : null}
            </div>
            <div className="flex items-center justify-between gap-1.5 font-mono text-[10px]">
              <span className="rounded border border-balanced-border bg-card px-1.5 py-0.5 font-bold text-balanced">
                {approvedOption.maxLoadingAfterPct}% Load
              </span>
              <span className="rounded border border-balanced-border bg-card px-1.5 py-0.5 font-bold text-balanced">
                €{(approvedOption.avoidedVollMeurPerHr - approvedOption.estimatedCostMeurPerHr).toFixed(2)}M/h saved
              </span>
              <Button size="xs" variant="outline" onClick={onReset} className="h-6 text-[10px]">
                Reset
              </Button>
            </div>
          </section>
        ) : null}

        {/* 4. Signal Volume Filter + Selected Message Context Inspector */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-3 py-2">
          {/* Source Category Indicator Pills */}
          <div className="flex shrink-0 flex-wrap items-center gap-1">
            {(
              [
                ["all", `All ${pins.length}`],
                ["social", `💬 ${counts.social}`],
                ["local_news", `📰 ${counts.local_news}`],
                ["police_alert", `🚨 ${counts.police_alert}`],
                ["grid_telemetry", `⚡ ${counts.grid_telemetry}`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSourceFilter(key)}
                className={`cursor-pointer rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                  sourceFilter === key
                    ? "border-primary-border bg-primary-subtle text-primary"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Active Message Context Inspector (shows selected post's message context) */}
          {inspectedPin ? (
            <div className="mt-2 shrink-0 rounded-lg border border-border-strong bg-background p-2 text-[11px]">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`flex size-4 shrink-0 items-center justify-center rounded-full font-mono text-[9px] font-bold ${
                      stage === 3
                        ? "bg-critical text-critical-foreground"
                        : stage === 2
                          ? "bg-warning text-warning-foreground"
                          : stage === 4
                            ? "bg-balanced text-balanced-foreground"
                            : "bg-primary text-primary-foreground"
                    }`}
                  >
                    {inspectedPin.index}
                  </span>
                  <span className="truncate font-semibold text-foreground">
                    {inspectedPin.sourceLabel}
                  </span>
                  <span
                    className={`shrink-0 rounded px-1 py-0.25 font-mono text-[8.5px] font-bold uppercase ${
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
                <span className="shrink-0 font-mono text-[9.5px] text-muted-foreground">
                  {inspectedPin.timestampOffset}
                </span>
              </div>

              <p className="mt-1.5 leading-4 text-foreground">&ldquo;{inspectedPin.context}&rdquo;</p>

              <div className="mt-1.5 flex items-center justify-between font-mono text-[9.5px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="size-2.5" />
                  {inspectedPin.neighborhood} · {inspectedPin.distanceKm} km from plant
                </span>
                <span>Click any dot or row</span>
              </div>
            </div>
          ) : null}

          {/* Scrollable Live Stream of 34 / 58 / 72 Posts with Message Excerpt */}
          <div className="mt-2 min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
            {filteredPins.map((pin) => {
              const isSelected = inspectedPin?.id === pin.id;
              const dotColor =
                stage === 3
                  ? "bg-critical"
                  : stage === 2
                    ? "bg-warning"
                    : stage === 4
                      ? "bg-balanced"
                      : "bg-primary";

              return (
                <button
                  key={pin.id}
                  type="button"
                  onClick={() => onSelectPin(pin)}
                  className={`w-full cursor-pointer rounded-md border px-2 py-1.5 text-left transition-colors ${
                    isSelected
                      ? "border-primary-border bg-primary-subtle"
                      : "border-border bg-card hover:bg-muted"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span className={`size-2 shrink-0 rounded-full ${dotColor}`} />
                    <span className="text-muted-foreground">
                      <PinSourceIcon type={pin.sourceType} />
                    </span>
                    <span className="font-mono text-[9.5px] font-semibold text-foreground-soft">
                      {pin.sourceLabel}
                    </span>
                    <span className="truncate text-[10.5px] font-semibold text-foreground">
                      · {pin.shortTag}
                    </span>
                    <span className="ml-auto shrink-0 font-mono text-[9px] text-muted-foreground">
                      {pin.timestampOffset}
                    </span>
                  </div>
                  <p className="mt-0.5 line-clamp-1 text-[10.5px] text-muted-foreground">
                    {pin.context}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </aside>
  );
}
