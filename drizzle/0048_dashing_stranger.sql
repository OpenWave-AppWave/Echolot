ALTER TABLE "firm" ADD COLUMN "also_hosts" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "site" ADD COLUMN "rivals_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "site" ADD COLUMN "swap_refused" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "position_reading" ADD COLUMN "top" jsonb;