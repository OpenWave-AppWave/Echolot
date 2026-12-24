CREATE TABLE "phrase" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"topic_id" uuid,
	"text" text NOT NULL,
	"core_keyword" text,
	"service" text,
	"country" text NOT NULL,
	"language" text NOT NULL,
	"months" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cpc" double precision,
	"competition" double precision,
	"difficulty" integer,
	"intent" text,
	"trend" jsonb,
	"ai_volume" integer,
	"ai_volume_state" text DEFAULT 'not_read' NOT NULL,
	"call_id" uuid,
	"origin" text NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "phrase_once" UNIQUE("site_id","country","language","text"),
	CONSTRAINT "phrase_text_check" CHECK (length("phrase"."text") between 1 and 250),
	CONSTRAINT "phrase_origin_check" CHECK ("phrase"."origin" in ('suggested', 'idea', 'made')),
	CONSTRAINT "phrase_ai_volume_check" CHECK ("phrase"."ai_volume_state" in ('not_read', 'known', 'no_data', 'not_supported') and ("phrase"."ai_volume_state" = 'known') = ("phrase"."ai_volume" is not null))
);
--> statement-breakpoint
CREATE TABLE "topic" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"question" text NOT NULL,
	"key" text NOT NULL,
	"subject" text NOT NULL,
	"subject_by" text,
	"source" text NOT NULL,
	"source_text" text NOT NULL,
	"service" text,
	"call_id" uuid,
	"added_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "topic_once" UNIQUE("site_id","key"),
	CONSTRAINT "topic_question_check" CHECK (length("topic"."question") between 1 and 2000),
	CONSTRAINT "topic_subject_check" CHECK ("topic"."subject" in ('price', 'problems', 'comparisons', 'reviews', 'lists', 'other')),
	CONSTRAINT "topic_source_check" CHECK ("topic"."source" in ('phrase', 'people_also_ask', 'autocomplete', 'profile', 'customer', 'team') and length(trim("topic"."source_text")) > 0),
	CONSTRAINT "topic_added_check" CHECK (("topic"."source" in ('customer', 'team')) = ("topic"."added_by" is not null))
);
--> statement-breakpoint
ALTER TABLE "run" DROP CONSTRAINT "run_kind_check";--> statement-breakpoint
ALTER TABLE "run_plan" DROP CONSTRAINT "run_plan_kind_check";--> statement-breakpoint
ALTER TABLE "question" ADD COLUMN "topic_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "question" ADD COLUMN "basket" text NOT NULL;--> statement-breakpoint
ALTER TABLE "question" ADD COLUMN "service" text;--> statement-breakpoint
ALTER TABLE "question" ADD COLUMN "source" text NOT NULL;--> statement-breakpoint
ALTER TABLE "question" ADD COLUMN "source_text" text NOT NULL;--> statement-breakpoint
ALTER TABLE "question" ADD COLUMN "demand" jsonb;--> statement-breakpoint
ALTER TABLE "question_set" ADD COLUMN "run_id" uuid;--> statement-breakpoint
ALTER TABLE "question_set" ADD COLUMN "worded_by" text;--> statement-breakpoint
ALTER TABLE "question_set" ADD COLUMN "edited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "question_set" ADD COLUMN "approved_by" text;--> statement-breakpoint
ALTER TABLE "phrase" ADD CONSTRAINT "phrase_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phrase" ADD CONSTRAINT "phrase_topic_id_topic_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topic"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phrase" ADD CONSTRAINT "phrase_call_id_provider_call_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."provider_call"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic" ADD CONSTRAINT "topic_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic" ADD CONSTRAINT "topic_subject_by_user_id_fk" FOREIGN KEY ("subject_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic" ADD CONSTRAINT "topic_call_id_provider_call_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."provider_call"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic" ADD CONSTRAINT "topic_added_by_user_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "phrase_topic_idx" ON "phrase" USING btree ("topic_id");--> statement-breakpoint
ALTER TABLE "question" ADD CONSTRAINT "question_topic_id_topic_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topic"("id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "question_set" ADD CONSTRAINT "question_set_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_set" ADD CONSTRAINT "question_set_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "question_topic_idx" ON "question" USING btree ("topic_id");--> statement-breakpoint
CREATE UNIQUE INDEX "question_set_one_draft" ON "question_set" USING btree ("site_id") WHERE approved_at is null;--> statement-breakpoint
ALTER TABLE "question" ADD CONSTRAINT "question_text_check" CHECK (length("question"."text") between 1 and 500);--> statement-breakpoint
ALTER TABLE "question" ADD CONSTRAINT "question_basket_check" CHECK ("question"."basket" in ('brand', 'buying', 'informational'));--> statement-breakpoint
ALTER TABLE "question" ADD CONSTRAINT "question_source_check" CHECK ("question"."source" in ('phrase', 'people_also_ask', 'autocomplete', 'profile', 'customer', 'team') and length(trim("question"."source_text")) > 0);--> statement-breakpoint
ALTER TABLE "question_set" ADD CONSTRAINT "question_set_approved_check" CHECK (num_nulls("question_set"."approved_at", "question_set"."approved_by") <> 1);--> statement-breakpoint
ALTER TABLE "question_set" ADD CONSTRAINT "question_set_worded_check" CHECK ("question_set"."worded_by" in ('model', 'patterns'));--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_kind_check" CHECK ("run"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'test'));--> statement-breakpoint
ALTER TABLE "run_plan" ADD CONSTRAINT "run_plan_kind_check" CHECK ("run_plan"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'test'));