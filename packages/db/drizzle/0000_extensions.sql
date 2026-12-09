-- Extensions for schema v1 (CLAUDE.md §5). The docker/postgres init script makes them too; this keeps
-- the migrations complete for any other Postgres with PostGIS and pgvector installed.
CREATE EXTENSION IF NOT EXISTS postgis;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
