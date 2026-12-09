// The top bar (the bloom.ai pattern). It stays at the top of the page, and its left edge follows the
// width of the sidebar. It has the colours of the sidebar (the `sidebar` tokens), so the two make one
// frame. It is solid: a translucent bar changes colour when the page scrolls under it.
//   Desktop: the sidebar button and the UTC clock on the left, the grid scope on the right.
//   Phone: the sidebar is a sheet, so the logo is on the left and the sidebar button is on the right.
import Link from "next/link";
import { Logo } from "@/components/logo";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { UtcClock } from "@/components/utc-clock";

const SCOPE_CHIP =
  "rounded-md bg-sidebar-accent px-1.5 py-0.5 font-mono text-[0.68rem] font-medium tracking-wide text-sidebar-accent-foreground";

export function TopBar() {
  return (
    <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-3 border-b border-sidebar-border bg-sidebar px-3 text-sidebar-foreground">
      <Link
        href="/"
        className="rounded-md px-1 text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring md:hidden"
      >
        <Logo />
      </Link>
      {/* The ghost button has a mist hover fill and a cyan focus border: on slate, use the fill and
          the ring of the sidebar entries. */}
      <SidebarTrigger className="ml-auto text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:border-transparent focus-visible:ring-2 focus-visible:ring-sidebar-ring aria-expanded:bg-sidebar-accent aria-expanded:text-sidebar-accent-foreground md:ml-0" />
      <UtcClock className="hidden text-sidebar-foreground md:block" />
      <p className="ml-auto hidden items-center gap-2 text-xs md:flex">
        <span className="sr-only">Grid scope: </span>
        <span>Elia Group area</span>
        <span title="Elia: the transmission system operator of Belgium." className={SCOPE_CHIP}>
          Elia · BE
        </span>
        <span
          title="50Hertz: the transmission system operator of north-east Germany."
          className={SCOPE_CHIP}
        >
          50Hertz · DE
        </span>
      </p>
    </header>
  );
}
