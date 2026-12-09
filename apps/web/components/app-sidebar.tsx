"use client";

// The app sidebar (the bloom.ai pattern). On desktop it collapses to icons, and only the button in the
// top bar does that: there is no rail on its edge and no keyboard shortcut. On a phone it is a sheet. It
// has no user menu and no role items, because the app has no accounts yet. Add the entries of the later
// pages to NAV_ITEMS.
import { type LucideIcon, Map as MapIcon, Newspaper } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { Logo } from "@/components/logo";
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
  { href: "/events", label: "Events", icon: Newspaper },
];

function isCurrent(href: string, pathname: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/** The entries. `pathname` is null in the static shell: then no entry is marked. */
function SidebarNavMenu({ pathname }: { pathname: string | null }) {
  const { isMobile, setOpenMobile } = useSidebar();

  return (
    <SidebarMenu>
      {NAV_ITEMS.map((item) => {
        const current = pathname !== null && isCurrent(item.href, pathname);
        return (
          <SidebarMenuItem key={item.href}>
            <SidebarMenuButton
              render={<Link href={item.href} />}
              isActive={current}
              aria-current={current ? "page" : undefined}
              tooltip={item.label}
              onClick={() => {
                if (isMobile) setOpenMobile(false);
              }}
            >
              <item.icon />
              <span>{item.label}</span>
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
          {/* px-px puts the eye in the centre of the icon rail. The name fades with the labels of the
              entries (SidebarMenuButton): out at once (100 ms), in when the rail has room (200 ms,
              50 ms later). */}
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
