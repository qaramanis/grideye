"use client";

// The PDF report of one scenario run (scenario-report-v1), in the title card of the scenario column.
// In the demo, "Open report" opens the PDF that GRIDEYE made and stored before the snapshot was taken
// (the engine built the content and the PDF, Claude wrote two short texts that code checked). A run with
// no stored report shows "PDF report" disabled: the demo has no engine to make one (demo/README.md).
//
// Motion: the box keeps one width in all states (the labels share one grid cell), and only the label
// changes: the new one fades in from a 2 px blur (200 ms, strong ease-out, the curve of reveal-text.tsx).
// Reduced motion: no blur, only the fade.
import { useQuery } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { NotInDemo } from "@/components/demo/not-in-demo";
import { Button, buttonVariants } from "@/components/ui/button";
import { scenarioReportQueries } from "@/lib/queries/scenario-reports";
import { cn } from "@/lib/utils";

type Face = "loading" | "idle" | "ready";
type Label = Exclude<Face, "loading">;

const LABELS: Record<Label, string> = {
  idle: "PDF report",
  ready: "Open report",
};
const LABEL_KEYS = Object.keys(LABELS) as Label[];

/** The fade of a label: opacity and a 2 px blur, no movement. */
const FADE =
  "transition-[opacity,filter] duration-200 ease-out-strong starting:opacity-0 starting:blur-[2px] motion-reduce:starting:blur-none";

/** The button transition of ui/button.tsx, with opacity, so that the disabled state fades. */
const BOX = "transition-[color,background-color,border-color,box-shadow,scale,opacity]";

/**
 * The two labels in one grid cell: the cell has the width of the longest label, so the box does not
 * jump when the label changes. While the stored report loads, no label shows (the box is there), so a
 * run with a report does not show "PDF report" first.
 */
function Labels({ face }: { face: Face }) {
  // The name for a screen reader while no label shows.
  const named = face === "loading" ? "idle" : face;
  return (
    <span className="grid">
      {LABEL_KEYS.map((key) => (
        <span
          key={key}
          aria-hidden={key !== named}
          className={cn(
            "col-start-1 row-start-1",
            FADE,
            key === face ? "opacity-100" : "opacity-0 blur-[2px] motion-reduce:blur-none",
          )}
        >
          {LABELS[key]}
        </span>
      ))}
    </span>
  );
}

export function ReportButton({ runId, disabled }: { runId: string; disabled: boolean }) {
  const stored = useQuery(scenarioReportQueries.report(runId));
  const report = stored.data?.report ?? null;
  const face: Face = report ? "ready" : stored.isPending ? "loading" : "idle";

  if (report) {
    // A plain link, not next/link: the target is a file of a route handler, not a page. While the
    // column changes the version, the link has no address and is dimmed.
    return (
      <a
        href={disabled ? undefined : report.pdfUrl}
        target="_blank"
        rel="noopener"
        aria-disabled={disabled || undefined}
        className={cn(
          buttonVariants({ variant: "outline", size: "lg" }),
          BOX,
          "aria-disabled:pointer-events-none aria-disabled:opacity-50",
        )}
      >
        <FileText data-icon="inline-start" aria-hidden="true" />
        <Labels face={face} />
      </a>
    );
  }
  const button = (
    <Button
      type="button"
      variant="outline"
      size="lg"
      disabled
      className={cn(BOX, face === "loading" ? "disabled:opacity-100" : undefined)}
    >
      <FileText data-icon="inline-start" aria-hidden="true" />
      <Labels face={face} />
    </Button>
  );
  // A run with no stored report: the demo makes none (no engine, no Claude).
  return face === "idle" ? <NotInDemo>{button}</NotInDemo> : button;
}
