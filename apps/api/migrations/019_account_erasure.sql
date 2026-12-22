-- Preserve an opaque participant reference for other players' history.
-- Remove direct account identifiers and disable authentication permanently.
ALTER TABLE users ADD COLUMN deleted_at timestamptz;
ALTER TABLE users ADD CONSTRAINT deleted_account_shape CHECK(
 deleted_at IS NULL OR (
 username ~ '^Deleted_[0-9a-f]{16}$' AND username_normalized=lower(username)
 AND email=(lower(username)||'@deleted.invalid') AND password_hash='!deleted!'
 AND avatar_jpeg IS NULL AND verified_at IS NULL AND ranked_restricted_until IS NULL
 AND selected_board_level=1 AND created_at=deleted_at
 )
);
