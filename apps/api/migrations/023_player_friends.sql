ALTER TABLE users ADD COLUMN display_name varchar(100);
ALTER TABLE users ADD COLUMN avatar_customized boolean NOT NULL DEFAULT false;
UPDATE users SET avatar_customized=true WHERE avatar_jpeg IS NOT NULL;
UPDATE users u SET display_name=i.display_name FROM social_identities i
 WHERE i.user_id=u.id AND i.provider='facebook' AND i.display_name IS NOT NULL
 AND u.deleted_at IS NULL AND u.username ~ '^[A-Za-z0-9]{1,10}_[a-f0-9]{12}$';

CREATE TABLE arena_friendships (
 low_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 high_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 requester_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 state text NOT NULL CHECK(state IN ('pending','accepted')),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(low_id,high_id),
 CHECK(low_id<high_id),CHECK(requester_id IN (low_id,high_id))
);
CREATE INDEX arena_friendships_high_idx ON arena_friendships(high_id);
-- Transactional outbox: friendship changes and notification jobs commit together.
CREATE TABLE friend_jobs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('requested','accepted')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE friend_notifications (
 id bigint PRIMARY KEY,
 recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('requested','accepted')),
 created_at timestamptz NOT NULL
);
CREATE INDEX friend_notifications_recipient_idx ON friend_notifications(recipient_id,id);
