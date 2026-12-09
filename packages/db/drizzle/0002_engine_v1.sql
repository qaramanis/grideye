-- Schema engine_v1 (CLAUDE.md §7): versioned, read-only views for the engine. The engine reads only
-- this schema, through the role engine_ro. A view change that breaks the engine goes into engine_v2.
-- The views come with the engine tasks; this migration makes the schema and the grants.
CREATE SCHEMA IF NOT EXISTS engine_v1;--> statement-breakpoint
-- engine_ro comes from the docker/postgres init script. On a Postgres without that role, skip the grants.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'engine_ro') THEN
    GRANT USAGE ON SCHEMA engine_v1 TO engine_ro;
    GRANT SELECT ON ALL TABLES IN SCHEMA engine_v1 TO engine_ro;
    ALTER DEFAULT PRIVILEGES IN SCHEMA engine_v1 GRANT SELECT ON TABLES TO engine_ro;
  END IF;
END
$$;
