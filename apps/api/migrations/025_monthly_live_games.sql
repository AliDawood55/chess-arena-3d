-- Durable fixture queue, real game links and provisional result review.
ALTER TABLE games DROP CONSTRAINT games_competition_check;
ALTER TABLE games ADD CONSTRAINT games_competition_check CHECK(competition IN ('private','casual','ranked','tournament'));
ALTER TABLE games DROP CONSTRAINT valid_game_clock;
ALTER TABLE games ADD CONSTRAINT valid_game_clock CHECK(
 (clock_preset='untimed' AND white_ms IS NULL AND black_ms IS NULL AND turn_started_at IS NULL)
 OR (clock_preset<>'untimed' AND ((competition IN ('private','casual','tournament') AND NOT rated) OR (competition='ranked' AND rated))
 AND white_ms IS NOT NULL AND black_ms IS NOT NULL
 AND ((state='active' AND turn_started_at IS NOT NULL) OR (state<>'active' AND turn_started_at IS NULL)))
);
ALTER TABLE games ADD CONSTRAINT tournament_game CHECK(competition<>'tournament' OR
 (NOT rated AND black_id IS NOT NULL AND state<>'waiting' AND clock_mode='automatic' AND clock_preset IN ('15+10','5+3','3+2')));
ALTER TABLE monthly_competition_fixtures
 ADD COLUMN white_ready_at timestamptz,
 ADD COLUMN black_ready_at timestamptz,
 ADD COLUMN game_id uuid UNIQUE REFERENCES games(id),
 ADD COLUMN reviewed_result varchar(7) CHECK(reviewed_result IN ('1-0','0-1','1/2-1/2','0-0')),
 ADD COLUMN reviewed_kind varchar(7) CHECK(reviewed_kind IN ('played','forfeit')),
 ADD COLUMN reviewed_at timestamptz,
 ADD COLUMN reviewer varchar(64),
 ADD COLUMN review_reason varchar(500),
 ADD CONSTRAINT monthly_review_complete CHECK(
 (reviewed_result IS NULL AND reviewed_kind IS NULL AND reviewed_at IS NULL AND reviewer IS NULL AND review_reason IS NULL)
 OR (reviewed_result IS NOT NULL AND reviewed_kind IS NOT NULL AND reviewed_at IS NOT NULL AND reviewer IS NOT NULL AND review_reason IS NOT NULL
 AND ((reviewed_kind='played' AND game_id IS NOT NULL AND reviewed_result<>'0-0') OR (reviewed_kind='forfeit' AND reviewed_result<>'1/2-1/2')))),
 ADD CONSTRAINT monthly_game_ready CHECK(game_id IS NULL OR (white_ready_at IS NOT NULL AND black_ready_at IS NOT NULL));
CREATE INDEX monthly_due_fixtures ON monthly_competition_fixtures(scheduled_at,month,fixture_id)
 WHERE game_id IS NULL AND reviewed_at IS NULL AND white_ready_at IS NOT NULL AND black_ready_at IS NOT NULL;
CREATE INDEX monthly_unreviewed_round ON monthly_competition_fixtures(month,round_number) WHERE reviewed_at IS NULL;
CREATE INDEX games_tournament_white ON games(white_id) WHERE competition='tournament' AND state='active';
CREATE INDEX games_tournament_black ON games(black_id) WHERE competition='tournament' AND state='active';
