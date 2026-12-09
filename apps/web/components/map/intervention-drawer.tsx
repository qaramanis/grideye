"use client";

import { AlertTriangle, CheckCircle2, Radio, ShieldAlert, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DROGENBOS_TARGET,
  REBALANCE_OPTIONS,
  type RebalanceOption,
  type SimNewsPin,
  type SimStage,
  STAGE_META,
  visibleSimPins,
} from "./attack-simulation";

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
  if (stage === 0) return null;

  const meta = STAGE_META[stage];
  const pins = visibleSimPins(stage);
  const activeOption = approvedOption ?? previewOption ?? REBALANCE_OPTIONS[0];

  const headerTone =
    stage === 3
      ? "border-critical-border bg-critical-subtle text-critical"
      : stage === 2
        ? "border-warning-border bg-warning-subtle text-warning"
        : stage === 4
          ? "border-balanced-border bg-balanced-subtle text-balanced"
          : "border-primary-border bg-primary-subtle text-primary";

  return (
    <aside
      aria-label="Simulation and human intervention panel"
      className="absolute top-3 right-3 bottom-3 z-10 flex w-[370px] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-xl border border-border-strong bg-card text-card-foreground shadow-lg"
    >
      {/* Top Status Banner */}
      <div className={`border-b px-3.5 py-3 ${headerTone}`}>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wide uppercase">
            {stage === 3 ? (
              <ShieldAlert className="size-3.5 shrink-0" />
            ) : stage === 2 ? (
              <AlertTriangle className="size-3.5 shrink-0" />
            ) : stage === 4 ? (
              <CheckCircle2 className="size-3.5 shrink-0" />
            ) : (
              <Radio className="size-3.5 shrink-0" />
            )}
            {meta.badge}
          </span>
          <span className="rounded border border-model-border bg-model-subtle px-1.5 py-0.5 text-[10px] font-semibold text-model">
            SIMULATION · MODEL
          </span>
        </div>
        <h2 className="mt-1 text-sm font-semibold text-foreground">{meta.title}</h2>
        <p className="mt-0.5 text-xs leading-4 text-foreground-soft">{meta.subtitle}</p>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
        {/* Stage 3: Mandatory Human Intervention & Rebalancing Options */}
        {stage === 3 ? (
          <section className="space-y-2.5 rounded-lg border border-critical-border bg-critical-subtle p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-critical">
                <Zap className="size-3.5" />
                Human Intervention Required
              </div>
              <span className="font-mono text-[11px] font-semibold text-critical">
                -465 MW deficit
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-center">
              <div className="rounded border border-critical-border bg-card px-2 py-1.5">
                <div className="font-mono text-sm font-bold text-critical">112%</div>
                <div className="text-[10.5px] text-muted-foreground">Peak line load</div>
              </div>
              <div className="rounded border border-critical-border bg-card px-2 py-1.5">
                <div className="font-mono text-sm font-bold text-critical">2 lines</div>
                <div className="text-[10.5px] text-muted-foreground">Overloaded 380kV</div>
              </div>
              <div className="rounded border border-critical-border bg-card px-2 py-1.5">
                <div className="font-mono text-sm font-bold text-critical">€7.46M/h</div>
                <div className="text-[10.5px] text-muted-foreground">VoLL at risk</div>
              </div>
            </div>

            <div className="text-[11px] font-semibold text-foreground">
              Select a grid movement alternative to preview green reroute path &amp; rebalance:
            </div>

            <div className="space-y-2">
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
                    className={`cursor-pointer rounded-lg border p-2.5 transition-colors ${
                      isSelected
                        ? "border-balanced bg-card ring-1 ring-balanced"
                        : "border-border bg-card hover:border-border-strong"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-foreground">{opt.shortLabel}</span>
                      {opt.recommended ? (
                        <span className="shrink-0 rounded bg-balanced-subtle px-1.5 py-0.5 text-[10px] font-semibold text-balanced">
                          Recommended
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-[11px] leading-4 text-foreground-soft">{opt.summary}</p>
                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10.5px] text-muted-foreground">
                      <span>
                        Load: <b className="text-balanced">{opt.maxLoadingBeforePct}%→{opt.maxLoadingAfterPct}%</b>
                      </span>
                      <span>
                        Cost: <b className="text-foreground">€{opt.estimatedCostMeurPerHr.toFixed(2)}M/h</b>
                      </span>
                      <span>
                        ETA: <b className="text-foreground">{opt.dispatchTimeMinutes} min</b>
                      </span>
                    </div>
                    {isSelected ? (
                      <div className="mt-2 space-y-1.5 border-t border-border pt-2">
                        <p className="text-[10.5px] leading-4 text-muted-foreground">
                          <b className="text-foreground">Grid movement:</b> {opt.mechanism}
                        </p>
                        <p className="text-[10.5px] leading-4 text-muted-foreground">
                          <b className="text-foreground">Trade-off:</b> {opt.tradeoff}
                        </p>
                        <Button
                          size="sm"
                          className="mt-1 w-full bg-balanced text-balanced-foreground hover:bg-balanced"
                          onClick={(e) => {
                            e.stopPropagation();
                            onApproveOption(opt);
                          }}
                        >
                          Approve &amp; Balance Grid ({opt.shortLabel})
                        </Button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Stage 4: Balanced Confirmation Card */}
        {stage === 4 && approvedOption ? (
          <section className="space-y-2 rounded-lg border border-balanced-border bg-balanced-subtle p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-balanced">Human Intervention Confirmed</span>
              {approvedAt ? <span className="font-mono text-[10.5px] text-muted-foreground">{approvedAt}</span> : null}
            </div>
            <p className="text-xs font-medium text-foreground">{approvedOption.label}</p>
            <p className="text-[11px] leading-4 text-foreground-soft">{approvedOption.mechanism}</p>
            <div className="grid grid-cols-3 gap-1.5 pt-1 text-center">
              <div className="rounded border border-balanced-border bg-card px-2 py-1.5">
                <div className="font-mono text-sm font-bold text-balanced">
                  {approvedOption.maxLoadingAfterPct}%
                </div>
                <div className="text-[10px] text-muted-foreground">Peak load (safe)</div>
              </div>
              <div className="rounded border border-balanced-border bg-card px-2 py-1.5">
                <div className="font-mono text-sm font-bold text-balanced">0 MW</div>
                <div className="text-[10px] text-muted-foreground">Unserved load</div>
              </div>
              <div className="rounded border border-balanced-border bg-card px-2 py-1.5">
                <div className="font-mono text-sm font-bold text-balanced">
                  €{(approvedOption.avoidedVollMeurPerHr - approvedOption.estimatedCostMeurPerHr).toFixed(2)}M/h
                </div>
                <div className="text-[10px] text-muted-foreground">Net VoLL saved</div>
              </div>
            </div>
            <Button size="sm" variant="outline" className="w-full" onClick={onReset}>
              Return to Full Belgium View
            </Button>
          </section>
        ) : null}

        {/* Live Incoming News & Social Media Feed */}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              Incoming Signals ({pins.length}) · {DROGENBOS_TARGET.regionLabel}
            </h3>
            <span className="text-[10.5px] text-muted-foreground">Click pin to focus</span>
          </div>
          <div className="space-y-1.5">
            {[...pins].reverse().map((pin) => {
              const isSelected = selectedPinId === pin.id;
              const badgeCls =
                stage === 3
                  ? "bg-critical-subtle text-critical border-critical-border"
                  : stage === 2
                    ? "bg-warning-subtle text-warning border-warning-border"
                    : stage === 4
                      ? "bg-balanced-subtle text-balanced border-balanced-border"
                      : "bg-primary-subtle text-primary border-primary-border";
              return (
                <button
                  key={pin.id}
                  type="button"
                  onClick={() => onSelectPin(pin)}
                  className={`w-full rounded-lg border p-2.5 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? "border-primary bg-primary-subtle"
                      : "border-border bg-background hover:border-border-strong"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${badgeCls}`}>
                      {pin.evidenceStatus}
                    </span>
                    <span className="font-mono text-[10.5px] text-muted-foreground">
                      {pin.timestampOffset} · {pin.sourceLabel}
                    </span>
                  </div>
                  <div className="mt-1 font-medium text-foreground">{pin.headline}</div>
                  <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{pin.detail}</p>
                </button>
              );
            })}
          </div>
        </section>

        <p className="border-t border-border pt-2 text-[10.5px] leading-4 text-muted-foreground">
          Belgian VoLL benchmark: €{DROGENBOS_TARGET.vollEurMwh.toLocaleString()}/MWh (Commission Decision (EU) 2022/639).
          Social posts never corroborate alone; human operator confirmation is mandatory before dispatch.
        </p>
      </div>
    </aside>
  );
}
