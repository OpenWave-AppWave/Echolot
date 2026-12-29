ALTER TABLE "bot_hit" DROP CONSTRAINT "bot_hit_source_check";--> statement-breakpoint
ALTER TABLE "log_source" DROP CONSTRAINT "log_source_kind_check";--> statement-breakpoint
ALTER TABLE "bot_hit" ADD CONSTRAINT "bot_hit_source_check" CHECK ("bot_hit"."source" in ('server', 'app', 'wordpress', 'upload'));--> statement-breakpoint
ALTER TABLE "log_source" ADD CONSTRAINT "log_source_kind_check" CHECK ("log_source"."kind" in ('server', 'app', 'wordpress'));