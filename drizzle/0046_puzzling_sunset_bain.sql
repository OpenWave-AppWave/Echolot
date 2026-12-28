CREATE TABLE "review" (
	"site_id" uuid NOT NULL,
	"review_id" text NOT NULL,
	"rating" smallint NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"text" text,
	"language" text,
	"owner_answer" text,
	"answered_at" timestamp with time zone,
	"read" jsonb,
	"draft" text,
	"draft_by" text,
	"raw_response_id" uuid,
	"read_at" timestamp with time zone NOT NULL,
	"gone_at" timestamp with time zone,
	CONSTRAINT "review_site_id_review_id_pk" PRIMARY KEY("site_id","review_id"),
	CONSTRAINT "review_rating_check" CHECK ("review"."rating" between 1 and 5),
	CONSTRAINT "review_draft_check" CHECK (("review"."draft" is null) = ("review"."draft_by" is null) and "review"."draft_by" in ('model', 'template'))
);
--> statement-breakpoint
ALTER TABLE "run" DROP CONSTRAINT "run_kind_check";--> statement-breakpoint
ALTER TABLE "run_plan" DROP CONSTRAINT "run_plan_kind_check";--> statement-breakpoint
ALTER TABLE "question" DROP CONSTRAINT "question_source_check";--> statement-breakpoint
ALTER TABLE "topic" DROP CONSTRAINT "topic_source_check";--> statement-breakpoint
ALTER TABLE "review" ADD CONSTRAINT "review_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review" ADD CONSTRAINT "review_raw_response_id_raw_response_id_fk" FOREIGN KEY ("raw_response_id") REFERENCES "public"."raw_response"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_newest_idx" ON "review" USING btree ("site_id","at");--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_kind_check" CHECK ("run"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'bing', 'positions', 'listing', 'submission', 'test'));--> statement-breakpoint
ALTER TABLE "run_plan" ADD CONSTRAINT "run_plan_kind_check" CHECK ("run_plan"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'bing', 'positions', 'listing', 'submission', 'test'));--> statement-breakpoint
ALTER TABLE "question" ADD CONSTRAINT "question_source_check" CHECK ("question"."source" in ('phrase', 'people_also_ask', 'autocomplete', 'profile', 'customer', 'team', 'reviews') and length(trim("question"."source_text")) > 0);--> statement-breakpoint
ALTER TABLE "topic" ADD CONSTRAINT "topic_source_check" CHECK ("topic"."source" in ('phrase', 'people_also_ask', 'autocomplete', 'profile', 'customer', 'team', 'reviews') and length(trim("topic"."source_text")) > 0);