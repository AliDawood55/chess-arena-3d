-- Separate native credential families. No mobile token is a web session.
-- Raw credentials are never stored. Family deletion also deletes replay history.
CREATE TABLE mobile_sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access_hash char(64) NOT NULL UNIQUE CHECK (access_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL,
  access_expires_at timestamptz NOT NULL,
  idle_expires_at timestamptz NOT NULL,
  absolute_expires_at timestamptz NOT NULL,
  rotations integer NOT NULL DEFAULT 0 CHECK (rotations BETWEEN 0 AND 2048),
  CHECK (created_at < absolute_expires_at AND access_expires_at <= idle_expires_at AND idle_expires_at <= absolute_expires_at)
);
CREATE INDEX mobile_sessions_user_idx ON mobile_sessions(user_id);
CREATE INDEX mobile_sessions_idle_idx ON mobile_sessions(idle_expires_at);
CREATE INDEX mobile_sessions_absolute_idx ON mobile_sessions(absolute_expires_at);
CREATE TABLE mobile_refresh_tokens (
  token_hash char(64) PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  session_id uuid NOT NULL REFERENCES mobile_sessions(id) ON DELETE CASCADE,
  issued_at timestamptz NOT NULL,
  consumed_at timestamptz CHECK (consumed_at IS NULL OR consumed_at >= issued_at)
);
CREATE INDEX mobile_refresh_family_idx ON mobile_refresh_tokens(session_id);
CREATE UNIQUE INDEX mobile_refresh_current_idx ON mobile_refresh_tokens(session_id) WHERE consumed_at IS NULL;
