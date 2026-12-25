CREATE TABLE "bing_crawl" (
	"site_id" uuid NOT NULL,
	"day" date NOT NULL,
	"crawled" integer NOT NULL,
	"errors" integer,
	"known" integer,
	CONSTRAINT "bing_crawl_site_id_day_pk" PRIMARY KEY("site_id","day")
);
--> statement-breakpoint
CREATE TABLE "bing_page" (
	"page_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"day" date NOT NULL,
	"read_at" timestamp with time zone NOT NULL,
	"discovered" timestamp with time zone,
	"last_crawl" timestamp with time zone,
	"status" integer,
	"raw_response_id" uuid,
	CONSTRAINT "bing_page_page_id_day_pk" PRIMARY KEY("page_id","day")
);
--> statement-breakpoint
CREATE TABLE "bing_row" (
	"site_id" uuid NOT NULL,
	"grain" text NOT NULL,
	"day" date NOT NULL,
	"key" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	CONSTRAINT "bing_row_grain_check" CHECK ("bing_row"."grain" in ('query', 'page'))
);
--> statement-breakpoint
CREATE TABLE "bing_source" (
	"site_id" uuid PRIMARY KEY NOT NULL,
	"sealed_key" text,
	"site_url" text NOT NULL,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" text,
	"data_until" date,
	"retry_at" timestamp with time zone,
	"quota_day" integer,
	"quota_month" integer,
	"quota_read_at" timestamp with time zone,
	CONSTRAINT "bing_source_key_check" CHECK (("bing_source"."sealed_key" is null) = ("bing_source"."confirmed_at" is null))
);
--> statement-breakpoint
ALTER TABLE "run" DROP CONSTRAINT "run_kind_check";--> statement-breakpoint
ALTER TABLE "run_plan" DROP CONSTRAINT "run_plan_kind_check";--> statement-breakpoint
ALTER TABLE "bing_crawl" ADD CONSTRAINT "bing_crawl_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bing_page" ADD CONSTRAINT "bing_page_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bing_page" ADD CONSTRAINT "bing_page_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bing_page" ADD CONSTRAINT "bing_page_raw_response_id_raw_response_id_fk" FOREIGN KEY ("raw_response_id") REFERENCES "public"."raw_response"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bing_row" ADD CONSTRAINT "bing_row_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bing_source" ADD CONSTRAINT "bing_source_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bing_source" ADD CONSTRAINT "bing_source_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bing_page_site_idx" ON "bing_page" USING btree ("site_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "bing_row_once" ON "bing_row" USING btree ("site_id","grain","day",md5("key"));--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_kind_check" CHECK ("run"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'bing', 'positions', 'test'));--> statement-breakpoint
ALTER TABLE "run_plan" ADD CONSTRAINT "run_plan_kind_check" CHECK ("run_plan"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'bing', 'positions', 'test'));