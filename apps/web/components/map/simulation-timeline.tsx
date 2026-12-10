"use client";

import { CheckCircle2, Pause, Play, ShieldAlert } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import {
  formatScenarioElapsed,
  formatScenarioStepClock,
  type SimStage,
  type SimulationScenario,
} from "./attack-simulation";

/**
 * Cloudflare-style realistic bottom timeline scrubber for the Map:
 * - Uses realistic per-scenario horizons (4h physical attack, 12h maritime sabotage, 24h winter icing storm).
 * - Displays an organic accelerating post-arrival histogram (slow early trickle -> corroboration -> sharp fault spike).
 * - Highlights exact CET wall-clock times, early-warning lead time, and the Mandatory Intervention threshold.
 */
export function SimulationTimeline({
  cover,
  scenario,
  stage,
  elapsedStep,
  visibleCount,
  autoPlay,
  playbackSpeed,
  approvedAtStep,
  onTogglePlay,
  onToggleSpeed,
  onScrub,
}: {
  cover: string;
  scenario: SimulationScenario;
  stage: SimStage;
  elapsedStep: number;
  visibleCount: number;
  autoPlay: boolean;
  playbackSpeed: 1 | 2;
  approvedAtStep: number | null;
  onTogglePlay: () => void;
  onToggleSpeed: () => void;
  onScrub: (step: number) => void;
}) {
  const tl = scenario.timeline;

  const buckets = useMemo(() => {
    const counts = Array.from({ length: tl.maxStep + 1 }, () => 0);
    for (const p of scenario.pins) {
      const s = Math.max(0, Math.min(tl.maxStep, p.step));
      counts[s] = (counts[s] ?? 0) + 1;
    }
    const maxCount = Math.max(1, ...counts);
    return counts.map((count, step) => ({
      step,
      count,
      clock: formatScenarioStepClock(tl, step),
      heightPct: count === 0 ? 8 : Math.max(18, Math.round((count / maxCount) * 100)),
    }));
  }, [scenario, tl]);

  if (stage === 0) return null;

  const totalPosts = scenario.pins.length;
  const currentClock = formatScenarioStepClock(tl, stage === 4 ? tl.maxStep : elapsedStep);
  const currentElapsed = formatScenarioElapsed(tl, stage === 4 ? tl.maxStep : elapsedStep);
  const escClock = formatScenarioStepClock(tl, tl.escalationStep);
  const intClock = formatScenarioStepClock(tl, tl.interventionStep);
  const startClock = formatScenarioStepClock(tl, 0);
  const endClock = formatScenarioStepClock(tl, tl.maxStep);
  const mid1Clock = formatScenarioStepClock(tl, Math.round(tl.maxStep * 0.25));

  const interventionLeftPct = (tl.interventionStep / tl.maxStep) * 100;
  const escalationLeftPct = (tl.escalationStep / tl.maxStep) * 100;
  const currentLeftPct = (elapsedStep / tl.maxStep) * 100;

  const clockTone =
    stage === 3
      ? "border-critical-border bg-critical-subtle text-critical"
      : stage === 2
        ? "border-warning-border bg-warning-subtle text-warning"
        : stage === 4
          ? "border-balanced-border bg-balanced-subtle text-balanced"
          : "border-primary-border bg-primary-subtle text-primary";

  const handlePlayClick = () => {
    if (!autoPlay && elapsedStep >= tl.maxStep && stage !== 4) {
      onScrub(0);
    }
    onTogglePlay();
  };

  return (
    <div
      role="region"
      aria-label="Incident signal timeline"
      style={{ left: `calc(${cover} + 0.75rem)` }}
      className="absolute right-[332px] bottom-3 z-20 rounded-lg border border-border-strong bg-card px-3 py-2 text-xs text-card-foreground shadow-sm max-lg:right-3 max-md:left-3"
    >
      {/* Top Row: Playback, Realistic CET Clock, Lead Time & Intervention Jump */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="xs"
            variant={autoPlay ? "secondary" : "default"}
            onClick={handlePlayClick}
            disabled={stage === 4}
            className="h-6 gap-1 px-2 text-[11px]"
          >
            {autoPlay ? <Pause className="size-3" /> : <Play className="size-3" />}
            {autoPlay ? "Pause" : elapsedStep >= tl.maxStep ? "Replay" : "Play"}
          </Button>

          <span
            className={`rounded border px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums ${clockTone}`}
          >
            {currentClock} CET <span className="font-normal">({currentElapsed})</span>
          </span>

          <span className="font-mono text-[11px] font-semibold tabular-nums text-foreground-soft">
            {visibleCount}
            <span className="text-muted-foreground"> / {totalPosts} posts</span>
          </span>

          <span className="hidden rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground xl:inline">
            {tl.leadTimeLabel}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {stage === 4 && approvedAtStep != null ? (
            <span className="inline-flex items-center gap-1 rounded border border-balanced-border bg-balanced-subtle px-2 py-0.5 font-mono text-[10px] font-bold text-balanced">
              <CheckCircle2 className="size-3" />
              Balanced @ {formatScenarioStepClock(tl, approvedAtStep)}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onScrub(tl.interventionStep)}
              className={`inline-flex cursor-pointer items-center gap-1 rounded border px-2 py-0.5 font-mono text-[10px] font-bold transition-colors ${
                elapsedStep >= tl.interventionStep
                  ? "border-critical-border bg-critical text-critical-foreground"
                  : "border-critical-border bg-critical-subtle text-critical hover:bg-critical-subtle-hover"
              }`}
            >
              <ShieldAlert className="size-3" />
              Intervene @ {intClock}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleSpeed}
            title="Toggle playback speed"
            className="cursor-pointer rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] font-bold text-foreground-soft hover:bg-muted"
          >
            {playbackSpeed}x
          </button>
        </div>
      </div>

      {/* Center: Organic Signal Arrival Histogram + Scrubbable Track + Realistic Milestones */}
      <div className="relative mt-2.5 pt-3.5 pb-4">
        <span
          className="pointer-events-none absolute top-0 -translate-x-1/2 font-mono text-[9px] font-semibold text-warning whitespace-nowrap"
          style={{ left: `${escalationLeftPct}%` }}
        >
          {escClock} Escalate
        </span>
        <span
          className="pointer-events-none absolute top-0 -translate-x-1/2 rounded bg-critical-subtle px-1 font-mono text-[9px] font-bold text-critical whitespace-nowrap"
          style={{ left: `${interventionLeftPct}%` }}
        >
          ⚡ {intClock} Intervene
        </span>

        {/* Per-Step Post Arrival Bars */}
        <div className="relative flex h-7 items-end gap-[3px]">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-0 bottom-0 z-10 w-px border-l border-dashed border-warning"
            style={{ left: `${escalationLeftPct}%` }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -top-0.5 bottom-0 z-10 w-[2px] bg-critical"
            style={{ left: `${interventionLeftPct}%` }}
          />

          {buckets.map((b) => {
            const reached = b.step <= elapsedStep || stage === 4;
            const barColor = !reached
              ? "bg-muted hover:bg-border-strong"
              : stage === 4
                ? "bg-balanced"
                : b.step >= tl.interventionStep
                  ? "bg-critical"
                  : b.step >= tl.escalationStep
                    ? "bg-warning"
                    : "bg-primary";

            return (
              <button
                key={b.step}
                type="button"
                title={`${b.clock} CET · +${b.count} posts`}
                onClick={() => onScrub(b.step)}
                className="group flex h-full flex-1 cursor-pointer items-end"
              >
                <span
                  className={`w-full rounded-t-[2px] transition-all duration-200 ${barColor}`}
                  style={{ height: `${b.heightPct}%` }}
                />
              </button>
            );
          })}
        </div>

        {/* Continuous Progress Track + Native Range Scrubber */}
        <div className="relative mt-1 h-1.5 w-full rounded-full bg-muted">
          <div
            className={`h-full rounded-full transition-all duration-200 ${
              stage === 4
                ? "bg-balanced"
                : stage === 3
                  ? "bg-critical"
                  : stage === 2
                    ? "bg-warning"
                    : "bg-primary"
            }`}
            style={{ width: `${stage === 4 ? 100 : currentLeftPct}%` }}
          />
          <input
            type="range"
            aria-label="Scrub incident timeline"
            min={0}
            max={tl.maxStep}
            step={1}
            value={stage === 4 ? tl.maxStep : elapsedStep}
            onChange={(e) => onScrub(Number(e.target.value))}
            className="absolute -inset-y-2 inset-x-0 h-5 w-full cursor-pointer opacity-0"
          />
        </div>

        {/* Bottom Realistic Wall-Clock Ticks */}
        <div className="pointer-events-none absolute right-0 bottom-0 left-0 flex items-center justify-between font-mono text-[9px] tabular-nums text-muted-foreground">
          <span>{startClock} (1st signal)</span>
          <span>{mid1Clock}</span>
          <span className="font-semibold text-warning">{escClock}</span>
          <span className="font-bold text-critical">{intClock}</span>
          <span>{endClock} ({tl.windowLabel})</span>
        </div>
      </div>
    </div>
  );
}
