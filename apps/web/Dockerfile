# syntax=docker/dockerfile:1
# `web` container (CLAUDE.md §3): the Next.js standalone server (next.config.ts `output: "standalone"`).
# Build context: the repo root (compose.yaml). Node 24 LTS: its corepack installs pnpm (no npm).
FROM node:24.23.0-trixie-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/engine-client/package.json packages/engine-client/
COPY packages/ai/package.json packages/ai/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter "web..."
COPY packages/shared packages/shared
COPY packages/db packages/db
COPY packages/engine-client packages/engine-client
COPY packages/ai packages/ai
# app/api/grid/belgium/route.ts imports the engine's grid data (relative path); next build bundles it.
COPY apps/engine/src/engine/grid/data/grid.json apps/engine/src/engine/grid/data/power_plants.json \
     apps/engine/src/engine/grid/data/
COPY apps/web apps/web
WORKDIR /repo/apps/web
RUN node_modules/.bin/next build

FROM node:24.23.0-trixie-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
# The standalone folder keeps the monorepo layout: the server is apps/web/server.js.
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
