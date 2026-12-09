// The evidence status of an event (CLAUDE.md §11). Code rules set it (evidence-v1): a syndicated copy
// and a social post never corroborate. An unverified item shows UNVERIFIED.
import type { EvidenceStatus } from "@grideye/shared";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

export const EVIDENCE: Record<
  EvidenceStatus,
  { label: string; definition: string; className: string }
> = {
  confirmed: {
    label: "Confirmed",
    definition: "An official source (a regulator, a TSO or an EU body) published it.",
    className:
      "border-emerald-600/20 bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  },
  corroborated: {
    label: "Corroborated",
    definition: "Two or more independent publishers reported it. Copies do not count.",
    className: "border-sky-600/20 bg-sky-50 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  },
  unverified: {
    label: "UNVERIFIED",
    definition: "One publisher reported it, and no independent source confirms it.",
    className:
      "border-amber-600/30 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
  },
  disputed: {
    label: "Disputed",
    definition: "The sources disagree: one source denies what another source reports.",
    className: "border-red-600/30 bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-300",
  },
};

export function EvidenceBadge({
  status,
  className,
}: {
  status: EvidenceStatus;
  className?: string;
}) {
  const item = EVIDENCE[status];
  return (
    <Badge variant="outline" title={item.definition} className={cn(item.className, className)}>
      <span className="sr-only">Evidence: </span>
      {item.label}
    </Badge>
  );
}
