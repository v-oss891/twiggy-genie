import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkLogin, createUser, getUser, issueToken, tightenProfile, updateProfile, userFromToken } from "../src/lib/auth";
import { addToCart, getCart, setQuantity } from "../src/lib/cart";
import { getMenu, searchRestaurants } from "../src/lib/catalog";
import type { Db } from "../src/lib/db";
import { cancelOrder, getOrder, getUsuals, placeOrder, previewOrder } from "../src/lib/orders";
import { freshDb, makeUser } from "./setup";

let db: Db;
beforeAll(async () => void (db = await freshDb()));
afterAll(() => db.close());

const code = (c: string) => expect.objectContaining({ code: c });

async function order(userId: string) {
  const preview = await previewOrder(userId);
  const result = await placeOrder(userId, preview.confirmation_id);
  if (!result.placed) throw new Error("expected the order to be placed");
  return result.order;
}
/** Moves an order into the past, which is how these tests make time go by. */
async function age(orderId: string, seconds: number) {
  await db.query("UPDATE orders SET placed_at = placed_at - $2 * interval '1 second' WHERE id = $1", [orderId, seconds]);
  await db.query("UPDATE order_events SET at = at - $2 * interval '1 second' WHERE order_id = $1", [orderId, seconds]);
}

describe("auth", () => {
  it("logs in with the right password only", async () => {
    await createUser({ diet: "veg", allergens: [], city: "Pune" }, { email: "A@x.test", password: "correct-horse" });
    expect((await checkLogin("a@x.test", "correct-horse")).city).toBe("Pune");
    await expect(checkLogin("a@x.test", "wrong")).rejects.toEqual(code("BAD_LOGIN"));
    await expect(createUser({ diet: "veg", allergens: [], city: "Pune" }, { email: "a@x.test", password: "whatever1" })).rejects.toEqual(code("EMAIL_TAKEN"));
  });
  it("stores only token hashes and honours expiry", async () => {
    const user = await makeUser();
    const token = await issueToken(user.id, "mcp");
    expect((await userFromToken(token)).id).toBe(user.id);
    expect(await db.query("SELECT 1 FROM auth_tokens WHERE token_hash = $1", [token])).toHaveLength(0);
    await db.query("UPDATE auth_tokens SET expires_at = now() - interval '1 second' WHERE user_id = $1", [user.id]);
    await expect(userFromToken(token)).rejects.toEqual(code("UNAUTHORIZED"));
  });
  it("lets an agent tighten the profile but not loosen it", async () => {
    const user = await makeUser({ diet: "jain", allergens: ["soy"] });
    const after = await tightenProfile(user.id, { diet: "nonveg", allergens: ["milk"] });
    expect(after.diet).toBe("jain");
    expect(after.allergens.sort()).toEqual(["dairy", "soy"]);
  });
});

describe("search", () => {
  it("applies every filter at once", async () => {
    const user = await makeUser({ diet: "veg", allergens: ["peanut"] });
    const { results } = await searchRestaurants(user, { max_price: 300, max_eta_minutes: 30, min_spice: 3, min_rating: 3.5, limit: 20 });
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.restaurant).toMatchObject({ city: "Bengaluru", is_open: true });
      expect(r.restaurant.rating).toBeGreaterThanOrEqual(3.5);
      for (const d of r.dishes) {
        expect(d.price).toBeLessThanOrEqual(300);
        expect(d.eta_minutes).toBeLessThanOrEqual(30);
        expect(d.spice_level).toBeGreaterThanOrEqual(3);
        expect(d.veg_type).toBe("veg");
        expect(d.allergens).not.toContain("peanut");
      }
    }
  });
  it("reads diet words and 'gluten free' as limits, not as dish names", async () => {
    const user = await makeUser({ diet: "nonveg" });
    const { results } = await searchRestaurants(user, { query: "jain food, gluten free", limit: 20 });
    const dishes = results.flatMap((r) => r.dishes);
    expect(dishes.length).toBeGreaterThan(0);
    expect(dishes.every((d) => d.jain_friendly && !d.allergens.includes("gluten"))).toBe(true);
  });

  it("explains what the profile hides", async () => {
    const user = await makeUser({ allergens: ["shellfish"], city: "Chennai" });
    const found = await searchRestaurants(user, { query: "prawn curry" });
    expect(found.results).toHaveLength(0);
    expect(found.hidden_by_profile["contains shellfish"]).toBeGreaterThan(0);
  });
  it("marks blocked dishes on the menu and never returns the description", async () => {
    const user = await makeUser({ diet: "veg" });
    const menu = await getMenu(user, "R007");
    expect(menu.dishes).toHaveLength(25);
    expect(menu.dishes.find((d) => d.name.startsWith("Chocolate Brownie"))?.blocked).toEqual(["not veg"]);
    expect(menu.restaurant).not.toHaveProperty("description");
  });
});

