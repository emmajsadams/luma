import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { date, fail, getOwned, list as strings, log, ownedIds, requireOwner, text } from "./model";
import { view as taskView } from "./tasks";
import { view as eventView } from "./events";
import { syncCard } from "./notes";

const itemType = v.union(v.literal("task"), v.literal("note"), v.literal("event"));
const handoffView = (h: Doc<"handoffs">) => ({
  id: h._id, goal: h.goal, summary: h.summary, decisions: h.decisions, nextSteps: h.nextSteps, openQuestions: h.openQuestions,
  taskIds: h.taskIds, noteIds: h.noteIds, from: h.from, status: h.status, outcome: h.outcome ?? null, createdAt: new Date(h._creationTime).toISOString(),
});

export const overview = query({ args: { today: v.string() }, handler: async (ctx, { today }) => {
  const owner = await requireOwner(ctx);
  date(today);
  const tasks = (await ctx.db.query("tasks").withIndex("by_owner", (q) => q.eq("owner", owner).eq("trashedAt", undefined)).take(5000)).filter((t) => t.status !== "done");
  const notes = await ctx.db.query("noteCards").withIndex("by_owner", (q) => q.eq("owner", owner).eq("trashedAt", undefined)).order("desc").take(5000);
  const handoffs = await ctx.db.query("handoffs").withIndex("by_owner", (q) => q.eq("owner", owner).eq("status", "open")).order("desc").take(10);
  // A summary, so it stays small: most urgent first, with totals so a cut-off list never looks complete.
  const due = (test: (d: string) => boolean) => {
    const all = tasks.filter((t) => t.dueDate && test(t.dueDate)).sort((a, b) => a.priority - b.priority || a.dueDate!.localeCompare(b.dueDate!));
    return { total: all.length, tasks: all.slice(0, 25).map((t) => ({ id: t._id, title: t.title, dueDate: t.dueDate!, priority: t.priority, project: t.project ?? null, repeats: t.recurrence !== undefined })) };
  };
  const projects: Record<string, number> = {};
  for (const t of tasks) if (t.project) projects[t.project] = (projects[t.project] ?? 0) + 1;
  return {
    openTasks: tasks.length, overdue: due((d) => d < today), dueToday: due((d) => d === today),
    projects: Object.entries(projects).map(([name, openTasks]) => ({ name, openTasks })),
    noteFolders: [...new Set(notes.flatMap((n) => n.folder ?? []))].sort(),
    recentNotes: notes.slice(0, 5).map((n) => ({ id: n.noteId, title: n.title })),
    openHandoffs: handoffs.map((h) => ({ id: h._id, goal: h.goal, from: h.from })),
  };
}});

export const setTrashed = mutation({
  args: { type: itemType, id: v.string(), trashed: v.boolean(), actor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const owner = await requireOwner(ctx);
    const table = ({ task: "tasks", note: "notes", event: "events" } as const)[args.type];
    const item = await getOwned(ctx, owner, table, args.id, { trashed: !args.trashed });
    if (!args.trashed && item.trashedAt === undefined) fail("This item is not in the trash");
    await ctx.db.patch(item._id, { trashedAt: args.trashed ? Date.now() : undefined, updatedAt: Date.now(), version: item.version + 1 });
    if (args.type === "note") await syncCard(ctx, item._id as Id<"notes">);
    await log(ctx, owner, args.actor, `${args.type}.${args.trashed ? "trashed" : "restored"}`, item);
    return { id: item._id, title: item.title, trashed: args.trashed };
  },
});

