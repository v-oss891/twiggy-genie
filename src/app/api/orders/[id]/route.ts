import { currentUser, route } from "@/lib/http";
import { cancelOrder, getOrder } from "@/lib/orders";

type Context = { params: Promise<{ id: string }> };

export const GET = route<Context>(async (request, { params }) => getOrder((await currentUser(request)).id, (await params).id));

/** Cancels the order. The record is kept with the status CANCELLED. */
export const DELETE = route<Context>(async (request, { params }) => cancelOrder((await currentUser(request)).id, (await params).id));
