-- Fair-play records are private. Reports and heuristic signals never directly
-- change a rating, game result, reward, or player's access.
ALTER TABLE users ADD COLUMN ranked_restricted_until timestamptz;
CREATE TABLE fair_play_reports (
 id uuid PRIMARY KEY,
 game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
 reporter_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 subject_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 reason varchar(24) NOT NULL CHECK(reason IN ('engine_assistance','rating_manipulation','other_fair_play')),
 status varchar(12) NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','dismissed','reviewed')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reviewed_at timestamptz,
 UNIQUE(game_id,reporter_id),
 CHECK(reporter_id<>subject_id),
 CHECK((status='pending')=(reviewed_at IS NULL))
);
CREATE INDEX fair_play_report_budget ON fair_play_reports(reporter_id,created_at DESC);
CREATE INDEX fair_play_report_queue ON fair_play_reports(created_at,id) WHERE status='pending';
CREATE INDEX fair_play_report_subject ON fair_play_reports(subject_id,created_at DESC);
CREATE TABLE fair_play_signals (
 game_id uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind varchar(24) NOT NULL CHECK(kind IN ('early_loss')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(game_id,user_id,kind)
);
CREATE INDEX fair_play_signal_user ON fair_play_signals(user_id,created_at DESC);
CREATE TABLE fair_play_audit (
 id uuid PRIMARY KEY,
 report_id uuid NOT NULL REFERENCES fair_play_reports(id) ON DELETE CASCADE,
 subject_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 action varchar(16) NOT NULL CHECK(action IN ('dismiss','review','restrict','clear')),
 operator_name varchar(64) NOT NULL,
 justification varchar(500) NOT NULL CHECK(length(justification)>=12),
 restricted_until timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX fair_play_audit_report ON fair_play_audit(report_id,created_at);
CREATE INDEX games_public_active_white ON games(white_id) WHERE state='active' AND competition IN ('casual','ranked');
CREATE INDEX games_public_active_black ON games(black_id) WHERE state='active' AND competition IN ('casual','ranked');
