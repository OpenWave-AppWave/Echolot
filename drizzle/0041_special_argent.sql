CREATE TABLE "guide_step" (
	"site_id" uuid,
	"guide" text NOT NULL,
	"step" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guide_step_once" UNIQUE NULLS NOT DISTINCT("site_id","guide"),
	CONSTRAINT "guide_step_step_check" CHECK ("guide_step"."step" between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "guide_step" ADD CONSTRAINT "guide_step_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;