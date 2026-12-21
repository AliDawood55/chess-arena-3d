-- Old rooms and clocks retain their automatic/untimed behavior.
ALTER TABLE games DROP CONSTRAINT games_clock_preset_check;
ALTER TABLE games ADD CONSTRAINT games_clock_preset_check
 CHECK(clock_preset IN ('untimed','3+0','3+2','5+0','5+3','10+0','10+5','15+0','15+10'));
