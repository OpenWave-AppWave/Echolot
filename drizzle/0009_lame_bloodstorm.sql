CREATE TABLE "model_call" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job" text NOT NULL,
	"prompt_version" integer NOT NULL,
	"model_asked" text NOT NULL,
	"model_returned" text,
	"provider" text,
	"generation_id" text,
	"site_id" uuid,
	"run_step_id" uuid,
	"unit" text,
	"attempt" smallint DEFAULT 1 NOT NULL,
	"ask_key" text,
	"state" text DEFAULT 'sending' NOT NULL,
	"code" text,
	"status_code" integer,
	"retry_at" timestamp with time zone,
	"tokens_in" integer,
	"tokens_out" integer,
	"tokens_reasoning" integer,
	"cost" numeric,
	"raw_response_id" uuid,
	"duration_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "model_call_state_check" CHECK ("model_call"."state" in ('sending', 'done', 'failed', 'unknown', 'released')),
	CONSTRAINT "model_call_code_check" CHECK ("model_call"."code" ~ '^\w{1,40}$'),
	CONSTRAINT "model_call_version_check" CHECK ("model_call"."prompt_version" > 0 and "model_call"."attempt" > 0),
	CONSTRAINT "model_call_amounts_check" CHECK ("model_call"."cost" >= 0 and "model_call"."tokens_in" >= 0 and "model_call"."tokens_out" >= 0 and "model_call"."tokens_reasoning" >= 0),
	CONSTRAINT "model_call_settled_check" CHECK (("model_call"."settled_at" is null) = ("model_call"."state" = 'sending')),
	CONSTRAINT "model_call_answer_check" CHECK ("model_call"."state" <> 'done' or "model_call"."model_returned" is not null)
);
--> statement-breakpoint
ALTER TABLE "app_setting" DROP CONSTRAINT "app_setting_name_check";--> statement-breakpoint
ALTER TABLE "model_call" ADD CONSTRAINT "model_call_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_call" ADD CONSTRAINT "model_call_run_step_id_run_step_id_fk" FOREIGN KEY ("run_step_id") REFERENCES "public"."run_step"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_call" ADD CONSTRAINT "model_call_raw_response_id_raw_response_id_fk" FOREIGN KEY ("raw_response_id") REFERENCES "public"."raw_response"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "model_call_unit_idx" ON "model_call" USING btree ("run_step_id","unit","attempt");--> statement-breakpoint
CREATE INDEX "model_call_cost_idx" ON "model_call" USING btree ("created_at","site_id","cost");--> statement-breakpoint
CREATE INDEX "model_call_raw_idx" ON "model_call" USING btree ("raw_response_id");--> statement-breakpoint
CREATE INDEX "model_call_open_idx" ON "model_call" USING btree ("created_at") WHERE state = 'sending';--> statement-breakpoint
CREATE INDEX "model_call_retry_idx" ON "model_call" USING btree ("retry_at") WHERE retry_at is not null;--> statement-breakpoint
ALTER TABLE "app_setting" ADD CONSTRAINT "app_setting_name_check" CHECK ("app_setting"."name" in ('system_smtp', 'dataforseo', 'dataforseo_balance', 'tools_skipped', 'openrouter'));