import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { ConvexHttpClient } from "convex/browser";
import { httpRouter } from "convex/server";
import { dateIn, sha256, signOwner } from "../lib/token";
import { createServer, type Backend } from "../mcp/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";

const refuse = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message } }), { status, headers: { "content-type": "application/json", ...headers } });

/** Stateless MCP over HTTP. The access token picks the owner; data calls then go through the same verified-identity checks as everything else. */
const mcp = httpAction(async (ctx, request) => {
  const secret = /^Bearer (luma_[A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  const token = secret ? await ctx.runMutation(internal.tokens.authenticate, { hash: await sha256(secret) }) : null;
  if (!token) return refuse(401, "Missing, invalid or revoked Luma access token", { "www-authenticate": "Bearer" });
  if (request.method !== "POST") return refuse(405, "Use POST", { allow: "POST" });
  const body = await request.text();
  if (body.length > 2_000_000) return refuse(413, "Request too large");

  let client: Promise<Backend> | undefined;
  const connect = async () => {
    const convex = new ConvexHttpClient(process.env.CONVEX_CLOUD_URL!, { logger: false });
    convex.setAuth(await signOwner(atob(process.env.LUMA_SIGNING_KEY!), token.subject, "5m"));
    return convex as unknown as Backend;
  };
  const server = createServer({ backend: () => (client ??= connect()), today: () => dateIn(token.timeZone), actor: token.name });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(new Request(request.url, { method: "POST", headers: request.headers, body }));
});

const http = httpRouter();
for (const method of ["GET", "POST", "DELETE"] as const) http.route({ path: "/mcp", method, handler: mcp });
export default http;
