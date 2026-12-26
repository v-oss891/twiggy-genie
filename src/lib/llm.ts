/** A small streaming client for any OpenAI-compatible chat API, with fallback between models. */

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  /** Gemini puts its thought signature here and needs it sent back unchanged. */
  extra_content?: unknown;
}
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ToolSpec {
  type: "function";
  function: { name: string; description?: string; parameters: unknown };
}
export interface Completion {
  content: string;
  toolCalls: ToolCall[];
  usage: { input: number; output: number };
  model: string;
  /** Time spent waiting for rate limits, so evals can report it apart from real latency. */
  waitedMs: number;
}

interface Target {
  baseUrl: string;
  apiKey: string;
  model: string;
}

function targets(): Target[] {
  return ["LLM", "LLM2"].flatMap((prefix) => {
    const baseUrl = process.env[`${prefix}_BASE_URL`]?.replace(/\/$/, "");
    const apiKey = process.env[`${prefix}_API_KEY`];
    const models = (process.env[`${prefix}_MODELS`] ?? "").split(",").map((m) => m.trim()).filter(Boolean);
    return baseUrl && apiKey ? models.map((model) => ({ baseUrl, apiKey, model })) : [];
  });
}

export class LlmUnavailable extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A busy model often accepts the request and then stays silent, so the next one gets its turn after this long. */
const firstByteMs = () => Number(process.env.LLM_FIRST_BYTE_MS ?? 10_000);
const STREAM_MS = 60_000;
/** A model that just failed goes to the back of the queue for this long. */
const COOLDOWN_MS = 60_000;
const failedAt = new Map<string, number>();

function healthyFirst(list: Target[]): Target[] {
  const cooling = (t: Target) => Date.now() - (failedAt.get(t.model) ?? 0) < COOLDOWN_MS;
  return [...list.filter((t) => !cooling(t)), ...list.filter(cooling)];
}

/** Tries each model in turn, then waits and tries them all again. */
export async function complete(messages: ChatMessage[], tools: ToolSpec[], onText: (text: string) => void): Promise<Completion> {
  const list = targets();
  if (!list.length) throw new LlmUnavailable("No model is configured. Set LLM_BASE_URL, LLM_API_KEY and LLM_MODELS.");
  const waits = (process.env.LLM_RETRY_WAITS ?? "0,4000,20000").split(",").map(Number);
  let lastError = "";
  let waitedMs = 0;
  for (const wait of waits) {
    if (wait) await sleep(wait);
    waitedMs += wait;
    for (const target of healthyFirst(list)) {
      const response = await request(target, messages, tools).catch((error) => String(error));
      if (typeof response !== "string" && response.ok) return { ...(await readStream(response, target.model, onText)), waitedMs };
      lastError = typeof response === "string" ? response : `${response.status} ${(await response.text()).slice(0, 900)}`;
      failedAt.set(target.model, Date.now());
      console.warn(`Model ${target.model} failed: ${lastError}`);
    }
  }
  throw new LlmUnavailable(lastError);
}

async function request(target: Target, messages: ChatMessage[], tools: ToolSpec[]) {
  const abort = new AbortController();
  let timer = setTimeout(() => abort.abort(new Error("no answer in time")), firstByteMs());
  const isGemini = target.baseUrl.includes("googleapis.com");
  const response = await fetch(`${target.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${target.apiKey}` },
    body: JSON.stringify({
      model: target.model,
      messages: messages.map((m) => adaptSignatures(m, isGemini)),
      tools,
      stream: true,
      stream_options: { include_usage: true },
      ...(isGemini && { reasoning_effort: "low" }),
    }),
    signal: abort.signal,
  }).finally(() => clearTimeout(timer));
  timer = setTimeout(() => abort.abort(new Error("the answer took too long")), STREAM_MS);
  timer.unref();
  return response;
}

/**
 * Gemini 3 rejects a tool call without a thought signature, and other providers reject the extra field.
 * A conversation can move between them after a fallback, so the history is adapted on each request.
 */
function adaptSignatures(message: ChatMessage, isGemini: boolean): ChatMessage {
  if (message.role !== "assistant" || !message.tool_calls) return message;
  return {
    ...message,
    tool_calls: message.tool_calls.map(({ extra_content, ...call }, index) => {
      if (!isGemini) return call;
      // This value is Google's documented placeholder for calls that came from another model.
      const placeholder = index === 0 ? { google: { thought_signature: "skip_thought_signature_validator" } } : undefined;
      const signature = extra_content ?? placeholder;
      return signature ? { ...call, extra_content: signature } : call;
    }),
  };
}

async function readStream(response: Response, model: string, onText: (text: string) => void) {
  const result: Omit<Completion, "waitedMs"> = { content: "", toolCalls: [], usage: { input: 0, output: 0 }, model };
  const byIndex = new Map<number, ToolCall>();
  const decoder = new TextDecoder();
  let buffer = "";

  const handle = (line: string) => {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    const chunk = JSON.parse(data);
    if (chunk.usage) result.usage = { input: chunk.usage.prompt_tokens ?? 0, output: chunk.usage.completion_tokens ?? 0 };
    const delta = chunk.choices?.[0]?.delta;
    if (delta?.content) {
      result.content += delta.content;
      onText(delta.content);
    }
    for (const part of delta?.tool_calls ?? []) {
      const index = part.index ?? 0;
      let call = byIndex.get(index);
      // Some providers send several calls with the same index, so a new id also starts a new call.
      if (!call || (part.id && part.id !== call.id)) {
        call = { id: part.id || `call_${crypto.randomUUID()}`, type: "function", function: { name: "", arguments: "" } };
        byIndex.set(index, call);
        result.toolCalls.push(call);
      }
      if (part.function?.name) call.function.name = part.function.name;
      if (part.function?.arguments) call.function.arguments += part.function.arguments;
      if (part.extra_content) call.extra_content = part.extra_content;
    }
  };

  for await (const bytes of response.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    lines.forEach(handle);
  }
  handle(buffer);
  return result;
}
