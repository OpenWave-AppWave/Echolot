CREATE TABLE "answer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"origin" text NOT NULL,
	"repetition" integer NOT NULL,
	"attempt" integer NOT NULL,
	"state" text NOT NULL,
	"reason" text,
	"basis" text,
	"text" text,
	"model" text,
	"location_code" integer,
	"country" text,
	"city" text,
	"language" text NOT NULL,
	"queries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"businesses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"call_id" uuid,
	"answered_at" timestamp with time zone NOT NULL,
	CONSTRAINT "answer_once" UNIQUE("run_id","platform","question_id","repetition","attempt"),
	CONSTRAINT "answer_platform_check" CHECK ("answer"."platform" in ('chatgpt', 'gemini', 'claude', 'perplexity', 'google_overview', 'google_ai_mode', 'chatgpt_memory', 'gemini_memory', 'claude_memory') and "answer"."origin" in ('app', 'model', 'search')),
	CONSTRAINT "answer_count_check" CHECK ("answer"."repetition" between 1 and 3 and "answer"."attempt" between 1 and 2),
	CONSTRAINT "answer_state_check" CHECK ("answer"."state" in ('valid', 'none', 'error') and ("answer"."state" = 'error') = ("answer"."reason" is not null) and ("answer"."state" = 'valid') = ("answer"."basis" is not null) and ("answer"."state" <> 'valid' or length(trim("answer"."text")) > 0)),
	CONSTRAINT "answer_basis_check" CHECK ("answer"."basis" in ('searched', 'unnamed', 'memory'))
);
--> statement-breakpoint
CREATE TABLE "answer_source" (
	"answer_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"url" text NOT NULL,
	"host" text NOT NULL,
	"title" text,
	"cited" boolean NOT NULL,
	CONSTRAINT "answer_source_answer_id_position_pk" PRIMARY KEY("answer_id","position"),
	CONSTRAINT "answer_source_url_check" CHECK ("answer_source"."url" ~ '^https?://')
);
--> statement-breakpoint
CREATE TABLE "run_platform" (
	"run_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"state" text NOT NULL,
	"reason" text,
	"model" text,
	"location_code" integer,
	"country" text,
	"city" text,
	"language" text NOT NULL,
	CONSTRAINT "run_platform_run_id_platform_pk" PRIMARY KEY("run_id","platform"),
	CONSTRAINT "run_platform_check" CHECK ("run_platform"."platform" in ('chatgpt', 'gemini', 'claude', 'perplexity', 'google_overview', 'google_ai_mode', 'chatgpt_memory', 'gemini_memory', 'claude_memory') and "run_platform"."state" in ('ready', 'not_asked') and ("run_platform"."state" = 'not_asked') = ("run_platform"."reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "answer" ADD CONSTRAINT "answer_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer" ADD CONSTRAINT "answer_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer" ADD CONSTRAINT "answer_question_id_question_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."question"("id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "answer" ADD CONSTRAINT "answer_call_id_provider_call_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."provider_call"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_source" ADD CONSTRAINT "answer_source_answer_id_answer_id_fk" FOREIGN KEY ("answer_id") REFERENCES "public"."answer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_platform" ADD CONSTRAINT "run_platform_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "answer_site_idx" ON "answer" USING btree ("site_id","answered_at");--> statement-breakpoint
CREATE INDEX "answer_question_idx" ON "answer" USING btree ("question_id");--> statement-breakpoint
CREATE INDEX "answer_source_host_idx" ON "answer_source" USING btree ("host");--> statement-breakpoint
-- An answer is evidence: it stays word for word, and goes only with its site. The same for its sources and for how a run asked.
CREATE FUNCTION answer_reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  expected answer;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN RAISE EXCEPTION 'an answer keeps what it says'; END IF;
  IF NOT EXISTS (SELECT 1 FROM site WHERE id = OLD.site_id) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'an answer keeps what it says'; END IF;
  expected := OLD;
  -- The reference that a removal takes away.
  IF NEW.call_id IS NULL AND NOT EXISTS (SELECT 1 FROM provider_call WHERE id = OLD.call_id) THEN expected.call_id := NULL; END IF;
  IF NEW IS DISTINCT FROM expected THEN RAISE EXCEPTION 'an answer keeps what it says'; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER answer_keep
  BEFORE UPDATE OR DELETE ON answer
  FOR EACH ROW EXECUTE FUNCTION answer_reject_change();
--> statement-breakpoint
CREATE TRIGGER answer_no_truncate
  BEFORE TRUNCATE ON answer
  FOR EACH STATEMENT EXECUTE FUNCTION answer_reject_change();
--> statement-breakpoint
CREATE FUNCTION answer_part_reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Its answer or run is gone already.
    IF TG_TABLE_NAME = 'answer_source' THEN
      IF NOT EXISTS (SELECT 1 FROM answer WHERE id = (to_jsonb(OLD)->>'answer_id')::uuid) THEN RETURN OLD; END IF;
    ELSIF NOT EXISTS (SELECT 1 FROM run WHERE id = (to_jsonb(OLD)->>'run_id')::uuid) THEN RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'an answer keeps what it says';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER answer_source_keep
  BEFORE UPDATE OR DELETE ON answer_source
  FOR EACH ROW EXECUTE FUNCTION answer_part_reject_change();
--> statement-breakpoint
CREATE TRIGGER run_platform_keep
  BEFORE UPDATE OR DELETE ON run_platform
  FOR EACH ROW EXECUTE FUNCTION answer_part_reject_change();
