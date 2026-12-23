-- What the app stores about a site keeps these rules whatever the code does.

-- Events can be added, never changed. They go with their site or run, or, except those of point zero, after 12 months.
CREATE FUNCTION run_event_reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM site WHERE id = OLD.site_id) THEN RETURN OLD; END IF;
    IF OLD.run_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM run WHERE id = OLD.run_id) THEN RETURN OLD; END IF;
    IF OLD.at < now() - interval '12 months' AND NOT EXISTS (SELECT 1 FROM run WHERE id = OLD.run_id AND kind = 'point_zero') THEN RETURN OLD; END IF;
  END IF;
  RAISE EXCEPTION 'run_event is append-only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER run_event_append_only
  BEFORE UPDATE OR DELETE ON run_event
  FOR EACH ROW EXECUTE FUNCTION run_event_reject_change();
--> statement-breakpoint
CREATE TRIGGER run_event_no_truncate
  BEFORE TRUNCATE ON run_event
  FOR EACH STATEMENT EXECUTE FUNCTION run_event_reject_change();
--> statement-breakpoint

-- At most 5 active firms of a site. The lock on the site makes simultaneous additions wait for each other.
CREATE FUNCTION firm_limit_active() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.until IS NULL THEN
    PERFORM 1 FROM site WHERE id = NEW.site_id FOR NO KEY UPDATE;
    IF (SELECT count(*) FROM firm WHERE site_id = NEW.site_id AND until IS NULL AND id <> NEW.id) >= 5 THEN
      RAISE EXCEPTION 'a site has at most 5 active firms' USING ERRCODE = 'check_violation', CONSTRAINT = 'firm_active_limit';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER firm_limit_active
  BEFORE INSERT OR UPDATE ON firm
  FOR EACH ROW EXECUTE FUNCTION firm_limit_active();
--> statement-breakpoint

-- An approved question set is frozen: the measurements that used it must stay comparable. It goes only with its site.
CREATE FUNCTION question_set_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.approved_at IS NOT NULL AND EXISTS (SELECT 1 FROM site WHERE id = OLD.site_id) THEN
    RAISE EXCEPTION 'an approved question set is frozen';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER question_set_freeze
  BEFORE UPDATE OR DELETE ON question_set
  FOR EACH ROW EXECUTE FUNCTION question_set_freeze();
--> statement-breakpoint
CREATE FUNCTION question_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  frozen boolean;
BEGIN
  -- The lock makes a change wait for an approval under way, and the other way round.
  IF TG_OP <> 'INSERT' THEN
    SELECT approved_at IS NOT NULL INTO frozen FROM question_set WHERE id = OLD.question_set_id FOR SHARE;
    IF frozen THEN RAISE EXCEPTION 'an approved question set is frozen'; END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    SELECT approved_at IS NOT NULL INTO frozen FROM question_set WHERE id = NEW.question_set_id FOR SHARE;
    IF frozen THEN RAISE EXCEPTION 'an approved question set is frozen'; END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER question_freeze
  BEFORE INSERT OR UPDATE OR DELETE ON question
  FOR EACH ROW EXECUTE FUNCTION question_freeze();
