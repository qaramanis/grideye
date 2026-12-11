ALTER TABLE "article" ADD COLUMN "signals" jsonb;--> statement-breakpoint
ALTER TABLE "article" ADD COLUMN "prefilter_version" text;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "evidence_explanation" jsonb;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "evidence_version" text;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "classification" jsonb;--> statement-breakpoint
ALTER TABLE "source" ADD COLUMN "config" jsonb DEFAULT '{"adapter":"none"}'::jsonb NOT NULL;