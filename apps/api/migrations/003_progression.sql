-- Existing friend games remain permanently casual. Only trusted future server matchmaking may create ranked games.
ALTER TABLE games ADD COLUMN competition varchar(12) NOT NULL DEFAULT 'private'
  CHECK (competition IN ('private','ranked'));
ALTER TABLE games ADD COLUMN rated boolean NOT NULL DEFAULT false;
ALTER TABLE games ADD CONSTRAINT ranked_game_only CHECK (NOT rated OR competition='ranked');
CREATE TABLE ratings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  rating integer NOT NULL DEFAULT 1200 CHECK(rating >= 0),
  games_played integer NOT NULL DEFAULT 0 CHECK(games_played >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ratings_rank_idx ON ratings(rating DESC,games_played DESC,user_id);
CREATE TABLE game_settlements (
  game_id uuid PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
  settled_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE rating_events (
  game_id uuid NOT NULL REFERENCES game_settlements(game_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  previous_rating integer NOT NULL CHECK(previous_rating >= 0),
  new_rating integer NOT NULL CHECK(new_rating >= 0),
  PRIMARY KEY(game_id,user_id)
);
CREATE TABLE reward_events (
  game_id uuid NOT NULL REFERENCES game_settlements(game_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  xp integer NOT NULL CHECK(xp >= 0),
  coins integer NOT NULL CHECK(coins >= 0),
  earned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(game_id,user_id)
);
CREATE INDEX reward_events_user_idx ON reward_events(user_id);
CREATE TABLE user_achievements (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code varchar(40) NOT NULL CHECK(code IN ('first_completed_match','first_checkmate','first_ranked_win')),
  game_id uuid REFERENCES games(id) ON DELETE SET NULL,
  earned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,code)
);
-- Backfill only non-repeatable, non-currency badges for already completed friend games.
INSERT INTO user_achievements(user_id,code,game_id,earned_at)
SELECT DISTINCT ON (p.user_id) p.user_id,'first_completed_match',g.id,COALESCE(g.ended_at,g.created_at)
FROM games g CROSS JOIN LATERAL (VALUES (g.white_id),(g.black_id)) p(user_id)
WHERE g.state='finished' AND g.result IS NOT NULL AND g.reason IN ('checkmate','draw') AND p.user_id IS NOT NULL
ORDER BY p.user_id,COALESCE(g.ended_at,g.created_at),g.id
ON CONFLICT DO NOTHING;
INSERT INTO user_achievements(user_id,code,game_id,earned_at)
SELECT DISTINCT ON (p.user_id) p.user_id,'first_checkmate',g.id,COALESCE(g.ended_at,g.created_at)
FROM games g CROSS JOIN LATERAL (VALUES (CASE WHEN g.result='1-0' THEN g.white_id ELSE g.black_id END)) p(user_id)
WHERE g.state='finished' AND g.reason='checkmate' AND g.result IN ('1-0','0-1') AND p.user_id IS NOT NULL
ORDER BY p.user_id,COALESCE(g.ended_at,g.created_at),g.id
ON CONFLICT DO NOTHING;
