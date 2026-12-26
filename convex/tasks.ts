import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { v, type Infer } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { checkVersion, date, fail, getOwned, list as strings, log, nextDue, ownedIds, reminder, requireOwner, shiftReminder, text } from "./model";
import { recurrence, status } from "./schema";

const nullable = <T extends Parameters<typeof v.optional>[0]>(value: T) => v.optional(v.union(value, v.null()));
const fields = {
  description: v.optional(v.string()),
  priority: v.optional(v.number()),
  dueDate: nullable(v.string()),
  remindAt: nullable(v.string()),
  recurrence: nullable(recurrence),
  project: nullable(v.string()),
  labels: v.optional(v.array(v.string())),
  parentId: nullable(v.string()),
  noteIds: v.optional(v.array(v.string())),
};
const createInput = v.object({ title: v.string(), ...fields });
const updateInput = v.object({ id: v.string(), title: v.optional(v.string()), status: v.optional(status), expectedVersion: v.optional(v.number()), ...fields });
type Fields = Partial<Omit<Infer<typeof updateInput>, "id" | "status" | "expectedVersion">>;

export const view = (t: Doc<"tasks">) => ({
  id: t._id, title: t.title, description: t.description, status: t.status, priority: t.priority,
  dueDate: t.dueDate ?? null, remindAt: t.remindAt ?? null, recurrence: t.recurrence ?? null, project: t.project ?? null, labels: t.labels,
  parentId: t.parentId ?? null, noteIds: t.noteIds, version: t.version, trashed: t.trashedAt !== undefined,
});

/** Validates only the fields supplied. null clears a field (stored as undefined). */
async function clean(ctx: QueryCtx, owner: string, input: Fields, self?: Doc<"tasks">) {
  const out: Partial<Doc<"tasks">> = {};
  if (input.title !== undefined) out.title = text(input.title, "Title", 500);
  if (input.description !== undefined) out.description = text(input.description, "Description", 20000, false);
  if (input.priority !== undefined) {
    if (![1, 2, 3, 4].includes(input.priority)) fail("Priority must be 1 (urgent), 2, 3 or 4 (none)");
    out.priority = input.priority;
  }
  if (input.dueDate !== undefined) out.dueDate = input.dueDate === null ? undefined : date(input.dueDate);
  if (input.remindAt !== undefined) out.remindAt = input.remindAt === null ? undefined : reminder(input.remindAt);
  if (input.recurrence !== undefined) {
    const every = input.recurrence?.every;
    if (every !== undefined && (!Number.isInteger(every) || every < 1 || every > 365)) fail("recurrence.every must be a whole number from 1 to 365");
    if (input.recurrence?.unit === "weekday" && every !== 1) fail("Weekday recurrence only supports every: 1");
    out.recurrence = input.recurrence ?? undefined;
  }
  if (input.project !== undefined) out.project = input.project === null ? undefined : text(input.project, "Project", 200);
  if (input.labels !== undefined) out.labels = strings(input.labels, "Label", 100);
  if (input.noteIds !== undefined) out.noteIds = await ownedIds(ctx, owner, "notes", input.noteIds);
  if (input.parentId !== undefined) {
    let parent = input.parentId === null ? undefined : await getOwned(ctx, owner, "tasks", input.parentId);
    out.parentId = parent?._id;
    for (let depth = 0; parent; depth++) {
      if (parent._id === self?._id || depth > 20) fail("A task cannot be nested inside itself or more than 20 levels deep");
      parent = parent.parentId ? (await ctx.db.get(parent.parentId)) ?? undefined : undefined;
    }
  }
  const recurs = "recurrence" in out ? out.recurrence : self?.recurrence;
  if (recurs && !("dueDate" in out ? out.dueDate : self?.dueDate)) fail("A recurring task needs a dueDate");
  return out;
}
const searchable = (t: Pick<Doc<"tasks">, "title" | "description" | "project" | "labels">) => [t.title, t.description, t.project, ...t.labels].filter(Boolean).join("\n");

async function insert(ctx: MutationCtx, owner: string, input: Infer<typeof createInput>, actor?: string, requestKey?: string) {
  if (requestKey) {
    const prior = await ctx.db.query("tasks").withIndex("by_request", (q) => q.eq("owner", owner).eq("requestKey", requestKey)).unique();
    if (prior) return prior;
  }
  const base = { description: "", priority: 4, labels: [], noteIds: [], ...(await clean(ctx, owner, input)), title: text(input.title, "Title", 500) };
  const id = await ctx.db.insert("tasks", { ...base, owner, status: "todo", updatedAt: Date.now(), version: 1, requestKey, searchText: searchable(base) });
  const task = (await ctx.db.get(id))!;
  await log(ctx, owner, actor, "task.created", task);
  return task;
}
async function patch(ctx: MutationCtx, task: Doc<"tasks">, change: Partial<Doc<"tasks">>, action: string, actor?: string) {
  const next = { ...task, ...change };
  await ctx.db.patch(task._id, { ...change, searchText: searchable(next), updatedAt: Date.now(), version: task.version + 1 });
  await log(ctx, task.owner, actor, action, next);
  return (await ctx.db.get(task._id))!;
}
/** Completing a recurring task moves it to its next date instead of closing it. */
function completion(task: Doc<"tasks">, today?: string): Partial<Doc<"tasks">> {
  if (task.recurrence && task.dueDate)
    return { status: "todo", dueDate: nextDue(task.dueDate, task.recurrence, date(today ?? new Date().toISOString().slice(0, 10))), completedAt: Date.now() };
  return { status: "done", completedAt: Date.now() };
}

