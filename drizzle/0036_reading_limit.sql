ALTER TABLE "app_setting" DROP CONSTRAINT "app_setting_name_check";--> statement-breakpoint
ALTER TABLE "model_call" DROP CONSTRAINT "model_call_amounts_check";--> statement-breakpoint
ALTER TABLE "run" ADD COLUMN "reading_limit" numeric;--> statement-breakpoint
ALTER TABLE "run" ADD COLUMN "request_mark" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "model_call" ADD COLUMN "tokens_cached" integer;--> statement-breakpoint
ALTER TABLE "model_call" ADD COLUMN "tokens_cache_write" integer;--> statement-breakpoint
ALTER TABLE "model_call" ADD COLUMN "reserved" numeric;--> statement-breakpoint
ALTER TABLE "app_setting" ADD CONSTRAINT "app_setting_name_check" CHECK ("app_setting"."name" in ('system_smtp', 'dataforseo', 'dataforseo_balance', 'tools_skipped', 'openrouter', 'google_account', 'google_oauth', 'reading_limit'));--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_reading_limit_check" CHECK ("run"."reading_limit" > 0);--> statement-breakpoint
ALTER TABLE "model_call" ADD CONSTRAINT "model_call_amounts_check" CHECK ("model_call"."cost" >= 0 and "model_call"."tokens_in" >= 0 and "model_call"."tokens_out" >= 0 and "model_call"."tokens_reasoning" >= 0 and "model_call"."tokens_cached" >= 0 and "model_call"."tokens_cache_write" >= 0 and "model_call"."reserved" >= 0);