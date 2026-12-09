// The loading state of the event list: the shape of the sentence, the controls and the events, with no
// data.
import { Skeleton } from "@/components/ui/skeleton";

export function EventListSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">The events load.</span>
      <Skeleton className="mt-3 h-5 w-64 max-w-full" />
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Skeleton className="h-8 w-44 rounded-lg" />
        <Skeleton className="h-8 w-[11.75rem] rounded-lg sm:ml-auto" />
        <Skeleton className="h-8 w-[11.75rem] rounded-lg max-sm:hidden" />
      </div>
      <div className="mt-6">
        <Skeleton className="my-2.5 h-5 w-24" />
        <div className="divide-y overflow-hidden rounded-xl border bg-card">
          {Array.from({ length: count }, (_, index) => (
            <div key={index} className="px-5 py-5 sm:px-6 sm:py-6">
              <div className="flex justify-between gap-4">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-4 w-28" />
              </div>
              <Skeleton className="mt-2.5 h-5 w-4/5" />
              <Skeleton className="mt-3 h-4 w-full max-w-[60ch]" />
              <Skeleton className="mt-2 h-4 w-3/5" />
              <div className="mt-5 space-y-2.5">
                <Skeleton className="h-4 w-4/5" />
                <Skeleton className="h-4 w-2/5" />
                <Skeleton className="h-4 w-1/2" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
