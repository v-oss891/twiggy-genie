import { z } from "zod";
import { searchRestaurants } from "@/lib/catalog";
import { currentUser, route, validate } from "@/lib/http";
import { parseAllergens } from "@/lib/rules";

const schema = z.object({
  query: z.string().max(100).optional(),
  cuisine: z.string().max(40).optional(),
  veg_only: z.stringbool().optional(),
  exclude_allergens: z.string().optional().transform((v) => parseAllergens(v ? v.split(",") : [])),
  max_price: z.coerce.number().int().positive().optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_eta_minutes: z.coerce.number().int().positive().optional(),
  min_spice: z.coerce.number().int().optional(),
  max_spice: z.coerce.number().int().optional(),
  sort_by: z.enum(["rating", "price", "eta"]).optional(),
  limit: z.coerce.number().int().min(1).max(20).optional(),
});

export const GET = route(async (request) => {
  const user = await currentUser(request);
  return searchRestaurants(user, validate(schema, Object.fromEntries(new URL(request.url).searchParams)));
});
