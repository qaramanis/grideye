-- Alert rule alert-v1 (user request of 2026-12-10, docs/rules/RULES_HEATMAP.md): part B of the rules
-- heatmap gives the level of each active event and each weather forecast item. An alert has a news event
-- or a weather forecast item as its subject, and one row for each subject, rules version and level. The
-- rows of alert-v0 stay as they are: their event is set, and their severity is the action level.
ALTER TABLE "alert" DROP CONSTRAINT "alert_event_rules_uq";--> statement-breakpoint
ALTER TABLE "alert" ALTER COLUMN "event_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "alert" ALTER COLUMN "evidence_status" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "alert" ADD COLUMN "weather_key" text;--> statement-breakpoint
ALTER TABLE "alert" ADD COLUMN "weather_item_id" uuid;--> statement-breakpoint
ALTER TABLE "alert" ADD COLUMN "explanation" jsonb;--> statement-breakpoint
ALTER TABLE "alert" ADD CONSTRAINT "alert_weather_item_id_weather_item_id_fk" FOREIGN KEY ("weather_item_id") REFERENCES "public"."weather_item"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert" ADD CONSTRAINT "alert_event_rules_level_uq" UNIQUE("event_id","rules_version","severity");--> statement-breakpoint
ALTER TABLE "alert" ADD CONSTRAINT "alert_weather_rules_level_uq" UNIQUE("weather_key","rules_version","severity");--> statement-breakpoint
ALTER TABLE "alert" ADD CONSTRAINT "alert_subject_check" CHECK (("alert"."event_id" is null) <> ("alert"."weather_key" is null));