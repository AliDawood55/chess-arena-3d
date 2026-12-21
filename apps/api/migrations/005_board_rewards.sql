-- Cosmetic progression is separate from ranked Elo/currency settlement.
-- Only new eligible, server-completed private games earn cosmetic XP.
ALTER TABLE users ADD COLUMN selected_board_level smallint NOT NULL DEFAULT 1 CHECK(selected_board_level BETWEEN 1 AND 10);
CREATE TABLE cosmetic_xp_events (
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opponent_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  earned_day date NOT NULL DEFAULT ((now() AT TIME ZONE 'UTC')::date),
  xp integer NOT NULL CHECK(xp=20),
  PRIMARY KEY(game_id,user_id),
  UNIQUE(user_id,opponent_id,earned_day),
  CHECK(user_id<>opponent_id)
);
CREATE INDEX cosmetic_xp_user_day ON cosmetic_xp_events(user_id,earned_day);
