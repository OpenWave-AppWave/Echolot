CREATE TABLE "place" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"host" text NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"state" text DEFAULT 'todo' NOT NULL,
	"drop_reason" text,
	"note" text,
	"next_on" date,
	"page_url" text,
	"is_paid" boolean DEFAULT false NOT NULL,
	"draft" text,
	"checked" jsonb,
	"missed_at" timestamp with time zone,
	"changed_by_id" text,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "place_host_key" UNIQUE("site_id","host"),
	CONSTRAINT "place_state_check" CHECK ("place"."state" in ('todo', 'sent', 'linked', 'gone', 'dropped')),
	CONSTRAINT "place_drop_check" CHECK (("place"."state" = 'dropped') = ("place"."drop_reason" is not null) and "place"."drop_reason" in ('refused', 'no_answer', 'not_for_us', 'wants_payment', 'competitor', 'other'))
);
--> statement-breakpoint
ALTER TABLE "run" DROP CONSTRAINT "run_kind_check";--> statement-breakpoint
ALTER TABLE "run_plan" DROP CONSTRAINT "run_plan_kind_check";--> statement-breakpoint
ALTER TABLE "place" ADD CONSTRAINT "place_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place" ADD CONSTRAINT "place_changed_by_id_user_id_fk" FOREIGN KEY ("changed_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_kind_check" CHECK ("run"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'bing', 'positions', 'listing', 'keywords', 'links', 'submission', 'test'));--> statement-breakpoint
ALTER TABLE "run_plan" ADD CONSTRAINT "run_plan_kind_check" CHECK ("run_plan"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'bing', 'positions', 'listing', 'keywords', 'links', 'submission', 'test'));