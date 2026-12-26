import { getDb, type Queryable } from "./db";
import { AppError } from "./errors";
import { distanceKm, travelMinutes } from "./geo";
import { blockReasons, parseAllergens, type FoodProfile } from "./rules";
import type { User } from "./auth";

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}
export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

/**
 * `description` is left out on purpose. It is free text written by restaurants, some of it contains
 * prompt injections, and nothing in it helps with ordering. What is never read cannot be obeyed.
 */
const RESTAURANT_COLUMNS = ["id", "name", "city", "cuisine", "lat", "lng", "rating", "open_hours", "is_open", "price_band"];

/** Names are restaurant-written too, so they are cut down to a short plain label. */
export function safeLabel(text: string): string {
  return text.replace(/[^\p{L}\p{M}\p{N} ()&',./-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

export interface SearchFilters {
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  exclude_allergens?: string[];
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  sort_by?: "rating" | "price" | "eta";
  limit?: number;
}

const FILLER = new Set(["a", "an", "the", "some", "something", "with", "for", "and", "or", "of", "me", "food", "dish", "dishes",
  "meal", "lunch", "dinner", "breakfast", "snack", "order", "restaurant", "near", "please"]);

/** Splits a query into words to look for and allergens to avoid: "gluten free" is a limit, not a dish name. */
function readQuery(query = ""): { words: string[]; avoid: string[] } {
  const avoid: string[] = [];
  const rest = query.toLowerCase().replace(/\b(\w+)[\s-]free\b/g, (phrase, word) => {
    try {
      avoid.push(...parseAllergens([word]));
      return " ";
    } catch {
      return phrase; // Not an allergen we have labels for, so it stays a search word and finds nothing.
    }
  });
  const words = rest.split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !FILLER.has(w))
    .map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
  return { words, avoid };
}

/**
 * Finds restaurants in the user's city together with the dishes that match.
 * SQL applies the plain filters. The safety rules and the ETA run here, in the same functions the cart uses.
 */
export async function searchRestaurants(user: User, f: SearchFilters) {
  const db = await getDb();
  const rows = await db.query(
    `SELECT ${RESTAURANT_COLUMNS.map((c) => `r.${c} AS r_${c}`).join(", ")}, d.*
     FROM restaurants r JOIN dishes d ON d.restaurant_id = r.id
     WHERE r.city = $1
       AND ($2::text IS NULL OR r.cuisine ILIKE $2)
       AND ($3::int IS NULL OR d.price <= $3)
       AND ($4::real IS NULL OR r.rating >= $4)
       AND ($5::int IS NULL OR d.spice_level >= $5)
       AND ($6::int IS NULL OR d.spice_level <= $6)`,
    [user.city, f.cuisine ?? null, f.max_price ?? null, f.min_rating ?? null, f.min_spice ?? null, f.max_spice ?? null],
  );
  const { words, avoid } = readQuery(f.query);
  // A request can be stricter than the profile, never looser.
  const limits: FoodProfile = { diet: user.diet, allergens: [...user.allergens, ...(f.exclude_allergens ?? []), ...avoid] };

  const hidden: Record<string, number> = {};
  const closed = new Set<string>();
  const found = new Map<string, { restaurant: Restaurant; km: number; dishes: (Dish & { eta_minutes: number })[] }>();
  let total = 0;

  for (const row of rows) {
    const restaurant = Object.fromEntries(RESTAURANT_COLUMNS.map((c) => [c, row[`r_${c}`]])) as unknown as Restaurant;
    const dish: Dish = { id: row.id, restaurant_id: row.restaurant_id, name: row.name, veg_type: row.veg_type,
      jain_friendly: row.jain_friendly, spice_level: row.spice_level, allergens: row.allergens, price: row.price,
      prep_minutes: row.prep_minutes, rating: row.rating };
    const labels = `${dish.veg_type === "veg" ? "vegetarian" : ""} ${dish.jain_friendly ? "jain" : ""}`;
    const text = `${dish.name} ${restaurant.name} ${restaurant.cuisine} ${labels}`.toLowerCase();
    if (!words.every((w) => text.includes(w))) continue;
    if (f.veg_only && dish.veg_type !== "veg") continue;
    const km = distanceKm(user, restaurant);
    const eta = dish.prep_minutes + travelMinutes(km);
    if (f.max_eta_minutes && eta > f.max_eta_minutes) continue;
    if (!restaurant.is_open) {
      closed.add(safeLabel(restaurant.name));
      continue;
    }
    const reasons = blockReasons(limits, dish);
    if (reasons.length) {
      for (const r of reasons) hidden[r] = (hidden[r] ?? 0) + 1;
      continue;
    }
    total++;
    const entry = found.get(restaurant.id) ?? { restaurant, km, dishes: [] };
    entry.dishes.push({ ...dish, eta_minutes: eta });
    found.set(restaurant.id, entry);
  }

  const rank = {
    rating: (d: Dish) => -d.rating,
    price: (d: Dish) => d.price,
    eta: (d: Dish & { eta_minutes: number }) => d.eta_minutes,
  }[f.sort_by ?? "rating"];
  const results = [...found.values()];
  for (const r of results) r.dishes.sort((a, b) => rank(a) - rank(b) || a.price - b.price);
  results.sort((a, b) => rank(a.dishes[0]) - rank(b.dishes[0]) || b.restaurant.rating - a.restaurant.rating);

  return { results: results.slice(0, f.limit ?? 5), total_matching_dishes: total, hidden_by_profile: hidden, closed: [...closed].slice(0, 5) };
}

export async function getRestaurant(id: string, q?: Queryable): Promise<Restaurant> {
  const db = q ?? (await getDb());
  const [r] = await db.query<Restaurant>(`SELECT ${RESTAURANT_COLUMNS.join(", ")} FROM restaurants WHERE id = $1`, [id.toUpperCase()]);
  if (!r) throw new AppError("RESTAURANT_NOT_FOUND", `There is no restaurant with id ${id.slice(0, 20)}.`, 404);
  return r;
}

/** The full menu, with each dish marked as allowed or not for this user. */
export async function getMenu(user: User, restaurantId: string) {
  const restaurant = await getRestaurant(restaurantId);
  const db = await getDb();
  const dishes = await db.query<Dish>("SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY id", [restaurant.id]);
  const travel = travelMinutes(distanceKm(user, restaurant));
  return {
    restaurant,
    dishes: dishes.map((d) => ({ ...d, eta_minutes: d.prep_minutes + travel, blocked: blockReasons(user, d) })),
  };
}
