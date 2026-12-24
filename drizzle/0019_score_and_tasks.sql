CREATE TABLE "run_score" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"rules_version" integer NOT NULL,
	"score" smallint,
	"bottleneck" smallint,
	"stages" jsonb NOT NULL,
	"gate" jsonb NOT NULL,
	"inputs" jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_score_version" UNIQUE("run_id","version"),
	CONSTRAINT "run_score_score_check" CHECK ("run_score"."score" between 0 and 100),
	CONSTRAINT "run_score_bottleneck_check" CHECK ("run_score"."bottleneck" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "task" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"matter" text NOT NULL,
	"place" text NOT NULL,
	"page_id" uuid,
	"topic_id" uuid,
	"stage" smallint,
	"strength" text NOT NULL,
	"impact" smallint NOT NULL,
	"effort" text NOT NULL,
	"owner" text NOT NULL,
	"area" text NOT NULL,
	"phase" text NOT NULL,
	"is_guess" boolean NOT NULL,
	"reasons" jsonb NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"done_how" text,
	"done_at" timestamp with time zone,
	"gone_at" timestamp with time zone,
	"last_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_identity" UNIQUE("site_id","matter","place"),
	CONSTRAINT "task_stage_check" CHECK ("task"."stage" between 1 and 5),
	CONSTRAINT "task_impact_check" CHECK ("task"."impact" between 1 and 3),
	CONSTRAINT "task_strength_check" CHECK ("task"."strength" in ('strong', 'medium', 'cheap')),
	CONSTRAINT "task_state_check" CHECK ("task"."state" in ('open', 'accepted', 'done', 'dismissed')),
	CONSTRAINT "task_effort_check" CHECK ("task"."effort" in ('s', 'm', 'l')),
	CONSTRAINT "task_owner_check" CHECK ("task"."owner" in ('owner', 'us', 'developer')),
	CONSTRAINT "task_area_check" CHECK ("task"."area" in ('content', 'technical', 'off_site', 'measurement')),
	CONSTRAINT "task_done_check" CHECK (("task"."state" = 'done') = ("task"."done_how" is not null and "task"."done_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "task_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reason" text,
	"result" jsonb,
	"raw_response_id" uuid,
	"by" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_decision_kind_check" CHECK ("task_decision"."kind" in ('accepted', 'done', 'dismissed', 'reopened', 'checked')),
	CONSTRAINT "task_decision_reason_check" CHECK ("task_decision"."kind" <> 'dismissed' or length("task_decision"."reason") > 0)
);
--> statement-breakpoint
ALTER TABLE "site" ADD COLUMN "corrected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "site" ADD COLUMN "scored_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "run_score" ADD CONSTRAINT "run_score_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_score" ADD CONSTRAINT "run_score_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_topic_id_topic_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topic"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_last_run_id_run_id_fk" FOREIGN KEY ("last_run_id") REFERENCES "public"."run"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_decision" ADD CONSTRAINT "task_decision_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_decision" ADD CONSTRAINT "task_decision_raw_response_id_raw_response_id_fk" FOREIGN KEY ("raw_response_id") REFERENCES "public"."raw_response"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_decision" ADD CONSTRAINT "task_decision_by_user_id_fk" FOREIGN KEY ("by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "run_score_site_idx" ON "run_score" USING btree ("site_id","at");--> statement-breakpoint
CREATE INDEX "task_page_idx" ON "task" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "task_topic_idx" ON "task" USING btree ("topic_id");--> statement-breakpoint
CREATE INDEX "task_decision_task_idx" ON "task_decision" USING btree ("task_id","at");