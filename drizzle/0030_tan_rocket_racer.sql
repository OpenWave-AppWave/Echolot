CREATE TABLE "bot_address_list" (
	"name" text PRIMARY KEY NOT NULL,
	"ranges" text[],
	"read_at" timestamp with time zone,
	"tried_at" timestamp with time zone NOT NULL,
	"error" text,
	CONSTRAINT "bot_address_list_read_check" CHECK (("bot_address_list"."ranges" is null) = ("bot_address_list"."read_at" is null)),
	CONSTRAINT "bot_address_list_error_check" CHECK ("bot_address_list"."error" ~ '^\w{1,40}$')
);
--> statement-breakpoint
CREATE TABLE "bot_hit" (
	"site_id" uuid NOT NULL,
	"hash" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"host" text,
	"bot" text NOT NULL,
	"kind" text NOT NULL,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"status" smallint,
	"bytes" bigint,
	"from_cache" boolean,
	"user_agent" text NOT NULL,
	"ip" "inet",
	"is_forwarded" boolean DEFAULT false NOT NULL,
	"source" text NOT NULL,
	"verdict" text NOT NULL,
	"list_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	CONSTRAINT "bot_hit_site_id_hash_pk" PRIMARY KEY("site_id","hash"),
	CONSTRAINT "bot_hit_kind_check" CHECK ("bot_hit"."kind" in ('page', 'markdown', 'llms', 'robots', 'file')),
	CONSTRAINT "bot_hit_source_check" CHECK ("bot_hit"."source" in ('server', 'app', 'upload')),
	CONSTRAINT "bot_hit_verdict_check" CHECK ("bot_hit"."verdict" in ('verified', 'unverified', 'spoofed')),
	CONSTRAINT "bot_hit_agent_check" CHECK (length("bot_hit"."user_agent") <= 512)
);
--> statement-breakpoint
CREATE TABLE "log_day" (
	"site_id" uuid NOT NULL,
	"day" date NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	CONSTRAINT "log_day_site_id_day_pk" PRIMARY KEY("site_id","day")
);
--> statement-breakpoint
ALTER TABLE "bot_hit" ADD CONSTRAINT "bot_hit_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "log_day" ADD CONSTRAINT "log_day_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bot_hit_site_idx" ON "bot_hit" USING btree ("site_id","at");--> statement-breakpoint
CREATE INDEX "bot_hit_doubt_idx" ON "bot_hit" USING btree ("bot","ip") WHERE verdict <> 'verified';--> statement-breakpoint
CREATE INDEX "bot_hit_at_idx" ON "bot_hit" USING btree ("at");