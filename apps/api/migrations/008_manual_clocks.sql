-- Old rooms and clocks retain their automatic/untimed behavior.
ALTER TABLE games DROP CONSTRAINT games_clock_preset_check;
ALTER TABLE games ADD CONSTRAINT games_clock_preset_check
 CHECK(clock_preset IN ('untimed','3+2','5+0','5+3','10+0','10+5','15+0','15+10'));
ALTER TABLE games ADD COLUMN clock_mode varchar(12) NOT NULL DEFAULT 'automatic'
 CHECK(clock_mode IN ('automatic','manual'));
ALTER TABLE games ADD COLUMN awaiting_clock_press boolean NOT NULL DEFAULT false;
ALTER TABLE games ADD CONSTRAINT valid_manual_clock CHECK(
 (clock_mode='automatic' OR clock_preset<>'untimed')
 AND (NOT awaiting_clock_press OR (clock_mode='manual' AND state='active'))
);
