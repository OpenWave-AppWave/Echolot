CREATE TABLE "fact" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"type" text NOT NULL,
	"subject" text,
	"value" text NOT NULL,
	"source" text NOT NULL,
	"quote" text,
	"page_id" uuid,
	"page_reading_id" uuid,
	"model_call_id" uuid,
	"in_structured_data" boolean,
	"reference" text,
	"source_date" date,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" text,
	"since" timestamp with time zone DEFAULT now() NOT NULL,
	"until" timestamp with time zone,
	CONSTRAINT "fact_type_check" CHECK ("fact"."type" in ('name', 'person', 'address', 'phone', 'email', 'hours', 'service', 'price', 'timeline', 'number', 'differentiator', 'not_done', 'client', 'education', 'event')),
	CONSTRAINT "fact_value_check" CHECK (length(trim("fact"."value")) > 0),
	CONSTRAINT "fact_source_check" CHECK (case "fact"."source"
        when 'site' then length(trim("fact"."quote")) > 0 and num_nulls("fact"."quote", "fact"."page_id") = 0 and num_nonnulls("fact"."reference", "fact"."source_date") = 0
        when 'owner' then length(trim("fact"."reference")) > 0 and num_nulls("fact"."reference", "fact"."source_date") = 0 and num_nonnulls("fact"."quote", "fact"."page_id", "fact"."page_reading_id", "fact"."model_call_id", "fact"."in_structured_data") = 0
        when 'document' then length(trim("fact"."reference")) > 0 and num_nulls("fact"."reference", "fact"."source_date") = 0 and num_nonnulls("fact"."quote", "fact"."page_id", "fact"."page_reading_id", "fact"."model_call_id", "fact"."in_structured_data") = 0
        else false end)
);
--> statement-breakpoint
CREATE TABLE "page_reading" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"page_id" uuid,
	"address" text NOT NULL,
	"how" text NOT NULL,
	"status_code" integer,
	"problem" text,
	"words" integer,
	"title" text,
	"dropped_claims" integer,
	"raw_response_id" uuid,
	"call_id" uuid,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "page_reading_once" UNIQUE("run_id","address","how"),
	CONSTRAINT "page_reading_how_check" CHECK ("page_reading"."how" in ('html', 'robots', 'sitemap', 'plain', 'js')),
	CONSTRAINT "page_reading_problem_check" CHECK ("page_reading"."problem" ~ '^\w{1,40}$')
);
--> statement-breakpoint
CREATE TABLE "site_proposal" (
	"site_id" uuid NOT NULL,
	"field" text NOT NULL,
	"value" jsonb NOT NULL,
	"run_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_proposal_site_id_field_pk" PRIMARY KEY("site_id","field"),
	CONSTRAINT "site_proposal_field_check" CHECK ("site_proposal"."field" in ('profile', 'technologies', 'domain_age', 'listing', 'brand_search', 'competitors'))
);
--> statement-breakpoint
ALTER TABLE "site" ALTER COLUMN "brand" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "site" ALTER COLUMN "country" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "site" ALTER COLUMN "language" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "finding" ADD COLUMN "code" text NOT NULL;--> statement-breakpoint
ALTER TABLE "finding" ADD COLUMN "details" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "studied" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "site" ADD COLUMN "typed_address" text;--> statement-breakpoint
ALTER TABLE "site" ADD COLUMN "platform" text;--> statement-breakpoint
ALTER TABLE "site" ADD COLUMN "voice" text;--> statement-breakpoint
ALTER TABLE "site" ADD COLUMN "gender" text;--> statement-breakpoint
ALTER TABLE "site" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "site" ADD COLUMN "confirmed_by" text;--> statement-breakpoint
ALTER TABLE "fact" ADD CONSTRAINT "fact_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact" ADD CONSTRAINT "fact_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact" ADD CONSTRAINT "fact_page_reading_id_page_reading_id_fk" FOREIGN KEY ("page_reading_id") REFERENCES "public"."page_reading"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact" ADD CONSTRAINT "fact_model_call_id_model_call_id_fk" FOREIGN KEY ("model_call_id") REFERENCES "public"."model_call"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact" ADD CONSTRAINT "fact_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_reading" ADD CONSTRAINT "page_reading_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_reading" ADD CONSTRAINT "page_reading_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_reading" ADD CONSTRAINT "page_reading_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_reading" ADD CONSTRAINT "page_reading_raw_response_id_raw_response_id_fk" FOREIGN KEY ("raw_response_id") REFERENCES "public"."raw_response"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_reading" ADD CONSTRAINT "page_reading_call_id_provider_call_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."provider_call"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_proposal" ADD CONSTRAINT "site_proposal_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_proposal" ADD CONSTRAINT "site_proposal_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fact_current_idx" ON "fact" USING btree ("site_id","type") WHERE until is null;--> statement-breakpoint
CREATE INDEX "fact_page_idx" ON "fact" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "page_reading_site_idx" ON "page_reading" USING btree ("site_id","at");--> statement-breakpoint
CREATE INDEX "page_reading_page_idx" ON "page_reading" USING btree ("page_id","at");--> statement-breakpoint
ALTER TABLE "site" ADD CONSTRAINT "site_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finding" DROP COLUMN "claim";--> statement-breakpoint
ALTER TABLE "finding" ADD CONSTRAINT "finding_code_check" CHECK ("finding"."code" ~ '^\w{1,40}$');--> statement-breakpoint
ALTER TABLE "page" ADD CONSTRAINT "page_kind_check" CHECK ("page"."kind" in ('home', 'offer', 'about', 'pricing', 'post', 'other'));--> statement-breakpoint
ALTER TABLE "site" ADD CONSTRAINT "site_platform_check" CHECK ("site"."platform" in ('nextjs', 'wordpress', 'other'));--> statement-breakpoint
ALTER TABLE "site" ADD CONSTRAINT "site_voice_check" CHECK ("site"."voice" in ('i', 'we', 'neutral'));--> statement-breakpoint
ALTER TABLE "site" ADD CONSTRAINT "site_gender_check" CHECK ("site"."gender" in ('feminine', 'masculine'));--> statement-breakpoint
ALTER TABLE "site" ADD CONSTRAINT "site_confirmed_check" CHECK (("site"."confirmed_at" is null and "site"."status" = 'setup') or num_nulls("site"."brand", "site"."country", "site"."language") = 0);