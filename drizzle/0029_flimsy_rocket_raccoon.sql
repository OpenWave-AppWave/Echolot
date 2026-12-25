CREATE TABLE "bing_title" (
	"page_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"by" text NOT NULL,
	"said" text NOT NULL,
	"today" text NOT NULL,
	CONSTRAINT "bing_title_page_id_at_pk" PRIMARY KEY("page_id","at")
);
--> statement-breakpoint
CREATE TABLE "copilot_import" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"report" text NOT NULL,
	"from_day" date NOT NULL,
	"to_day" date NOT NULL,
	"added" integer NOT NULL,
	"changed" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"by" text NOT NULL,
	"raw_response_id" uuid,
	CONSTRAINT "copilot_import_report_check" CHECK ("copilot_import"."report" in ('daily', 'queries', 'pages')),
	CONSTRAINT "copilot_import_days_check" CHECK ("copilot_import"."from_day" <= "copilot_import"."to_day")
);
--> statement-breakpoint
CREATE TABLE "copilot_row" (
	"import_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"day" date,
	"key" text,
	"citations" integer NOT NULL,
	"pages" integer,
	"share" double precision,
	CONSTRAINT "copilot_row_kind_check" CHECK (num_nonnulls("copilot_row"."day", "copilot_row"."key") = 1)
);
--> statement-breakpoint
ALTER TABLE "bing_title" ADD CONSTRAINT "bing_title_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bing_title" ADD CONSTRAINT "bing_title_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bing_title" ADD CONSTRAINT "bing_title_by_user_id_fk" FOREIGN KEY ("by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_import" ADD CONSTRAINT "copilot_import_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_import" ADD CONSTRAINT "copilot_import_by_user_id_fk" FOREIGN KEY ("by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_import" ADD CONSTRAINT "copilot_import_raw_response_id_raw_response_id_fk" FOREIGN KEY ("raw_response_id") REFERENCES "public"."raw_response"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_row" ADD CONSTRAINT "copilot_row_import_id_copilot_import_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."copilot_import"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copilot_row" ADD CONSTRAINT "copilot_row_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bing_title_site_idx" ON "bing_title" USING btree ("site_id","at");--> statement-breakpoint
CREATE INDEX "copilot_import_site_idx" ON "copilot_import" USING btree ("site_id","report","at");--> statement-breakpoint
CREATE UNIQUE INDEX "copilot_row_day_once" ON "copilot_row" USING btree ("site_id","day") WHERE day is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "copilot_row_key_once" ON "copilot_row" USING btree ("import_id",md5("key")) WHERE key is not null;