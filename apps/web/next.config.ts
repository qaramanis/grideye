import { existsSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// Local development: the settings are in the `.env` file of the repository root, and Next.js reads only
// the folder of the app. A variable that is already set keeps its value. A container has no such file:
// it gets its settings from compose.yaml.
const rootEnvFile = path.join(__dirname, "../../.env");
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

const nextConfig: NextConfig = {
  // A minimal server in .next/standalone for the Docker image (docs: next-config-js/output.md).
  output: "standalone",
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
