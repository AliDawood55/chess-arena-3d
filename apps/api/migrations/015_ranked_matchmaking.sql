-- Existing casual tickets and untimed ranked test/history rows remain valid.
ALTER TABLE matchmaking_tickets ADD COLUMN competition varchar(12) NOT NULL DEFAULT 'casual' CHECK(competition IN ('casual','ranked'));
DROP INDEX matchmaking_fifo;
CREATE INDEX matchmaking_fifo ON matchmaking_tickets(competition,clock_preset,created_at,user_id) WHERE game_id IS NULL AND closed_reason IS NULL;

ALTER TABLE games ADD COLUMN ranked_white_start integer CHECK(ranked_white_start>=0);
ALTER TABLE games ADD COLUMN ranked_black_start integer CHECK(ranked_black_start>=0);
ALTER TABLE games DROP CONSTRAINT valid_game_clock;
ALTER TABLE games ADD CONSTRAINT valid_game_clock CHECK(
 (clock_preset='untimed' AND white_ms IS NULL AND black_ms IS NULL AND turn_started_at IS NULL)
 OR (clock_preset<>'untimed' AND ((competition IN ('private','casual') AND NOT rated) OR (competition='ranked' AND rated))
     AND white_ms IS NOT NULL AND black_ms IS NOT NULL
     AND ((state='active' AND turn_started_at IS NOT NULL) OR (state<>'active' AND turn_started_at IS NULL)))
);
ALTER TABLE games ADD CONSTRAINT ranked_public_clock CHECK(
 (ranked_white_start IS NULL AND ranked_black_start IS NULL AND (competition<>'ranked' OR clock_preset='untimed'))
 OR (competition='ranked' AND rated AND state<>'waiting' AND black_id IS NOT NULL
     AND clock_mode='automatic' AND clock_preset IN ('3+2','5+3','10+5','15+10')
     AND ranked_white_start IS NOT NULL AND ranked_black_start IS NOT NULL)
);
CREATE INDEX games_ranked_recent_pair ON games(white_id,black_id,ended_at DESC) WHERE competition='ranked' AND state='finished';
