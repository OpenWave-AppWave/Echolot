CREATE TABLE "log_alive" (
	"site_id" uuid NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	CONSTRAINT "log_alive_site_id_hour_pk" PRIMARY KEY("site_id","hour")
);
--> statement-breakpoint
CREATE TABLE "log_source" (
	"site_id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"token_hash" text NOT NULL,
	"heartbeat_at" timestamp with time zone,
	"line_at" timestamp with time zone,
	CONSTRAINT "log_source_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "log_source_kind_check" CHECK ("log_source"."kind" in ('server', 'app'))
);
--> statement-breakpoint
ALTER TABLE "log_alive" ADD CONSTRAINT "log_alive_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "log_source" ADD CONSTRAINT "log_source_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;