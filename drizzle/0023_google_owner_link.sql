CREATE TABLE "connect_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "connect_link_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "panel_confirmation" (
	"site_id" uuid NOT NULL,
	"setting" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"by" text NOT NULL,
	CONSTRAINT "panel_confirmation_site_id_setting_pk" PRIMARY KEY("site_id","setting"),
	CONSTRAINT "panel_confirmation_setting_check" CHECK ("panel_confirmation"."setting" in ('gsc_ai', 'cloudflare', 'ga4', 'listings', 'wikidata'))
);
--> statement-breakpoint
ALTER TABLE "google_grant" ADD COLUMN "link_id" uuid;--> statement-breakpoint
ALTER TABLE "connect_link" ADD CONSTRAINT "connect_link_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_link" ADD CONSTRAINT "connect_link_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "panel_confirmation" ADD CONSTRAINT "panel_confirmation_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "panel_confirmation" ADD CONSTRAINT "panel_confirmation_by_user_id_fk" FOREIGN KEY ("by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "connect_link_open_idx" ON "connect_link" USING btree ("site_id") WHERE used_at is null and revoked_at is null;--> statement-breakpoint
ALTER TABLE "google_grant" ADD CONSTRAINT "google_grant_link_id_connect_link_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."connect_link"("id") ON DELETE set null ON UPDATE no action;