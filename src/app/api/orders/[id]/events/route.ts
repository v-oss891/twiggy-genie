import { currentUser, route, sse, SSE_HEADERS } from "@/lib/http";
import { FINAL_STATUSES, getOrder } from "@/lib/orders";

export const maxDuration = 300;
const STREAM_MS = 280_000; // ends before the platform limit, and EventSource reconnects by itself
const POLL_MS = 2000;

/** Pushes the order each time its status changes. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  const user = await currentUser(request);
  let order = await getOrder(user.id, (await params).id); // throws before the stream starts if it is not theirs
  const stream = new ReadableStream({
    async start(controller) {
      const end = Date.now() + STREAM_MS;
      controller.enqueue(sse(order));
      try {
        while (!FINAL_STATUSES.includes(order.status) && Date.now() < end && !request.signal.aborted) {
          await new Promise((resolve) => setTimeout(resolve, POLL_MS));
          const next = await getOrder(user.id, order.id);
          if (next.status !== order.status) controller.enqueue(sse(next));
          order = next;
        }
        controller.close();
      } catch {
        // The browser closed the page.
      }
    },
  });
  return new Response(stream, { headers: SSE_HEADERS });
});
