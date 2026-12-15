-- The three demo stories of the live map are removed (user request, 2026-12-10): first the engine runs
-- that the stories point to (a report of such a run goes with it), then the table with the made-up posts.
DELETE FROM "sim_run" WHERE "id" IN (SELECT "sim_run_id" FROM "scenario_story" WHERE "sim_run_id" IS NOT NULL);--> statement-breakpoint
DROP TABLE "scenario_story" CASCADE;
