// The frame of the pages that are not the map (the route group `(pages)` does not change the URL): the
// page width, the padding and the footer. The live grid map (`app/monitoring/live-grid-map/page.tsx`)
// fills the area below the top bar, so it is not in this group.
import type { ReactNode } from "react";

export default function PagesLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col bg-background">
      <div className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 sm:px-6 sm:py-6">{children}</div>
      <footer className="border-t border-border bg-card">
        <div className="mx-auto grid w-full max-w-7xl gap-x-10 gap-y-2 px-4 py-4 text-xs leading-relaxed text-muted-foreground sm:grid-cols-2 sm:px-6">
          <p>
            <span className="font-medium text-foreground-soft">Prototype.</span> GRIDEYE does not
            replace operational grid-control or emergency systems.
          </p>
          <p>
            The events are live data, collected from public sources. A record that is model output,
            synthetic data or reference data shows a label. The confidence of an event shows how
            well its sources support it.
          </p>
        </div>
      </footer>
    </div>
  );
}
