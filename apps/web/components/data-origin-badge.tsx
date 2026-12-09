// Each record shows where its data comes from (CLAUDE.md §10, §11): model output and synthetic data must
// never look like real data. So live data is leaf, reference data is neutral, and model output and
// synthetic data are sand (the caution colour of the palette). Synthetic data also has a dashed border.
import type { DataOrigin } from "@grideye/shared";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

const ORIGINS: Record<DataOrigin, { label: string; definition: string; className: string }> = {
  live: {
    label: "live",
    definition: "Live data: collected from a public source by the pipeline.",
    className: "border-brand-leaf/60 text-brand-leaf",
  },
  reference: {
    label: "reference",
    definition: "Reference data: a published data set, loaded one time.",
    className: "border-border text-muted-foreground",
  },
  model: {
    label: "model",
    definition: "Model output: calculated by GRIDEYE. It is not a measured value.",
    className: "border-brand-sand/60 text-brand-sand",
  },
  synthetic: {
    label: "synthetic",
    definition: "Synthetic data: made for a test or a demonstration. It is not real.",
    className: "border-dashed border-brand-sand text-brand-sand",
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
