ALTER TABLE "site_probe" DROP CONSTRAINT "site_probe_kind_check";--> statement-breakpoint
ALTER TABLE "site_probe" ADD COLUMN "firm_id" uuid;--> statement-breakpoint
ALTER TABLE "site_probe" ADD CONSTRAINT "site_probe_firm_id_firm_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firm"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_probe_firm_idx" ON "site_probe" USING btree ("firm_id","at");--> statement-breakpoint
ALTER TABLE "site_probe" ADD CONSTRAINT "site_probe_firm_check" CHECK (("site_probe"."kind" in ('firm', 'firm_page', 'firm_file')) = ("site_probe"."firm_id" is not null));--> statement-breakpoint
ALTER TABLE "site_probe" ADD CONSTRAINT "site_probe_kind_check" CHECK ("site_probe"."kind" in ('page', 'file', 'sitemap', 'missing', 'variant', 'markdown', 'accept', 'plain', 'js', 'plain_text', 'js_text', 'second_place', 'search', 'google', 'phrase', 'labs', 'links', 'listing', 'web', 'cited', 'firm', 'firm_page', 'firm_file'));