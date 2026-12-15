import type { NextConfig } from "next";

// The demo of GRIDEYE (demo/README.md): the web app on a frozen snapshot. It has no database, no worker,
// no engine and no Redis: the server code reads the files of `snapshot/`. It runs on Vercel.

// The pages are under the path of their sidebar section, as in apps/web. The demo has no Administration
// section: its paths go to the live map. Temporary (307), so that browsers do not keep them.
const PAGE_REDIRECTS: [source: string, destination: string][] = [
  ["/", "/monitoring/live-grid-map"],
  ["/monitoring", "/monitoring/live-grid-map"],
  ["/operations", "/operations/scenarios"],
  ["/signals", "/monitoring/signals"],
  ["/events", "/monitoring/events"],
  ["/scenarios", "/operations/scenarios"],
  ["/administration/:path*", "/monitoring/live-grid-map"],
];

const nextConfig: NextConfig = {
  // The query (for example `?scenario=<runId>`) goes with the redirect (docs: next-config-js/redirects.md).
  redirects() {
    return Promise.resolve(
      PAGE_REDIRECTS.map(([source, destination]) => ({ source, destination, permanent: false })),
    );
  },
  // The server code reads the snapshot files at run time (`lib/server/snapshot.ts`), so the function
  // bundles must hold them (docs: next-config-js/output.md, outputFileTracingIncludes).
  outputFileTracingIncludes: {
    "/**": ["./snapshot/**/*"],
  },
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
