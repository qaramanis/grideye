CREATE TABLE "weather_item" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"point" text NOT NULL,
	"place" text NOT NULL,
	"country" text NOT NULL,
	"location" geometry(Point,4326) NOT NULL,
	"day" date NOT NULL,
	"pct" smallint NOT NULL,
	"severe_pct" smallint NOT NULL,
	"ics" smallint NOT NULL,
	"unit" text NOT NULL,
	"rule" text NOT NULL,
	"models" jsonb NOT NULL,
	"agree" boolean NOT NULL,
	"persistent" boolean NOT NULL,
	"validation" text NOT NULL,
	"days_over" jsonb NOT NULL,
	"hours_to_event" real NOT NULL,
	"show" text NOT NULL,
	"noise_reason" text,
	"sop" jsonb NOT NULL,
	"data_origin" "data_origin" DEFAULT 'model' NOT NULL,
	CONSTRAINT "weather_item_run_key_uq" UNIQUE("run_id","key")
);
--> statement-breakpoint
CREATE TABLE "weather_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version" text NOT NULL,
	"status" "run_status" DEFAULT 'running' NOT NULL,
	"trigger" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"coverage" jsonb,
	"river_levels" jsonb,
	"counts" jsonb,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"sources" jsonb NOT NULL,
	"data_origin" "data_origin" DEFAULT 'model' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "weather_item" ADD CONSTRAINT "weather_item_run_id_weather_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."weather_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "weather_run_status_started_idx" ON "weather_run" USING btree ("status","started_at");