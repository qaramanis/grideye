# Postgres image (CLAUDE.md §3, TASKS.md T0.3): PostgreSQL 18 with PostGIS and pgvector.
# The base is the official postgres image, because postgis/postgis has amd64 images only (no arm64).
# PostGIS and pgvector come from the PGDG apt repository, which the base image already uses.
# This is the same method as the postgis/postgis Dockerfile.
FROM postgres:18.7-trixie

# Pinned package versions. To change them, read the versions with
# `apt-cache policy postgresql-18-postgis-3 postgresql-18-pgvector` in the base image.
ARG POSTGIS_VERSION=3.7.0+dfsg-3.pgdg13+1
ARG PGVECTOR_VERSION=0.8.7-2.pgdg13+1

# Retries: apt mirrors sometimes close the connection on slow networks.
RUN apt-get -o Acquire::Retries=5 update \
 && apt-get -o Acquire::Retries=5 install -y --no-install-recommends \
      "postgresql-${PG_MAJOR}-postgis-3=${POSTGIS_VERSION}" \
      "postgresql-${PG_MAJOR}-postgis-3-scripts=${POSTGIS_VERSION}" \
      "postgresql-${PG_MAJOR}-pgvector=${PGVECTOR_VERSION}" \
 && rm -rf /var/lib/apt/lists/*

# Runs once, on an empty data volume.
COPY --chmod=755 initdb/ /docker-entrypoint-initdb.d/
