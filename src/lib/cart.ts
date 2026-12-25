import { getDb, type Queryable } from "./db";
import { AppError } from "./errors";
import { distanceKm, MAX_DELIVERY_KM, travelMinutes } from "./geo";
import { getRestaurant, safeLabel, type Dish, type Restaurant } from "./catalog";
import { blockReasons, extraConfirmationReasons } from "./rules";
import { getUser, type User } from "./auth";

export interface CartItem extends Dish {
  quantity: number;
}
export interface Cart {
  restaurant: Restaurant | null;
  items: CartItem[];
  total: number;
  eta_minutes: number | null;
  warnings: string[];
}

export async function getCart(user: User, q?: Queryable): Promise<Cart> {
  const db = q ?? (await getDb());
  const items = await db.query<CartItem>(
    "SELECT d.*, c.quantity FROM cart_items c JOIN dishes d ON d.id = c.dish_id WHERE c.user_id = $1 ORDER BY d.id", [user.id]);
  if (!items.length) return { restaurant: null, items: [], total: 0, eta_minutes: null, warnings: [] };
  const restaurant = await getRestaurant(items[0].restaurant_id, q);
  const total = items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  return {
    restaurant,
    items,
    total,
    // The kitchen cooks in parallel, so the slowest dish sets the time.
    eta_minutes: Math.max(...items.map((i) => i.prep_minutes)) + travelMinutes(distanceKm(user, restaurant)),
    warnings: extraConfirmationReasons(total, user.budget),
  };
}

export function assertCanOrderFrom(user: User, r: Restaurant) {
  if (!r.is_open) throw new AppError("RESTAURANT_CLOSED", `${safeLabel(r.name)} is closed and cannot take orders.`, 409);
  if (distanceKm(user, r) > MAX_DELIVERY_KM) {
    throw new AppError("OUT_OF_RANGE", `${safeLabel(r.name)} is in ${r.city}, too far from the delivery address in ${user.city}.`, 409);
  }
}

export function assertCanEat(user: User, dish: Dish) {
  const reasons = blockReasons(user, dish);
  if (reasons.length) {
    throw new AppError("DISH_NOT_ALLOWED",
      `${safeLabel(dish.name)} is blocked by the user's profile: ${reasons.join(", ")}. Offer a safe alternative.`, 409,
      { dish_id: dish.id, reasons });
  }
}

/** Makes sure the cart row exists and locks it, so two requests cannot change one cart at once. */
export async function lockCart(q: Queryable, userId: string) {
  await q.query("INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [userId]);
  await q.query("SELECT 1 FROM carts WHERE user_id = $1 FOR UPDATE", [userId]);
}

const MAX_QUANTITY = 20;

export async function addToCart(userId: string, dishId: string, quantity = 1, replaceCart = false): Promise<Cart> {
  const user = await getUser(userId);
  const db = await getDb();
  const [dish] = await db.query<Dish>("SELECT * FROM dishes WHERE id = $1", [dishId.toUpperCase()]);
  if (!dish) throw new AppError("DISH_NOT_FOUND", `There is no dish with id ${dishId.slice(0, 20)}.`, 404);
  const restaurant = await getRestaurant(dish.restaurant_id);
  assertCanOrderFrom(user, restaurant);
  assertCanEat(user, dish);

  await db.tx(async (q) => {
    await lockCart(q, userId);
    const [other] = await q.query(
      `SELECT r.name FROM cart_items c JOIN dishes d ON d.id = c.dish_id JOIN restaurants r ON r.id = d.restaurant_id
       WHERE c.user_id = $1 AND d.restaurant_id <> $2 LIMIT 1`, [userId, dish.restaurant_id]);
    if (other && !replaceCart) {
      throw new AppError("DIFFERENT_RESTAURANT",
        `The cart has items from ${safeLabel(other.name)}. One order is one restaurant. Set replace_cart to true to start over.`, 409);
    }
    if (other) await q.query("DELETE FROM cart_items WHERE user_id = $1", [userId]);
    const [current] = await q.query("SELECT quantity FROM cart_items WHERE user_id = $1 AND dish_id = $2", [userId, dish.id]);
    const next = (current?.quantity ?? 0) + quantity;
    if (next > MAX_QUANTITY) throw new AppError("TOO_MANY", `At most ${MAX_QUANTITY} of one dish per order.`);
    await q.query("UPDATE carts SET restaurant_id = $2 WHERE user_id = $1", [userId, dish.restaurant_id]);
    await q.query(
      `INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1,$2,$3)
       ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = excluded.quantity`, [userId, dish.id, next]);
  });
  return getCart(user);
}

/** Sets the exact quantity of a dish already in the cart. Zero removes it. */
export async function setQuantity(userId: string, dishId: string, quantity: number): Promise<Cart> {
  const user = await getUser(userId);
  const db = await getDb();
  await db.tx(async (q) => {
    await lockCart(q, userId);
    const changed = quantity === 0
      ? await q.query("DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2 RETURNING 1", [userId, dishId.toUpperCase()])
      : await q.query("UPDATE cart_items SET quantity = $3 WHERE user_id = $1 AND dish_id = $2 RETURNING 1", [userId, dishId.toUpperCase(), quantity]);
    if (!changed.length) throw new AppError("NOT_IN_CART", `Dish ${dishId.slice(0, 20)} is not in the cart.`, 404);
  });
  return getCart(user);
}
