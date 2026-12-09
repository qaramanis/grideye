import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import { Logo } from "@/components/logo";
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

// The app has one theme, and it is dark (globals.css). The value is the teal of the palette.
export const viewport: Viewport = {
  themeColor: "#073b3a",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} dark h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <header className="bg-secondary text-secondary-foreground">
          <div className="mx-auto flex w-full max-w-5xl items-center gap-6 px-4 py-2.5 sm:px-6">
            <Link
              href="/"
              className="rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-brand-sand"
            >
              <Logo />
            </Link>
            <nav aria-label="Main" className="flex items-center gap-4 text-sm">
              <Link href="/" className="font-medium underline-offset-4 hover:underline">
                Events
              </Link>
            </nav>
            <span className="ml-auto hidden text-xs text-muted-foreground sm:inline">
              Elia Group area: Elia (Belgium) and 50Hertz (Germany)
            </span>
          </div>
        </header>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
          <Providers>{children}</Providers>
        </main>
        <footer className="border-t">
          <div className="mx-auto w-full max-w-5xl space-y-1 px-4 py-4 text-xs text-muted-foreground sm:px-6">
            <p>
              Prototype. GRIDEYE does not replace operational grid-control or emergency systems.
            </p>
            <p>
              Each record shows its data origin: live (collected from a public source), reference,
              model or synthetic. An item with one publisher and no independent source shows
              UNVERIFIED.
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
