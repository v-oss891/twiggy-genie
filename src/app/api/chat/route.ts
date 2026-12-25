import { z } from "zod";
import { runTurn } from "@/lib/agent";
import { rateLimit } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { currentUser, readBody, route, sse, SSE_HEADERS } from "@/lib/http";
import { LlmUnavailable } from "@/lib/llm";

export const maxDuration = 300;

const schema = z.object({ message: z.string().trim().min(1).max(1000), conversation_id: z.uuid().optional() });
const MESSAGES_PER_DAY = 150;

/** Runs one chat turn and streams it as server-sent events. */
export const POST = route(async (request) => {
  const user = await currentUser(request);
  const body = await readBody(request, schema);
  await rateLimit(`chat:${user.id}`, MESSAGES_PER_DAY, 24 * 3600);

  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event: unknown) => {
        try { controller.enqueue(sse(event)); } catch { /* The browser closed the page. The turn still finishes and is saved. */ }
      };
      try {
        await runTurn({ userId: user.id, conversationId: body.conversation_id, text: body.message, emit });
      } catch (error) {
        const known = error instanceof AppError;
        if (!known) console.error(error);
        emit({ type: "error", message: known ? error.message
          : error instanceof LlmUnavailable ? "Genie's AI model is busy right now. Your cart is safe. Please try again in a minute."
          : "Something went wrong. Please try again." });
      }
      try { controller.close(); } catch { /* already closed */ }
    },
  });
  return new Response(stream, { headers: SSE_HEADERS });
});
