import { updateProfile } from "@/lib/auth";
import { currentUser, profileSchema, readBody, route } from "@/lib/http";

export const GET = route(async (request) => ({ user: await currentUser(request) }));

export const PUT = route(async (request) => {
  const user = await currentUser(request);
  return { user: await updateProfile(user.id, await readBody(request, profileSchema)) };
});
