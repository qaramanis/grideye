"use client";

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
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";

type NavItem = { href: string; label: string; icon: LucideIcon };

const NAV_SECTIONS: { label: string; items: NavItem[] }[] = [
  {
    label: "Monitoring",
    items: [
      { href: "/", label: "Live Grid Map", icon: MapIcon },
      { href: "/signals", label: "Signals", icon: MessageSquareWarning },
      { href: "/events", label: "Events", icon: Newspaper },
    ],
  },
  {
    label: "Operations",
    items: [{ href: "/balancer", label: "Grid Balancer", icon: SlidersHorizontal }],
  },
  {
    label: "Administration",
    items: [{ href: "/sources", label: "Media Sources", icon: ShieldCheck }],
  },
];

function isCurrent(href: string, pathname: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

function SidebarNavSections({ pathname }: { pathname: string | null }) {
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
    <>
      {NAV_SECTIONS.map((section) => (
        <SidebarGroup key={section.label} className="px-2 py-2">
          <SidebarGroupLabel className="h-6 px-2 font-mono text-[10px] font-semibold tracking-wider uppercase text-muted-foreground">
            {section.label}
          </SidebarGroupLabel>
          <SidebarMenu className="gap-0.5">
            {section.items.map((item) => {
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
                badgeTone = "bg-critical-subtle text-critical border border-critical-border";
              }

              return (
                <SidebarMenuItem key={item.href} className="relative">
                  {/* Cloudflare left-edge active accent stripe */}
                  {current ? (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 bottom-1.5 left-0 z-10 w-[3px] rounded-r bg-primary group-data-[collapsible=icon]:hidden"
                    />
                  ) : null}
                  <SidebarMenuButton
                    render={<Link href={item.href} />}
                    isActive={current}
                    aria-current={current ? "page" : undefined}
                    tooltip={badgeText ? `${item.label} (${badgeText})` : item.label}
                    onClick={() => {
                      if (isMobile) setOpenMobile(false);
                    }}
                    className={
                      current
                        ? "h-8 rounded-md bg-primary-subtle pl-2.5 text-[13px] font-semibold text-primary hover:bg-primary-subtle hover:text-primary"
                        : "h-8 rounded-md pl-2.5 text-[13px] font-medium text-foreground-soft hover:bg-muted hover:text-foreground"
                    }
                  >
                    <item.icon className={current ? "size-4 text-primary" : "size-4 text-muted-foreground"} />
                    <span className="flex-1 truncate">{item.label}</span>
                    {badgeText ? (
                      <span
                        className={`ml-auto rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold tabular-nums leading-none group-data-[collapsible=icon]:hidden ${badgeTone}`}
                      >
                        {badgeText}
                      </span>
                    ) : null}
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroup>
      ))}
    </>
  );
}

function CurrentSidebarNav() {
  return <SidebarNavSections pathname={usePathname()} />;
}

export function AppSidebar() {
  const { isMobile, setOpenMobile } = useSidebar();

  return (
    <Sidebar collapsible="icon" className="border-r border-sidebar-border bg-sidebar">
      <SidebarHeader className="h-12 justify-center overflow-hidden border-b border-sidebar-border px-3 py-0">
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

      <SidebarContent className="bg-sidebar">
        <nav aria-label="Main">
          <Suspense fallback={<SidebarNavSections pathname={null} />}>
            <CurrentSidebarNav />
          </Suspense>
        </nav>
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border bg-background px-3 py-2.5 group-data-[collapsible=icon]:hidden">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-semibold text-foreground">Elia Group</span>
          <span className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-muted-foreground">
            BE · DE
          </span>
        </div>
        <div className="font-mono text-[10px] text-muted-foreground">
          TSO / DSO Intelligence
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
