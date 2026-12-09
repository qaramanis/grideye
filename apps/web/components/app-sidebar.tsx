"use client";

// The app sidebar (the bloom.ai pattern). On desktop it collapses to icons, and only the button in the
// top bar does that: there is no rail on its edge and no keyboard shortcut. On a phone it is a sheet.
import {
  type LucideIcon,
  Map as MapIcon,
  MessageSquareWarning,
  Newspaper,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { Logo } from "@/components/logo";
import { useSimulation } from "@/components/map/simulation-context";
import { ELIA_THREAT_INSTANCES } from "@/components/sources/media-enrichment";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";

const NAV_ITEMS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/", label: "Map", icon: MapIcon },
  { href: "/signals", label: "Signals", icon: MessageSquareWarning },
  { href: "/balancer", label: "Grid Balancer", icon: SlidersHorizontal },
  { href: "/sources", label: "Media Sources", icon: ShieldCheck },
  { href: "/events", label: "Events", icon: Newspaper },
];

function isCurrent(href: string, pathname: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/** The entries. `pathname` is null in the static shell: then no entry is marked. */
function SidebarNavMenu({ pathname }: { pathname: string | null }) {
  const { isMobile, setOpenMobile } = useSidebar();
  const { simStage, visiblePins } = useSimulation();

  const stageTone =
    simStage === 3
      ? "bg-critical text-critical-foreground"
      : simStage === 2
        ? "bg-warning text-warning-foreground"
        : simStage === 4
          ? "bg-balanced text-balanced-foreground"
          : "bg-primary text-primary-foreground";

  return (
    <SidebarMenu>
      {NAV_ITEMS.map((item) => {
        const current = pathname !== null && isCurrent(item.href, pathname);

        let badgeText: string | null = null;
        let badgeTone = stageTone;
        if (item.href === "/signals" && simStage > 0) {
          badgeText = String(visiblePins.length);
        } else if (item.href === "/balancer") {
          if (simStage === 3) {
            badgeText = "ACT";
            badgeTone = "bg-critical text-critical-foreground";
          } else if (simStage === 2) {
            badgeText = "91%";
            badgeTone = "bg-warning text-warning-foreground";
          } else if (simStage === 4) {
            badgeText = "SAFE";
            badgeTone = "bg-balanced text-balanced-foreground";
          }
        } else if (item.href === "/sources") {
          badgeText = String(ELIA_THREAT_INSTANCES.length);
          badgeTone = "bg-critical-subtle text-critical";
        }

        return (
          <SidebarMenuItem key={item.href}>
            <SidebarMenuButton
              render={<Link href={item.href} />}
              isActive={current}
              aria-current={current ? "page" : undefined}
              tooltip={badgeText ? `${item.label} (${badgeText})` : item.label}
              onClick={() => {
                if (isMobile) setOpenMobile(false);
              }}
            >
              <item.icon />
              <span className="flex-1 truncate">{item.label}</span>
              {badgeText ? (
                <span
                  className={`ml-auto rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold leading-none group-data-[collapsible=icon]:hidden ${badgeTone}`}
                >
                  {badgeText}
                </span>
              ) : null}
            </SidebarMenuButton>
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}

function CurrentSidebarNavMenu() {
  return <SidebarNavMenu pathname={usePathname()} />;
}

export function AppSidebar() {
  const { isMobile, setOpenMobile } = useSidebar();

  return (
    <Sidebar collapsible="icon" className="border-sidebar-border">
      {/* The same height as the top bar, so that the two lower borders make one line. */}
      <SidebarHeader className="h-12 justify-center overflow-hidden border-b border-sidebar-border px-2 py-0">
        <Link
          href="/"
          onClick={() => {
            if (isMobile) setOpenMobile(false);
          }}
          className="flex h-8 items-center rounded-md px-px whitespace-nowrap text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <Logo className="[&>span]:transition-opacity [&>span]:delay-50 [&>span]:duration-200 [&>span]:ease-out-strong group-data-[collapsible=icon]:[&>span]:opacity-0 group-data-[collapsible=icon]:[&>span]:delay-0 group-data-[collapsible=icon]:[&>span]:duration-100" />
        </Link>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <nav aria-label="Main">
            <Suspense fallback={<SidebarNavMenu pathname={null} />}>
              <CurrentSidebarNavMenu />
            </Suspense>
          </nav>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}
