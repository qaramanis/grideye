import type { NextConfig } from "next";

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
