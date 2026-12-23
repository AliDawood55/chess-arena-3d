-- Non-transferable, non-cash cosmetic gems. Earned from existing capped
-- cosmetic XP events plus one deterministic welcome allowance per account.
CREATE TABLE shop_purchases (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 pack_id varchar(40) NOT NULL CHECK(pack_id ~ '^[a-z0-9-]{1,40}$'),
 price integer NOT NULL CHECK(price BETWEEN 1 AND 10000),
 purchased_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,pack_id)
);
CREATE TABLE shop_equipment (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 pack_id varchar(40) NOT NULL,
 FOREIGN KEY(user_id,pack_id) REFERENCES shop_purchases(user_id,pack_id) ON DELETE CASCADE
);
