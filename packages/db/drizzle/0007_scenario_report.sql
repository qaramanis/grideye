CREATE TABLE "scenario_report" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sim_run_id" uuid NOT NULL,
	"report_version" text NOT NULL,
	"report_id" text NOT NULL,
	"filename" text NOT NULL,
	"content" jsonb NOT NULL,
	"texts_by" text NOT NULL,
	"text_prompt_version" text,
	"text_model" text,
	"text_fallback_reason" text,
	"pdf" "bytea" NOT NULL,
	"byte_size" integer NOT NULL,
	"pages" integer NOT NULL,
	"engine_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scenario_report_run_version_uq" UNIQUE("sim_run_id","report_version")
);
--> statement-breakpoint
ALTER TABLE "scenario_report" ADD CONSTRAINT "scenario_report_sim_run_id_sim_run_id_fk" FOREIGN KEY ("sim_run_id") REFERENCES "public"."sim_run"("id") ON DELETE cascade ON UPDATE no action;