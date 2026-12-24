-- A fact is what answers and texts were compared with, so it is closed and never deleted or rewritten: another value is another
-- fact. It goes only with its site.
CREATE FUNCTION fact_reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  expected fact;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN RAISE EXCEPTION 'a fact is closed, never deleted'; END IF;
  IF NOT EXISTS (SELECT 1 FROM site WHERE id = OLD.site_id) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a fact is closed, never deleted'; END IF;

  expected := OLD;
  -- The references that a removal takes away.
  IF NEW.page_reading_id IS NULL AND NOT EXISTS (SELECT 1 FROM page_reading WHERE id = OLD.page_reading_id) THEN expected.page_reading_id := NULL; END IF;
  IF NEW.model_call_id IS NULL AND NOT EXISTS (SELECT 1 FROM model_call WHERE id = OLD.model_call_id) THEN expected.model_call_id := NULL; END IF;
  expected.confirmed_at := NEW.confirmed_at;
  expected.confirmed_by := NEW.confirmed_by;
  IF OLD.until IS NULL THEN expected.until := NEW.until; END IF;
  IF NEW IS DISTINCT FROM expected THEN RAISE EXCEPTION 'a fact keeps what it says'; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER fact_keep
  BEFORE UPDATE OR DELETE ON fact
  FOR EACH ROW EXECUTE FUNCTION fact_reject_change();
--> statement-breakpoint
CREATE TRIGGER fact_no_truncate
  BEFORE TRUNCATE ON fact
  FOR EACH STATEMENT EXECUTE FUNCTION fact_reject_change();
