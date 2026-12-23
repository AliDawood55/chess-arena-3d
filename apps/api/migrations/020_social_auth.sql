-- OAuth identities are keyed by provider subject, never by a matching email.
CREATE TABLE social_identities (
 provider text NOT NULL CHECK (provider IN ('google','facebook')),
 subject varchar(255) NOT NULL,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 display_name varchar(100),
 last_login_at timestamptz NOT NULL DEFAULT now(),
 friends_expires_at timestamptz,
 friends_enabled boolean NOT NULL DEFAULT true,
 PRIMARY KEY(provider,subject),
 UNIQUE(user_id,provider)
);
CREATE TABLE social_login_attempts (
 state_hash char(64) PRIMARY KEY,
 browser_hash char(64) NOT NULL,
 provider text NOT NULL CHECK (provider IN ('google','facebook')),
 mode text NOT NULL CHECK (mode IN ('login','link','delete')),
 verifier varchar(128) NOT NULL,
 nonce varchar(128) NOT NULL,
 session_hash char(64),
 link_user_id uuid REFERENCES users(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL,
 CHECK ((mode<>'login')=(link_user_id IS NOT NULL))
);
CREATE INDEX social_attempt_expiry_idx ON social_login_attempts(expires_at);
CREATE TABLE social_friends (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 friend_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL,
 PRIMARY KEY(user_id,friend_id),
 CHECK (user_id<>friend_id)
);
CREATE INDEX social_friend_reverse_idx ON social_friends(friend_id);
CREATE INDEX social_friend_expiry_idx ON social_friends(expires_at);
