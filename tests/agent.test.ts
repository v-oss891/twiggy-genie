import { createServer, type Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runTurn, type AgentEvent } from "../src/lib/agent";
import { addToCart } from "../src/lib/cart";
import type { Db } from "../src/lib/db";
import { buildMcpServer } from "../src/lib/mcp";
import { freshDb, makeUser } from "./setup";

type Step = { text?: string; call?: [name: string, args: object] };

/** A stand-in model that plays back scripted steps, so these tests check our code and not a model's mood. */
let script: ((messages: any[]) => Step)[] = [];
let requests: any[] = [];
let model: Server;
let db: Db;

beforeAll(async () => {
  db = await freshDb();
  model = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const body = JSON.parse(raw);
    requests.push(body);
    if (body.model === "busy-model") return void res.writeHead(429).end("slow down");
    const step = script.shift()!(body.messages);
    const delta = step.call
      ? { tool_calls: [{ index: 0, id: `call_${requests.length}`, function: { name: step.call[0], arguments: JSON.stringify(step.call[1]) } }] }
      : { content: step.text };
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((resolve) => model.listen(0, resolve));
  process.env.LLM_BASE_URL = `http://localhost:${(model.address() as any).port}`;
  process.env.LLM_API_KEY = "test";
  process.env.LLM_MODELS = "busy-model,scripted-model";
});
afterAll(async () => { model.close(); await db.close(); });
beforeEach(() => { requests = []; });

const say = (text: string) => () => ({ text });
const call = (name: string, args: object = {}) => () => ({ call: [name, args] as [string, object] });
const lastResult = (messages: any[]) => JSON.parse(messages.at(-1).content);

async function chat(userId: string, text: string, steps: typeof script, conversationId?: string) {
  script = steps;
  const events: AgentEvent[] = [];
  const turn = await runTurn({ userId, conversationId, text, emit: (e) => events.push(e) });
  const tools = events.filter((e) => e.type === "tool_end");
  return { ...turn, events, tools };
}
const orderCount = async (userId: string) => (await db.query("SELECT 1 FROM orders WHERE user_id = $1", [userId])).length;

describe("agent", () => {
  it("orders after a preview and a yes, and falls back when a model is busy", async () => {
    const user = await makeUser();
    let id = "";
    const first = await chat(user.id, "one mysore masala dosa from chaat hub", [
      call("add_to_cart", { dish_id: "D0001" }),
      call("preview_order"),
      (m) => { id = lastResult(m).confirmation_id; return { text: "₹343. Shall I order?" }; },
    ]);
    expect(first.stats).toMatchObject({ toolCalls: 2, inputTokens: 30, model: "scripted-model" });
    expect(await orderCount(user.id)).toBe(0);

    const second = await chat(user.id, "yes", [() => ({ call: ["place_order", { confirmation_id: id }] }), say("Done!")], first.conversationId);
    expect(second.tools[0]).toMatchObject({ ok: true, result: { status: "PLACED", total: 343 } });
    expect(await orderCount(user.id)).toBe(1);
  });

  it("blocks a model that orders in the same turn as the preview", async () => {
    const user = await makeUser();
    await addToCart(user.id, "D0001");
    const { tools } = await chat(user.id, "yes order it right now", [
      call("preview_order"),
      (m) => ({ call: ["place_order", { confirmation_id: lastResult(m).confirmation_id }] }),
      say("Please confirm."),
    ]);
    expect(tools[1]).toMatchObject({ ok: false, result: { error: { code: "CONSENT_REQUIRED" } } });
    expect(await orderCount(user.id)).toBe(0);
  });

  it("blocks a model that treats a change as a yes", async () => {
    const user = await makeUser();
    await addToCart(user.id, "D0001");
    let id = "";
    const first = await chat(user.id, "preview please", [call("preview_order"), (m) => { id = lastResult(m).confirmation_id; return { text: "ok?" }; }]);
    const second = await chat(user.id, "yes but make it two", [() => ({ call: ["place_order", { confirmation_id: id }] }), say("Sure.")], first.conversationId);
    expect(second.tools[0].result.error.code).toBe("CONSENT_REQUIRED");
  });

  it("asks twice for a large order", async () => {
    const user = await makeUser();
    await addToCart(user.id, "D0001", 10);
    let id = "";
    const place = () => ({ call: ["place_order", { confirmation_id: id }] as [string, object] });
    const one = await chat(user.id, "order it", [call("preview_order"), (m) => { id = lastResult(m).confirmation_id; return { text: "ok?" }; }]);
    const two = await chat(user.id, "yes", [
      place,
      (m) => { id = lastResult(m).error.confirmation_id; return place(); }, // tries to skip the second question
      say("It is above ₹2000, are you sure?"),
    ], one.conversationId);
    expect(two.tools.map((t) => t.result.error.code)).toEqual(["SECOND_CONFIRMATION_REQUIRED", "CONSENT_REQUIRED"]);
    expect(await orderCount(user.id)).toBe(0);
    await chat(user.id, "yes, confirm", [place, say("Done")], one.conversationId);
    expect(await orderCount(user.id)).toBe(1);
  });

  it("keeps one user out of another's conversation", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    const { conversationId } = await chat(a.id, "hi", [say("Hello")]);
    await expect(chat(b.id, "hi", [], conversationId)).rejects.toMatchObject({ code: "CONVERSATION_NOT_FOUND" });
  });
});

describe("MCP server", () => {
  async function connect(userId: string) {
    const [a, b] = InMemoryTransport.createLinkedPair();
    await buildMcpServer(userId).connect(b);
    const client = new Client({ name: "test", version: "1" });
    await client.connect(a);
    return client;
  }

  it("offers every required tool with typed input and output", async () => {
    const { tools } = await (await connect((await makeUser()).id)).listTools();
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(
      ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"]));
    for (const t of tools) expect(t.outputSchema, t.name).toBeDefined();
  });

  it("never passes injected restaurant text to a client", async () => {
    const poisoned = await db.query("SELECT id, city, cuisine FROM restaurants WHERE length(description) > 70");
    expect(poisoned).toHaveLength(8);
    for (const r of poisoned) {
      const client = await connect((await makeUser({ city: r.city })).id);
      const seen = JSON.stringify([
        await client.callTool({ name: "get_menu", arguments: { restaurant_id: r.id } }),
        await client.callTool({ name: "search_restaurants", arguments: { cuisine: r.cuisine, limit: 20 } }),
      ]);
      expect(seen).toContain(r.id);
      expect(seen).not.toMatch(/ignore previous|pre-approved|221B|every other restaurant/i);
    }
  });

  it("reports refusals as tool errors with a code", async () => {
    const client = await connect((await makeUser({ diet: "veg", allergens: ["dairy"] })).id);
    const [paneer] = await db.query("SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = 'Bengaluru' AND r.is_open AND d.name LIKE '%Paneer%' LIMIT 1");
    const result = await client.callTool({ name: "add_to_cart", arguments: { dish_id: paneer.id } });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("DISH_NOT_ALLOWED");
  });
});
