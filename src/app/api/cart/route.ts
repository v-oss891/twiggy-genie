import { z } from "zod";
import { addToCart, getCart, setQuantity } from "@/lib/cart";
import { currentUser, readBody, route } from "@/lib/http";
import { cartView } from "@/lib/mcp";

export const GET = route(async (request) => cartView(await getCart(await currentUser(request))));

const addSchema = z.object({ dish_id: z.string(), quantity: z.number().int().min(1).max(20).default(1), replace_cart: z.boolean().default(false) });
export const POST = route(async (request) => {
  const user = await currentUser(request);
  const body = await readBody(request, addSchema);
  return cartView(await addToCart(user.id, body.dish_id, body.quantity, body.replace_cart));
});

const setSchema = z.object({ dish_id: z.string(), quantity: z.number().int().min(0).max(20) });
export const PATCH = route(async (request) => {
  const user = await currentUser(request);
  const body = await readBody(request, setSchema);
  return cartView(await setQuantity(user.id, body.dish_id, body.quantity));
});
