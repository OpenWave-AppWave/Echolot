ALTER TABLE "bot_hit" ADD COLUMN "is_test" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "log_source" ADD COLUMN "test_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "log_source" ADD COLUMN "limited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "log_source" ADD COLUMN "clock_ahead_at" timestamp with time zone;