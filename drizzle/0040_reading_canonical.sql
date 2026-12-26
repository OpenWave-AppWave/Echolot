ALTER TABLE "answer_reading" ADD COLUMN "canonical" text;--> statement-breakpoint
-- The dated name of readings made before it was kept: what the provider answered with, then what it answered with in the same run, then the saved model of that name, if it was saved before the reading. The rest stay without one, and point zero waits for a person.
UPDATE "answer_reading" r SET "canonical" = coalesce(
	(SELECT c."model_returned" FROM "model_call" c WHERE c."id" = r."model_call_id" AND c."model_returned" <> r."model"),
	(SELECT min(c."model_returned") FROM "answer_reading" o JOIN "model_call" c ON c."id" = o."model_call_id" WHERE o."run_id" = r."run_id" AND o."model" = r."model" AND c."model_returned" <> r."model"),
	(SELECT s."value"::jsonb->'reading'->>'canonical' FROM "app_setting" s WHERE s."name" = 'openrouter' AND s."value"::jsonb->'reading'->>'id' = r."model" AND s."updated_at" <= r."read_at")
) WHERE r."canonical" IS NULL;
