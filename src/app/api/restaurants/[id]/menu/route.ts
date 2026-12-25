import { getMenu } from "@/lib/catalog";
import { currentUser, route } from "@/lib/http";

export const GET = route<{ params: Promise<{ id: string }> }>(async (request, { params }) =>
  getMenu(await currentUser(request), (await params).id));
