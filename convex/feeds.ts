import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { fail, requireOwner, text } from "./model";

export const list = query({ args: {}, handler: async (ctx) => {
  const owner = await requireOwner(ctx);
  return (await ctx.db.query("calendarFeeds").withIndex("by_owner", (q) => q.eq("owner", owner)).collect()).filter((f) => f.revokedAt === undefined)
    .map((f) => ({ id: f._id, name: f.name, includeTasks: f.includeTasks, createdAt: f._creationTime, lastUsedAt: f.lastUsedAt ?? null }));
}});
export const create = mutation({
  args: { hash: v.string(), name: v.string(), includeTasks: v.boolean() },
  handler: async (ctx, args) => {
    const owner = await requireOwner(ctx);
    if (!/^[0-9a-f]{64}$/.test(args.hash)) fail("hash must be SHA-256 hex");
    await ctx.db.insert("calendarFeeds", { hash: args.hash, owner, name: text(args.name, "Name", 100), includeTasks: args.includeTasks });
    return null;
  },
});
export const revoke = mutation({ args: { id: v.string() }, handler: async (ctx, args) => {
  const owner = await requireOwner(ctx);
  const id = ctx.db.normalizeId("calendarFeeds", args.id);
  const feed = id && (await ctx.db.get(id));
  if (!feed || feed.owner !== owner) return fail("Not found: no such calendar link");
  await ctx.db.patch(feed._id, { revokedAt: Date.now() });
  return null;
}});

// Internal: the secret in the link is the only credential, checked in http.ts.
export const read = internalQuery({ args: { hash: v.string() }, handler: async (ctx, { hash }) => {
  const feed = await ctx.db.query("calendarFeeds").withIndex("by_hash", (q) => q.eq("hash", hash)).unique();
  if (!feed || feed.revokedAt !== undefined) return null;
  const events = await ctx.db.query("events").withIndex("by_owner", (q) => q.eq("owner", feed.owner).eq("trashedAt", undefined)).take(5000);
  const tasks = feed.includeTasks ? await ctx.db.query("tasks").withIndex("by_owner", (q) => q.eq("owner", feed.owner).eq("trashedAt", undefined)).take(5000) : [];
  return {
    id: feed._id, name: feed.name,
    events: events.map((e) => ({ id: e._id, title: e.title, description: e.description, location: e.location, allDay: e.allDay, start: e.start, end: e.end, timeZone: e.timeZone, recurrence: e.recurrence, updatedAt: e.updatedAt })),
    tasks: tasks.flatMap((t) => (t.dueDate && t.status !== "done" ? [{ id: t._id, title: t.title, description: t.description, dueDate: t.dueDate, updatedAt: t.updatedAt }] : [])),
  };
}});
export const used = internalMutation({ args: { id: v.id("calendarFeeds") }, handler: async (ctx, { id }) => { await ctx.db.patch(id, { lastUsedAt: Date.now() }); return null; } });
