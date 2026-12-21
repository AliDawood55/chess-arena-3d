-- Index the *running player's* deadline, including pending manual handoffs.
-- A UTC timestamp (without time zone) plus millisecond interval is immutable;
-- timestamptz + interval itself is not immutable for index expressions.
-- This function is only for candidate selection. The existing locked
-- TypeScript readClock/flagResult remains authoritative for finalization.
CREATE FUNCTION arena_clock_deadline_utc(
  started timestamptz, fen text, pending boolean, white_balance integer, black_balance integer
) RETURNS timestamp without time zone
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT (started AT TIME ZONE 'UTC') +
    (CASE WHEN (split_part(fen,' ',2)='w') <> pending
          THEN white_balance ELSE black_balance END) * interval '1 millisecond'
$$;

CREATE INDEX games_active_clock_due_idx ON games (
  arena_clock_deadline_utc(turn_started_at,current_fen,awaiting_clock_press,white_ms,black_ms),id
) WHERE state='active' AND clock_preset<>'untimed';
