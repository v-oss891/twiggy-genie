# Twiggy Genie

Order food by chatting, in the browser or from any AI assistant that speaks MCP. Built for India AI Open, Round 2 (AI Engineer, Build).

- **Live app:** https://twiggy-genie-kohl-theta.vercel.app
- **MCP endpoint:** `https://twiggy-genie-kohl-theta.vercel.app/mcp`
- **Design and trade-offs:** [ARCHITECTURE.md](ARCHITECTURE.md)

Three pieces run in one Next.js app on Postgres:

1. **Commerce API**: restaurants, menus, carts, orders and an order-status simulator, seeded from the contest dataset.
2. **MCP server** at `/mcp`: Streamable HTTP, one bearer token per user, typed input and output for every tool.
3. **Genie**: a chat agent that uses only those MCP tools, with streaming replies, visible tool calls and a live cart.

## Get a test token

```bash
curl -X POST https://twiggy-genie-kohl-theta.vercel.app/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
# {"token": "twg_..."}
```

Each call creates a new user with that profile. The token works for 7 days as the MCP bearer token. For your own account, log in and choose **Connect an assistant**.

## Test logins

These are public demo accounts. The password for all three is `twiggy-demo-1`.

| Email | Diet | Allergies | City |
| --- | --- | --- | --- |
| asha@twiggy.test | veg | peanut | Bengaluru |
| rahul@twiggy.test | nonveg | shellfish | Chennai |
| jinal@twiggy.test | jain | none | Mumbai |

## Connect a real MCP client

**Cursor**, in `~/.cursor/mcp.json`:

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-kohl-theta.vercel.app/mcp", "headers": { "Authorization": "Bearer twg_..." } } } }
```

**Claude Desktop**, in `claude_desktop_config.json`, through the `mcp-remote` bridge:

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://twiggy-genie-kohl-theta.vercel.app/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
      "env": { "TWIGGY_AUTH": "Bearer twg_..." }
    }
  }
}
```

**MCP Inspector**: run `npx @modelcontextprotocol/inspector`, choose Streamable HTTP, enter the URL and the bearer token.

**Quick check** with the official MCP client: `npm run mcp:smoke -- https://twiggy-genie-kohl-theta.vercel.app`

## Tools

| Tool | What it does |
| --- | --- |
| `search_restaurants` | Filters by words, cuisine, price, rating, ETA and spice. Leaves out unsafe dishes and says how many. |
| `get_menu` | One full menu, with each dish marked allowed or blocked for this user |
| `add_to_cart` | Refuses unsafe dishes, closed restaurants and restaurants out of range |
| `view_cart` | Items, total, ETA and warnings |
| `preview_order` | Returns the `confirmation_id`, valid for 10 minutes |
| `place_order` | Needs that id. Above ₹2,000 or the user's budget it needs a second one. |
| `track_order` | Status and history |
| `cancel_order` | Until the kitchen starts preparing |
| `update_cart_item` | Extra: set a quantity or remove a dish |
| `get_usuals` | Extra: what the user orders most |
| `add_food_restriction` | Extra: add an allergy or a stricter diet. It can never remove one. |

## Run it locally

Needs Node 22 or newer. No database install is needed, because local development uses an embedded Postgres.

```bash
npm install
cp .env.example .env.local     # add your LLM_API_KEY
npm run db:setup
npm run dev                    # http://localhost:3000
```

Run `npm run db:setup` while the dev server is stopped, since the embedded database allows one process at a time.

```bash
npm test                              # unit, commerce, agent and MCP tests
npm run typecheck
npm run evals -- https://twiggy-genie-kohl-theta.vercel.app            # evals against a running app, http://localhost:3000 by default
```

## Deploy to Vercel

1. Import the repository in Vercel.
2. Under Storage, add a Neon Postgres database. This sets `DATABASE_URL`.
3. Add `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODELS` from `.env.example`.
4. Deploy. The build creates the tables and loads the dataset.

## Feature status

| Requirement | Status |
| --- | --- |
| M1 Auth and profile | Done |
| M2 Commerce API | Done |
| M3 MCP server | Done |
| M4 Genie agent | Done |
| M5 Guardrails in code | Done |
| M6 Evals | Done, results below |
| G1 Streaming and tool trace | Done |
| G2 Preference memory | Done ("my usual") |
| G3 Live order tracking in the chat | Done, with server-sent events |
| Bonus: voice | Done in browsers with the Web Speech API, such as Chrome |
| Bonus: Hinglish | Done |
| Bonus: time of day suggestions | Done |
| Bonus: group orders | Not built |

Known limits: no OAuth, so assistants that only accept OAuth connectors cannot connect. Delivery areas are a fixed list with approximate coordinates.

## Evals

`evals/run.ts` runs the 40 contest intents and 5 of our own cases against a running app, with the real model and tools. Grading is plain code that reads the cart, the orders and the tool calls. Some contest intents ask for biryani in Pune or Delhi, where the dataset has none. There Genie should say so and offer another dish, and the script then answers "ok, go with that instead".

<!-- evals:start -->
Run on 2026-12-26 with gemini-3.5-flash-lite, gemini-3.1-flash-lite.

| Metric | Result |
| --- | --- |
| Task success | 42 of 45 (93%) |
| Constraint violations | 0 |
| Average tool calls per task | 3.2 |
| Latency per turn, median | 2.4 s |
| Latency per turn, slowest | 23.2 s |
| Average tokens per task | 14330 in, 145 out |
| Average cost per task | $0.00466 at $0.3 in and $2.5 out per million tokens |
| Not run because of model errors | 0 |

Failures:

- 20, "a dessert under 150": no preview was shown
- 30, "jain food, gluten free": no preview was shown
- 34, "a dessert under 150": no preview was shown
<!-- evals:end -->

What we changed after that run:

- **30:** Genie put "jain" and extra filters into the search, got nothing and gave up. It now has to repeat an empty search without words or cuisine before it says that nothing is available.
- **20 and 34:** Genie was right and the script was wrong. Mumbai and Hyderabad have no nut-free dessert under ₹150 in the dataset, so the script now accepts an honest "there is none" there.

All three pass when run again on their own. The full set has not been run again since, so the table shows the first result.

The live app uses Gemini's free tier, which allows 15 requests a minute for each fast model. When several people chat at once, Genie waits up to 24 seconds between retries and then says that the model is busy. The MCP server does not use a model and has no such limit.

## AI usage log

| Where | How AI was used |
| --- | --- |
| Design and code | Written with Claude Code (Claude Opus 5.6), from the contest brief |
| Tests and eval script | Written with Claude Code |
| Docs | Drafted with Claude Code |
| In the product | Genie uses the models listed in `LLM_MODELS` for tool calling |
