import { issueToken } from "@/lib/auth";
import { currentUser, route } from "@/lib/http";

/** Creates an MCP token for the logged-in user. It is shown once and only its hash is stored. */
export const POST = route(async (request) => ({ token: await issueToken((await currentUser(request)).id, "mcp") }));
