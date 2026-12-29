CREATE TABLE "article" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"topic_id" uuid NOT NULL,
	"state" text DEFAULT 'asking' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"asks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"title" text,
	"description" text,
	"author" text,
	"body" text,
	"facts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reading" jsonb,
	"vouched" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by_id" text,
	"typed_url" text,
	"seen" jsonb,
	"page_id" uuid,
	"published_at" timestamp with time zone,
	"verdicts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"close_reason" text,
	"close_note" text,
	"changed_by_id" text,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "article_state_check" CHECK ("article"."state" in ('asking', 'draft', 'approved', 'published', 'closed')),
	CONSTRAINT "article_close_check" CHECK (("article"."state" = 'closed') = ("article"."close_reason" is not null) and "article"."close_reason" in ('no_experience', 'answered_elsewhere', 'not_for_us', 'other')),
	CONSTRAINT "article_text_check" CHECK ("article"."state" in ('asking', 'closed') or ("article"."body" is not null and "article"."title" is not null))
);
--> statement-breakpoint
ALTER TABLE "run" DROP CONSTRAINT "run_kind_check";--> statement-breakpoint
ALTER TABLE "run_plan" DROP CONSTRAINT "run_plan_kind_check";--> statement-breakpoint
ALTER TABLE "article" ADD CONSTRAINT "article_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article" ADD CONSTRAINT "article_topic_id_topic_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topic"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article" ADD CONSTRAINT "article_approved_by_id_user_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article" ADD CONSTRAINT "article_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article" ADD CONSTRAINT "article_changed_by_id_user_id_fk" FOREIGN KEY ("changed_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "article_of_topic" ON "article" USING btree ("site_id","topic_id") WHERE "article"."state" <> 'closed';--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_kind_check" CHECK ("run"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'bing', 'positions', 'listing', 'keywords', 'links', 'article', 'submission', 'test'));--> statement-breakpoint
ALTER TABLE "run_plan" ADD CONSTRAINT "run_plan_kind_check" CHECK ("run_plan"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'bing', 'positions', 'listing', 'keywords', 'links', 'article', 'submission', 'test'));