-- Persist knockout and qualification playoff games in the durable fixture queue.
ALTER TABLE monthly_competition_fixtures ALTER COLUMN group_number DROP NOT NULL;
ALTER TABLE monthly_competition_fixtures DROP CONSTRAINT monthly_competition_fixtures_round_number_check;
ALTER TABLE monthly_competition_fixtures DROP CONSTRAINT monthly_competition_fixtures_board_number_check;
ALTER TABLE monthly_competition_fixtures DROP CONSTRAINT monthly_competition_fixtures_time_control_check;
ALTER TABLE monthly_competition_fixtures ADD COLUMN series_index smallint, ADD COLUMN tie_key varchar(20), ADD COLUMN tie_index smallint, ADD COLUMN tie_wave smallint;
ALTER TABLE monthly_competition_fixtures ADD CONSTRAINT monthly_fixture_shape CHECK(
 (round_number BETWEEN 1 AND 9 AND group_number IS NOT NULL AND board_number BETWEEN 1 AND 5 AND series_index IS NULL AND tie_key IS NULL AND tie_index IS NULL AND tie_wave IS NULL AND time_control='15+10')
 OR (round_number BETWEEN 10 AND 13 AND group_number IS NULL AND board_number BETWEEN 1 AND (1 << (13-round_number))
 AND series_index IS NOT NULL AND series_index BETWEEN 0 AND 999 AND tie_key IS NULL AND tie_index IS NULL AND tie_wave IS NULL
 AND time_control=CASE WHEN series_index<2 THEN '15+10' WHEN series_index<4 THEN '5+3' ELSE '3+2' END)
 OR (round_number=9 AND group_number IS NULL AND board_number BETWEEN 1 AND 5 AND series_index IS NULL AND tie_key IS NOT NULL
 AND tie_key ~ '^(group-([1-9]|10)-(first|second)|best-runners-up)$' AND tie_index IS NOT NULL AND tie_index BETWEEN 0 AND 899 AND tie_wave IS NOT NULL AND tie_wave BETWEEN 1 AND 180 AND time_control IN ('5+3','3+2'))
);
CREATE UNIQUE INDEX monthly_tie_game_slot ON monthly_competition_fixtures(month,tie_key,tie_index) WHERE tie_key IS NOT NULL;
CREATE UNIQUE INDEX monthly_knockout_game_slot ON monthly_competition_fixtures(month,round_number,board_number,series_index) WHERE series_index IS NOT NULL;
CREATE TABLE monthly_competition_publications (
 month varchar(7) PRIMARY KEY REFERENCES monthly_competitions(month) ON DELETE CASCADE,
 champion_id uuid NOT NULL,
 published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 operator_name varchar(64) NOT NULL,
 justification varchar(500) NOT NULL CHECK(length(justification)>=12),
 FOREIGN KEY(month,champion_id) REFERENCES monthly_competition_entries(month,user_id)
);
CREATE TABLE monthly_competition_placements (
 month varchar(7) NOT NULL REFERENCES monthly_competition_publications(month) ON DELETE CASCADE,
 user_id uuid NOT NULL,
 place smallint NOT NULL CHECK(place IN (1,2,3,5,9,17)),
 PRIMARY KEY(month,user_id),
 FOREIGN KEY(month,user_id) REFERENCES monthly_competition_entries(month,user_id)
);
CREATE UNIQUE INDEX monthly_single_champion ON monthly_competition_placements(month) WHERE place=1;
CREATE TABLE monthly_competition_appeals (
 month varchar(7) NOT NULL,
 fixture_id varchar(24) NOT NULL,
 appellant_id uuid NOT NULL,
 reason varchar(500) NOT NULL CHECK(length(reason)>=12),
 original_result varchar(7) NOT NULL CHECK(original_result IN ('1-0','0-1','1/2-1/2','0-0')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 decision text NOT NULL DEFAULT 'pending' CHECK(decision IN ('pending','denied','upheld')),
 decided_at timestamptz,
 reviewer varchar(64),
 justification varchar(500),
 corrected_result varchar(7) CHECK(corrected_result IN ('1-0','0-1','1/2-1/2','0-0')),
 PRIMARY KEY(month,fixture_id,appellant_id),
 FOREIGN KEY(month,fixture_id) REFERENCES monthly_competition_fixtures(month,fixture_id) ON DELETE CASCADE,
 FOREIGN KEY(month,appellant_id) REFERENCES monthly_competition_entries(month,user_id),
 CHECK((decision='pending' AND decided_at IS NULL AND reviewer IS NULL AND justification IS NULL AND corrected_result IS NULL)
 OR (decision<>'pending' AND decided_at IS NOT NULL AND reviewer IS NOT NULL AND justification IS NOT NULL
 AND length(justification)>=12 AND ((decision='upheld')=(corrected_result IS NOT NULL))))
);
CREATE INDEX monthly_pending_appeal ON monthly_competition_appeals(month,fixture_id) WHERE decision='pending';
-- Independent evidence queue. Engine analysis is a signal, never a verdict.
CREATE TABLE monthly_competition_analysis (
 game_id uuid PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','running','complete','failed')),
 attempts smallint NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 lease_token uuid,
 lease_until timestamptz,
 completed_at timestamptz,
 evidence jsonb CHECK(evidence IS NULL OR octet_length(evidence::text)<=32768),
 CHECK((state='running')=(lease_token IS NOT NULL AND lease_until IS NOT NULL)),
 CHECK((state='complete')=(completed_at IS NOT NULL AND evidence IS NOT NULL))
);
CREATE INDEX monthly_analysis_queue ON monthly_competition_analysis(state,created_at,game_id) WHERE state IN ('pending','running');

-- Audited recovery actions never erase game history or silently invent winners.
CREATE TABLE monthly_competition_operations (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 month varchar(7) NOT NULL REFERENCES monthly_competitions(month) ON DELETE CASCADE,
 action text NOT NULL CHECK(action IN ('reschedule','cancel')),
 fixture_id varchar(24),
 old_scheduled_at timestamptz,
 new_scheduled_at timestamptz,
 operator_name varchar(64) NOT NULL,
 justification varchar(500) NOT NULL CHECK(length(justification)>=12),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(month,fixture_id) REFERENCES monthly_competition_fixtures(month,fixture_id),
 CHECK((action='reschedule' AND fixture_id IS NOT NULL AND old_scheduled_at IS NOT NULL AND new_scheduled_at IS NOT NULL)
 OR (action='cancel' AND fixture_id IS NULL AND old_scheduled_at IS NULL AND new_scheduled_at IS NULL))
);
