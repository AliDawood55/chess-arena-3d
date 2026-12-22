-- Retain the durable queue identity when an access credential rotates.
-- No foreign key: matched/cancelled tombstones must survive session deletion.
ALTER TABLE matchmaking_tickets ADD COLUMN mobile_session_id uuid;
CREATE INDEX matchmaking_mobile_session_idx ON matchmaking_tickets(mobile_session_id) WHERE mobile_session_id IS NOT NULL;
