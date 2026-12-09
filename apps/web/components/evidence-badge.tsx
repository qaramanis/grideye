// The evidence status of an event (CLAUDE.md §11). Code rules set it (evidence-v1): a syndicated copy
// and a social post never corroborate. An unverified item shows UNVERIFIED.
// Colours (palette of globals.css): leaf = sources support the event, sand = caution. A filled badge is
// the strong end of each pair. The label always says the status, so colour is never the only signal.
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
    className: "bg-brand-leaf text-brand-teal",
  },
  corroborated: {
    label: "Corroborated",
    definition: "Two or more independent publishers reported it. Copies do not count.",
    className: "border-brand-leaf text-brand-leaf",
  },
  unverified: {
    label: "UNVERIFIED",
    definition: "One publisher reported it, and no independent source confirms it.",
    className: "border-brand-sand text-brand-sand",
  },
  disputed: {
    label: "Disputed",
    definition: "The sources disagree: one source denies what another source reports.",
    className: "bg-brand-sand text-brand-teal",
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
