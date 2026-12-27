CREATE TABLE "site_outage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"agent" text NOT NULL,
	"since" timestamp with time zone NOT NULL,
	"confirmed_at" timestamp with time zone,
	"until" timestamp with time zone,
	"status" integer,
	"problem" text,
	"second" text,
	CONSTRAINT "site_outage_agent_check" CHECK ("site_outage"."agent" in ('browser', 'bot')),
	CONSTRAINT "site_outage_problem_check" CHECK ("site_outage"."problem" ~ '^\w{1,40}$'),
	CONSTRAINT "site_outage_second_check" CHECK ("site_outage"."second" in ('blocked', 'no_block_seen', 'unknown'))
);
--> statement-breakpoint
CREATE TABLE "site_visit" (
	"site_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"seen_at" timestamp with time zone NOT NULL,
	"prev_at" timestamp with time zone,
	CONSTRAINT "site_visit_site_id_user_id_pk" PRIMARY KEY("site_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "site_change" DROP CONSTRAINT "site_change_field_check";--> statement-breakpoint
ALTER TABLE "site" ADD COLUMN "measure_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "site" ADD COLUMN "probed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "site" ADD COLUMN "probe_ms" integer;--> statement-breakpoint
ALTER TABLE "site_change" ADD COLUMN "marked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "site_change" ADD COLUMN "marked_by" text;--> statement-breakpoint
ALTER TABLE "site_change" ADD COLUMN "checked" jsonb;--> statement-breakpoint
ALTER TABLE "site_outage" ADD CONSTRAINT "site_outage_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_visit" ADD CONSTRAINT "site_visit_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_visit" ADD CONSTRAINT "site_visit_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "site_outage_open_idx" ON "site_outage" USING btree ("site_id","agent") WHERE until is null;--> statement-breakpoint
CREATE INDEX "site_outage_site_idx" ON "site_outage" USING btree ("site_id","since");--> statement-breakpoint
ALTER TABLE "site_change" ADD CONSTRAINT "site_change_marked_by_user_id_fk" FOREIGN KEY ("marked_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_change" ADD CONSTRAINT "site_change_field_check" CHECK ("site_change"."field" in ('title', 'description', 'canonical', 'price', 'jsonld', 'robots', 'sitemap', 'date'));