import { z } from "zod";
import { currentUser, readBody, route } from "@/lib/http";
import { listOrders, placeOrder } from "@/lib/orders";

export const GET = route(async (request) => ({ orders: await listOrders((await currentUser(request)).id) }));

/** The same rule as the MCP tool: no order without a confirmation id from a preview. */
export const POST = route(async (request) => {
  const user = await currentUser(request);
  const { confirmation_id } = await readBody(request, z.object({ confirmation_id: z.string() }));
  return placeOrder(user.id, confirmation_id);
});
