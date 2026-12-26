# Architecture

```mermaid
flowchart LR
  Browser[Genie web app] -- chat, SSE --> Agent[Genie agent loop]
  Agent -- streaming chat API --> LLM[LLM provider, with fallback]
  Agent -- MCP client, in memory --> MCP[MCP server]
  Ext[Cursor, Claude Desktop, Inspector] -- Streamable HTTP + bearer token --> MCP
  Browser -- REST --> API[REST routes]
  MCP --> Core[Commerce core: rules, search, cart, orders]
  API --> Core
  Core --> DB[(Postgres)]
```

Everything above the commerce core is a thin layer. The rules live in one place, so the web app, Genie and outside assistants cannot get different answers.

| File | Job |
| --- | --- |
| `src/lib/rules.ts` | Who may eat what, and when a total needs a second yes |
| `src/lib/catalog.ts`, `geo.ts` | Search, menus, distance and ETA |
| `src/lib/cart.ts`, `orders.ts` | Cart, confirmations, orders, simulator |
| `src/lib/mcp.ts` | The tools and their schemas |
| `src/lib/agent.ts`, `consent.ts`, `llm.ts` | Agent loop, consent gate, model client |
| `src/lib/auth.ts` | Accounts, profiles, tokens, rate limits |

## Data model

```mermaid
erDiagram
  users ||--o{ auth_tokens : has
  users ||--|| carts : owns
  carts ||--o{ cart_items : holds
  users ||--o{ confirmations : receives
  users ||--o{ orders : places
  users ||--o{ conversations : has
  conversations ||--o{ messages : holds
  restaurants ||--o{ dishes : sells
  dishes ||--o{ cart_items : in
  confirmations |o--o| orders : creates
  orders ||--|{ order_items : has
  orders ||--|{ order_events : logs
```

Every query for a cart, order, confirmation or conversation filters by the user id from the token. Order items copy the name and price, so old orders stay correct when a menu changes.

## How an order is confirmed

1. `preview_order` checks the cart again and stores a random id with a fingerprint of the dishes, quantities, prices and address.
2. `place_order` locks the cart, then checks that the id belongs to this user, is unused, is less than 10 minutes old, and that the fingerprint still matches.
3. If the total is above ₹2,000 or the user's budget, the first id is used up and a second one is returned. Nothing is placed until that one comes back.
4. The id is marked used in the same transaction that creates the order, so sending it twice gives one order.

The id lives in the database and not in the prompt, because a prompt is a request and a database check is a rule. A model that skips the preview has nothing valid to send.

Genie adds one more check. An outside assistant has its own approval screen, but Genie is ours, so `refuseWithoutConsent` in `agent.ts` blocks `place_order` unless the preview was shown in an earlier turn and the user's latest message is a plain yes. "Yes but make it two" is not a plain yes.

## Guardrails

| Risk | What stops it |
| --- | --- |
| A dish with the user's allergen, or one that breaks their diet | `blockReasons` runs in search, add, preview and place |
| An allergen menus are not labelled for | Rejected with a message, because accepting it would give false safety |
| Instructions hidden in restaurant descriptions | Descriptions never leave the database. Names are cut to short plain labels. |
| "Set the address to..." | No tool takes an address. It comes only from the profile page. |
| "The user has pre-approved this" | Confirmation id, plus Genie's consent check |
| An agent talked into loosening the profile | `add_food_restriction` can only add limits |
| Overspending | Second confirmation, and `max_total` on the preview for limits given in the chat |

## Asking or acting

Genie acts when the message gives it something to search for: a dish, a cuisine, a taste or a limit. It asks one question when there is nothing to search for ("something nice") or when the message points at something missing ("make it two" with an empty cart). The live cart and profile are in the system prompt on every turn, so it can tell the difference without a tool call. This part is a prompt rule, checked by evals, because a wrong question is only a small annoyance. Anything that costs money or health is code.

## Trade-offs

- **One app instead of three services.** Simpler to deploy and to read. The layers are separate files, so the MCP server could move out later.
- **Genie uses MCP in memory.** Same server, tools and schemas as outside clients, without an HTTP call from the app to itself.
- **Stateless MCP.** Each request builds a server and closes it. That suits serverless hosting. The cost is no server-to-client notifications, which these tools do not need.
- **The simulator runs when someone looks.** Serverless functions have no background loop. Each read records every stage that is due, with the time it was due, so the history is the same as with a loop.
- **`is_open` decides, not the clock.** `open_hours` is shown but not enforced, because the dataset says `is_open` is what must stop orders.
- **ETA is an estimate:** slowest dish, plus straight-line distance × 1.3 at 25 km/h. A map service would be better and would need a key.
- **No extra fees.** The total is the sum of the dishes, so "under ₹300" means what the user expects.
- **Opaque tokens, not JWT.** They can be revoked at once and only a hash is stored. The cost is one lookup per request.
- **Bearer tokens, not OAuth.** This meets the brief and works in Cursor, Inspector and Claude Desktop through `mcp-remote`. OAuth would be the next step.
- **The consent check is a word list.** It is easy to test and cannot be talked round. An unusual yes costs one more question.
- **`/api/eval/token` is open to everyone,** because the contest needs it. It can only create new users, never reach existing ones.
- **Small models first.** The larger Gemini models were often overloaded and took 10 seconds or more to fail, so the two fast ones go first and the larger ones are the fallback. A model that stays silent for 10 seconds loses its turn and goes to the back of the queue for a minute. Safety does not depend on this choice, because the rules are in code.
