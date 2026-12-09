# syntax=docker/dockerfile:1
# `worker` container (CLAUDE.md §3, §4): all queues and schedules, Bull Board, /health.
# Build context: the repo root (compose.yaml). Node 24 LTS: its corepack installs pnpm (no npm).
FROM node:24.23.0-trixie-slim
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/ai/package.json packages/ai/
COPY apps/worker/package.json apps/worker/
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter "worker..."

COPY packages/shared packages/shared
COPY packages/db packages/db
COPY packages/ai packages/ai
COPY apps/worker apps/worker

ENV NODE_ENV=production WORKER_PORT=3001
USER node
WORKDIR /repo/apps/worker
EXPOSE 3001
# tsx directly, not `pnpm run`: pnpm checks and installs dependencies before each script.
CMD ["node_modules/.bin/tsx", "src/main.ts"]
