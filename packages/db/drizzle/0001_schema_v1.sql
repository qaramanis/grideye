CREATE TYPE "public"."asset_kind" AS ENUM('substation', 'line', 'cable', 'interconnector', 'plant');--> statement-breakpoint
CREATE TYPE "public"."brief_status" AS ENUM('draft', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."case_event_kind" AS ENUM('auto_event', 'note', 'status_change', 'severity_change', 'assessment_change');--> statement-breakpoint
CREATE TYPE "public"."case_status" AS ENUM('open', 'monitoring', 'closed');--> statement-breakpoint
CREATE TYPE "public"."channel_kind" AS ENUM('supplier', 'commodity', 'technology', 'route', 'regulation', 'threat_type');--> statement-breakpoint
CREATE TYPE "public"."data_origin" AS ENUM('live', 'reference', 'model', 'synthetic');--> statement-breakpoint
CREATE TYPE "public"."enrich_status" AS ENUM('pending', 'skipped', 'embedded', 'clustered', 'classified', 'failed');--> statement-breakpoint
CREATE TYPE "public"."evidence_status" AS ENUM('confirmed', 'corroborated', 'unverified', 'disputed');--> statement-breakpoint
CREATE TYPE "public"."language" AS ENUM('en', 'nl', 'fr', 'de');--> statement-breakpoint
CREATE TYPE "public"."legal_stage" AS ENUM('draft_proposal', 'consultation', 'adopted', 'in_force');--> statement-breakpoint
CREATE TYPE "public"."link_method" AS ENUM('name_match', 'distance', 'corridor', 'channel');--> statement-breakpoint
CREATE TYPE "public"."location_precision" AS ENUM('exact', 'street', 'city', 'region', 'country', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."notification_status" AS ENUM('pending', 'recorded', 'sent', 'failed');--> statement-breakpoint
CREATE TYPE "public"."notify_mode" AS ENUM('sandbox', 'live');--> statement-breakpoint
CREATE TYPE "public"."permit_stage" AS ENUM('annulled', 'suspended', 'appeal_filed', 'appeal_rejected', 'permit_granted', 'public_inquiry');--> statement-breakpoint
CREATE TYPE "public"."robots_decision" AS ENUM('allowed', 'disallowed', 'not_applicable', 'unchecked');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('running', 'succeeded', 'failed', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."sim_status" AS ENUM('queued', 'running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."site_kind" AS ENUM('headquarters', 'substation', 'control_centre', 'other');--> statement-breakpoint
CREATE TYPE "public"."source_kind" AS ENUM('api', 'rss', 'sitemap', 'html', 'gdelt');--> statement-breakpoint
CREATE TYPE "public"."tso" AS ENUM('elia', '50hertz');--> statement-breakpoint
CREATE TABLE "alert" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"severity" smallint NOT NULL,
	"reason" text NOT NULL,
	"evidence_status" "evidence_status" NOT NULL,
	"rules_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_event_rules_uq" UNIQUE("event_id","rules_version"),
	CONSTRAINT "alert_severity_check" CHECK ("alert"."severity" between 0 and 3)
);
--> statement-breakpoint
CREATE TABLE "article" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"canonical_url" text NOT NULL,
	"url" text NOT NULL,
	"outlet" text,
	"content_hash" text NOT NULL,
	"language" text,
	"title" text NOT NULL,
	"summary" text,
	"body" text,
	"published_at" timestamp with time zone,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"enrich_status" "enrich_status" DEFAULT 'pending' NOT NULL,
	"skip_reason" text,
	"syndicated_from_id" uuid,
	"embedding" vector(1024),
	"embedding_model" text,
	"data_origin" "data_origin" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "article_canonical_url_unique" UNIQUE("canonical_url")
);
--> statement-breakpoint
CREATE TABLE "assembly" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"date" date NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"city" text,
	"place" text,
	"location" geometry(Point,4326),
	"organizer" text,
	"topic" text,
	"expected_participants" integer,
	"source_url" text,
	"relevance" real,
	"relevance_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rules_version" text,
	"data_origin" "data_origin" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assembly_source_external_uq" UNIQUE("source_id","external_id")
);
--> statement-breakpoint
CREATE TABLE "asset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"project_id" uuid,
	"kind" "asset_kind" NOT NULL,
	"name" text NOT NULL,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"tso" "tso",
	"voltage_kv" integer,
	"geometry" geometry(Geometry,4326),
	"source_url" text,
	"data_origin" "data_origin" DEFAULT 'reference' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "brief" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date" date NOT NULL,
	"language" "language" NOT NULL,
	"version" text NOT NULL,
	"status" "brief_status" DEFAULT 'draft' NOT NULL,
	"content" jsonb NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brief_date_language_version_uq" UNIQUE("date","language","version")
);
--> statement-breakpoint
CREATE TABLE "case_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"case_id" uuid NOT NULL,
	"kind" "case_event_kind" NOT NULL,
	"event_id" uuid,
	"note" text,
	"from_value" text,
	"to_value" text,
	"author" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channel" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"kind" "channel_kind" NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "emerging_factor" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"categories" text[] DEFAULT '{}'::text[] NOT NULL,
	"event_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"event_count" integer NOT NULL,
	"growth" real,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"explanation" jsonb NOT NULL,
	"rules_version" text NOT NULL,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_kind_name_uq" UNIQUE("kind","normalized_name")
);
--> statement-breakpoint
CREATE TABLE "eval_snapshot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"suite" text NOT NULL,
	"version" text NOT NULL,
	"metrics" jsonb NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"evidence_status" "evidence_status" DEFAULT 'unverified' NOT NULL,
	"confidence" real,
	"categories" text[] DEFAULT '{}'::text[] NOT NULL,
	"channels" text[] DEFAULT '{}'::text[] NOT NULL,
	"relevance" smallint,
	"relevance_reason" text,
	"permit_stage" "permit_stage",
	"legal_stage" "legal_stage",
	"security_type" text,
	"place_name" text,
	"country" text,
	"location" geometry(Geometry,4326),
	"location_precision" "location_precision" DEFAULT 'unknown' NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"article_count" integer DEFAULT 0 NOT NULL,
	"source_count" integer DEFAULT 0 NOT NULL,
	"representative_article_id" uuid,
	"classified_at" timestamp with time zone,
	"classify_version" text,
	"embedding" vector(1024),
	"embedding_model" text,
	"data_origin" "data_origin" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_relevance_check" CHECK ("event"."relevance" between 0 and 3),
	CONSTRAINT "event_confidence_check" CHECK ("event"."confidence" between 0 and 1)
);
--> statement-breakpoint
CREATE TABLE "event_article" (
	"event_id" uuid NOT NULL,
	"article_id" uuid NOT NULL,
	"is_representative" boolean DEFAULT false NOT NULL,
	"is_syndicated_copy" boolean DEFAULT false NOT NULL,
	"similarity" real,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_article_event_id_article_id_pk" PRIMARY KEY("event_id","article_id"),
	CONSTRAINT "event_article_article_uq" UNIQUE("article_id")
);
--> statement-breakpoint
CREATE TABLE "event_entity" (
	"event_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"role" text,
	CONSTRAINT "event_entity_event_id_entity_id_pk" PRIMARY KEY("event_id","entity_id")
);
--> statement-breakpoint
CREATE TABLE "event_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"project_id" uuid,
	"asset_id" uuid,
	"site_id" uuid,
	"method" "link_method" NOT NULL,
	"strength" real NOT NULL,
	"distance_m" double precision,
	"explanation" jsonb NOT NULL,
	"rules_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_link_uq" UNIQUE NULLS NOT DISTINCT("event_id","project_id","asset_id","site_id","method","rules_version"),
	CONSTRAINT "event_link_one_target_check" CHECK (num_nonnulls("event_link"."project_id", "event_link"."asset_id", "event_link"."site_id") = 1),
	CONSTRAINT "event_link_strength_check" CHECK ("event_link"."strength" between 0 and 1)
);
--> statement-breakpoint
CREATE TABLE "hazard_layer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"geometry" geometry(Geometry,4326) NOT NULL,
	"properties" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"licence" text NOT NULL,
	"source_url" text,
	"valid_from" timestamp with time zone,
	"valid_to" timestamp with time zone,
	"data_origin" "data_origin" DEFAULT 'reference' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingest_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"job_id" text,
	"status" "run_status" DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"http_status" smallint,
	"items_found" integer DEFAULT 0 NOT NULL,
	"items_new" integer DEFAULT 0 NOT NULL,
	"items_changed" integer DEFAULT 0 NOT NULL,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "llm_result" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"input_hash" text NOT NULL,
	"task" text NOT NULL,
	"prompt_version" text NOT NULL,
	"model" text NOT NULL,
	"output" jsonb NOT NULL,
	"stop_reason" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "llm_result_cache_key_uq" UNIQUE("input_hash","task","prompt_version","model")
);
--> statement-breakpoint
CREATE TABLE "llm_usage" (
	"day" date NOT NULL,
	"task" text NOT NULL,
	"model" text NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"cache_read_tokens" bigint DEFAULT 0 NOT NULL,
	"cache_write_tokens" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "llm_usage_day_task_model_pk" PRIMARY KEY("day","task","model")
);
--> statement-breakpoint
CREATE TABLE "notification" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"alert_id" uuid,
	"brief_id" uuid,
	"channel" text NOT NULL,
	"message" text NOT NULL,
	"mode" "notify_mode" NOT NULL,
	"status" "notification_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "observation" (
	"series_id" uuid NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"value" double precision NOT NULL,
	"quality" text,
	"raw_payload_id" uuid,
	CONSTRAINT "observation_series_id_ts_pk" PRIMARY KEY("series_id","ts")
);
--> statement-breakpoint
CREATE TABLE "project" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"tso" "tso" NOT NULL,
	"type" text NOT NULL,
	"voltage_kv" integer,
	"status" text,
	"permit_stage" "permit_stage",
	"planned_commissioning" date,
	"geometry" geometry(Geometry,4326),
	"source_url" text,
	"data_origin" "data_origin" DEFAULT 'reference' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "project_channel" (
	"project_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"weight" real DEFAULT 1 NOT NULL,
	"note" text,
	CONSTRAINT "project_channel_project_id_channel_id_pk" PRIMARY KEY("project_id","channel_id"),
	CONSTRAINT "project_channel_weight_check" CHECK ("project_channel"."weight" between 0 and 1)
);
--> statement-breakpoint
CREATE TABLE "raw_payload" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"ingest_run_id" uuid,
	"url" text NOT NULL,
	"content_hash" text NOT NULL,
	"content_type" text,
	"body" "bytea" NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "raw_payload_source_hash_uq" UNIQUE("source_id","content_hash")
);
--> statement-breakpoint
CREATE TABLE "risk_score" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"category" text NOT NULL,
	"value" real NOT NULL,
	"explanation" jsonb NOT NULL,
	"rules_version" text NOT NULL,
	"as_of" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "risk_score_uq" UNIQUE("project_id","category","rules_version","as_of")
);
--> statement-breakpoint
CREATE TABLE "security_case" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"status" "case_status" DEFAULT 'open' NOT NULL,
	"severity" smallint NOT NULL,
	"assessment" text,
	"indicators" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rules_version" text NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_case_severity_check" CHECK ("security_case"."severity" between 0 and 3)
);
--> statement-breakpoint
CREATE TABLE "series" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"frequency" text,
	"description" text,
	"source_id" uuid,
	"licence_note" text NOT NULL,
	"data_origin" "data_origin" DEFAULT 'live' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "series_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "sim_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"project_id" uuid,
	"input_hash" text NOT NULL,
	"inputs" jsonb NOT NULL,
	"outputs" jsonb,
	"engine_version" text NOT NULL,
	"status" "sim_status" DEFAULT 'queued' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "sim_run_kind_input_engine_uq" UNIQUE("kind","input_hash","engine_version")
);
--> statement-breakpoint
CREATE TABLE "site" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"kind" "site_kind" NOT NULL,
	"tso" "tso",
	"address" text,
	"location" geometry(Point,4326) NOT NULL,
	"source_url" text,
	"data_origin" "data_origin" DEFAULT 'reference' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"kind" "source_kind" NOT NULL,
	"url" text NOT NULL,
	"licence" text,
	"terms_url" text,
	"terms_checked_at" timestamp with time zone,
	"robots_decision" "robots_decision" DEFAULT 'unchecked' NOT NULL,
	"tier" smallint NOT NULL,
	"interval_seconds" integer NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"gap_reason" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "source_key_unique" UNIQUE("key"),
	CONSTRAINT "source_tier_check" CHECK ("source"."tier" between 1 and 3),
	CONSTRAINT "source_interval_check" CHECK ("source"."interval_seconds" > 0)
);
--> statement-breakpoint
CREATE TABLE "system_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alert" ADD CONSTRAINT "alert_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article" ADD CONSTRAINT "article_source_id_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."source"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assembly" ADD CONSTRAINT "assembly_source_id_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."source"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_event" ADD CONSTRAINT "case_event_case_id_security_case_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."security_case"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_event" ADD CONSTRAINT "case_event_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_representative_article_id_article_id_fk" FOREIGN KEY ("representative_article_id") REFERENCES "public"."article"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_article" ADD CONSTRAINT "event_article_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_article" ADD CONSTRAINT "event_article_article_id_article_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."article"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_entity" ADD CONSTRAINT "event_entity_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_entity" ADD CONSTRAINT "event_entity_entity_id_entity_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_link" ADD CONSTRAINT "event_link_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_link" ADD CONSTRAINT "event_link_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_link" ADD CONSTRAINT "event_link_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_link" ADD CONSTRAINT "event_link_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingest_run" ADD CONSTRAINT "ingest_run_source_id_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."source"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_alert_id_alert_id_fk" FOREIGN KEY ("alert_id") REFERENCES "public"."alert"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_brief_id_brief_id_fk" FOREIGN KEY ("brief_id") REFERENCES "public"."brief"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observation" ADD CONSTRAINT "observation_series_id_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observation" ADD CONSTRAINT "observation_raw_payload_id_raw_payload_id_fk" FOREIGN KEY ("raw_payload_id") REFERENCES "public"."raw_payload"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_channel" ADD CONSTRAINT "project_channel_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_channel" ADD CONSTRAINT "project_channel_channel_id_channel_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channel"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw_payload" ADD CONSTRAINT "raw_payload_source_id_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."source"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw_payload" ADD CONSTRAINT "raw_payload_ingest_run_id_ingest_run_id_fk" FOREIGN KEY ("ingest_run_id") REFERENCES "public"."ingest_run"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_score" ADD CONSTRAINT "risk_score_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "series" ADD CONSTRAINT "series_source_id_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."source"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sim_run" ADD CONSTRAINT "sim_run_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "article_published_idx" ON "article" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "article_enrich_status_idx" ON "article" USING btree ("enrich_status");--> statement-breakpoint
CREATE INDEX "article_content_hash_idx" ON "article" USING btree ("content_hash");--> statement-breakpoint
CREATE INDEX "article_embedding_hnsw_idx" ON "article" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "assembly_date_idx" ON "assembly" USING btree ("date");--> statement-breakpoint
CREATE INDEX "assembly_location_gist_idx" ON "assembly" USING gist ("location");--> statement-breakpoint
CREATE INDEX "asset_project_idx" ON "asset" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "asset_geometry_gist_idx" ON "asset" USING gist ("geometry");--> statement-breakpoint
CREATE INDEX "asset_aliases_idx" ON "asset" USING gin ("aliases");--> statement-breakpoint
CREATE INDEX "case_event_case_created_idx" ON "case_event" USING btree ("case_id","created_at");--> statement-breakpoint
CREATE INDEX "emerging_factor_detected_idx" ON "emerging_factor" USING btree ("detected_at");--> statement-breakpoint
CREATE INDEX "event_last_seen_idx" ON "event" USING btree ("last_seen_at");--> statement-breakpoint
CREATE INDEX "event_categories_idx" ON "event" USING gin ("categories");--> statement-breakpoint
CREATE INDEX "event_location_gist_idx" ON "event" USING gist ("location");--> statement-breakpoint
CREATE INDEX "event_embedding_hnsw_idx" ON "event" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "event_entity_entity_idx" ON "event_entity" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "event_link_project_idx" ON "event_link" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "event_link_asset_idx" ON "event_link" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "event_link_site_idx" ON "event_link" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "hazard_layer_key_idx" ON "hazard_layer" USING btree ("key");--> statement-breakpoint
CREATE INDEX "hazard_layer_geometry_gist_idx" ON "hazard_layer" USING gist ("geometry");--> statement-breakpoint
CREATE INDEX "ingest_run_source_started_idx" ON "ingest_run" USING btree ("source_id","started_at");--> statement-breakpoint
CREATE INDEX "notification_created_idx" ON "notification" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "project_geometry_gist_idx" ON "project" USING gist ("geometry");--> statement-breakpoint
CREATE INDEX "project_aliases_idx" ON "project" USING gin ("aliases");--> statement-breakpoint
CREATE INDEX "raw_payload_expires_idx" ON "raw_payload" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "security_case_status_idx" ON "security_case" USING btree ("status");--> statement-breakpoint
CREATE INDEX "sim_run_project_idx" ON "sim_run" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "site_location_gist_idx" ON "site" USING gist ("location");