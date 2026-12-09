// The loading state of the event list: the shape of the cards, with no data.
import { Skeleton } from "@/components/ui/skeleton";

export function EventListSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-4">
      <span className="sr-only">The events load.</span>
      <Skeleton className="h-5 w-80 max-w-full" />
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="overflow-hidden rounded-xl border bg-card">
          <div className="p-4 sm:p-5">
            <div className="flex gap-2">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-5 w-12" />
              <Skeleton className="ml-auto h-4 w-40" />
            </div>
            <Skeleton className="mt-4 h-6 w-4/5" />
            <Skeleton className="mt-3 h-4 w-2/5" />
          </div>
          {/* The sources panel is forest: its lines are teal. */}
          <div className="space-y-2 bg-secondary px-4 py-3 sm:px-5">
            <Skeleton className="h-4 w-full bg-background/50" />
            <Skeleton className="h-4 w-3/4 bg-background/50" />
          </div>
        </div>
      ))}
    </div>
  );
}
