import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";

// Internal: reachable only from Luma's own server code and the deployment owner's CLI.
export const create = internalMutation({
  args: { hash: v.string(), subject: v.string(), name: v.string(), timeZone: v.string() },
  handler: async (ctx, args) => {
    if (!/^[0-9a-f]{64}$/.test(args.hash)) throw new Error("hash must be SHA-256 hex; never send the token itself");
    new Intl.DateTimeFormat("en-US", { timeZone: args.timeZone }); // throws on an unknown zone
    await ctx.db.insert("accessTokens", args);
    return null;
  },
});
export const authenticate = internalMutation({
  args: { hash: v.string() },
  handler: async (ctx, { hash }) => {
    const token = await ctx.db.query("accessTokens").withIndex("by_hash", (q) => q.eq("hash", hash)).unique();
    if (!token || token.revokedAt !== undefined) return null;
    if (Date.now() - (token.lastUsedAt ?? 0) > 3600_000) await ctx.db.patch(token._id, { lastUsedAt: Date.now() });
    return { subject: token.subject, name: token.name, timeZone: token.timeZone };
  },
});
export const list = internalQuery({ args: {}, handler: async (ctx) =>
  (await ctx.db.query("accessTokens").collect()).map((t) => ({ name: t.name, subject: t.subject, timeZone: t.timeZone, created: new Date(t._creationTime).toISOString(), lastUsed: t.lastUsedAt ? new Date(t.lastUsedAt).toISOString() : null, revoked: t.revokedAt !== undefined })) });
export const revoke = internalMutation({ args: { name: v.string() }, handler: async (ctx, { name }) => {
  const live = (await ctx.db.query("accessTokens").collect()).filter((t) => t.name === name && t.revokedAt === undefined);
  for (const t of live) await ctx.db.patch(t._id, { revokedAt: Date.now() });
  return live.length;
}});
