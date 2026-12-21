-- A wake-up hint, not a durable event log or source of chess state.
-- PostgreSQL delivers NOTIFY only after the surrounding transaction commits.
CREATE FUNCTION arena_notify_game_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('arena_game_version_v1', NEW.id::text || ':' || NEW.version::text);
  RETURN NEW;
END;
$$;

CREATE TRIGGER arena_game_version_changed
AFTER UPDATE OF version ON games
FOR EACH ROW WHEN (OLD.version IS DISTINCT FROM NEW.version)
EXECUTE FUNCTION arena_notify_game_version();
