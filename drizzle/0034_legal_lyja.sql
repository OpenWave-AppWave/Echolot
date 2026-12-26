ALTER TABLE "task_decision" DROP CONSTRAINT "task_decision_kind_check";--> statement-breakpoint
ALTER TABLE "topic" ADD COLUMN "scope" text;--> statement-breakpoint
ALTER TABLE "topic" ADD COLUMN "scope_by" text;--> statement-breakpoint
ALTER TABLE "topic" ADD COLUMN "scope_call_id" uuid;--> statement-breakpoint
ALTER TABLE "topic" ADD CONSTRAINT "topic_scope_by_user_id_fk" FOREIGN KEY ("scope_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic" ADD CONSTRAINT "topic_scope_call_id_model_call_id_fk" FOREIGN KEY ("scope_call_id") REFERENCES "public"."model_call"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic" ADD CONSTRAINT "topic_scope_check" CHECK ("topic"."scope" in ('service', 'place', 'price', 'choice', 'risk', 'kept', 'personal', 'other_firm', 'salary', 'off_topic'));--> statement-breakpoint
ALTER TABLE "task_decision" ADD CONSTRAINT "task_decision_kind_check" CHECK ("task_decision"."kind" in ('accepted', 'done', 'dismissed', 'reopened', 'checked', 'withdrawn'));