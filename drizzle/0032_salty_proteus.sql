ALTER TABLE "log_source" ADD COLUMN "written_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "log_source" ADD COLUMN "backlog_bytes" bigint;