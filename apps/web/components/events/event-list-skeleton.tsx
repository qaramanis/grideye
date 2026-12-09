// The loading state of the event list: the shape of the cards, with no data.
import { Skeleton } from "@/components/ui/skeleton";

export function EventListSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-4">
      <span className="sr-only">The events load.</span>
      <Skeleton className="h-5 w-80 max-w-full" />
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="rounded-xl border bg-card p-4 sm:p-5">
          <div className="flex gap-2">
            <Skeleton className="h-5 w-24" />
            <Skeleton className="h-5 w-12" />
            <Skeleton className="ml-auto h-4 w-40" />
          </div>
          <Skeleton className="mt-4 h-6 w-4/5" />
          <Skeleton className="mt-3 h-4 w-2/5" />
          <div className="mt-5 space-y-2 border-t pt-3">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        </div>
      ))}
    </div>
  );
}
