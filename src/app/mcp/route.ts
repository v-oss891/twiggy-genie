import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { userFromToken } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { bearerToken, errorResponse } from "@/lib/http";
import { buildMcpServer } from "@/lib/mcp";

export const maxDuration = 60;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id",
  "access-control-expose-headers": "mcp-session-id, www-authenticate",
};

function withCors(response: Response, extra: Record<string, string> = {}): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries({ ...CORS, ...extra })) headers.set(name, value);
  return new Response(response.body, { status: response.status, headers });
}

/**
 * Streamable HTTP, stateless: every request carries its token and gets its own server, so any
 * serverless instance can answer it. All state (cart, confirmations, orders) is in Postgres.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await userFromToken(bearerToken(request));
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await buildMcpServer(user.id).connect(transport);
    return withCors(await transport.handleRequest(request));
  } catch (error) {
    const unauthorized = error instanceof AppError && error.status === 401;
    return withCors(errorResponse(error), unauthorized ? { "www-authenticate": 'Bearer realm="twiggy"' } : {});
  }
}

/** A stateless server has no stream to resume and no session to end. The spec asks for 405 here. */
const notAllowed = () => withCors(Response.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Use POST" } }, { status: 405 }), { allow: "POST" });
export const GET = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS = () => withCors(new Response(null, { status: 204 }));
