#!/bin/sh
# Runs once, when the container makes a new data directory (empty volume).
# 1. Extensions in the app database: postgis, vector (pgvector), pg_trgm (fuzzy name match).
# 2. Role engine_ro: it can log in and only read. The migrations (packages/db) make the schema
#    engine_v1 and give engine_ro SELECT on its views (CLAUDE.md §7). It gets no access to other tables.
set -eu

: "${ENGINE_RO_PASSWORD:?ENGINE_RO_PASSWORD is not set}"

# The SQL reads the values as psql variables, so the password is never part of the SQL text.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v db="$POSTGRES_DB" -v engine_ro_password="$ENGINE_RO_PASSWORD" <<'SQL'
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE ROLE engine_ro LOGIN PASSWORD :'engine_ro_password';
ALTER ROLE engine_ro SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE :"db" TO engine_ro;
SQL
