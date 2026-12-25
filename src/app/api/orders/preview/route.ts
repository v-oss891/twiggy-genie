import { currentUser, route } from "@/lib/http";
import { cartView } from "@/lib/mcp";
import { previewOrder } from "@/lib/orders";

export const POST = route(async (request) => {
  const { cart, ...preview } = await previewOrder((await currentUser(request)).id);
  return { ...preview, cart: cartView(cart) };
});
