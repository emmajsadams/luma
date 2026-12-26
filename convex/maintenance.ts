import { internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { searchable, syncCard, tidyFolder } from "./notes";
/** Deletes data left by evals. Matches only their throwaway owners; run repeatedly until it returns 0. */
export const purgeEvals = internalMutation({ args: { olderThanMs: v.number() }, handler: async (ctx, { olderThanMs }) => {
  const cutoff = Date.now() - olderThanMs;
  let deleted = 0;
  // Notes can be large, so as many as one call may read, found through their list entries.
  let read = 0;
  for (const card of await ctx.db.query("noteCards").withIndex("by_owner", (q) => q.gte("owner", "https://mcp.luma.invalid|eval-").lt("owner", "https://mcp.luma.invalid|eval.")).take(500)) {
    if (card._creationTime >= cutoff) continue;
    if (read > 5_000_000) return deleted;
    const note = await ctx.db.get(card.noteId);
    if (note) { read += 2 * new TextEncoder().encode(note.searchText).length; await ctx.db.delete(note._id); }
    await ctx.db.delete(card._id); deleted++;
  }
  for (const table of ["tasks", "events", "calendarFeeds", "handoffs", "activity"] as const)
    for (const row of await ctx.db.query(table).withIndex("by_owner", (q) => q.gte("owner", "https://mcp.luma.invalid|eval-").lt("owner", "https://mcp.luma.invalid|eval.")).take(500))
      if (row._creationTime < cutoff) { await ctx.db.delete(row._id); deleted++; }
  for (const file of await ctx.db.query("files").withIndex("by_owner", (q) => q.gte("owner", "https://mcp.luma.invalid|eval-").lt("owner", "https://mcp.luma.invalid|eval.")).take(100))
    if (file._creationTime < cutoff) { await ctx.storage.delete(file.storageId); await ctx.db.delete(file._id); deleted++; }
  return deleted;
}});
/** Adds the list entry for notes saved before those existed, and tidies folder names such as "Work / Old/", which moving a folder would miss. Safe to repeat; returns the next cursor, or null when done. */
export const fillNoteCards = internalMutation({ args: { cursor: v.optional(v.union(v.string(), v.null())) }, handler: async (ctx, { cursor }) => {
  const page = await ctx.db.query("notes").paginate({ cursor: cursor ?? null, numItems: 5 }); // few at a time, because notes can be large
  for (const note of page.page) {
    const folder = note.folder === undefined ? undefined : tidyFolder(note.folder) || undefined;
    if (folder !== note.folder) await ctx.db.patch(note._id, { folder, searchText: searchable({ ...note, folder }) });
    await syncCard(ctx, note._id);
  }
  return page.isDone ? null : page.continueCursor;
}});
