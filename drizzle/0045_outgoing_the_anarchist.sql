CREATE TABLE "round" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"task_ids" uuid[] NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "round_number" UNIQUE("site_id","number"),
	CONSTRAINT "round_number_check" CHECK ("round"."number" >= 1),
	CONSTRAINT "round_tasks_check" CHECK (cardinality("round"."task_ids") between 1 and 3)
);
--> statement-breakpoint
ALTER TABLE "site" ADD COLUMN "alert_drop_points" smallint DEFAULT 20 NOT NULL;--> statement-breakpoint
ALTER TABLE "round" ADD CONSTRAINT "round_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "round_open_idx" ON "round" USING btree ("site_id") WHERE closed_at is null;--> statement-breakpoint
ALTER TABLE "site" ADD CONSTRAINT "site_alert_drop_check" CHECK ("site"."alert_drop_points" between 1 and 100);