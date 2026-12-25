import { z } from "zod";
import { createUser } from "@/lib/auth";
import { profileSchema, readBody, route, startSession } from "@/lib/http";

const schema = profileSchema.extend({
  email: z.email().max(200),
  password: z.string().min(8, "Use at least 8 characters").max(200),
});

export const POST = route(async (request) => {
  const { email, password, ...profile } = await readBody(request, schema);
  const user = await createUser(profile, { email, password });
  await startSession(user.id);
  return { user };
});
