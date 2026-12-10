// The loading state of the table of fetched items: the shape of the sentence, the table and the page
// controls, with no data.
import { Skeleton } from "@/components/ui/skeleton";

export function ArticleTableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">The fetched items load.</span>
      <Skeleton className="mt-3 h-5 w-[28rem] max-w-full" />
      <div className="mt-6 overflow-hidden rounded-xl border bg-card">
        <div className="h-9 border-b bg-secondary" />
        <div className="divide-y">
          {Array.from({ length: rows }, (_, index) => (
            <div key={index} className="flex gap-6 px-4 py-3">
              <Skeleton className="h-4 w-20 shrink-0" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 w-40 shrink-0 max-md:hidden" />
              <Skeleton className="h-4 w-32 shrink-0 max-md:hidden" />
            </div>
          ))}
        </div>
        <div className="flex justify-between border-t px-4 py-2.5">
          <Skeleton className="h-7 w-36" />
          <Skeleton className="h-7 w-56" />
        </div>
      </div>
    </div>
  );
}
