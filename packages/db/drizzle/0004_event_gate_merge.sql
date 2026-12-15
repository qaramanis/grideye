CREATE TYPE "public"."event_status" AS ENUM('candidate', 'active', 'dismissed', 'merged');--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "headline" text;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "status" "event_status" DEFAULT 'candidate' NOT NULL;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "status_reason" text;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "gate_version" text;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "merged_into_id" uuid;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "merge_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "merge_version" text;--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_merged_into_id_event_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."event"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_status_idx" ON "event" USING btree ("status","last_seen_at");