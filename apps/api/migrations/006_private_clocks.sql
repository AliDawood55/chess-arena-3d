-- Existing games remain untimed. Timed private rooms keep durable clock state.
ALTER TABLE games ADD COLUMN clock_preset varchar(8) NOT NULL DEFAULT 'untimed'
 CHECK(clock_preset IN ('untimed','3+2','5+3','10+5','15+10'));
ALTER TABLE games ADD COLUMN white_ms integer CHECK(white_ms>=0);
ALTER TABLE games ADD COLUMN black_ms integer CHECK(black_ms>=0);
ALTER TABLE games ADD COLUMN turn_started_at timestamptz;
ALTER TABLE games ADD CONSTRAINT valid_game_clock CHECK(
 (clock_preset='untimed' AND white_ms IS NULL AND black_ms IS NULL AND turn_started_at IS NULL)
 OR (clock_preset<>'untimed' AND competition='private' AND NOT rated
     AND white_ms IS NOT NULL AND black_ms IS NOT NULL
     AND ((state='active' AND turn_started_at IS NOT NULL) OR (state<>'active' AND turn_started_at IS NULL)))
);
