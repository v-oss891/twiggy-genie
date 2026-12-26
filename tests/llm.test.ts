import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, expect, it } from "vitest";
import { complete } from "../src/lib/llm";

let server: Server;
const asked: string[] = [];

beforeAll(async () => {
  server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const { model } = JSON.parse(raw);
    asked.push(model);
    if (model === "silent-model") return; // accepts the request and never answers
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: "hello" } }] })}\n\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  process.env.LLM_BASE_URL = `http://localhost:${(server.address() as any).port}`;
  process.env.LLM_API_KEY = "test";
  process.env.LLM_MODELS = "silent-model,good-model";
  process.env.LLM_FIRST_BYTE_MS = "100";
});
afterAll(() => { server.closeAllConnections(); server.close(); });

it("moves on from a model that stays silent and tries it last next time", async () => {
  const ask = () => complete([{ role: "user", content: "hi" }], [], () => {});
  expect(await ask()).toMatchObject({ content: "hello", model: "good-model" });
  expect(asked).toEqual(["silent-model", "good-model"]);
  await ask();
  expect(asked).toEqual(["silent-model", "good-model", "good-model"]);
});
