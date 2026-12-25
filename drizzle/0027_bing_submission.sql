CREATE TABLE "bing_feed" (
	"site_id" uuid NOT NULL,
	"url" text NOT NULL,
	"status" text,
	"submitted" timestamp with time zone,
	"last_crawl" timestamp with time zone,
	"urls" integer
);
--> statement-breakpoint
CREATE TABLE "change_submission" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"page_id" uuid,
	"channel" text NOT NULL,
	"url" text NOT NULL,
	"covers" timestamp with time zone NOT NULL,
	"accepted" boolean NOT NULL,
	"code" text,
	"sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "change_submission_channel_check" CHECK ("change_submission"."channel" in ('bing', 'indexnow')),
	CONSTRAINT "change_submission_code_check" CHECK ("change_submission"."code" ~ '^\w{1,40}$')
);
--> statement-breakpoint
CREATE TABLE "indexnow" (
	"site_id" uuid PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"enabled_at" timestamp with time zone,
	"all_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"problem" text,
	"retry_at" timestamp with time zone,
	"sitemap_at" timestamp with time zone,
	CONSTRAINT "indexnow_key_check" CHECK ("indexnow"."key" ~ '^[a-zA-Z0-9-]{8,128}$'),
	CONSTRAINT "indexnow_problem_check" CHECK ("indexnow"."problem" ~ '^\w{1,40}$')
);
--> statement-breakpoint
CREATE TABLE "sitemap_address" (
	"site_id" uuid NOT NULL,
	"url" text NOT NULL,
	"seen_at" timestamp with time zone NOT NULL,
	"is_new" boolean NOT NULL
);
--> statement-breakpoint
ALTER TABLE "run" DROP CONSTRAINT "run_kind_check";--> statement-breakpoint
ALTER TABLE "run_plan" DROP CONSTRAINT "run_plan_kind_check";--> statement-breakpoint
ALTER TABLE "bing_source" ADD COLUMN "submit_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bing_source" ADD COLUMN "feeds_read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bing_feed" ADD CONSTRAINT "bing_feed_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_submission" ADD CONSTRAINT "change_submission_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_submission" ADD CONSTRAINT "change_submission_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "indexnow" ADD CONSTRAINT "indexnow_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sitemap_address" ADD CONSTRAINT "sitemap_address_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bing_feed_once" ON "bing_feed" USING btree ("site_id",md5("url"));--> statement-breakpoint
CREATE INDEX "change_submission_site_idx" ON "change_submission" USING btree ("site_id","channel","sent_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sitemap_address_once" ON "sitemap_address" USING btree ("site_id",md5("url"));--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_kind_check" CHECK ("run"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'bing', 'positions', 'submission', 'test'));--> statement-breakpoint
ALTER TABLE "run_plan" ADD CONSTRAINT "run_plan_kind_check" CHECK ("run_plan"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'bing', 'positions', 'submission', 'test'));