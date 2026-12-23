CREATE TABLE "provider_call" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"endpoint" text NOT NULL,
	"mode" text NOT NULL,
	"site_id" uuid,
	"run_step_id" uuid,
	"unit" text,
	"repeat" smallint DEFAULT 1 NOT NULL,
	"ask_key" text,
	"shared" boolean NOT NULL,
	"parameters" jsonb,
	"asked_location" integer,
	"asked_language" text,
	"asked_device" text,
	"returned_location" integer,
	"returned_language" text,
	"state" text DEFAULT 'sending' NOT NULL,
	"code" text,
	"status_code" integer,
	"cost" numeric,
	"task_id" text,
	"raw_response_id" uuid,
	"duration_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checked_at" timestamp with time zone,
	"read_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	CONSTRAINT "provider_call_mode_check" CHECK ("provider_call"."mode" in ('live', 'queue')),
	CONSTRAINT "provider_call_state_check" CHECK ("provider_call"."state" in ('sending', 'ordered', 'done', 'partial', 'empty', 'wrong_place', 'unknown', 'lost', 'failed', 'released')),
	CONSTRAINT "provider_call_code_check" CHECK ("provider_call"."code" ~ '^\w{1,40}$'),
	CONSTRAINT "provider_call_cost_check" CHECK ("provider_call"."cost" >= 0),
	CONSTRAINT "provider_call_settled_check" CHECK (("provider_call"."settled_at" is null) = ("provider_call"."state" in ('sending', 'ordered'))),
	CONSTRAINT "provider_call_answer_check" CHECK ("provider_call"."state" not in ('done', 'partial', 'empty') or "provider_call"."read_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "raw_response" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid,
	"body" "bytea" NOT NULL,
	"bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_event" DROP CONSTRAINT "account_event_type_check";--> statement-breakpoint
ALTER TABLE "app_setting" DROP CONSTRAINT "app_setting_name_check";--> statement-breakpoint
ALTER TABLE "run" ADD COLUMN "resume_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "provider_call" ADD CONSTRAINT "provider_call_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_call" ADD CONSTRAINT "provider_call_run_step_id_run_step_id_fk" FOREIGN KEY ("run_step_id") REFERENCES "public"."run_step"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_call" ADD CONSTRAINT "provider_call_raw_response_id_raw_response_id_fk" FOREIGN KEY ("raw_response_id") REFERENCES "public"."raw_response"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw_response" ADD CONSTRAINT "raw_response_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "provider_call_unit_idx" ON "provider_call" USING btree ("run_step_id","unit","repeat") WHERE state <> 'released';--> statement-breakpoint
CREATE UNIQUE INDEX "provider_call_open_idx" ON "provider_call" USING btree (coalesce("site_id", '00000000-0000-0000-0000-000000000000'),"ask_key","mode") WHERE shared and state in ('sending', 'ordered');--> statement-breakpoint
CREATE UNIQUE INDEX "provider_call_task_idx" ON "provider_call" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "provider_call_fresh_idx" ON "provider_call" USING btree ("site_id","ask_key","read_at");--> statement-breakpoint
CREATE INDEX "provider_call_cost_idx" ON "provider_call" USING btree ("created_at","site_id","cost");--> statement-breakpoint
CREATE INDEX "provider_call_waiting_idx" ON "provider_call" USING btree ("created_at") WHERE state in ('sending', 'ordered');--> statement-breakpoint
CREATE INDEX "provider_call_raw_idx" ON "provider_call" USING btree ("raw_response_id");--> statement-breakpoint
CREATE INDEX "raw_response_site_idx" ON "raw_response" USING btree ("site_id","created_at");--> statement-breakpoint
CREATE INDEX "run_resume_idx" ON "run" USING btree ("resume_at") WHERE resume_at is not null;--> statement-breakpoint
ALTER TABLE "account_event" ADD CONSTRAINT "account_event_type_check" CHECK ("account_event"."type" in ('member_created', 'invite_created', 'invite_accepted', 'invite_revoked', 'role_changed', 'temporary_password_set', 'temporary_password_ended', 'member_deactivated', 'member_reactivated', 'password_reset_requested', 'password_reset', 'password_changed', 'accounts_to_check', 'smtp_saved', 'smtp_removed', 'smtp_unconfirmed', 'smtp_confirmed', 'job_retried', 'site_removed', 'tool_saved', 'tool_removed', 'tool_resumed'));--> statement-breakpoint
ALTER TABLE "app_setting" ADD CONSTRAINT "app_setting_name_check" CHECK ("app_setting"."name" in ('system_smtp', 'dataforseo', 'dataforseo_balance', 'tools_skipped'));