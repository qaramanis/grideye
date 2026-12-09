# syntax=docker/dockerfile:1
# `migrate` container (CLAUDE.md §3, TASKS.md T0.6): applies the Drizzle migrations once, then stops.
# Build context: the repo root (compose.yaml).
# Node 24 LTS: its image has corepack, which installs the pnpm version of package.json (no npm).
FROM node:24.23.0-trixie-slim
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter "@grideye/db..."

COPY packages/shared packages/shared
COPY packages/db packages/db

USER node
WORKDIR /repo/packages/db
# tsx directly, not `pnpm run`: pnpm checks and installs dependencies before each script.
CMD ["node_modules/.bin/tsx", "src/migrate.ts"]
