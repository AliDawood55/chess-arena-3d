-- Experimental registration and immutable group schedule. No client can
-- attach a game result; live round activation is a later, reviewed migration.
CREATE TABLE monthly_competitions (
 month varchar(7) PRIMARY KEY CHECK(month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 rules_version varchar(40) NOT NULL CHECK(rules_version='royal-monthly-v1'),
 state text NOT NULL DEFAULT 'registration' CHECK(state IN ('registration','scheduled','cancelled')),
 registration_opens_at timestamptz NOT NULL,
 registration_closes_at timestamptz NOT NULL,
 checkin_closes_at timestamptz NOT NULL,
 first_round_at timestamptz NOT NULL,
 scheduled_at timestamptz,
 CHECK(registration_opens_at<registration_closes_at AND registration_closes_at<checkin_closes_at AND checkin_closes_at<first_round_at),
 CHECK((state='scheduled')=(scheduled_at IS NOT NULL))
);
CREATE TABLE monthly_competition_entries (
 month varchar(7) NOT NULL REFERENCES monthly_competitions(month) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 checked_in_at timestamptz,
 seed_rating integer CHECK(seed_rating BETWEEN 0 AND 10000),
 draw_number smallint CHECK(draw_number BETWEEN 1 AND 100),
 group_number smallint CHECK(group_number BETWEEN 1 AND 10),
 seat_number smallint CHECK(seat_number BETWEEN 1 AND 10),
 withdrawn_at timestamptz,
 PRIMARY KEY(month,user_id),
 UNIQUE(month,draw_number),UNIQUE(month,group_number,seat_number),
 CHECK((seed_rating IS NULL AND draw_number IS NULL AND group_number IS NULL AND seat_number IS NULL)
 OR (seed_rating IS NOT NULL AND draw_number IS NOT NULL AND group_number IS NOT NULL AND seat_number IS NOT NULL AND checked_in_at IS NOT NULL)),
 CHECK(withdrawn_at IS NULL OR draw_number IS NOT NULL)
);
CREATE INDEX monthly_entries_user_idx ON monthly_competition_entries(user_id);
CREATE TABLE monthly_competition_fixtures (
 month varchar(7) NOT NULL REFERENCES monthly_competitions(month) ON DELETE CASCADE,
 fixture_id varchar(24) NOT NULL,
 group_number smallint NOT NULL CHECK(group_number BETWEEN 1 AND 10),
 round_number smallint NOT NULL CHECK(round_number BETWEEN 1 AND 9),
 board_number smallint NOT NULL CHECK(board_number BETWEEN 1 AND 5),
 white_id uuid NOT NULL,
 black_id uuid NOT NULL,
 scheduled_at timestamptz NOT NULL,
 time_control varchar(8) NOT NULL CHECK(time_control='15+10'),
 PRIMARY KEY(month,fixture_id),UNIQUE(month,group_number,round_number,board_number),
 FOREIGN KEY(month,white_id) REFERENCES monthly_competition_entries(month,user_id),
 FOREIGN KEY(month,black_id) REFERENCES monthly_competition_entries(month,user_id),
 CHECK(white_id<>black_id)
);
CREATE INDEX monthly_fixtures_white_idx ON monthly_competition_fixtures(month,white_id,round_number);
CREATE INDEX monthly_fixtures_black_idx ON monthly_competition_fixtures(month,black_id,round_number);
