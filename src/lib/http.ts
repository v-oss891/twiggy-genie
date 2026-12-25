import { cookies } from "next/headers";
import { z } from "zod";
import { issueToken, userFromToken, type User } from "./auth";
import { AppError } from "./errors";

const COOKIE = "twiggy_session";

/** Wraps a route handler so that expected errors become clean JSON and bugs do not leak details. */
export function route<C = unknown>(handler: (request: Request, context: C) => Promise<unknown>) {
  return async (request: Request, context: C): Promise<Response> => {
    try {
      const result = await handler(request, context);
      return result instanceof Response ? result : Response.json(result ?? { ok: true });
    } catch (error) {
      return errorResponse(error);
    }
  };
}

export function errorResponse(error: unknown): Response {
  if (error instanceof AppError) {
    return Response.json({ error: { code: error.code, message: error.message, ...error.details } }, { status: error.status });
  }
  console.error(error);
  return Response.json({ error: { code: "INTERNAL", message: "Something went wrong." } }, { status: 500 });
}

export async function readBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  return validate(schema, await request.json().catch(() => undefined));
}

export function validate<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new AppError("INVALID_INPUT", [issue.path.join("."), issue.message].filter(Boolean).join(": "));
  }
  return parsed.data;
}

export function bearerToken(request: Request): string | undefined {
  return request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
}

/** The web app sends a cookie. API clients can send the same kind of token as a bearer header. */
export async function currentUser(request: Request): Promise<User> {
  return userFromToken(bearerToken(request) ?? (await cookies()).get(COOKIE)?.value);
}

export async function startSession(userId: string) {
  (await cookies()).set(COOKIE, await issueToken(userId, "session"), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 30 * 24 * 3600,
  });
}

export async function endSession(): Promise<string | undefined> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  jar.delete(COOKIE);
  return token;
}

export const profileSchema = z.object({
  name: z.string().trim().max(60).optional(),
  diet: z.string().default("nonveg"),
  allergens: z.array(z.string().max(40)).max(20).default([]),
  budget: z.number().int().positive().max(100_000).nullish(),
  city: z.string().default("Bengaluru"),
  area: z.string().optional(),
  address: z.string().max(120).optional(),
});

/** Formats one server-sent event. */
export const sse = (data: unknown) => new TextEncoder().encode(`data: ${JSON.stringify(data)}\n\n`);
export const SSE_HEADERS = { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform" };
