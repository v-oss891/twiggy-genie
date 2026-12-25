export interface Profile {
  email: string | null;
  name: string;
  diet: string;
  allergens: string[];
  budget: number | null;
  city: string;
  address_line: string;
}
export interface CartData {
  restaurant_name: string | null;
  items: { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number }[];
  total: number;
  eta_minutes: number | null;
  warnings: string[];
}
export interface OrderData {
  order_id: string;
  status: string;
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message ?? "Something went wrong. Please try again.");
  return data;
}

export type ChatEvent =
  | { type: "conversation"; id: string }
  | { type: "text"; text: string }
  | { type: "tool_start"; id: string; name: string; args: Record<string, unknown> }
  | { type: "tool_end"; id: string; name: string; ok: boolean; result: any; ms: number }
  | { type: "error"; message: string }
  | { type: "done" };

/** Reads the chat stream. EventSource cannot send a POST, so this parses the events by hand. */
export async function streamChat(message: string, conversationId: string | undefined, onEvent: (e: ChatEvent) => void) {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message, conversation_id: conversationId }),
  });
  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error?.message ?? "Genie could not be reached.");
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += value;
    const events = buffer.split("\n\n");
    buffer = events.pop()!;
    for (const e of events) onEvent(JSON.parse(e.slice("data: ".length)));
  }
}
