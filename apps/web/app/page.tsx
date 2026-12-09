// Home: the map (the map-first layout of the demetra project, TASKS.md T7.8). The event list is on
// `/events` (app/(pages)/events/page.tsx).
import { MapShell } from "@/components/map/map-shell";

export default function HomePage() {
  return (
    <>
      <h1 className="sr-only">Map of the Elia Group area</h1>
      <MapShell />
    </>
  );
}
