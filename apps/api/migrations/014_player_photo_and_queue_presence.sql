-- Bounded, server-owned player profile pictures; no URLs or SVG.
ALTER TABLE users ADD COLUMN avatar_jpeg text CHECK (
 avatar_jpeg IS NULL OR (length(avatar_jpeg)<=11000 AND avatar_jpeg ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$')
);
-- A disconnected waiting client should not remain eligible for two minutes.
ALTER TABLE matchmaking_tickets ADD COLUMN last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp();
