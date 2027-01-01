-- Freeze one shared shop skin when both seats become active.
-- Rank equipped, owned catalog packs by server catalog price, then White on a tie.
-- Existing active and historical matches remain unchanged.
ALTER TABLE games ADD COLUMN arena_skin_pack_id varchar(40);
ALTER TABLE games ADD COLUMN arena_skin_owner char(1);
ALTER TABLE games ADD CONSTRAINT arena_skin_pair CHECK (
 (arena_skin_pack_id IS NULL AND arena_skin_owner IS NULL) OR
 (arena_skin_pack_id IS NOT NULL AND arena_skin_pack_id ~ '^[a-z0-9-]{1,40}$'
  AND arena_skin_owner IS NOT NULL AND arena_skin_owner IN ('w','b') AND black_id IS NOT NULL)
);
CREATE FUNCTION arena_skin_priority(pack varchar) RETURNS integer
LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT price FROM (VALUES
    ('frostborn',60),
    ('inferno',80),
    ('dune-empire',60),
    ('tempest',100),
    ('tidal',120),
    ('dragon-forged',220),
    ('phoenix',240),
    ('serpent',140),
    ('golem',140),
    ('enchanted',160),
    ('moonstone',180),
    ('solar',260),
    ('nebula',280),
    ('eclipse',300),
    ('aurora',220),
    ('pharaoh',180),
    ('samurai',200),
    ('viking',160),
    ('clockwork',200),
    ('diamond',360)
 ) AS catalog(id,price) WHERE id=pack;
$$;
CREATE FUNCTION arena_choose_match_skin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF OLD.state<>'waiting' OR NEW.state<>'active' THEN RETURN NEW; END IF;
 END IF;
 NEW.arena_skin_pack_id:=NULL;
 NEW.arena_skin_owner:=NULL;
 IF NEW.state='active' AND NEW.black_id IS NOT NULL THEN
  SELECT e.pack_id,CASE WHEN e.user_id=NEW.white_id THEN 'w' ELSE 'b' END
   INTO NEW.arena_skin_pack_id,NEW.arena_skin_owner
  FROM shop_equipment e
  JOIN shop_purchases p ON p.user_id=e.user_id AND p.pack_id=e.pack_id
  JOIN users u ON u.id=e.user_id AND u.deleted_at IS NULL
  WHERE e.user_id IN (NEW.white_id,NEW.black_id) AND arena_skin_priority(e.pack_id) IS NOT NULL
  ORDER BY arena_skin_priority(e.pack_id) DESC,(e.user_id=NEW.white_id) DESC
  LIMIT 1;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER arena_match_skin_at_start BEFORE INSERT OR UPDATE OF state ON games
FOR EACH ROW EXECUTE FUNCTION arena_choose_match_skin();
