/** Database schema. Every statement is idempotent, so setup can run on each deploy. */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text UNIQUE,
  password_hash text,
  name          text NOT NULL,
  diet          text NOT NULL CHECK (diet IN ('nonveg','eggetarian','veg','jain')),
  allergens     text[] NOT NULL DEFAULT '{}',
  budget        integer CHECK (budget > 0),
  city          text NOT NULL,
  address_line  text NOT NULL,
  lat           double precision NOT NULL,
  lng           double precision NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Only the SHA-256 of a token is stored, so a database leak does not leak logins.
CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('session','mcp','eval')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key          text PRIMARY KEY,
  hits         integer NOT NULL,
  window_start timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS restaurants (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  city        text NOT NULL,
  cuisine     text NOT NULL,
  description text NOT NULL,
  lat         double precision NOT NULL,
  lng         double precision NOT NULL,
  rating      real NOT NULL,
  open_hours  text NOT NULL,
  is_open     boolean NOT NULL,
  price_band  integer NOT NULL
);
CREATE INDEX IF NOT EXISTS restaurants_city ON restaurants (city, cuisine);

CREATE TABLE IF NOT EXISTS dishes (
  id            text PRIMARY KEY,
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  name          text NOT NULL,
  veg_type      text NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')),
  jain_friendly boolean NOT NULL,
  spice_level   integer NOT NULL,
  allergens     text[] NOT NULL,
  price         integer NOT NULL CHECK (price > 0),
  prep_minutes  integer NOT NULL,
  rating        real NOT NULL
);
CREATE INDEX IF NOT EXISTS dishes_restaurant ON dishes (restaurant_id);

-- One cart per user, one restaurant per cart.
CREATE TABLE IF NOT EXISTS carts (
  user_id       uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text REFERENCES restaurants(id)
);
CREATE TABLE IF NOT EXISTS cart_items (
  user_id  uuid NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id  text NOT NULL REFERENCES dishes(id),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  PRIMARY KEY (user_id, dish_id)
);

CREATE TABLE IF NOT EXISTS orders (
  id            text PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  status        text NOT NULL,
  total         integer NOT NULL,
  address_line  text NOT NULL,
  eta_minutes   integer NOT NULL,
  placed_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_user ON orders (user_id, placed_at DESC);

-- Name and price are copied, so old orders do not change when a menu does.
CREATE TABLE IF NOT EXISTS order_items (
  order_id   text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id    text NOT NULL REFERENCES dishes(id),
  name       text NOT NULL,
  unit_price integer NOT NULL,
  quantity   integer NOT NULL,
  PRIMARY KEY (order_id, dish_id)
);
CREATE TABLE IF NOT EXISTS order_events (
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status   text NOT NULL,
  at       timestamptz NOT NULL,
  PRIMARY KEY (order_id, status)
);

-- Proof that a user saw this exact cart. step 2 is the extra check for large orders.
CREATE TABLE IF NOT EXISTS confirmations (
  id          text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fingerprint text NOT NULL,
  step        integer NOT NULL,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  order_id    text REFERENCES orders(id)
);

CREATE TABLE IF NOT EXISTS conversations (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  turn                 integer NOT NULL DEFAULT 0,
  pending_confirmation text,
  pending_turn         integer,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS messages (
  id              bigserial PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  turn            integer NOT NULL,
  payload         jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_conversation ON messages (conversation_id, id);
`;
