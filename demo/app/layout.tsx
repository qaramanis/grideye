import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { AppSidebar } from "@/components/app-sidebar";
import { TopBar } from "@/components/top-bar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Providers } from "./providers";
import "./globals.css";

// globals.css reads `--font-sans` and `--font-geist-mono`.
const geistSans = Geist({
  variable: "--font-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "GRIDEYE: grid risk intelligence",
    template: "%s · GRIDEYE",
  },
  description:
    "Risk intelligence for grid infrastructure projects from public news and open data: events, evidence and sources.",
};

// The app has one theme, and it is light (globals.css). The value is the grey of the top bar (--sidebar):
// change them together.
export const viewport: Viewport = {
  themeColor: "#EDF0F4",
  colorScheme: "light",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="bg-background text-foreground">
        {/* The dashboard layout of bloom.ai: a sidebar, and a top bar over the page. */}
        <TooltipProvider>
          <Providers>
            <SidebarProvider>
              <AppSidebar />
              <SidebarInset className="min-w-0">
                <TopBar />
                {/* No padding here: the live grid map fills this area. The other pages get the
                    page width and the padding from app/(pages)/layout.tsx. */}
                <main className="flex min-w-0 flex-1 flex-col">{children}</main>
              </SidebarInset>
            </SidebarProvider>
          </Providers>
        </TooltipProvider>
        {/* One toast area for the whole app (Sonner): the live map shows a new Emergency here. */}
        <Toaster />
        {/* Vercel Web Analytics (demo/README.md): the page views of the visitors, with no cookies. It
            sends data only on a Vercel deployment; in development it only logs to the console. */}
        <Analytics />
      </body>
    </html>
  );
}
