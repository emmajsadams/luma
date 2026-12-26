import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { checkVersion, fail, getOwned, list as strings, log, requireOwner, text } from "./model";

const MAX_BODY = 500_000;
export const summary = (n: Doc<"notes">) => ({
  id: n._id, title: n.title, folder: n.folder ?? null, tags: n.tags, preview: n.body.slice(0, 200),
  updatedAt: new Date(n.updatedAt).toISOString(), version: n.version, trashed: n.trashedAt !== undefined, pinned: n.pinned ?? false,
});
export const cardView = (c: Doc<"noteCards">) => ({
  id: c.noteId, title: c.title, folder: c.folder ?? null, tags: c.tags, preview: c.preview,
  updatedAt: new Date(c.updatedAt).toISOString(), version: c.version, trashed: c.trashedAt !== undefined, pinned: c.pinned ?? false,
});
/** Notes link to each other as [Title](/notes?id=ID). */
const linksIn = (body: string) => [...new Set([...body.matchAll(/\/notes\?id=([a-z0-9]{20,40})/g)].map((m) => m[1]))].slice(0, 500);
/** Call after every change to a note, so lists show it. */
export async function syncCard(ctx: MutationCtx, id: Id<"notes">) {
  const note = (await ctx.db.get(id))!, old = await ctx.db.query("noteCards").withIndex("by_note", (q) => q.eq("noteId", id)).unique();
  const card = { owner: note.owner, noteId: id, title: note.title, folder: note.folder, tags: note.tags, preview: note.body.slice(0, 200), pinned: note.pinned, links: linksIn(note.body), trashedAt: note.trashedAt, updatedAt: note.updatedAt, version: note.version };
  if (old) await ctx.db.replace(old._id, card); else await ctx.db.insert("noteCards", card);
}
export const searchable = (n: Pick<Doc<"notes">, "title" | "body" | "folder" | "tags">) => [n.title, n.folder, ...n.tags, n.body].filter(Boolean).join("\n");

