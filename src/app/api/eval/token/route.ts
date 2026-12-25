import { createUser, issueToken } from "@/lib/auth";
import { profileSchema, readBody, route } from "@/lib/http";

/** Required by the contest: makes a fresh user with this profile and returns a token for /mcp. */
export const POST = route(async (request) => {
  const user = await createUser(await readBody(request, profileSchema));
  return { token: await issueToken(user.id, "eval") };
});
