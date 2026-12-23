-- Allow an explicit, session-bound photo import without re-enabling friend discovery.
ALTER TABLE social_login_attempts DROP CONSTRAINT social_login_attempts_mode_check;
ALTER TABLE social_login_attempts ADD CONSTRAINT social_login_attempts_mode_check CHECK (mode IN ('login','link','delete','photo'));
