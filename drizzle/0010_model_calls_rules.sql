-- A request to a language model is kept as one to a data provider is (0007): never deleted, what was asked never changes, and
-- once settled only its cost may be corrected. When its site is removed, everything that could name the site goes.
CREATE FUNCTION model_call_reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  expected model_call;
BEGIN
  IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'model_call is never deleted'; END IF;

  IF OLD.site_id IS NOT NULL AND NEW.site_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM site WHERE id = OLD.site_id) THEN RAISE EXCEPTION 'model_call belongs to its site'; END IF;
    NEW.run_step_id := NULL;
    NEW.raw_response_id := NULL;
    NEW.unit := NULL;
    NEW.ask_key := NULL;
    NEW.generation_id := NULL;
    RETURN NEW;
  END IF;

  expected := OLD;
  -- The references that a removal takes away.
  IF NEW.run_step_id IS NULL AND NOT EXISTS (SELECT 1 FROM run_step WHERE id = OLD.run_step_id) THEN expected.run_step_id := NULL; END IF;
  IF NEW.raw_response_id IS NULL AND NOT EXISTS (SELECT 1 FROM raw_response WHERE id = OLD.raw_response_id) THEN expected.raw_response_id := NULL; END IF;
  expected.cost := NEW.cost;
  IF OLD.settled_at IS NULL THEN
    expected.state := NEW.state;
    expected.code := NEW.code;
    expected.status_code := NEW.status_code;
    expected.retry_at := NEW.retry_at;
    expected.model_returned := NEW.model_returned;
    expected.provider := NEW.provider;
    expected.generation_id := NEW.generation_id;
    expected.tokens_in := NEW.tokens_in;
    expected.tokens_out := NEW.tokens_out;
    expected.tokens_reasoning := NEW.tokens_reasoning;
    expected.raw_response_id := NEW.raw_response_id;
    expected.duration_ms := NEW.duration_ms;
    expected.settled_at := NEW.settled_at;
  END IF;
  IF NEW IS DISTINCT FROM expected THEN RAISE EXCEPTION 'model_call keeps what was asked and answered'; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER model_call_keep
  BEFORE UPDATE OR DELETE ON model_call
  FOR EACH ROW EXECUTE FUNCTION model_call_reject_change();
--> statement-breakpoint
CREATE TRIGGER model_call_no_truncate
  BEFORE TRUNCATE ON model_call
  FOR EACH STATEMENT EXECUTE FUNCTION model_call_reject_change();
