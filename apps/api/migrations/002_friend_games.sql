CREATE TABLE games (
  id uuid PRIMARY KEY,
  white_id uuid NOT NULL REFERENCES users(id),
  black_id uuid REFERENCES users(id),
  state varchar(12) NOT NULL CHECK (state IN ('waiting','active','finished')),
  version integer NOT NULL DEFAULT 0 CHECK(version >= 0),
  initial_fen text NOT NULL,
  current_fen text NOT NULL,
  result varchar(7) CHECK (result IN ('1-0','0-1','1/2-1/2')),
  reason varchar(24),
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  CHECK(black_id IS NULL OR black_id <> white_id),
  CHECK(state <> 'active' OR black_id IS NOT NULL)
);
CREATE INDEX games_white_created_idx ON games(white_id,created_at DESC);
CREATE INDEX games_black_created_idx ON games(black_id,created_at DESC);
CREATE TABLE game_invites (
  token_hash char(64) PRIMARY KEY,
  game_id uuid NOT NULL UNIQUE REFERENCES games(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  redeemed_by uuid REFERENCES users(id),
  redeemed_at timestamptz
);
CREATE TABLE game_moves (
  game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  ply integer NOT NULL CHECK(ply > 0),
  user_id uuid NOT NULL REFERENCES users(id),
  client_move_id uuid NOT NULL,
  from_square char(2) NOT NULL CHECK(from_square ~ '^[a-h][1-8]$'),
  to_square char(2) NOT NULL CHECK(to_square ~ '^[a-h][1-8]$'),
  promotion char(1) CHECK(promotion IN ('q','r','b','n')),
  san text NOT NULL,
  fen_after text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(game_id,ply),
  UNIQUE(game_id,user_id,client_move_id)
);
