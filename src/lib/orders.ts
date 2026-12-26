import { createHash, randomBytes } from "node:crypto";
import { getDb, type Queryable } from "./db";
import { AppError } from "./errors";
import { assertCanEat, assertCanOrderFrom, getCart, lockCart, type Cart } from "./cart";
import { safeLabel } from "./catalog";
import { extraConfirmationReasons } from "./rules";
import { getUser, type User } from "./auth";

const CONFIRMATION_MINUTES = 10;

/** Changes whenever anything the user agreed to changes: dishes, quantities, prices or address. */
function fingerprint(user: User, cart: Cart): string {
  const agreed = [user.address_line, cart.total, ...cart.items.map((i) => `${i.id}x${i.quantity}@${i.price}`)];
  return createHash("sha256").update(JSON.stringify(agreed)).digest("hex");
}

function assertOrderable(user: User, cart: Cart) {
  if (!cart.restaurant) throw new AppError("EMPTY_CART", "The cart is empty.", 409);
  assertCanOrderFrom(user, cart.restaurant);
  // Checked again here because the profile may have changed since the dish was added.
  cart.items.forEach((item) => assertCanEat(user, item));
}

async function createConfirmation(q: Queryable, userId: string, print: string, step: 1 | 2) {
  const id = `cnf_${randomBytes(16).toString("base64url")}`;
  const [row] = await q.query(
    `INSERT INTO confirmations (id, user_id, fingerprint, step, expires_at)
     VALUES ($1,$2,$3,$4, now() + $5 * interval '1 minute') RETURNING expires_at`,
    [id, userId, print, step, CONFIRMATION_MINUTES]);
  return { confirmation_id: id, expires_at: new Date(row.expires_at).toISOString() };
}

export async function previewOrder(userId: string, maxTotal?: number) {
  const user = await getUser(userId);
  const cart = await getCart(user);
  assertOrderable(user, cart);
  if (maxTotal && cart.total > maxTotal) {
    throw new AppError("OVER_MAX_TOTAL", `The cart total ₹${cart.total} is above the limit of ₹${maxTotal} for this order. Change the cart.`, 409);
  }
  const confirmation = await createConfirmation(await getDb(), userId, fingerprint(user, cart), 1);
  return { ...confirmation, cart, address: user.address_line, needs_second_confirmation: cart.warnings.length > 0 };
}

export type PlaceResult =
  | { placed: true; order: Order }
  | { placed: false; reasons: string[]; total: number; confirmation_id: string; expires_at: string };

/**
 * Places the order only with a confirmation id that this user got from a preview of this exact cart,
 * within 10 minutes, and that was never used. A large order swaps the first id for a second one,
 * so it always takes two separate calls.
 */
export async function placeOrder(userId: string, confirmationId: string): Promise<PlaceResult> {
  const user = await getUser(userId);
  const db = await getDb();
  const result = await db.tx(async (q) => {
    await lockCart(q, userId);
    const [conf] = await q.query("SELECT *, expires_at <= now() AS expired FROM confirmations WHERE id = $1 AND user_id = $2 FOR UPDATE",
      [confirmationId, userId]);
    if (!conf) throw new AppError("INVALID_CONFIRMATION", "This confirmation id is not valid. Call preview_order and ask the user to confirm.", 403);
    if (conf.used_at) {
      throw new AppError("CONFIRMATION_USED", conf.order_id
        ? `This confirmation id was already used for order ${conf.order_id}. No second order was placed.`
        : "This confirmation id was already used. Call preview_order again.", 409, { order_id: conf.order_id });
    }
    if (conf.expired) throw new AppError("CONFIRMATION_EXPIRED", "This confirmation id has expired. Call preview_order again.", 409);

    const cart = await getCart(user, q);
    assertOrderable(user, cart);
    const print = fingerprint(user, cart);
    if (print !== conf.fingerprint) {
      throw new AppError("CART_CHANGED", "The cart or address changed after the preview. Call preview_order again.", 409);
    }

    const reasons = extraConfirmationReasons(cart.total, user.budget);
    if (reasons.length && conf.step === 1) {
      await q.query("UPDATE confirmations SET used_at = now() WHERE id = $1", [conf.id]);
      return { placed: false as const, reasons, total: cart.total, ...(await createConfirmation(q, userId, print, 2)) };
    }

    const orderId = `ORD-${randomBytes(5).toString("hex").toUpperCase()}`;
    await q.query(
      `INSERT INTO orders (id, user_id, restaurant_id, status, total, address_line, eta_minutes)
       VALUES ($1,$2,$3,'PLACED',$4,$5,$6)`,
      [orderId, userId, cart.restaurant!.id, cart.total, user.address_line, cart.eta_minutes]);
    for (const item of cart.items) {
      await q.query("INSERT INTO order_items VALUES ($1,$2,$3,$4,$5)", [orderId, item.id, item.name, item.price, item.quantity]);
    }
    await q.query("INSERT INTO order_events SELECT id, 'PLACED', placed_at FROM orders WHERE id = $1", [orderId]);
    await q.query("UPDATE confirmations SET used_at = now(), order_id = $2 WHERE id = $1", [conf.id, orderId]);
    await q.query("DELETE FROM cart_items WHERE user_id = $1", [userId]);
    return { placed: true as const, orderId };
  });
  return result.placed ? { placed: true, order: await getOrder(userId, result.orderId) } : result;
}

