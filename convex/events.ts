import { mutation, query } from "./_generated/server";
import { v, type Infer } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { occurrences } from "../lib/calendar";
import { checkVersion, date, fail, getOwned, log, reminder, requireOwner, text } from "./model";
import { eventRecurrence } from "./schema";

const fields = {
  description: v.optional(v.string()), location: v.optional(v.string()), timeZone: v.optional(v.string()),
  recurrence: v.optional(v.union(eventRecurrence, v.null())),
};
const createInput = v.object({ title: v.string(), start: v.string(), end: v.optional(v.string()), ...fields });
const updateInput = v.object({ id: v.string(), title: v.optional(v.string()), start: v.optional(v.string()), end: v.optional(v.string()), expectedVersion: v.optional(v.number()), ...fields });

export const view = (e: Doc<"events">) => ({
  id: e._id, title: e.title, description: e.description, location: e.location, allDay: e.allDay, start: e.start, end: e.end,
  timeZone: e.timeZone, recurrence: e.recurrence ?? null, version: e.version, trashed: e.trashedAt !== undefined,
});

const timed = (value: string) => value.includes("T");
const point = (value: string) => (timed(value) ? reminder(value, "time") : date(value));
/** An hour later, for a timed event given no end. */
const hourAfter = (start: string) => new Date(Date.parse(`${start}:00Z`) + 3_600_000).toISOString().slice(0, 16);

/** Checks the whole event, because start, end, time zone and repeat only make sense together. */
function check(e: { title: string; description: string; location: string; start: string; end: string; timeZone: string; recurrence?: Infer<typeof eventRecurrence> }) {
  point(e.start); point(e.end);
  if (timed(e.start) !== timed(e.end)) fail("start and end must both be dates (all day) or both be times");
  if (e.end < e.start) fail("The event ends before it starts");
  if (timed(e.start) && e.end === e.start) fail("A timed event must end after it starts");
  if (Date.parse(e.end.slice(0, 10)) - Date.parse(e.start.slice(0, 10)) > 366 * 86_400_000) fail("An event can last at most a year");
  // Offsets such as +05:30 are accepted by Intl but are not names, and calendar files cannot hold them.
  try { if (!/^[A-Za-z]/.test(e.timeZone)) throw new Error(); new Intl.DateTimeFormat("en-US", { timeZone: e.timeZone }); } catch { fail(`Unknown time zone "${e.timeZone}": use a name such as America/Los_Angeles`); }
  const r = e.recurrence;
  if (r) {
    if (!Number.isInteger(r.every) || r.every < 1 || r.every > 365) fail("recurrence.every must be a whole number from 1 to 365");
    if (r.unit === "weekday" && r.every !== 1) fail("Weekday recurrence only supports every: 1");
    if (r.until && date(r.until) < e.start.slice(0, 10)) fail("recurrence.until is before the event starts");
  }
  return { ...e, title: text(e.title, "Title", 500), description: text(e.description, "Description", 20000, false), location: text(e.location, "Location", 500, false), allDay: !timed(e.start) };
}

/** One event as stored: for a repeating one, its first occurrence. */
export const get = query({ args: { id: v.string() }, handler: async (ctx, { id }) => ({ ...view(await getOwned(ctx, await requireOwner(ctx), "events", id)), series: null }) });

/** Occurrences between two days, soonest first. For a repeating event, start and end are that occurrence's and series holds the first one's. */
export const find = query({
  args: { from: v.string(), to: v.string(), text: v.optional(v.string()), trashed: v.optional(v.boolean()), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const owner = await requireOwner(ctx);
    date(args.from); date(args.to);
    if (args.to < args.from) fail("to is before from");
    if (Date.parse(args.to) - Date.parse(args.from) > 800 * 86_400_000) fail("Ask for at most about two years at a time");
    const words = args.text?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
    const rows = await ctx.db.query("events").withIndex("by_owner", (q) => (args.trashed ? q.eq("owner", owner).gt("trashedAt", 0) : q.eq("owner", owner).eq("trashedAt", undefined))).take(5000);
    const all = rows.filter((e) => { const body = `${e.title} ${e.description} ${e.location}`.toLowerCase(); return words.every((w) => body.includes(w)); })
      .flatMap((e) => occurrences(e, args.from, args.to).map((o) => ({ ...view(e), ...o, series: e.recurrence ? { start: e.start, end: e.end } : null })))
      .sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
    const limit = Math.min(Math.max(1, Math.floor(args.limit ?? 100)), 2000);
    return { events: all.slice(0, limit), total: all.length, truncated: all.length > limit };
  },
});

export const create = mutation({
  args: { events: v.array(createInput), timeZone: v.string(), actor: v.optional(v.string()), requestId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const owner = await requireOwner(ctx);
    if (!args.events.length || args.events.length > 50) fail("Create 1 to 50 events at a time");
    const made = [];
    for (const [i, input] of args.events.entries()) {
      const requestKey = args.requestId && `${args.requestId}:${i}`;
      const prior = requestKey && (await ctx.db.query("events").withIndex("by_request", (q) => q.eq("owner", owner).eq("requestKey", requestKey)).unique());
      if (prior) { made.push(view(prior)); continue; }
      point(input.start);
      const event = check({
        title: input.title, description: input.description ?? "", location: input.location ?? "", start: input.start,
        end: input.end ?? (timed(input.start) ? hourAfter(input.start) : input.start), timeZone: input.timeZone ?? args.timeZone, recurrence: input.recurrence ?? undefined,
      });
      const id = await ctx.db.insert("events", { ...event, owner, updatedAt: Date.now(), version: 1, requestKey: requestKey || undefined });
      const saved = (await ctx.db.get(id))!;
      await log(ctx, owner, args.actor, "event.created", saved);
      made.push(view(saved));
    }
    return made;
  },
});

export const update = mutation({
  args: { updates: v.array(updateInput), actor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const owner = await requireOwner(ctx);
    if (!args.updates.length || args.updates.length > 50) fail("Update 1 to 50 events at a time");
    const changed = [];
    for (const { id, expectedVersion, recurrence, ...input } of args.updates) {
      const event = await getOwned(ctx, owner, "events", id);
      checkVersion(event, expectedVersion);
      const given = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
      if (!Object.keys(given).length && recurrence === undefined) fail(`Nothing to change on event "${id}"`);
      if (input.start !== undefined && input.end === undefined) {
        // Moving the start alone keeps the length.
        point(input.start);
        const at = (value: string) => Date.parse(timed(value) ? `${value}:00Z` : value);
        given.end = timed(input.start) !== timed(event.start) ? (timed(input.start) ? hourAfter(input.start) : input.start)
          : new Date(at(input.start) + at(event.end) - at(event.start)).toISOString().slice(0, input.start.length);
      }
      const next = check({
        title: event.title, description: event.description, location: event.location, start: event.start, end: event.end, timeZone: event.timeZone, ...given,
        recurrence: recurrence === undefined ? event.recurrence : (recurrence ?? undefined),
      });
      await ctx.db.patch(event._id, { ...next, recurrence: next.recurrence, updatedAt: Date.now(), version: event.version + 1 });
      await log(ctx, owner, args.actor, "event.updated", { _id: event._id, title: next.title });
      changed.push(view((await ctx.db.get(event._id))!));
    }
    return changed;
  },
});
