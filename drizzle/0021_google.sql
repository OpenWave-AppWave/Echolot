CREATE TABLE "google_grant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"email" text NOT NULL,
	"sealed_token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "google_source" (
	"site_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"grant_id" uuid,
	"property" text,
	"name" text,
	"time_zone" text,
	"watch_until" timestamp with time zone,
	"retry_at" timestamp with time zone,
	"data_until" date,
	"facts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" text,
	CONSTRAINT "google_source_site_id_kind_pk" PRIMARY KEY("site_id","kind"),
	CONSTRAINT "google_source_kind_check" CHECK ("google_source"."kind" in ('gsc', 'ga4')),
	CONSTRAINT "google_source_property_check" CHECK (("google_source"."property" is null) = ("google_source"."confirmed_at" is null) and ("google_source"."grant_id" is null or "google_source"."property" is not null))
);
--> statement-breakpoint
ALTER TABLE "app_setting" DROP CONSTRAINT "app_setting_name_check";--> statement-breakpoint
ALTER TABLE "google_grant" ADD CONSTRAINT "google_grant_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_source" ADD CONSTRAINT "google_source_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_source" ADD CONSTRAINT "google_source_grant_id_google_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."google_grant"("id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "google_source" ADD CONSTRAINT "google_source_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_setting" ADD CONSTRAINT "app_setting_name_check" CHECK ("app_setting"."name" in ('system_smtp', 'dataforseo', 'dataforseo_balance', 'tools_skipped', 'openrouter', 'google_account', 'google_oauth'));