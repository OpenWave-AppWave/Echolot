CREATE TABLE "finding" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"run_id" uuid,
	"page_id" uuid,
	"firm_id" uuid,
	"stage" smallint NOT NULL,
	"strength" text NOT NULL,
	"receiver" text NOT NULL,
	"claim" text NOT NULL,
	"evidence" text NOT NULL,
	"tool" text,
	"measured_at" timestamp with time zone,
	"parameters" jsonb,
	"raw_response_id" uuid,
	"confirmed_by" text,
	"missing_access" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finding_stage_check" CHECK ("finding"."stage" between 1 and 5),
	CONSTRAINT "finding_strength_check" CHECK ("finding"."strength" in ('strong', 'medium', 'cheap')),
	CONSTRAINT "finding_receiver_check" CHECK ("finding"."receiver" in ('task', 'input', 'report')),
	CONSTRAINT "finding_evidence_check" CHECK (case "finding"."evidence"
        when 'confirmed' then num_nulls("finding"."tool", "finding"."measured_at", "finding"."parameters", "finding"."raw_response_id") = 0 and num_nonnulls("finding"."confirmed_by", "finding"."missing_access") = 0
        when 'hypothesis' then length(trim("finding"."confirmed_by")) > 0 and "finding"."confirmed_by" is not null and num_nonnulls("finding"."tool", "finding"."measured_at", "finding"."parameters", "finding"."raw_response_id", "finding"."missing_access") = 0
        when 'needs_access' then length(trim("finding"."missing_access")) > 0 and "finding"."missing_access" is not null and num_nonnulls("finding"."tool", "finding"."measured_at", "finding"."parameters", "finding"."raw_response_id", "finding"."confirmed_by") = 0
        else false end)
);
--> statement-breakpoint
CREATE TABLE "firm" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"name" text NOT NULL,
	"host" text,
	"listing_id" text,
	"reason" text NOT NULL,
	"since" timestamp with time zone DEFAULT now() NOT NULL,
	"until" timestamp with time zone,
	CONSTRAINT "firm_identified_check" CHECK ("firm"."host" is not null or "firm"."listing_id" is not null),
	CONSTRAINT "firm_reason_check" CHECK (length(trim("firm"."reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "page" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"address" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_address_unique" UNIQUE("site_id","address")
);
--> statement-breakpoint
CREATE TABLE "question" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"question_set_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"text" text NOT NULL,
	CONSTRAINT "question_position_unique" UNIQUE("question_set_id","position")
);
--> statement-breakpoint
CREATE TABLE "question_set" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "question_set_version_unique" UNIQUE("site_id","version")
);
--> statement-breakpoint
CREATE TABLE "run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"question_set_id" uuid,
	"parameters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"lease" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "run_kind_check" CHECK ("run"."kind" in ('recognition', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'test')),
	CONSTRAINT "run_status_check" CHECK ("run"."status" in ('queued', 'running', 'waiting', 'done', 'partial', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "run_event" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "run_event_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"site_id" uuid NOT NULL,
	"run_id" uuid,
	"run_step_id" uuid,
	"type" text NOT NULL,
	"code" text,
	"unit" text,
	"done" integer,
	"total" integer,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_event_type_check" CHECK ("run_event"."type" in ('run_queued', 'run_started', 'step_started', 'result_stored', 'step_done', 'step_waiting', 'step_failed', 'run_finished', 'site_changed')),
	CONSTRAINT "run_event_code_check" CHECK ("run_event"."code" ~ '^\w{1,40}$')
);
--> statement-breakpoint
CREATE TABLE "run_event_daily" (
	"site_id" uuid NOT NULL,
	"day" date NOT NULL,
	"type" text NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "run_event_daily_site_id_day_type_pk" PRIMARY KEY("site_id","day","type")
);
--> statement-breakpoint
CREATE TABLE "run_plan" (
	"site_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	CONSTRAINT "run_plan_site_id_kind_pk" PRIMARY KEY("site_id","kind"),
	CONSTRAINT "run_plan_kind_check" CHECK ("run_plan"."kind" in ('recognition', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'test'))
);
--> statement-breakpoint
CREATE TABLE "run_result" (
	"run_step_id" uuid NOT NULL,
	"unit" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_result_run_step_id_unit_pk" PRIMARY KEY("run_step_id","unit")
);
--> statement-breakpoint
CREATE TABLE "run_step" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"key" text NOT NULL,
	"platform" text,
	"provider" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"done" integer DEFAULT 0 NOT NULL,
	"total" integer,
	"usual_gap_ms" integer,
	"error_code" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "run_step_key_unique" UNIQUE("run_id","key"),
	CONSTRAINT "run_step_status_check" CHECK ("run_step"."status" in ('queued', 'running', 'waiting', 'done', 'failed')),
	CONSTRAINT "run_step_count_check" CHECK ("run_step"."done" between 0 and coalesce("run_step"."total", "run_step"."done")),
	CONSTRAINT "run_step_error_check" CHECK ("run_step"."error_code" ~ '^\w{1,40}$')
);
--> statement-breakpoint
CREATE TABLE "site" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"host" text NOT NULL,
	"base_path" text DEFAULT '' NOT NULL,
	"display_url" text NOT NULL,
	"brand" text NOT NULL,
	"brand_variants" text[] DEFAULT '{}' NOT NULL,
	"business_type" text,
	"country" text NOT NULL,
	"language" text NOT NULL,
	"city" text,
	"location_code" integer,
	"services" text[] DEFAULT '{}' NOT NULL,
	"status" text DEFAULT 'setup' NOT NULL,
	"time_zone" text DEFAULT 'Europe/Warsaw' NOT NULL,
	"worker_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_address_unique" UNIQUE("host","base_path"),
	CONSTRAINT "site_status_check" CHECK ("site"."status" in ('setup', 'active')),
	CONSTRAINT "site_business_type_check" CHECK ("site"."business_type" in ('local_service', 'national_service', 'ecommerce', 'personal_brand'))
);
--> statement-breakpoint
CREATE TABLE "site_change" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"page_id" uuid,
	"at" timestamp with time zone NOT NULL,
	"before" text,
	"after" text,
	"planned" boolean NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "site_source" (
	"site_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"state" text NOT NULL,
	"last_success_at" timestamp with time zone,
	"last_error_code" text,
	CONSTRAINT "site_source_site_id_kind_pk" PRIMARY KEY("site_id","kind"),
	CONSTRAINT "site_source_kind_check" CHECK ("site_source"."kind" in ('dataforseo', 'ga4', 'gsc', 'bing', 'logs')),
	CONSTRAINT "site_source_state_check" CHECK ("site_source"."state" in ('not_connected', 'connected', 'needs_attention', 'skipped')),
	CONSTRAINT "site_source_error_check" CHECK ("site_source"."last_error_code" ~ '^\w{1,40}$')
);
--> statement-breakpoint
ALTER TABLE "account_event" DROP CONSTRAINT "account_event_type_check";--> statement-breakpoint
ALTER TABLE "provider_error" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "finding" ADD CONSTRAINT "finding_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finding" ADD CONSTRAINT "finding_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finding" ADD CONSTRAINT "finding_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finding" ADD CONSTRAINT "finding_firm_id_firm_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firm"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firm" ADD CONSTRAINT "firm_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page" ADD CONSTRAINT "page_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question" ADD CONSTRAINT "question_question_set_id_question_set_id_fk" FOREIGN KEY ("question_set_id") REFERENCES "public"."question_set"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_set" ADD CONSTRAINT "question_set_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_question_set_id_question_set_id_fk" FOREIGN KEY ("question_set_id") REFERENCES "public"."question_set"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_event" ADD CONSTRAINT "run_event_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_event" ADD CONSTRAINT "run_event_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_event" ADD CONSTRAINT "run_event_run_step_id_run_step_id_fk" FOREIGN KEY ("run_step_id") REFERENCES "public"."run_step"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_event_daily" ADD CONSTRAINT "run_event_daily_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_plan" ADD CONSTRAINT "run_plan_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_result" ADD CONSTRAINT "run_result_run_step_id_run_step_id_fk" FOREIGN KEY ("run_step_id") REFERENCES "public"."run_step"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_step" ADD CONSTRAINT "run_step_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_change" ADD CONSTRAINT "site_change_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_change" ADD CONSTRAINT "site_change_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_source" ADD CONSTRAINT "site_source_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "finding_site_idx" ON "finding" USING btree ("site_id","stage");--> statement-breakpoint
CREATE UNIQUE INDEX "firm_active_host_idx" ON "firm" USING btree ("site_id","host") WHERE until is null;--> statement-breakpoint
CREATE UNIQUE INDEX "firm_active_listing_idx" ON "firm" USING btree ("site_id","listing_id") WHERE until is null;--> statement-breakpoint
CREATE UNIQUE INDEX "run_under_way_idx" ON "run" USING btree ("site_id","kind") WHERE status in ('queued', 'running', 'waiting');--> statement-breakpoint
CREATE INDEX "run_site_idx" ON "run" USING btree ("site_id","created_at");--> statement-breakpoint
CREATE INDEX "run_event_site_idx" ON "run_event" USING btree ("site_id","id");--> statement-breakpoint
CREATE INDEX "run_event_run_idx" ON "run_event" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "run_event_step_idx" ON "run_event" USING btree ("run_step_id","id");--> statement-breakpoint
CREATE INDEX "run_event_at_idx" ON "run_event" USING btree ("at");--> statement-breakpoint
CREATE INDEX "run_plan_starts_idx" ON "run_plan" USING btree ("starts_at");--> statement-breakpoint
CREATE INDEX "site_change_site_idx" ON "site_change" USING btree ("site_id","at");--> statement-breakpoint
ALTER TABLE "account_event" ADD CONSTRAINT "account_event_type_check" CHECK ("account_event"."type" in ('member_created', 'invite_created', 'invite_accepted', 'invite_revoked', 'role_changed', 'temporary_password_set', 'temporary_password_ended', 'member_deactivated', 'member_reactivated', 'password_reset_requested', 'password_reset', 'password_changed', 'accounts_to_check', 'smtp_saved', 'smtp_removed', 'smtp_unconfirmed', 'smtp_confirmed', 'job_retried', 'site_removed'));