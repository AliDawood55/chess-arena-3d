-- Bounded historical evidence reads; no player penalties or new private data.
CREATE INDEX fair_play_history_white ON games(competition,white_id,ended_at DESC,id DESC)
 WHERE state='finished' AND result IS NOT NULL AND ended_at IS NOT NULL AND competition IN ('ranked','tournament');
CREATE INDEX fair_play_history_black ON games(competition,black_id,ended_at DESC,id DESC)
 WHERE state='finished' AND result IS NOT NULL AND ended_at IS NOT NULL AND competition IN ('ranked','tournament');
