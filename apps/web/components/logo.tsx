import { cn } from "@/lib/utils";

const EYE_PATH =
  "M0 16A36.782 36.782 0 0 1 60 16A54.5 54.5 0 0 0 0 16ZM60 16A36.782 36.782 0 0 1 0 16A44.173 44.173 0 0 0 60 16ZM21 14.5A9 9 0 1 1 39 14.5A9 9 0 1 1 21 14.5Z";

/** The GRIDEYE mark styled with Cloudflare Tangerine accent by default. */
export function LogoMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      viewBox="0 0 60 32"
      fill="currentColor"
      className={cn("h-4 w-7.5 shrink-0 text-brand-orange", className)}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <path d={EYE_PATH} />
    </svg>
  );
}

/** The eye and the crisp Cloudflare-style wordmark. */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark />
      <span className="text-[0.95rem] font-bold tracking-[0.04em] text-foreground">GRIDEYE</span>
    </span>
  );
}