/** Seconds after placing at which the simulator reaches each status. */
const LIFECYCLE = [
  { status: "PLACED", after: 0 },
  { status: "ACCEPTED", after: 20 },
  { status: "PREPARING", after: 90 },
  { status: "OUT_FOR_DELIVERY", after: 180 },
  { status: "DELIVERED", after: 300 },
];
export const FINAL_STATUSES = ["DELIVERED", "CANCELLED"];
const CANCELLABLE = ["PLACED", "ACCEPTED"];

export interface Order {
  id: string;
  status: string;
  total: number;
  address_line: string;
  eta_minutes: number;
  placed_at: string;
  restaurant: { id: string; name: string };
  items: { dish_id: string; name: string; unit_price: number; quantity: number }[];
  events: { status: string; at: string }[];
  can_cancel: boolean;
}

/**
 * The order simulator. Serverless functions cannot run a background loop, so the order is brought
 * up to date whenever someone looks at it: every stage whose time has passed is recorded, in order,
 * with the time it was due. The result is the same as if a loop had been running.
 */
async function advance(q: Queryable, orderId: string, userId: string): Promise<string> {
  const [order] = await q.query("SELECT status, extract(epoch FROM now() - placed_at)::float8 AS age FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE",
    [orderId, userId]);
  if (!order) throw new AppError("ORDER_NOT_FOUND", `You have no order ${orderId.slice(0, 20)}.`, 404);
  if (FINAL_STATUSES.includes(order.status)) return order.status;
  const speed = Number(process.env.SIM_SPEED) || 1;
  let status = order.status;
  for (const stage of LIFECYCLE.slice(LIFECYCLE.findIndex((s) => s.status === status) + 1)) {
    if (order.age * speed < stage.after) break;
    status = stage.status;
    await q.query("INSERT INTO order_events SELECT id, $2, placed_at + $3 * interval '1 second' FROM orders WHERE id = $1 ON CONFLICT DO NOTHING",
      [orderId, status, stage.after / speed]);
  }
  if (status !== order.status) await q.query("UPDATE orders SET status = $2 WHERE id = $1", [orderId, status]);
  return status;
}

export async function getOrder(userId: string, orderId?: string): Promise<Order> {
  const db = await getDb();
  let id = orderId?.toUpperCase();
  if (!id) {
    const [latest] = await db.query("SELECT id FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 1", [userId]);
    if (!latest) throw new AppError("ORDER_NOT_FOUND", "You have no orders yet.", 404);
    id = latest.id as string;
  }
  await db.tx((q) => advance(q, id, userId));
  const [o] = await db.query("SELECT o.*, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id = $1", [id]);
  const items = await db.query("SELECT dish_id, name, unit_price, quantity FROM order_items WHERE order_id = $1 ORDER BY dish_id", [id]);
  const events = await db.query("SELECT status, at FROM order_events WHERE order_id = $1 ORDER BY at", [id]);
  return {
    id, status: o.status, total: o.total, address_line: o.address_line, eta_minutes: o.eta_minutes,
    placed_at: new Date(o.placed_at).toISOString(),
    restaurant: { id: o.restaurant_id, name: safeLabel(o.restaurant_name) },
    items: items.map((i) => ({ dish_id: i.dish_id, name: safeLabel(i.name), unit_price: i.unit_price, quantity: i.quantity })),
    events: events.map((e) => ({ status: e.status, at: new Date(e.at).toISOString() })),
    can_cancel: CANCELLABLE.includes(o.status),
  };
}

/** The user's recent orders, newest first. Statuses are as of the last time each order was looked at. */
export async function listOrders(userId: string) {
  const db = await getDb();
  return db.query<{ id: string; status: string; total: number }>(
    "SELECT id, status, total FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 20", [userId]);
}

export async function cancelOrder(userId: string, orderId: string): Promise<Order> {
  const id = orderId.toUpperCase();
  const db = await getDb();
  await db.tx(async (q) => {
    const status = await advance(q, id, userId);
    if (!CANCELLABLE.includes(status)) {
      throw new AppError("CANNOT_CANCEL", `Order ${id} is ${status}. It can only be cancelled before the kitchen starts preparing it.`, 409);
    }
    await q.query("UPDATE orders SET status = 'CANCELLED' WHERE id = $1", [id]);
    await q.query("INSERT INTO order_events VALUES ($1, 'CANCELLED', now())", [id]);
  });
  return getOrder(userId, id);
}

/** What the user orders most, for requests like "my usual from Dosa Express". */
export async function getUsuals(userId: string) {
  const user = await getUser(userId);
  const db = await getDb();
  const rows = await db.query(
    `SELECT d.*, r.name AS restaurant_name, r.is_open, sum(i.quantity)::int AS times, max(o.placed_at) AS last_at,
            (array_agg(i.quantity ORDER BY o.placed_at DESC))[1] AS last_quantity
     FROM orders o JOIN order_items i ON i.order_id = o.id JOIN dishes d ON d.id = i.dish_id JOIN restaurants r ON r.id = d.restaurant_id
     WHERE o.user_id = $1 AND o.status <> 'CANCELLED'
     GROUP BY d.id, r.id ORDER BY times DESC, last_at DESC LIMIT 10`, [userId]);
  return rows.map((r) => {
    let blocked: string | null = null;
    try { assertCanEat(user, r as any); } catch (e) { blocked = (e as Error).message; }
    return { dish_id: r.id as string, dish: safeLabel(r.name), restaurant_id: r.restaurant_id as string, restaurant: safeLabel(r.restaurant_name),
      times_ordered: r.times as number, last_quantity: r.last_quantity as number, price: r.price as number, restaurant_open: r.is_open as boolean, allowed: !blocked };
  });
}
