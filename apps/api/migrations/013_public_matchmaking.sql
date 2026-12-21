-- Public casual queue. Existing friend and ranked fixtures remain unchanged.
ALTER TABLE games DROP CONSTRAINT games_competition_check;
ALTER TABLE games ADD CONSTRAINT games_competition_check CHECK (competition IN ('private','casual','ranked'));
ALTER TABLE games DROP CONSTRAINT valid_game_clock;
ALTER TABLE games ADD CONSTRAINT valid_game_clock CHECK(
 (clock_preset='untimed' AND white_ms IS NULL AND black_ms IS NULL AND turn_started_at IS NULL)
 OR (clock_preset<>'untimed' AND competition IN ('private','casual') AND NOT rated
     AND white_ms IS NOT NULL AND black_ms IS NOT NULL
     AND ((state='active' AND turn_started_at IS NOT NULL) OR (state<>'active' AND turn_started_at IS NULL)))
);
ALTER TABLE games ADD CONSTRAINT public_casual_game CHECK(
 competition<>'casual' OR (NOT rated AND state<>'waiting' AND black_id IS NOT NULL
   AND clock_mode='automatic' AND clock_preset IN ('3+2','5+3','10+5','15+10'))
);

CREATE TABLE matchmaking_tickets (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 request_id uuid NOT NULL,
 session_hash char(64) NOT NULL CHECK(session_hash ~ '^[a-f0-9]{64}$'),
 clock_preset varchar(8) NOT NULL CHECK(clock_preset IN ('3+2','5+3','10+5','15+10')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL CHECK(expires_at>created_at),
 closed_reason varchar(12) CHECK(closed_reason IN ('cancelled','expired')),
 game_id uuid REFERENCES games(id) ON DELETE CASCADE,
 PRIMARY KEY(user_id,request_id),
 CHECK(game_id IS NULL OR closed_reason IS NULL)
);
CREATE UNIQUE INDEX matchmaking_one_waiting ON matchmaking_tickets(user_id)
 WHERE game_id IS NULL AND closed_reason IS NULL;
CREATE INDEX matchmaking_fifo ON matchmaking_tickets(clock_preset,created_at,user_id)
 WHERE game_id IS NULL AND closed_reason IS NULL;
CREATE INDEX matchmaking_expiry ON matchmaking_tickets(expires_at);
CREATE INDEX matchmaking_game ON matchmaking_tickets(game_id) WHERE game_id IS NOT NULL;
