import { cn } from "@/lib/utils";

// The GRIDEYE mark: one eye, drawn with exact circular arcs. The lids meet in sharp tips. The upper
// lid is heavier than the lower lid, and the pupil sits a little under the upper lid. The drawing is
// 60 units wide and 32 units high, in one colour (currentColor). The favicon in `app/icon.svg` has
// heavier lids for small sizes. The files in `public/brand/` have the same drawing.
const EYE_PATH =
  "M0 16A36.782 36.782 0 0 1 60 16A54.5 54.5 0 0 0 0 16ZM60 16A36.782 36.782 0 0 1 0 16A44.173 44.173 0 0 0 60 16ZM21 14.5A9 9 0 1 1 39 14.5A9 9 0 1 1 21 14.5Z";

/** The eye only. It is decorative by default: give `title` when no text names the app next to it. */
export function LogoMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      viewBox="0 0 60 32"
      fill="currentColor"
      className={cn("h-4 w-7.5 shrink-0", className)}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <path d={EYE_PATH} />
    </svg>
  );
}

/** The eye and the name. Both take the text colour of the parent. */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark />
      <span className="text-[0.95rem] font-semibold tracking-[0.04em]">GRIDEYE</span>
    </span>
  );
}
