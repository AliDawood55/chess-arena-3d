-- Shared, advisory presence for horizontally scaled API processes.
-- Never use presence to award a result or change a chess clock.
CREATE TABLE game_presence (
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  color char(1) NOT NULL CHECK(color IN ('w','b')),
  last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(game_id,color)
);
CREATE INDEX game_presence_last_seen_idx ON game_presence(last_seen_at);
