import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { ConvexHttpClient } from "convex/browser";
import { httpRouter } from "convex/server";
import { ConvexError } from "convex/values";
import { addDays, toICS } from "../lib/calendar";
import { dateIn, sha256, signOwner } from "../lib/token";
import { createServer, type Backend } from "../mcp/server";
import { api, internal } from "./_generated/api";
import { MAX_FILE } from "./files";
import { httpAction, type ActionCtx } from "./_generated/server";

const refuse = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message } }), { status, headers: { "content-type": "application/json", ...headers } });

async function authenticate(ctx: ActionCtx, request: Request) {
  const secret = /^Bearer (luma_[A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  return secret ? await ctx.runMutation(internal.tokens.authenticate, { hash: await sha256(secret) }) : null;
}
/** Data calls go through the same verified-identity checks as everything else. */
async function connect(subject: string) {
  const convex = new ConvexHttpClient(process.env.CONVEX_CLOUD_URL!, { logger: false });
  convex.setAuth(await signOwner(atob(process.env.LUMA_SIGNING_KEY!), subject, "5m"));
  return convex as unknown as Backend;
}

/** Stateless MCP over HTTP. The access token picks the owner. */
const mcp = httpAction(async (ctx, request) => {
  const token = await authenticate(ctx, request);
  if (!token) return refuse(401, "Missing, invalid or revoked Luma access token", { "www-authenticate": "Bearer" });
  if (request.method !== "POST") return refuse(405, "Use POST", { allow: "POST" });
  const body = await request.text();
  if (body.length > 2_000_000) return refuse(413, "Request too large");

  let client: Promise<Backend> | undefined;
  const server = createServer({ backend: () => (client ??= connect(token.subject)), today: () => dateIn(token.timeZone), timeZone: () => token.timeZone, actor: token.name });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(new Request(request.url, { method: "POST", headers: request.headers, body }));
});

const queries = { snapshot: api.web.snapshot, note: api.notes.get, notes: api.notes.find, events: api.events.find, event: api.events.get, feeds: api.feeds.list };
const mutations = {
  createTasks: api.tasks.create, updateTasks: api.tasks.update, createNote: api.notes.create, updateNote: api.notes.update, moveFolder: api.notes.moveFolder,
  createEvents: api.events.create, updateEvents: api.events.update, setTrashed: api.workspace.setTrashed, createFeed: api.feeds.create, revokeFeed: api.feeds.revoke,
};
const own = <T extends object>(from: T, key: unknown) => (typeof key === "string" && Object.hasOwn(from, key) ? from[key as keyof T] : undefined);

/** What the web app's server calls. Same tokens as MCP; only the functions above can be reached. */
const web = httpAction(async (ctx, request) => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  const token = await authenticate(ctx, request);
  if (!token) return json(401, { error: "Signed out" });
  const text = await request.text();
  if (text.length > 2_000_000) return json(413, { error: "Too large to save" });
  let call: { fn?: unknown; args?: unknown };
  try { call = JSON.parse(text); } catch { return json(400, { error: "Bad request" }); }
  const query = own(queries, call?.fn), mutation = own(mutations, call?.fn);
  if (!query && !mutation) return json(400, { error: "Unknown function" });
  const args = { ...(call.args as object) } as Record<string, unknown>;
  if (mutation && !/Feed$/.test(call.fn as string)) args.actor = token.name;
  if (call.fn === "updateTasks") args.today = dateIn(token.timeZone);
  try {
    const db = await connect(token.subject);
    return json(200, { value: query ? await db.query(query, args as never) : await db.mutation(mutation!, args as never) });
  } catch (cause) {
    if (cause instanceof ConvexError) return json(409, { error: String(cause.data) });
    console.error(`[luma] web ${String(call.fn)} failed`, cause);
    return json(500, { error: "Luma could not complete this. It may not have been saved." });
  }
});

/** Images and files in notes. The same tokens as everything else; the owner is checked by the functions called. */
const upload = httpAction(async (ctx, request) => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  const token = await authenticate(ctx, request);
  if (!token) return json(401, { error: "Signed out" });
  const bytes = await request.arrayBuffer();
  if (!bytes.byteLength) return json(400, { error: "This file is empty" });
  if (bytes.byteLength > MAX_FILE) return json(413, { error: "Files can be at most 20 MB" });
  const type = request.headers.get("content-type") ?? "application/octet-stream";
  let name = "file";
  try { name = decodeURIComponent(request.headers.get("x-file-name") ?? "file"); } catch { /* keep the default */ }
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const db = await connect(token.subject), known = await db.query(api.files.byHash, { hash });
  if (known) return json(200, { value: known });
  const storageId = await ctx.storage.store(new Blob([bytes], { type }));
  try { return json(200, { value: await db.mutation(api.files.add, { storageId, name, type, hash }) }); }
  catch (cause) { await ctx.storage.delete(storageId); console.error("[luma] upload failed", cause); return json(500, { error: "Luma could not keep this file." }); }
});
const download = httpAction(async (ctx, request) => {
  const token = await authenticate(ctx, request);
  if (!token) return new Response("Signed out", { status: 401 });
  const file = await (await connect(token.subject)).query(api.files.get, { id: new URL(request.url).pathname.split("/").pop()! });
  const blob = file && (await ctx.storage.get(file.storageId));
  if (!blob) return new Response("Not found", { status: 404 });
  return new Response(blob, { headers: { "content-type": file.type, "x-file-name": encodeURIComponent(file.name), "cache-control": "private, no-store" } });
});

/** A calendar file for Apple Calendar and others. They cannot send a token, so the secret is in the link; it can only read the calendar. */
const feed = httpAction(async (ctx, request) => {
  const missing = () => new Response("Not found", { status: 404 });
  const secret = /\/feed\/([A-Za-z0-9_-]{43})\.ics$/.exec(new URL(request.url).pathname)?.[1];
  const found = secret ? await ctx.runQuery(internal.feeds.read, { hash: await sha256(secret) }) : null;
  if (!found) return missing();
  await ctx.runMutation(internal.feeds.used, { id: found.id });
  const today = new Date().toISOString().slice(0, 10);
  return new Response(toICS(found.name, found.events, found.tasks, addDays(today, -365), addDays(today, 550)), {
    headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, no-store", "content-disposition": 'inline; filename="luma.ics"' },
  });
});

const http = httpRouter();
for (const method of ["GET", "POST", "DELETE"] as const) http.route({ path: "/mcp", method, handler: mcp });
http.route({ path: "/app", method: "POST", handler: web });
http.route({ path: "/files", method: "POST", handler: upload });
http.route({ pathPrefix: "/files/", method: "GET", handler: download });
http.route({ pathPrefix: "/feed/", method: "GET", handler: feed });
export default http;