export const find = query({
  args: { text: v.optional(v.string()), folder: v.optional(v.string()), tag: v.optional(v.string()), trashed: v.optional(v.boolean()), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const owner = await requireOwner(ctx);
    const limit = Math.min(Math.max(1, Math.floor(args.limit ?? 20)), 100);
    const search = args.text?.trim();
    let partial = false, read = 0;
    const searched: ReturnType<typeof summary>[] = [];
    // Best matches first, stopping before Convex's limit on how much one query may read (each note's text is stored twice).
    if (search) for await (const n of ctx.db.query("notes").withSearchIndex("search", (q) => q.search("searchText", search).eq("owner", owner))) {
      searched.push(summary(n));
      read += 2 * new TextEncoder().encode(n.searchText).length;
      if (searched.length === 100 || read > 6_000_000) { partial = true; break; }
    }
    const rows = search ? searched
      : (await ctx.db.query("noteCards").withIndex("by_owner", (q) => (args.trashed ? q.eq("owner", owner).gt("trashedAt", 0) : q.eq("owner", owner).eq("trashedAt", undefined))).order("desc").take(5000)).map(cardView);
    const folder = args.folder?.toLowerCase();
    const matches = rows.filter((n) =>
      n.trashed === (args.trashed ?? false) &&
      (!folder || n.folder?.toLowerCase() === folder || n.folder?.toLowerCase().startsWith(`${folder}/`)) &&
      (!args.tag || n.tags.some((t) => t.toLowerCase() === args.tag!.toLowerCase())));
    const page = { notes: matches.slice(0, limit), total: matches.length, truncated: matches.length > limit, ...(partial ? { partial } : {}) };
    if (!search || args.trashed) return page;
    // Search matches words, not meaning: "wifi" misses a note titled "Guest network". Show what it may have missed.
    const found = new Set(matches.map((n) => n.id));
    const recent = await ctx.db.query("noteCards").withIndex("by_owner", (q) => q.eq("owner", owner).eq("trashedAt", undefined)).order("desc").take(200);
    const others = recent.filter((n) => !found.has(n.noteId)).slice(0, 40).map((n) => ({ id: n.noteId, title: n.title }));
    return others.length ? { ...page, hint: "Search matches exact words only. If no result above clearly answers the question, check these other recent notes.", otherNotes: others } : page;
  },
});
export const get = query({ args: { id: v.string() }, handler: async (ctx, { id }) => {
  const owner = await requireOwner(ctx), note = await getOwned(ctx, owner, "notes", id);
  const cards = await ctx.db.query("noteCards").withIndex("by_owner", (q) => q.eq("owner", owner).eq("trashedAt", undefined)).take(5000);
  return { ...summary(note), preview: undefined, body: note.body, linkedFrom: cards.filter((c) => c.noteId !== note._id && c.links?.includes(note._id)).map((c) => ({ id: c.noteId, title: c.title })) };
}});
/** "Work / Luma/" and "Work/Luma" are the same folder. */
export const tidyFolder = (value: string) => value.split("/").map((part) => part.trim()).filter(Boolean).join("/");
const folderPath = (value: string) => text(tidyFolder(value), "Folder", 300);
export const create = mutation({
  args: { title: v.string(), body: v.string(), folder: v.optional(v.string()), tags: v.optional(v.array(v.string())), actor: v.optional(v.string()), requestId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const owner = await requireOwner(ctx);
    if (args.requestId) {
      const prior = await ctx.db.query("notes").withIndex("by_request", (q) => q.eq("owner", owner).eq("requestKey", args.requestId)).unique();
      if (prior) return summary(prior);
    }
    if (args.body.length > MAX_BODY) fail(`Body must be at most ${MAX_BODY} characters`);
    const fields = { title: text(args.title, "Title", 500), body: args.body, folder: args.folder ? folderPath(args.folder) : undefined, tags: strings(args.tags, "Tag", 100) };
    const id = await ctx.db.insert("notes", { ...fields, owner, updatedAt: Date.now(), version: 1, requestKey: args.requestId, searchText: searchable(fields) });
    const note = (await ctx.db.get(id))!;
    await syncCard(ctx, id);
    await log(ctx, owner, args.actor, "note.created", note);
    return summary(note);
  },
});
export const update = mutation({
  args: {
    id: v.string(), title: v.optional(v.string()), folder: v.optional(v.union(v.string(), v.null())), tags: v.optional(v.array(v.string())), pinned: v.optional(v.boolean()),
    body: v.optional(v.string()), append: v.optional(v.string()), replace: v.optional(v.object({ old: v.string(), new: v.string() })),
    expectedVersion: v.optional(v.number()), actor: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const owner = await requireOwner(ctx);
    const note = await getOwned(ctx, owner, "notes", args.id);
    checkVersion(note, args.expectedVersion);
    if ([args.body, args.append, args.replace].filter((x) => x !== undefined).length > 1) fail("Use only one of body, append or replace");
    const change: Partial<Doc<"notes">> = {};
    if (args.title !== undefined) change.title = text(args.title, "Title", 500);
    if (args.folder !== undefined) change.folder = args.folder === null ? undefined : folderPath(args.folder);
    if (args.tags !== undefined) change.tags = strings(args.tags, "Tag", 100);
    if (args.pinned !== undefined) change.pinned = args.pinned || undefined;
    if (args.body !== undefined) change.body = args.body;
    if (args.append !== undefined) change.body = note.body ? `${note.body.replace(/\n+$/, "")}\n\n${args.append}` : args.append;
    if (args.replace) {
      const count = args.replace.old ? note.body.split(args.replace.old).length - 1 : 0;
      if (count !== 1) fail(`replace.old must match exactly once; it matched ${count} times. Read the note and copy the text exactly`);
      change.body = note.body.replace(args.replace.old, () => args.replace!.new);
    }
    if (!Object.keys(change).length) fail("Nothing to change");
    if ((change.body?.length ?? 0) > MAX_BODY) fail(`Body must be at most ${MAX_BODY} characters`);
    const next = { ...note, ...change };
    await ctx.db.patch(note._id, { ...change, searchText: searchable(next), ...(change.title !== undefined || change.body !== undefined ? { updatedAt: Date.now() } : {}), version: note.version + 1 });
    await syncCard(ctx, note._id);
    await log(ctx, owner, args.actor, "note.updated", next);
    return summary((await ctx.db.get(note._id))!);
  },
});
/** Renames or moves a folder with everything in it. Large folders take several calls: while `more` is true, repeat with the `after` it returned, or notes already moved may be moved twice. */
export const moveFolder = mutation({ args: { from: v.string(), to: v.union(v.string(), v.null()), after: v.optional(v.number()), actor: v.optional(v.string()) }, handler: async (ctx, args) => {
  const owner = await requireOwner(ctx), from = folderPath(args.from), to = args.to === null ? null : folderPath(args.to);
  if (to === from) return { moved: 0, more: false };
  if (to?.startsWith(`${from}/`)) fail("A folder cannot be moved into itself");
  const cards = (await ctx.db.query("noteCards").withIndex("by_owner", (q) => q.eq("owner", owner)).take(5000))
    .filter((c) => c._creationTime > (args.after ?? 0) && (c.folder === from || c.folder?.startsWith(`${from}/`))).sort((a, b) => a._creationTime - b._creationTime);
  let moved = 0, size = 0, after = 0;
  for (const card of cards) {
    if ((moved >= 200 || size > 1_500_000) && card._creationTime > after) return { moved, more: true, after }; // well inside what one Convex call may read and write
    const note = (await ctx.db.get(card.noteId))!, folder = [to, card.folder!.slice(from.length + 1)].filter(Boolean).join("/") || undefined;
    if (folder && folder.length > 300) fail("Folder must be at most 300 characters");
    await ctx.db.patch(note._id, { folder, searchText: searchable({ ...note, folder }), version: note.version + 1 });
    await syncCard(ctx, note._id);
    if (!moved) await log(ctx, owner, args.actor, "folder.moved", { _id: note._id, title: `${from} to ${to ?? "no folder"}` });
    moved++; size += note.searchText.length; after = card._creationTime;
  }
  return { moved, more: false };
}});
