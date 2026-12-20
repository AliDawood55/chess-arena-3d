-- Only the bucket digest, count and expiry are retained.
CREATE TABLE request_budgets (
  bucket char(64) PRIMARY KEY,
  hits integer NOT NULL CHECK (hits > 0),
  expires_at timestamptz NOT NULL
);
CREATE INDEX request_budget_expiry ON request_budgets(expires_at);
CREATE INDEX games_open_white ON games(white_id,created_at) WHERE state IN ('active','waiting');
CREATE INDEX games_open_black ON games(black_id) WHERE state='active';
