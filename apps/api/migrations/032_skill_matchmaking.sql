-- A matchmaking-only estimate; never changes official ranked Elo or rewards.
-- Ranked players use their recorded Elo. For unranked casual players use
-- up to 30 recent public casual outcomes, shrunk toward a neutral prior.
CREATE INDEX games_casual_skill_white ON games(white_id,ended_at DESC,id DESC)
 WHERE competition='casual' AND state='finished' AND result IS NOT NULL AND ended_at IS NOT NULL;
CREATE INDEX games_casual_skill_black ON games(black_id,ended_at DESC,id DESC)
 WHERE competition='casual' AND state='finished' AND result IS NOT NULL AND ended_at IS NOT NULL;
CREATE FUNCTION arena_match_skill(player uuid, ranked boolean) RETURNS integer
 LANGUAGE sql STABLE STRICT AS $$
 WITH official AS (SELECT rating,games_played FROM ratings WHERE user_id=player),
 recent AS (
  SELECT result,white_id FROM games
  WHERE competition='casual' AND state='finished' AND result IS NOT NULL
    AND ended_at IS NOT NULL AND (white_id=player OR black_id=player)
    AND reason IN ('checkmate','draw','resign','timeout')
  ORDER BY ended_at DESC,id DESC LIMIT 30
 ), estimate AS (
  SELECT 1200+round(800*COALESCE(sum(CASE WHEN result='1/2-1/2' THEN 0.0
    WHEN (result='1-0' AND white_id=player) OR (result='0-1' AND white_id<>player) THEN 0.5 ELSE -0.5 END),0)/(count(*)+8))::int AS skill FROM recent
 )
 SELECT COALESCE((SELECT rating FROM official WHERE ranked OR games_played>0),
   CASE WHEN ranked THEN 1200 ELSE (SELECT skill FROM estimate) END);
 $$;
