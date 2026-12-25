CREATE TABLE "analytics_row" (
	"site_id" uuid NOT NULL,
	"day" date NOT NULL,
	"report" text NOT NULL,
	"page" text DEFAULT '' NOT NULL,
	"source" text DEFAULT '' NOT NULL,
	"medium" text DEFAULT '' NOT NULL,
	"event" text DEFAULT '' NOT NULL,
	"sessions" integer DEFAULT 0 NOT NULL,
	"key_events" double precision DEFAULT 0 NOT NULL,
	CONSTRAINT "analytics_row_report_check" CHECK ("analytics_row"."report" in ('all', 'ai', 'direct', 'key_event'))
);
--> statement-breakpoint
CREATE TABLE "connection_test" (
	"site_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_by" text,
	"status" text NOT NULL,
	"arrived_at" timestamp with time zone,
	"day" date,
	"source" text,
	"page" text,
	CONSTRAINT "connection_test_site_id_started_at_pk" PRIMARY KEY("site_id","started_at"),
	CONSTRAINT "connection_test_status_check" CHECK ("connection_test"."status" in ('pending', 'arrived', 'missing', 'skipped') and ("connection_test"."status" = 'arrived') = ("connection_test"."day" is not null))
);
--> statement-breakpoint
CREATE TABLE "enquiry_count" (
	"site_id" uuid NOT NULL,
	"month" date NOT NULL,
	"count" integer NOT NULL,
	"by" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enquiry_count_site_id_month_pk" PRIMARY KEY("site_id","month"),
	CONSTRAINT "enquiry_count_check" CHECK ("enquiry_count"."count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "page_inspection" (
	"page_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"day" date NOT NULL,
	"verdict" text NOT NULL,
	"coverage" text,
	"last_crawl" timestamp with time zone,
	"canonical" text,
	CONSTRAINT "page_inspection_page_id_day_pk" PRIMARY KEY("page_id","day")
);
--> statement-breakpoint
CREATE TABLE "search_row" (
	"site_id" uuid NOT NULL,
	"day" date NOT NULL,
	"scope" text NOT NULL,
	"grain" text NOT NULL,
	"keys" jsonb NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"position" double precision,
	CONSTRAINT "search_row_scope_check" CHECK ("search_row"."scope" in ('all', 'ai')),
	CONSTRAINT "search_row_grain_check" CHECK ("search_row"."grain" in ('total', 'page', 'query', 'page_query', 'country', 'device'))
);
--> statement-breakpoint
ALTER TABLE "run" DROP CONSTRAINT "run_kind_check";--> statement-breakpoint
ALTER TABLE "run_plan" DROP CONSTRAINT "run_plan_kind_check";--> statement-breakpoint
ALTER TABLE "google_source" ADD COLUMN "data_property" text;--> statement-breakpoint
ALTER TABLE "google_source" ADD COLUMN "sync" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "analytics_row" ADD CONSTRAINT "analytics_row_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_test" ADD CONSTRAINT "connection_test_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_test" ADD CONSTRAINT "connection_test_started_by_user_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_count" ADD CONSTRAINT "enquiry_count_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_count" ADD CONSTRAINT "enquiry_count_by_user_id_fk" FOREIGN KEY ("by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_inspection" ADD CONSTRAINT "page_inspection_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_inspection" ADD CONSTRAINT "page_inspection_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_row" ADD CONSTRAINT "search_row_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "analytics_row_once" ON "analytics_row" USING btree ("site_id","report","day",md5("page" || chr(1) || "source" || chr(1) || "medium" || chr(1) || "event"));--> statement-breakpoint
CREATE INDEX "page_inspection_site_idx" ON "page_inspection" USING btree ("site_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "search_row_once" ON "search_row" USING btree ("site_id","grain","scope","day",md5("keys"::text));--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_kind_check" CHECK ("run"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'test'));--> statement-breakpoint
ALTER TABLE "run_plan" ADD CONSTRAINT "run_plan_kind_check" CHECK ("run_plan"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'test'));--> statement-breakpoint
ALTER TABLE "raw_response" ADD COLUMN "about" jsonb;