export const saveHandoff = mutation({
  args: {
    goal: v.string(), summary: v.string(), decisions: v.optional(v.array(v.string())), nextSteps: v.array(v.string()), openQuestions: v.optional(v.array(v.string())),
    taskIds: v.optional(v.array(v.string())), noteIds: v.optional(v.array(v.string())), actor: v.string(), requestId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const owner = await requireOwner(ctx);
    if (args.requestId) {
      const prior = await ctx.db.query("handoffs").withIndex("by_request", (q) => q.eq("owner", owner).eq("requestKey", args.requestId)).unique();
      if (prior) return handoffView(prior);
    }
    const goal = text(args.goal, "Goal", 1000);
    const id = await ctx.db.insert("handoffs", {
      owner, goal, summary: text(args.summary, "Summary", 20000), decisions: strings(args.decisions, "Decision", 2000), nextSteps: strings(args.nextSteps, "Next step", 2000),
      openQuestions: strings(args.openQuestions, "Open question", 2000), taskIds: await ownedIds(ctx, owner, "tasks", args.taskIds), noteIds: await ownedIds(ctx, owner, "notes", args.noteIds),
      from: text(args.actor, "Actor", 100), status: "open", requestKey: args.requestId,
    });
    await log(ctx, owner, args.actor, "handoff.saved", { _id: id, title: goal });
    return handoffView((await ctx.db.get(id))!);
  },
});
/** The named handoff, or the newest open one, with current state of everything it links to. */
export const getHandoff = query({ args: { id: v.optional(v.string()) }, handler: async (ctx, args) => {
  const owner = await requireOwner(ctx);
  const open = await ctx.db.query("handoffs").withIndex("by_owner", (q) => q.eq("owner", owner).eq("status", "open")).order("desc").take(10);
  const id = args.id && ctx.db.normalizeId("handoffs", args.id);
  const handoff = args.id ? (id ? await ctx.db.get(id) : null) : open[0];
  if (args.id && handoff?.owner !== owner) fail(`Not found: no handoff with id "${args.id}"`);
  if (!handoff) return { handoff: null, tasks: [], notes: [], otherOpen: [], currentState: null };
  const tasks = (await Promise.all(handoff.taskIds.map((t) => ctx.db.get(t)))).flatMap((t) => (t?.owner === owner ? [taskView(t)] : []));
  const notes = (await Promise.all(handoff.noteIds.map((n) => ctx.db.get(n)))).flatMap((n) => (n?.owner === owner ? [{ id: n._id, title: n.title, trashed: n.trashedAt !== undefined }] : []));
  const done = tasks.filter((t) => t.status === "done").map((t) => `"${t.title}"`);
  const currentState = `The handoff text is a snapshot from when it was saved. The linked tasks are live and take precedence.${done.length ? ` Already done: ${done.join(", ")}; skip any next step that covers these.` : ""}`;
  return { currentState, handoff: handoffView(handoff), tasks, notes, otherOpen: open.filter((h) => h._id !== handoff._id).map((h) => ({ id: h._id, goal: h.goal, from: h.from })) };
}});
export const closeHandoff = mutation({ args: { id: v.string(), outcome: v.string(), actor: v.optional(v.string()) }, handler: async (ctx, args) => {
  const owner = await requireOwner(ctx);
  const id = ctx.db.normalizeId("handoffs", args.id);
  const handoff = id && (await ctx.db.get(id));
  if (!handoff || handoff.owner !== owner) return fail(`Not found: no handoff with id "${args.id}"`);
  if (handoff.status === "closed") fail("This handoff is already closed");
  await ctx.db.patch(handoff._id, { status: "closed", outcome: text(args.outcome, "Outcome", 5000) });
  await log(ctx, owner, args.actor, "handoff.closed", { _id: handoff._id, title: handoff.goal });
  return handoffView((await ctx.db.get(handoff._id))!);
}});

export const activity = query({ args: { limit: v.optional(v.number()) }, handler: async (ctx, args) => {
  const owner = await requireOwner(ctx);
  const rows = await ctx.db.query("activity").withIndex("by_owner", (q) => q.eq("owner", owner)).order("desc").take(Math.min(Math.max(1, Math.floor(args.limit ?? 30)), 200));
  return rows.map((r) => ({ at: new Date(r._creationTime).toISOString(), actor: r.actor, action: r.action, itemId: r.itemId, title: r.title }));
}});
/** Everything the caller owns: a backup, and what the evals diff. */
export const exportAll = query({ args: {}, handler: async (ctx) => {
  const owner = await requireOwner(ctx);
  const tasks = await ctx.db.query("tasks").withIndex("by_owner", (q) => q.eq("owner", owner)).collect();
  const notes = await ctx.db.query("notes").withIndex("by_owner", (q) => q.eq("owner", owner)).collect();
  const handoffs = await ctx.db.query("handoffs").withIndex("by_owner", (q) => q.eq("owner", owner)).collect();
  const events = await ctx.db.query("events").withIndex("by_owner", (q) => q.eq("owner", owner)).collect();
  return {
    tasks: tasks.map(taskView),
    notes: notes.map((n) => ({ id: n._id, title: n.title, body: n.body, folder: n.folder ?? null, tags: n.tags, version: n.version, trashed: n.trashedAt !== undefined })),
    handoffs: handoffs.map(handoffView),
    events: events.map(eventView),
  };
}});
