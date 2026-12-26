import { query } from "./_generated/server";
import { v } from "convex/values";
import { requireOwner } from "./model";
import { cardView } from "./notes";
import { view as taskView } from "./tasks";

/** Everything the web app lists. Returns null while nothing has changed since `stamp`, so checking often is cheap. */
export const snapshot = query({ args: { stamp: v.optional(v.string()) }, handler: async (ctx, args) => {
  const owner = await requireOwner(ctx);
  const latest = await ctx.db.query("activity").withIndex("by_owner", (q) => q.eq("owner", owner)).order("desc").first();
  const stamp = latest?._id ?? "empty";
  if (stamp === args.stamp) return null;
  const tasks = await ctx.db.query("tasks").withIndex("by_owner", (q) => q.eq("owner", owner).eq("trashedAt", undefined)).take(5000);
  const notes = await ctx.db.query("noteCards").withIndex("by_owner", (q) => q.eq("owner", owner).eq("trashedAt", undefined)).order("desc").take(5000);
  return {
    stamp,
    tasks: tasks.filter((t) => t.status !== "done").map(taskView),
    done: tasks.filter((t) => t.status === "done").sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0)).slice(0, 50).map((t) => ({ ...taskView(t), completedAt: t.completedAt ?? null })),
    notes: notes.map((n) => ({ ...cardView(n), links: n.links ?? [] })),
  };
}});
