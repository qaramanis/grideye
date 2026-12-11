CREATE TABLE "scenario_story" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"title" text NOT NULL,
	"short_title" text NOT NULL,
	"category" text NOT NULL,
	"spec" jsonb NOT NULL,
	"content" jsonb NOT NULL,
	"data_origin" "data_origin" DEFAULT 'synthetic' NOT NULL,
	"source" text NOT NULL,
	"sim_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scenario_story_key_unique" UNIQUE("key")
);
--> statement-breakpoint
ALTER TABLE "scenario_story" ADD CONSTRAINT "scenario_story_sim_run_id_sim_run_id_fk" FOREIGN KEY ("sim_run_id") REFERENCES "public"."sim_run"("id") ON DELETE set null ON UPDATE no action;