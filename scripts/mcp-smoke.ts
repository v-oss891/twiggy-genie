/**
 * Checks a running server the way the contest does: gets a test token, connects with a real MCP client
 * over HTTP and orders. Usage: npm run mcp:smoke -- https://your-app.vercel.app
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const check = (label: string, passed: boolean) => {
  console.log(passed ? "ok  " : "FAIL", label);
  if (!passed) process.exitCode = 1;
};

const unauthorized = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
check("a request without a token gets 401", unauthorized.status === 401);

const response = await fetch(`${base}/api/eval/token`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }),
});
const { token } = await response.json();
check("the eval endpoint returns a token", typeof token === "string");

const client = new Client({ name: "smoke", version: "1.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
  const result = await client.callTool({ name, arguments: args });
  return { failed: Boolean(result.isError), ...(result.structuredContent as object ?? JSON.parse((result.content as any)[0].text)) };
};

check("tools are listed", (await client.listTools()).tools.length >= 8);
check("the menu of R001 has 25 dishes", (await call("get_menu", { restaurant_id: "R001" })).dishes.length === 25);
const found = await call("search_restaurants", { min_spice: 3, max_price: 300, max_eta_minutes: 30 });
check("search finds something spicy under 300 in 30 minutes", found.restaurants.length > 0);
check("the cart accepts D0001", (await call("add_to_cart", { dish_id: "D0001" })).total === 343);
check("an order without a preview is refused", (await call("place_order", { confirmation_id: "made-up" })).failed);
const preview = await call("preview_order");
const order = await call("place_order", { confirmation_id: preview.confirmation_id });
check("the previewed order is placed", order.status === "PLACED");
check("the order can be tracked", (await call("track_order", { order_id: order.order_id })).order_id === order.order_id);
check("the order can be cancelled", (await call("cancel_order", { order_id: order.order_id })).status === "CANCELLED");
await client.close();
