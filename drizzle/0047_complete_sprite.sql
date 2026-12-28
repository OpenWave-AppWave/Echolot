ALTER TABLE "run" DROP CONSTRAINT "run_kind_check";--> statement-breakpoint
ALTER TABLE "run_plan" DROP CONSTRAINT "run_plan_kind_check";--> statement-breakpoint
ALTER TABLE "phrase" DROP CONSTRAINT "phrase_origin_check";--> statement-breakpoint
ALTER TABLE "phrase" ADD COLUMN "group_head" text;--> statement-breakpoint
ALTER TABLE "phrase" ADD COLUMN "results_call_id" uuid;--> statement-breakpoint
ALTER TABLE "phrase" ADD COLUMN "own_url" text;--> statement-breakpoint
ALTER TABLE "phrase" ADD COLUMN "own_rank" integer;--> statement-breakpoint
ALTER TABLE "phrase" ADD COLUMN "skip_reason" text;--> statement-breakpoint
ALTER TABLE "phrase" ADD COLUMN "skipped_by" text;--> statement-breakpoint
ALTER TABLE "phrase" ADD COLUMN "skipped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "phrase" ADD CONSTRAINT "phrase_results_call_id_provider_call_id_fk" FOREIGN KEY ("results_call_id") REFERENCES "public"."provider_call"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phrase" ADD CONSTRAINT "phrase_skipped_by_user_id_fk" FOREIGN KEY ("skipped_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "phrase_group_idx" ON "phrase" USING btree ("site_id","group_head");--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_kind_check" CHECK ("run"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'bing', 'positions', 'listing', 'keywords', 'submission', 'test'));--> statement-breakpoint
ALTER TABLE "run_plan" ADD CONSTRAINT "run_plan_kind_check" CHECK ("run_plan"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'bing', 'positions', 'listing', 'keywords', 'submission', 'test'));--> statement-breakpoint
ALTER TABLE "phrase" ADD CONSTRAINT "phrase_skip_check" CHECK ("phrase"."skip_reason" in ('not_ours', 'not_worth', 'done', 'other') and ("phrase"."skip_reason" is null) = ("phrase"."skipped_at" is null) and ("phrase"."skip_reason" is null) = ("phrase"."skipped_by" is null));--> statement-breakpoint
ALTER TABLE "phrase" ADD CONSTRAINT "phrase_rank_check" CHECK (("phrase"."own_rank" is null) = ("phrase"."own_url" is null) and "phrase"."own_rank" between 1 and 20);--> statement-breakpoint
ALTER TABLE "phrase" ADD CONSTRAINT "phrase_origin_check" CHECK ("phrase"."origin" in ('suggested', 'idea', 'made', 'search_console', 'ranked', 'related', 'gap', 'asked', 'typed'));