export const find = query({
  args: {
    text: v.optional(v.string()), status: v.optional(v.union(status, v.literal("open"), v.literal("any"))),
    project: v.optional(v.string()), label: v.optional(v.string()), parentId: v.optional(v.string()),
    dueFrom: v.optional(v.string()), dueTo: v.optional(v.string()), noDueDate: v.optional(v.boolean()),
    trashed: v.optional(v.boolean()), limit: v.optional(v.number()), offset: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const owner = await requireOwner(ctx);
    const limit = Math.min(Math.max(1, Math.floor(args.limit ?? 50)), 200);
    const offset = Math.max(0, Math.floor(args.offset ?? 0));
    if (args.dueFrom) date(args.dueFrom);
    if (args.dueTo) date(args.dueTo);
    const search = args.text?.trim();
    const rows = search
      ? await ctx.db.query("tasks").withSearchIndex("search", (q) => q.search("searchText", search).eq("owner", owner)).take(500)
      : await ctx.db.query("tasks").withIndex("by_owner", (q) => q.eq("owner", owner)).take(5000);
    const want = args.status ?? "open";
    const matches = rows.filter((t) =>
      (t.trashedAt !== undefined) === (args.trashed ?? false) &&
      (want === "any" || (want === "open" ? t.status !== "done" : t.status === want)) &&
      (!args.project || t.project?.toLowerCase() === args.project.toLowerCase()) &&
      (!args.label || t.labels.some((l) => l.toLowerCase() === args.label!.toLowerCase())) &&
      (!args.parentId || t.parentId === args.parentId) &&
      (!args.dueFrom || (t.dueDate !== undefined && t.dueDate >= args.dueFrom)) &&
      (!args.dueTo || (t.dueDate !== undefined && t.dueDate <= args.dueTo)) &&
      (!args.noDueDate || t.dueDate === undefined));
    if (!search) matches.sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.priority - b.priority);
    const page = { tasks: matches.slice(offset, offset + limit).map(view), total: matches.length, truncated: matches.length > offset + limit };
    if (matches.length || !(args.project || args.label)) return page;
    // "Writing tasks" may mean a project or a label. An empty result for the wrong one looks like "you have none", so say what exists.
    const all = await ctx.db.query("tasks").withIndex("by_owner", (q) => q.eq("owner", owner).eq("trashedAt", undefined)).take(5000);
    const names = (values: string[]) => [...new Set(values)].sort().slice(0, 50).join(", ") || "none";
    return { ...page, hint: `No match with these filters. Projects in use: ${names(all.flatMap((t) => t.project ?? []))}. Labels in use: ${names(all.flatMap((t) => t.labels))}.` };
  },
});
export const create = mutation({
  args: { tasks: v.array(createInput), actor: v.optional(v.string()), requestId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const owner = await requireOwner(ctx);
    if (!args.tasks.length || args.tasks.length > 50) fail("Create 1 to 50 tasks at a time");
    const made = [];
    for (const [i, task] of args.tasks.entries()) made.push(view(await insert(ctx, owner, task, args.actor, args.requestId && `${args.requestId}:${i}`)));
    return made;
  },
});
export const update = mutation({
  args: { updates: v.array(updateInput), actor: v.optional(v.string()), today: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const owner = await requireOwner(ctx);
    if (!args.updates.length || args.updates.length > 50) fail("Update 1 to 50 tasks at a time");
    const changed = [];
    for (const { id, status: next, expectedVersion, ...input } of args.updates) {
      const task = await getOwned(ctx, owner, "tasks", id);
      checkVersion(task, expectedVersion);
      const change = await clean(ctx, owner, input, task);
      if (next === "done" && task.status !== "done") Object.assign(change, completion({ ...task, ...change }, args.today));
      else if (next && next !== task.status) Object.assign(change, { status: next, completedAt: undefined });
      // A reminder follows its due date. One given in this call belongs to the date given with it, so only completion moves it.
      const from = input.remindAt === undefined ? task.dueDate : (input.dueDate ?? task.dueDate);
      const { dueDate: to, remindAt } = { ...task, ...change };
      if (remindAt && from && to && from !== to) change.remindAt = shiftReminder(remindAt, from, to);
      if (!Object.keys(change).length) fail(`Nothing to change on task "${id}"`);
      changed.push(view(await patch(ctx, task, change, next === "done" ? "task.completed" : "task.updated", args.actor)));
    }
    return changed;
  },
});

// Web UI operations
export const list = query({ args: {}, handler: async (ctx) => {
  const owner = await requireOwner(ctx);
  const rows = await ctx.db.query("tasks").withIndex("by_owner", (q) => q.eq("owner", owner).eq("trashedAt", undefined)).order("desc").collect();
  return rows.map((t) => ({ _id: t._id, title: t.title, done: t.status === "done", dueDate: t.dueDate }));
}});
export const add = mutation({ args: { title: v.string(), dueDate: v.optional(v.string()) }, handler: async (ctx, args) =>
  (await insert(ctx, await requireOwner(ctx), args))._id });
export const toggle = mutation({ args: { id: v.id("tasks") }, handler: async (ctx, { id }) => {
  const task = await getOwned(ctx, await requireOwner(ctx), "tasks", id);
  if (task.status === "done") await patch(ctx, task, { status: "todo", completedAt: undefined }, "task.updated");
  else await patch(ctx, task, completion(task), "task.completed");
}});
export const remove = mutation({ args: { id: v.id("tasks") }, handler: async (ctx, { id }) => {
  await patch(ctx, await getOwned(ctx, await requireOwner(ctx), "tasks", id), { trashedAt: Date.now() }, "task.trashed");
}});
