import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { fail, requireOwner, text } from "./model";

export const MAX_FILE = 20_000_000; // Convex's limit for one upload through an HTTP endpoint
const view = (f: { _id: string; name: string; type: string; size: number }) => ({ id: f._id, name: f.name, type: f.type, size: f.size });

export const uploadUrl = mutation({ args: {}, handler: async (ctx) => { await requireOwner(ctx); return ctx.storage.generateUploadUrl(); } });
export const byHash = query({ args: { hash: v.string() }, handler: async (ctx, { hash }) => {
  const owner = await requireOwner(ctx);
  const file = await ctx.db.query("files").withIndex("by_hash", (q) => q.eq("owner", owner).eq("hash", hash)).first();
  return file && view(file);
}});
/** Records an upload as this owner's. */
export const add = mutation({ args: { storageId: v.id("_storage"), name: v.string(), type: v.string(), hash: v.string() }, handler: async (ctx, args) => {
  const owner = await requireOwner(ctx);
  const stored = await ctx.db.system.get(args.storageId);
  if (!stored || (await ctx.db.query("files").withIndex("by_storage", (q) => q.eq("storageId", args.storageId)).first())) return fail("Not found: no such upload");
  if (stored.size > MAX_FILE) fail("Files can be at most 20 MB");
  if (!/^[0-9a-f]{64}$/.test(args.hash)) fail("hash must be SHA-256 hex");
  const same = await ctx.db.query("files").withIndex("by_hash", (q) => q.eq("owner", owner).eq("hash", args.hash)).first();
  if (same) { await ctx.storage.delete(args.storageId); return view(same); }
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(args.type) ? args.type.toLowerCase() : "application/octet-stream";
  const id = await ctx.db.insert("files", { owner, storageId: args.storageId, name: text(args.name.replace(/[\r\n]/g, " ").trim().slice(0, 200).replace(/[\uD800-\uDBFF]$/, "") || "file", "Name", 200), type, size: stored.size, hash: args.hash });
  return view((await ctx.db.get(id))!);
}});
export const get = query({ args: { id: v.string() }, handler: async (ctx, { id }) => {
  const owner = await requireOwner(ctx), normal = ctx.db.normalizeId("files", id), file = normal && (await ctx.db.get(normal));
  if (!file || file.owner !== owner) return null;
  return { ...view(file), storageId: file.storageId };
}});
