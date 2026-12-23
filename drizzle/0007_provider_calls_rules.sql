-- What was asked of a paid provider, what it answered and what it cost keep these rules whatever the code does.

-- A raw answer is never changed. It goes with its site, after 24 months unless point zero stands on it, and after 30 days
-- when it belongs to no site.
CREATE FUNCTION raw_response_reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.site_id IS NULL THEN
      IF OLD.created_at < now() - interval '30 days' THEN RETURN OLD; END IF;
    ELSIF NOT EXISTS (SELECT 1 FROM site WHERE id = OLD.site_id) THEN
      RETURN OLD;
    ELSIF OLD.created_at < now() - interval '24 months' AND NOT EXISTS (
      -- Not only what it asked itself: it may use an answer another run got up to 7 days earlier.
      SELECT 1 FROM run r WHERE r.site_id = OLD.site_id AND r.kind = 'point_zero'
        AND OLD.created_at BETWEEN r.created_at - interval '8 days' AND coalesce(r.finished_at, 'infinity')
    ) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'raw_response is append-only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER raw_response_append_only
  BEFORE UPDATE OR DELETE ON raw_response
  FOR EACH ROW EXECUTE FUNCTION raw_response_reject_change();
--> statement-breakpoint
CREATE TRIGGER raw_response_no_truncate
  BEFORE TRUNCATE ON raw_response
  FOR EACH STATEMENT EXECUTE FUNCTION raw_response_reject_change();
--> statement-breakpoint

-- A call is never deleted and what was asked never changes. Once settled, only its cost may be corrected. When its site is
-- removed, everything that could name the site goes and the amount stays.
CREATE FUNCTION provider_call_reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  expected provider_call;
BEGIN
  IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'provider_call is never deleted'; END IF;

  IF OLD.site_id IS NOT NULL AND NEW.site_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM site WHERE id = OLD.site_id) THEN RAISE EXCEPTION 'provider_call belongs to its site'; END IF;
    -- Its steps and raw answers go in the same statement. Left to their own cascades, whose order nobody chooses, one would be
    -- checked while the other already points at nothing.
    NEW.run_step_id := NULL;
    NEW.raw_response_id := NULL;
    NEW.unit := NULL;
    NEW.ask_key := NULL;
    NEW.shared := false;
    NEW.parameters := NULL;
    NEW.asked_location := NULL;
    NEW.asked_language := NULL;
    NEW.asked_device := NULL;
    NEW.returned_location := NULL;
    NEW.returned_language := NULL;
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
    expected.task_id := coalesce(OLD.task_id, NEW.task_id);
    expected.raw_response_id := NEW.raw_response_id;
    expected.returned_location := NEW.returned_location;
    expected.returned_language := NEW.returned_language;
    expected.duration_ms := NEW.duration_ms;
    expected.checked_at := NEW.checked_at;
    expected.read_at := NEW.read_at;
    expected.settled_at := NEW.settled_at;
  END IF;
  IF NEW IS DISTINCT FROM expected THEN RAISE EXCEPTION 'provider_call keeps what was asked and answered'; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER provider_call_keep
  BEFORE UPDATE OR DELETE ON provider_call
  FOR EACH ROW EXECUTE FUNCTION provider_call_reject_change();
--> statement-breakpoint
CREATE TRIGGER provider_call_no_truncate
  BEFORE TRUNCATE ON provider_call
  FOR EACH STATEMENT EXECUTE FUNCTION provider_call_reject_change();
