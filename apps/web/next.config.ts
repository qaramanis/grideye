import { existsSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// Local development: the settings are in the `.env` file of the repository root, and Next.js reads only
// the folder of the app. A variable that is already set keeps its value. A container has no such file:
// it gets its settings from compose.yaml.
const rootEnvFile = path.join(__dirname, "../../.env");
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

// The pages are under the path of their sidebar section (/monitoring, /operations, /administration),
// and the top bar makes its breadcrumb from the path. A section path, the root path and the old page
// paths (before 2026-12-10) go to a page. Temporary (307), so that browsers do not keep them.
const PAGE_REDIRECTS: [source: string, destination: string][] = [
  ["/", "/monitoring/live-grid-map"],
  ["/monitoring", "/monitoring/live-grid-map"],
  ["/operations", "/operations/scenarios"],
  ["/signals", "/monitoring/signals"],
  ["/events", "/monitoring/events"],
  // The Grid Balancer page is removed (user request, 2026-12-10). The numbers of a scenario are in the
  // scenario panel of the live map, so its paths go there.
  ["/balancer", "/monitoring/live-grid-map"],
  ["/operations/grid-balancer", "/monitoring/live-grid-map"],
  ["/scenarios", "/operations/scenarios"],
  ["/scenario-builder", "/operations/scenarios"],
  // The Scenario Builder had this path until it took the path of the old Scenarios page (2026-12-10).
  // `:path*` also matches the path with no part after it, so a chat link (`/<id>`) keeps its chat.
  ["/operations/scenario-builder/:path*", "/operations/scenarios/:path*"],
  // The section Administration goes to its Settings page (user request, 2026-12-11). The Media Sources
  // page is removed (user request, 2026-12-10): its path goes to the live map.
  ["/administration", "/administration/settings"],
  ["/administration/media-sources", "/monitoring/live-grid-map"],
  ["/sources", "/monitoring/live-grid-map"],
];

const nextConfig: NextConfig = {
  // A minimal server in .next/standalone for the Docker image (docs: next-config-js/output.md).
  output: "standalone",
  // The query (for example `?event=<id>`) goes with the redirect (docs: next-config-js/redirects.md).
  redirects() {
    return Promise.resolve(
      PAGE_REDIRECTS.map(([source, destination]) => ({ source, destination, permanent: false })),
    );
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
