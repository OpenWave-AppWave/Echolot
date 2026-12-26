CREATE TABLE "model_check" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"model" text NOT NULL,
	"canonical" text NOT NULL,
	"prompt_version" integer NOT NULL,
	"state" text DEFAULT 'running' NOT NULL,
	"code" text,
	"enough" boolean,
	"result" jsonb,
	"cost" numeric,
	"started_by" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "model_check_state_check" CHECK ("model_check"."state" in ('running', 'done', 'failed')),
	CONSTRAINT "model_check_code_check" CHECK ("model_check"."code" ~ '^\w{1,40}$'),
	CONSTRAINT "model_check_done_check" CHECK (("model_check"."state" = 'done') = ("model_check"."enough" is not null and "model_check"."result" is not null)),
	CONSTRAINT "model_check_ended_check" CHECK (("model_check"."state" = 'running') = ("model_check"."ended_at" is null))
);
--> statement-breakpoint
ALTER TABLE "model_check" ADD CONSTRAINT "model_check_started_by_user_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "model_check_running_idx" ON "model_check" USING btree ("state") WHERE state = 'running';--> statement-breakpoint
CREATE INDEX "model_check_model_idx" ON "model_check" USING btree ("model","started_at");