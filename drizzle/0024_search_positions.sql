CREATE TABLE "followed_phrase" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"phrase_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"city" text,
	"location_code" integer NOT NULL,
	"core" boolean NOT NULL,
	"on_maps" boolean NOT NULL,
	"added_by" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "followed_phrase_place_unique" UNIQUE("phrase_id","location_code"),
	CONSTRAINT "followed_phrase_purpose_check" CHECK ("followed_phrase"."purpose" in ('offer', 'advice')),
	CONSTRAINT "followed_phrase_maps_check" CHECK (not "followed_phrase"."on_maps" or "followed_phrase"."purpose" = 'offer')
);
--> statement-breakpoint
CREATE TABLE "position_reading" (
	"followed_id" uuid NOT NULL,
	"surface" text NOT NULL,
	"day" date NOT NULL,
	"site_id" uuid NOT NULL,
	"rank" smallint,
	"url" text,
	"in_pack" boolean,
	"problem" text,
	"depth" smallint,
	"call_id" uuid,
	"run_id" uuid,
	CONSTRAINT "position_reading_followed_id_surface_day_pk" PRIMARY KEY("followed_id","surface","day"),
	CONSTRAINT "position_reading_surface_check" CHECK ("position_reading"."surface" in ('google', 'maps')),
	CONSTRAINT "position_reading_rank_check" CHECK ("position_reading"."rank" between 1 and 20),
	CONSTRAINT "position_reading_found_check" CHECK (num_nulls("position_reading"."rank", "position_reading"."url") <> 1),
	CONSTRAINT "position_reading_problem_check" CHECK ("position_reading"."problem" is null or ("position_reading"."problem" ~ '^\w{1,40}$' and num_nonnulls("position_reading"."rank", "position_reading"."url", "position_reading"."in_pack") = 0))
);
--> statement-breakpoint
ALTER TABLE "run" DROP CONSTRAINT "run_kind_check";--> statement-breakpoint
ALTER TABLE "run_plan" DROP CONSTRAINT "run_plan_kind_check";--> statement-breakpoint
ALTER TABLE "phrase" DROP CONSTRAINT "phrase_origin_check";--> statement-breakpoint
ALTER TABLE "followed_phrase" ADD CONSTRAINT "followed_phrase_phrase_id_phrase_id_fk" FOREIGN KEY ("phrase_id") REFERENCES "public"."phrase"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "followed_phrase" ADD CONSTRAINT "followed_phrase_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "followed_phrase" ADD CONSTRAINT "followed_phrase_added_by_user_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_reading" ADD CONSTRAINT "position_reading_followed_id_followed_phrase_id_fk" FOREIGN KEY ("followed_id") REFERENCES "public"."followed_phrase"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_reading" ADD CONSTRAINT "position_reading_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_reading" ADD CONSTRAINT "position_reading_call_id_provider_call_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."provider_call"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "followed_phrase_active_idx" ON "followed_phrase" USING btree ("phrase_id") WHERE ended_at is null;--> statement-breakpoint
CREATE INDEX "followed_phrase_site_idx" ON "followed_phrase" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "position_reading_site_idx" ON "position_reading" USING btree ("site_id","surface","day");--> statement-breakpoint
CREATE INDEX "position_reading_call_idx" ON "position_reading" USING btree ("call_id");--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_kind_check" CHECK ("run"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'positions', 'test'));--> statement-breakpoint
ALTER TABLE "run_plan" ADD CONSTRAINT "run_plan_kind_check" CHECK ("run_plan"."kind" in ('recognition', 'questions', 'trial', 'point_zero', 'cycle', 'monthly', 'drift', 'analysis', 'google', 'positions', 'test'));--> statement-breakpoint
ALTER TABLE "phrase" ADD CONSTRAINT "phrase_origin_check" CHECK ("phrase"."origin" in ('suggested', 'idea', 'made', 'search_console', 'ranked'));