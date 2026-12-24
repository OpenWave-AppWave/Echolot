CREATE TABLE "answer_reading" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"answer_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"model" text NOT NULL,
	"prompt_version" integer NOT NULL,
	"made_with" text NOT NULL,
	"problem" text,
	"refused" boolean DEFAULT false NOT NULL,
	"treatment" text,
	"quote" text,
	"recommended" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"model_call_id" uuid,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "answer_reading_once" UNIQUE("answer_id","run_id"),
	CONSTRAINT "answer_reading_treatment_check" CHECK ("answer_reading"."treatment" in ('described', 'unknown', 'other_firm', 'not_named') and ("answer_reading"."problem" is null) = ("answer_reading"."treatment" is not null))
);
--> statement-breakpoint
CREATE TABLE "answer_ruling" (
	"answer_id" uuid PRIMARY KEY NOT NULL,
	"is_us" boolean NOT NULL,
	"by" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "answer_statement" (
	"reading_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"type" text NOT NULL,
	"quote" text NOT NULL,
	"value" text NOT NULL,
	"price_of" text,
	"fact_id" uuid,
	"verdict" text,
	"unchecked" text,
	CONSTRAINT "answer_statement_reading_id_position_pk" PRIMARY KEY("reading_id","position"),
	CONSTRAINT "answer_statement_type_check" CHECK ("answer_statement"."type" in ('name', 'person', 'address', 'phone', 'email', 'hours', 'service', 'price', 'timeline', 'number', 'differentiator', 'not_done', 'client', 'education', 'event', 'rating', 'reviews') and "answer_statement"."price_of" in ('firm', 'market', 'other_firm') and ("answer_statement"."type" = 'price') = ("answer_statement"."price_of" is not null)),
	CONSTRAINT "answer_statement_verdict_check" CHECK ("answer_statement"."verdict" in ('correct', 'stale', 'incomplete', 'invented', 'collision') and ("answer_statement"."verdict" is null) = ("answer_statement"."unchecked" is not null))
);
--> statement-breakpoint
CREATE TABLE "mention_data" (
	"run_id" uuid NOT NULL,
	"part" text NOT NULL,
	"value" jsonb NOT NULL,
	"call_id" uuid,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "mention_data_run_id_part_pk" PRIMARY KEY("run_id","part")
);
--> statement-breakpoint
CREATE TABLE "run_noise" (
	"run_id" uuid NOT NULL,
	"metric" text NOT NULL,
	"basis" text NOT NULL,
	"model" text NOT NULL,
	"prompt_version" integer NOT NULL,
	"spread" numeric NOT NULL,
	"answers" integer[] NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_noise_run_id_metric_basis_pk" PRIMARY KEY("run_id","metric","basis")
);
--> statement-breakpoint
CREATE TABLE "site_lookalike" (
	"site_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"by" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_lookalike_site_id_kind_value_pk" PRIMARY KEY("site_id","kind","value"),
	CONSTRAINT "site_lookalike_check" CHECK ("site_lookalike"."kind" in ('words', 'host') and length(trim("site_lookalike"."value")) > 0)
);
--> statement-breakpoint
CREATE TABLE "source_domain" (
	"host" text PRIMARY KEY NOT NULL,
	"type" text,
	"typed_by" text NOT NULL,
	"member_id" text,
	"model_call_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "source_domain_check" CHECK ("source_domain"."type" in ('listing', 'price_page', 'ranking', 'directory', 'reviews', 'guide', 'forum', 'portfolio', 'competitor') and "source_domain"."typed_by" in ('rule', 'model', 'member') and ("source_domain"."typed_by" = 'member') = ("source_domain"."member_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "statement_decision" (
	"answer_id" uuid NOT NULL,
	"statement" text NOT NULL,
	"verdict" text,
	"price_of" text,
	"by" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "statement_decision_answer_id_statement_pk" PRIMARY KEY("answer_id","statement"),
	CONSTRAINT "statement_decision_check" CHECK ("statement_decision"."verdict" in ('correct', 'stale', 'incomplete', 'invented', 'collision') and "statement_decision"."price_of" in ('firm', 'market', 'other_firm') and ("statement_decision"."verdict" is null) = coalesce("statement_decision"."price_of" <> 'firm', false))
);
--> statement-breakpoint
ALTER TABLE "run" DROP CONSTRAINT "run_kind_check";--> statement-breakpoint
ALTER TABLE "run_plan" DROP CONSTRAINT "run_plan_kind_check";--> statement-breakpoint
ALTER TABLE "answer_reading" ADD CONSTRAINT "answer_reading_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_reading" ADD CONSTRAINT "answer_reading_answer_id_answer_id_fk" FOREIGN KEY ("answer_id") REFERENCES "public"."answer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_reading" ADD CONSTRAINT "answer_reading_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_reading" ADD CONSTRAINT "answer_reading_model_call_id_model_call_id_fk" FOREIGN KEY ("model_call_id") REFERENCES "public"."model_call"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_ruling" ADD CONSTRAINT "answer_ruling_answer_id_answer_id_fk" FOREIGN KEY ("answer_id") REFERENCES "public"."answer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_ruling" ADD CONSTRAINT "answer_ruling_by_user_id_fk" FOREIGN KEY ("by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_statement" ADD CONSTRAINT "answer_statement_reading_id_answer_reading_id_fk" FOREIGN KEY ("reading_id") REFERENCES "public"."answer_reading"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_statement" ADD CONSTRAINT "answer_statement_fact_id_fact_id_fk" FOREIGN KEY ("fact_id") REFERENCES "public"."fact"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mention_data" ADD CONSTRAINT "mention_data_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mention_data" ADD CONSTRAINT "mention_data_call_id_provider_call_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."provider_call"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_noise" ADD CONSTRAINT "run_noise_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_lookalike" ADD CONSTRAINT "site_lookalike_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_lookalike" ADD CONSTRAINT "site_lookalike_by_user_id_fk" FOREIGN KEY ("by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_domain" ADD CONSTRAINT "source_domain_member_id_user_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_domain" ADD CONSTRAINT "source_domain_model_call_id_model_call_id_fk" FOREIGN KEY ("model_call_id") REFERENCES "public"."model_call"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_decision" ADD CONSTRAINT "statement_decision_answer_id_answer_id_fk" FOREIGN KEY ("answer_id") REFERENCES "public"."answer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_decision" ADD CONSTRAINT "statement_decision_by_user_id_fk" FOREIGN KEY ("by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "answer_reading_site_idx" ON "answer_reading" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "answer_reading_run_idx" ON "answer_reading" USING btree ("run_id");--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_kind_check" CHECK ("run"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'test'));--> statement-breakpoint
ALTER TABLE "run_plan" ADD CONSTRAINT "run_plan_kind_check" CHECK ("run_plan"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'test'));