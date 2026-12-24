CREATE TABLE "site_probe" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"page_id" uuid,
	"kind" text NOT NULL,
	"address" text NOT NULL,
	"agent" text DEFAULT 'browser' NOT NULL,
	"final_address" text,
	"status_code" integer,
	"problem" text,
	"facts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"raw_response_id" uuid,
	"call_id" uuid,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "site_probe_once" UNIQUE("run_id","kind","address","agent"),
	CONSTRAINT "site_probe_kind_check" CHECK ("site_probe"."kind" in ('page', 'file', 'sitemap', 'missing', 'variant', 'markdown', 'accept', 'plain', 'js', 'plain_text', 'js_text', 'second_place', 'search')),
	CONSTRAINT "site_probe_problem_check" CHECK ("site_probe"."problem" ~ '^\w{1,40}$')
);
--> statement-breakpoint
CREATE TABLE "website_turn" (
	"host" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "site_change" ADD COLUMN "field" text;--> statement-breakpoint
ALTER TABLE "site_probe" ADD CONSTRAINT "site_probe_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_probe" ADD CONSTRAINT "site_probe_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_probe" ADD CONSTRAINT "site_probe_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_probe" ADD CONSTRAINT "site_probe_raw_response_id_raw_response_id_fk" FOREIGN KEY ("raw_response_id") REFERENCES "public"."raw_response"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_probe" ADD CONSTRAINT "site_probe_call_id_provider_call_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."provider_call"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_probe_site_idx" ON "site_probe" USING btree ("site_id","at");--> statement-breakpoint
CREATE INDEX "site_probe_page_idx" ON "site_probe" USING btree ("page_id","at");--> statement-breakpoint
ALTER TABLE "site_change" ADD CONSTRAINT "site_change_field_check" CHECK ("site_change"."field" in ('title', 'description', 'canonical', 'price'));