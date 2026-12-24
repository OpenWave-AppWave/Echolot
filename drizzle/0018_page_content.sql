CREATE TABLE "page_card" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"page_id" uuid,
	"firm_id" uuid,
	"address" text NOT NULL,
	"problem" text,
	"result" jsonb,
	"corrections" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"model" text,
	"prompt_version" integer NOT NULL,
	"model_call_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_card_once" UNIQUE("run_id","address"),
	CONSTRAINT "page_card_owner_check" CHECK (num_nonnulls("page_card"."page_id", "page_card"."firm_id") = 1),
	CONSTRAINT "page_card_result_check" CHECK (num_nonnulls("page_card"."problem", "page_card"."result") = 1 and ("page_card"."result" is null) = ("page_card"."model" is null)),
	CONSTRAINT "page_card_problem_check" CHECK ("page_card"."problem" ~ '^\w{1,40}$')
);
--> statement-breakpoint
CREATE TABLE "topic_answer" (
	"run_id" uuid NOT NULL,
	"topic_id" uuid NOT NULL,
	"state" text NOT NULL,
	"page_id" uuid,
	"quote" text,
	"missing" text,
	"model" text NOT NULL,
	"prompt_version" integer NOT NULL,
	"model_call_id" uuid,
	CONSTRAINT "topic_answer_run_id_topic_id_pk" PRIMARY KEY("run_id","topic_id"),
	CONSTRAINT "topic_answer_state_check" CHECK ("topic_answer"."state" in ('yes', 'partly', 'no')),
	CONSTRAINT "topic_answer_quote_check" CHECK (("topic_answer"."state" = 'no') = ("topic_answer"."quote" is null) and ("topic_answer"."quote" is null) = ("topic_answer"."page_id" is null) and ("topic_answer"."state" = 'yes') = ("topic_answer"."missing" is null))
);
--> statement-breakpoint
ALTER TABLE "site_probe" DROP CONSTRAINT "site_probe_firm_check";--> statement-breakpoint
ALTER TABLE "site_probe" DROP CONSTRAINT "site_probe_kind_check";--> statement-breakpoint
ALTER TABLE "page_card" ADD CONSTRAINT "page_card_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_card" ADD CONSTRAINT "page_card_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_card" ADD CONSTRAINT "page_card_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_card" ADD CONSTRAINT "page_card_firm_id_firm_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firm"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_card" ADD CONSTRAINT "page_card_model_call_id_model_call_id_fk" FOREIGN KEY ("model_call_id") REFERENCES "public"."model_call"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_answer" ADD CONSTRAINT "topic_answer_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_answer" ADD CONSTRAINT "topic_answer_topic_id_topic_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topic"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_answer" ADD CONSTRAINT "topic_answer_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_answer" ADD CONSTRAINT "topic_answer_model_call_id_model_call_id_fk" FOREIGN KEY ("model_call_id") REFERENCES "public"."model_call"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_card_site_idx" ON "page_card" USING btree ("site_id","at");--> statement-breakpoint
CREATE INDEX "page_card_page_idx" ON "page_card" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "page_card_firm_idx" ON "page_card" USING btree ("firm_id");--> statement-breakpoint
CREATE INDEX "topic_answer_topic_idx" ON "topic_answer" USING btree ("topic_id");--> statement-breakpoint
CREATE INDEX "topic_answer_page_idx" ON "topic_answer" USING btree ("page_id");--> statement-breakpoint
ALTER TABLE "site_probe" ADD CONSTRAINT "site_probe_firm_check" CHECK (("site_probe"."kind" in ('firm', 'firm_page', 'firm_file', 'firm_content', 'firm_lighthouse')) = ("site_probe"."firm_id" is not null));--> statement-breakpoint
ALTER TABLE "site_probe" ADD CONSTRAINT "site_probe_kind_check" CHECK ("site_probe"."kind" in ('page', 'file', 'sitemap', 'missing', 'variant', 'markdown', 'accept', 'plain', 'js', 'plain_text', 'js_text', 'second_place', 'search', 'google', 'phrase', 'labs', 'links', 'listing', 'web', 'cited', 'firm', 'firm_page', 'firm_file', 'content', 'lighthouse', 'picture', 'crawl', 'firm_content', 'firm_lighthouse'));