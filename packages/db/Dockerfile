# syntax=docker/dockerfile:1
# `migrate` container (CLAUDE.md §3, TASKS.md T0.6, T1.1): applies the Drizzle migrations and the
# reference seeds (the `source` rows, the market snapshot and the outages of T3.9: ENTSO-E and Elia
# Open Data) once, then stops. Both steps are idempotent.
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
# The reference files of the seed (seeds/market-snapshot.ts, seeds/grid-outages.ts), at their repo paths.
COPY data/reference/market_series_de_gb_fr_nl.csv \
     data/reference/market_observations_de_gb_fr_nl_2026-11-24_2026-12-13.csv \
     data/reference/entsoe_outages_de_fr_nl_2026-12-10.csv \
     data/reference/elia_grid_unavailabilities_ods203.json \
     data/reference/elia_grid_stations_ods121.json \
     data/reference/
COPY apps/web/public/grid/plants.geojson apps/web/public/grid/

USER node
WORKDIR /repo/packages/db
# tsx directly, not `pnpm run`: pnpm checks and installs dependencies before each script.
CMD ["sh", "-c", "node_modules/.bin/tsx src/migrate.ts && node_modules/.bin/tsx src/seed.ts"]
