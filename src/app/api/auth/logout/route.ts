import { revokeToken } from "@/lib/auth";
import { endSession, route } from "@/lib/http";

export const POST = route(async () => {
  const token = await endSession();
  if (token) await revokeToken(token);
});
