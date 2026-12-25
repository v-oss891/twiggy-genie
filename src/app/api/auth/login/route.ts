import { z } from "zod";
import { checkLogin } from "@/lib/auth";
import { readBody, route, startSession } from "@/lib/http";

export const POST = route(async (request) => {
  const { email, password } = await readBody(request, z.object({ email: z.string().max(200), password: z.string().max(200) }));
  const user = await checkLogin(email, password);
  await startSession(user.id);
  return { user };
});
