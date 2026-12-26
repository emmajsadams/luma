import { internalMutation } from "./_generated/server";
import { v } from "convex/values";
/** Deletes data left by evals. Matches only their throwaway owners; run repeatedly until it returns 0. */
export const purgeEvals = internalMutation({ args: { olderThanMs: v.number() }, handler: async (ctx, { olderThanMs }) => {
  const cutoff = Date.now() - olderThanMs;
  let deleted = 0;
  for (const table of ["tasks", "notes", "events", "calendarFeeds", "handoffs", "activity"] as const)
    for (const row of await ctx.db.query(table).withIndex("by_owner", (q) => q.gte("owner", "https://mcp.luma.invalid|eval-").lt("owner", "https://mcp.luma.invalid|eval.")).take(500))
      if (row._creationTime < cutoff) { await ctx.db.delete(row._id); deleted++; }
  return deleted;
}});
