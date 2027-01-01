-- Non-cash shop credits granted by a trusted database operator.
-- Separate from earned XP and ranked rewards; no client grant endpoint.
CREATE TABLE shop_gem_grants (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 grant_key varchar(80) NOT NULL CHECK(grant_key ~ '^[a-z0-9-]{1,80}$'),
 amount integer NOT NULL CHECK(amount BETWEEN 1 AND 1000000),
 reason varchar(160) NOT NULL CHECK(length(reason)>0),
 granted_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,grant_key)
);
