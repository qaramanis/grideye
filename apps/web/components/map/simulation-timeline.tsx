"use client";

import { CheckCircle2, Pause, Play, ShieldAlert } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import {
  ESCALATION_MINUTE,
  INTERVENTION_MINUTE,
  MAX_TIMELINE_MINUTE,
  type SimStage,
  type SimulationScenario,
} from "./attack-simulation";

/**
 * Cloudflare-style bottom timeline scrubber for the Map:
 * - Shows incremental elapsed time (T+00m .. T+21m) as posts arrive gradually rather than all at once.
 * - Displays per-minute post-arrival histogram bars (blue -> orange -> crimson red).
 * - Highlights the exact T+09m Escalation tick and T+17m Mandatory Intervention threshold marker.
 */
export function SimulationTimeline({
  cover,
  scenario,
  stage,
  elapsedMin,
  visibleCount,
  autoPlay,
  playbackSpeed,
  approvedAtMinute,
  onTogglePlay,
  onToggleSpeed,
  onScrub,
}: {
  cover: string;
  scenario: SimulationScenario;
  stage: SimStage;
  elapsedMin: number;
  visibleCount: number;
  autoPlay: boolean;
  playbackSpeed: 1 | 2;
  approvedAtMinute: number | null;
  onTogglePlay: () => void;
  onToggleSpeed: () => void;
  onScrub: (minute: number) => void;
}) {
  // Compute exact posts arriving at each minute (0..21) for the sparkline histogram
  const buckets = useMemo(() => {
    const counts = Array.from({ length: MAX_TIMELINE_MINUTE + 1 }, () => 0);
    for (const p of scenario.pins) {
      const m = Math.max(0, Math.min(MAX_TIMELINE_MINUTE, p.minute));
      counts[m] = (counts[m] ?? 0) + 1;
    }
    const maxCount = Math.max(1, ...counts);
    return counts.map((count, minute) => ({
      minute,
      count,
      heightPct: Math.max(18, Math.round((count / maxCount) * 100)),
    }));
  }, [scenario]);

  if (stage === 0) return null;

  const totalPosts = scenario.pins.length;
  const elapsedLabel = `T+${String(elapsedMin).padStart(2, "0")}m`;
  const interventionLeftPct = (INTERVENTION_MINUTE / MAX_TIMELINE_MINUTE) * 100;
  const escalationLeftPct = (ESCALATION_MINUTE / MAX_TIMELINE_MINUTE) * 100;
  const currentLeftPct = (elapsedMin / MAX_TIMELINE_MINUTE) * 100;

  const clockTone =
    stage === 3
      ? "border-critical-border bg-critical-subtle text-critical"
      : stage === 2
        ? "border-warning-border bg-warning-subtle text-warning"
        : stage === 4
          ? "border-balanced-border bg-balanced-subtle text-balanced"
          : "border-primary-border bg-primary-subtle text-primary";

  const handlePlayClick = () => {
    if (!autoPlay && elapsedMin >= MAX_TIMELINE_MINUTE && stage !== 4) {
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
      {/* Top Row: Playback, Incremental Clock, Post Volume & Intervention Jump */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button
            size="xs"
            variant={autoPlay ? "secondary" : "default"}
            onClick={handlePlayClick}
            disabled={stage === 4}
            className="h-6 gap-1 px-2 text-[11px]"
          >
            {autoPlay ? <Pause className="size-3" /> : <Play className="size-3" />}
            {autoPlay ? "Pause" : elapsedMin >= MAX_TIMELINE_MINUTE ? "Replay" : "Play"}
          </Button>

          <span
            className={`rounded border px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums ${clockTone}`}
          >
            {elapsedLabel} / T+{MAX_TIMELINE_MINUTE}m
          </span>

          <span className="font-mono text-[11px] font-semibold tabular-nums text-foreground-soft">
            {visibleCount}
            <span className="text-muted-foreground"> / {totalPosts} posts</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {stage === 4 && approvedAtMinute != null ? (
            <span className="inline-flex items-center gap-1 rounded border border-balanced-border bg-balanced-subtle px-2 py-0.5 font-mono text-[10px] font-bold text-balanced">
              <CheckCircle2 className="size-3" />
              Balanced @ T+{String(approvedAtMinute).padStart(2, "0")}m
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onScrub(INTERVENTION_MINUTE)}
              className={`inline-flex cursor-pointer items-center gap-1 rounded border px-2 py-0.5 font-mono text-[10px] font-bold transition-colors ${
                elapsedMin >= INTERVENTION_MINUTE
                  ? "border-critical-border bg-critical text-critical-foreground"
                  : "border-critical-border bg-critical-subtle text-critical hover:bg-critical-subtle-hover"
              }`}
            >
              <ShieldAlert className="size-3" />
              Intervention @ T+{INTERVENTION_MINUTE}m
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

      {/* Center: Per-Minute Signal Arrival Histogram + Scrubbable Track + Milestone Flags */}
      <div className="relative mt-2.5 pt-3.5 pb-4">
        {/* Milestone Callout Labels above track */}
        <span
          className="pointer-events-none absolute top-0 -translate-x-1/2 font-mono text-[9px] font-semibold text-warning whitespace-nowrap"
          style={{ left: `${escalationLeftPct}%` }}
        >
          T+0{ESCALATION_MINUTE}m Escalate
        </span>
        <span
          className="pointer-events-none absolute top-0 -translate-x-1/2 rounded bg-critical-subtle px-1 font-mono text-[9px] font-bold text-critical whitespace-nowrap"
          style={{ left: `${interventionLeftPct}%` }}
        >
          ⚡ T+{INTERVENTION_MINUTE}m Intervene
        </span>

        {/* Per-Minute Histogram Bars */}
        <div className="relative flex h-7 items-end gap-[3px]">
          {/* Vertical dashed marker at Escalation (T+09m) */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-0 bottom-0 z-10 w-px border-l border-dashed border-warning"
            style={{ left: `${escalationLeftPct}%` }}
          />
          {/* Vertical solid crimson line at Mandatory Intervention (T+17m) */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -top-0.5 bottom-0 z-10 w-[2px] bg-critical"
            style={{ left: `${interventionLeftPct}%` }}
          />

          {buckets.map((b) => {
            const reached = b.minute <= elapsedMin || stage === 4;
            const barColor = !reached
              ? "bg-muted hover:bg-border-strong"
              : stage === 4
                ? "bg-balanced"
                : b.minute >= INTERVENTION_MINUTE
                  ? "bg-critical"
                  : b.minute >= ESCALATION_MINUTE
                    ? "bg-warning"
                    : "bg-primary";

            return (
              <button
                key={b.minute}
                type="button"
                title={`T+${String(b.minute).padStart(2, "0")}m · +${b.count} posts`}
                onClick={() => onScrub(b.minute)}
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
            aria-label="Scrub incident timeline in minutes"
            min={0}
            max={MAX_TIMELINE_MINUTE}
            step={1}
            value={stage === 4 ? MAX_TIMELINE_MINUTE : elapsedMin}
            onChange={(e) => onScrub(Number(e.target.value))}
            className="absolute -inset-y-2 inset-x-0 h-5 w-full cursor-pointer opacity-0"
          />
        </div>

        {/* Bottom Time Ticks */}
        <div className="pointer-events-none absolute right-0 bottom-0 left-0 flex items-center justify-between font-mono text-[9px] tabular-nums text-muted-foreground">
          <span>T+00m (1st signal)</span>
          <span>T+05m</span>
          <span className="font-semibold text-warning">T+09m</span>
          <span>T+13m</span>
          <span className="font-bold text-critical">T+17m</span>
          <span>T+{MAX_TIMELINE_MINUTE}m</span>
        </div>
      </div>
    </div>
  );
}
