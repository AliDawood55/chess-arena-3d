-- Preserve historical request IDs after credential revocation. A ticket
-- belongs either to a web session digest or to a stable native family ID.
-- No FK to mobile_sessions: deleting a family must not erase tombstones
-- or matched-ticket history. Live-session queries always check user_id.
ALTER TABLE matchmaking_tickets ALTER COLUMN session_hash DROP NOT NULL;
ALTER TABLE matchmaking_tickets ADD COLUMN native_session_id uuid;
ALTER TABLE matchmaking_tickets ADD CONSTRAINT matchmaking_ticket_auth_kind
 CHECK ((session_hash IS NOT NULL) <> (native_session_id IS NOT NULL));