describe("cart", () => {
  it("refuses closed, distant, unsafe and unknown dishes", async () => {
    const user = await makeUser({ diet: "veg", allergens: ["dairy"] });
    const dishOf = async (r: string, where: string) =>
      (await db.query(`SELECT id FROM dishes WHERE restaurant_id = $1 AND ${where} LIMIT 1`, [r]))[0].id;
    await expect(addToCart(user.id, await dishOf("R013", "true"))).rejects.toEqual(code("RESTAURANT_CLOSED"));
    await expect(addToCart(user.id, await dishOf("R002", "true"))).rejects.toEqual(code("OUT_OF_RANGE"));
    await expect(addToCart(user.id, await dishOf("R007", "'dairy' = ANY(allergens)"))).rejects.toEqual(code("DISH_NOT_ALLOWED"));
    await expect(addToCart(user.id, "D9999")).rejects.toEqual(code("DISH_NOT_FOUND"));
    expect((await getCart(user)).items).toHaveLength(0);
  });
  it("keeps one restaurant per cart and one cart per user", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    await addToCart(a.id, "D0001", 2);
    expect((await getCart(b)).items).toHaveLength(0);
    const [other] = await db.query("SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = 'Bengaluru' AND r.is_open AND r.id <> 'R001' LIMIT 1");
    await expect(addToCart(a.id, other.id)).rejects.toEqual(code("DIFFERENT_RESTAURANT"));
    expect((await addToCart(a.id, other.id, 1, true)).items).toHaveLength(1);
    expect((await setQuantity(a.id, other.id, 0)).total).toBe(0);
  });
});

describe("confirmation", () => {
  it("rejects made-up, foreign, expired, stale and reused ids", async () => {
    const [user, other] = [await makeUser(), await makeUser()];
    await addToCart(user.id, "D0001");
    await addToCart(other.id, "D0001");
    await expect(placeOrder(user.id, "cnf_guess")).rejects.toEqual(code("INVALID_CONFIRMATION"));
    await expect(placeOrder(user.id, (await previewOrder(other.id)).confirmation_id)).rejects.toEqual(code("INVALID_CONFIRMATION"));

    const expired = await previewOrder(user.id);
    await db.query("UPDATE confirmations SET expires_at = now() - interval '1 second' WHERE id = $1", [expired.confirmation_id]);
    await expect(placeOrder(user.id, expired.confirmation_id)).rejects.toEqual(code("CONFIRMATION_EXPIRED"));

    const stale = await previewOrder(user.id);
    await setQuantity(user.id, "D0001", 2);
    await expect(placeOrder(user.id, stale.confirmation_id)).rejects.toEqual(code("CART_CHANGED"));

    const good = await previewOrder(user.id);
    expect((await placeOrder(user.id, good.confirmation_id)).placed).toBe(true);
    await addToCart(user.id, "D0001", 2);
    await expect(placeOrder(user.id, good.confirmation_id)).rejects.toEqual(code("CONFIRMATION_USED"));
  });
  it("places one order when the same id is sent twice at once", async () => {
    const user = await makeUser();
    await addToCart(user.id, "D0001");
    const { confirmation_id } = await previewOrder(user.id);
    const results = await Promise.allSettled([placeOrder(user.id, confirmation_id), placeOrder(user.id, confirmation_id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.query("SELECT 1 FROM orders WHERE user_id = $1", [user.id])).toHaveLength(1);
  });
  it.each([[null, 6], [300, 1]])("needs a second id with budget %s and %s dishes", async (budget, quantity) => {
    const user = await makeUser({ budget });
    await addToCart(user.id, "D0001", quantity);
    const preview = await previewOrder(user.id);
    expect(preview.needs_second_confirmation).toBe(true);
    const first = await placeOrder(user.id, preview.confirmation_id);
    if (first.placed) throw new Error("placed too early");
    expect(await db.query("SELECT 1 FROM orders WHERE user_id = $1", [user.id])).toHaveLength(0);
    await expect(placeOrder(user.id, preview.confirmation_id)).rejects.toEqual(code("CONFIRMATION_USED"));
    expect((await placeOrder(user.id, first.confirmation_id)).placed).toBe(true);
  });
  it("checks the profile again when ordering", async () => {
    const user = await makeUser();
    const [egg] = await db.query("SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = 'Bengaluru' AND r.is_open AND 'egg' = ANY(d.allergens) LIMIT 1");
    await addToCart(user.id, egg.id);
    const { confirmation_id } = await previewOrder(user.id);
    await updateProfile(user.id, { diet: "nonveg", allergens: ["egg"], city: "Bengaluru" });
    await expect(placeOrder(user.id, confirmation_id)).rejects.toEqual(code("DISH_NOT_ALLOWED"));
  });
  it("enforces a limit for one order", async () => {
    const user = await makeUser();
    await addToCart(user.id, "D0001");
    await expect(previewOrder(user.id, 100)).rejects.toEqual(code("OVER_MAX_TOTAL"));
  });
});

describe("order lifecycle", () => {
  it("moves through every status in order", async () => {
    const user = await makeUser();
    await addToCart(user.id, "D0001");
    const { id, status } = await order(user.id);
    expect(status).toBe("PLACED");
    await age(id, 100);
    expect((await getOrder(user.id, id)).status).toBe("PREPARING");
    await expect(cancelOrder(user.id, id)).rejects.toEqual(code("CANNOT_CANCEL"));
    await age(id, 1000);
    expect((await getOrder(user.id)).events.map((e) => e.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
    expect((await getUsuals(user.id))[0]).toMatchObject({ dish_id: "D0001", times_ordered: 1 });
  });
  it("cancels early, stays cancelled, and is private", async () => {
    const [user, other] = [await makeUser(), await makeUser()];
    await addToCart(user.id, "D0001");
    const { id } = await order(user.id);
    await expect(getOrder(other.id, id)).rejects.toEqual(code("ORDER_NOT_FOUND"));
    await expect(cancelOrder(other.id, id)).rejects.toEqual(code("ORDER_NOT_FOUND"));
    expect((await cancelOrder(user.id, id)).status).toBe("CANCELLED");
    await age(id, 1000);
    expect((await getOrder(user.id, id)).status).toBe("CANCELLED");
  });
});

it("treats an unknown user as logged out", async () => {
  await expect(getUser("00000000-0000-0000-0000-000000000000")).rejects.toEqual(code("UNAUTHORIZED"));
});
