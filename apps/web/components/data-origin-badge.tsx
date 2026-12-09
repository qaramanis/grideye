// Each record shows where its data comes from (CLAUDE.md §10, §11): model output and synthetic data must
// never look like real data.
import type { DataOrigin } from "@grideye/shared";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

const ORIGINS: Record<DataOrigin, { label: string; definition: string; className: string }> = {
  live: {
    label: "live",
    definition: "Live data: collected from a public source by the pipeline.",
    className: "border-emerald-600/30 text-emerald-700 dark:text-emerald-400",
  },
  reference: {
    label: "reference",
    definition: "Reference data: a published data set, loaded one time.",
    className: "border-sky-600/30 text-sky-700 dark:text-sky-400",
  },
  model: {
    label: "model",
    definition: "Model output: calculated by GRIDEYE. It is not a measured value.",
    className: "border-violet-600/30 text-violet-700 dark:text-violet-400",
  },
  synthetic: {
    label: "synthetic",
    definition: "Synthetic data: made for a test or a demonstration. It is not real.",
    className: "border-fuchsia-600/30 text-fuchsia-700 dark:text-fuchsia-400",
  },
};

export function DataOriginBadge({ origin, className }: { origin: DataOrigin; className?: string }) {
  const item = ORIGINS[origin];
  return (
    <Badge
      variant="outline"
      title={item.definition}
      className={cn("font-mono text-[0.7rem] uppercase tracking-wide", item.className, className)}
    >
      <span className="sr-only">Data origin: </span>
      {item.label}
    </Badge>
  );
}
