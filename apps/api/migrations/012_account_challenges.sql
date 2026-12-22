-- Independent of the clock-deadline migration 011 on the parallel branch.
-- One outstanding challenge per account and purpose. Store only digests,
-- never the bearer token or password. Bind each proof to the email address.
CREATE TABLE account_challenges (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose varchar(20) NOT NULL CHECK (purpose IN ('verify_email','reset_password')),
  email varchar(254) NOT NULL,
  token_hash char(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  PRIMARY KEY (user_id,purpose)
);
CREATE INDEX account_challenges_expiry_idx ON account_challenges(expires_at);
