import { ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

/** ConvexError messages reach clients, so they are written for the person or agent that must recover. */
export const fail = (message: string): never => { throw new ConvexError(message); };

/** Ownership comes only from the verified token, never from arguments. */
export async function requireOwner(ctx: QueryCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return fail("Unauthenticated");
  return identity.tokenIdentifier;
}

type Item = "tasks" | "notes" | "events";
export async function getOwned<T extends Item>(ctx: QueryCtx, owner: string, table: T, id: string, opts: { trashed?: boolean } = {}): Promise<Doc<T>> {
  const normal = ctx.db.normalizeId(table, id);
  const doc = normal ? ((await ctx.db.get(normal)) as Doc<T> | null) : null;
  const kind = table.slice(0, -1);
  if (!doc || doc.owner !== owner) return fail(`Not found: no ${kind} with id "${id}"`);
  if (doc.trashedAt !== undefined && !opts.trashed) return fail(`Not found: ${kind} "${id}" is in the trash; restore it first`);
  return doc;
}
export async function ownedIds<T extends Item>(ctx: QueryCtx, owner: string, table: T, ids: string[] = []): Promise<Id<T>[]> {
  const found = [];
  for (const id of new Set(ids)) found.push((await getOwned(ctx, owner, table, id))._id as Id<T>);
  return found;
}

export function text(value: string, name: string, max: number, required = true) {
  const trimmed = value.trim();
  if (required && !trimmed) fail(`${name} must not be blank`);
  if (trimmed.length > max) fail(`${name} must be at most ${max} characters`);
  return trimmed;
}
export const list = (values: string[] | undefined, name: string, max = 500, count = 50) => {
  if (values && values.length > count) fail(`${name} allows at most ${count} entries`);
  return [...new Set((values ?? []).map((value) => text(value, name, max)))];
};
export function date(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)
    fail(`Invalid date "${value}": use a real calendar date as YYYY-MM-DD`);
  return value;
}
export function reminder(value: string, what = "reminder") {
  const [, day] = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d$/.exec(value) ?? [];
  if (!day || new Date(`${day}T00:00:00Z`).toString() === "Invalid Date" || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day)
    fail(`Invalid ${what} "${value}": use a real local date and time as YYYY-MM-DDTHH:MM, without a time zone`);
  return value;
}
/** Moves a reminder by as many days as its due date moved, keeping the time. */
export function shiftReminder(remindAt: string, from: string, to: string) {
  const day = new Date(Date.parse(remindAt.slice(0, 10)) + Date.parse(to) - Date.parse(from));
  return day.toISOString().slice(0, 10) + remindAt.slice(10);
}
export function checkVersion(doc: { version: number }, expected?: number) {
  if (expected !== undefined && doc.version !== expected)
    fail(`Conflict: this item is now version ${doc.version}, not ${expected}. Read it again, then reapply your change`);
}
export async function log(ctx: MutationCtx, owner: string, actor: string | undefined, action: string, item: { _id: string; title: string }) {
  await ctx.db.insert("activity", { owner, actor: (actor ?? "web").slice(0, 100), action, itemId: item._id, title: item.title });
}

/** First occurrence after both the current due date and today. */
export function nextDue(due: string, rule: { every: number; unit: "day" | "weekday" | "week" | "month" }, today: string) {
  const start = new Date(due);
  for (let n = 1; n < 20000; n++) {
    const next = new Date(start);
    if (rule.unit === "month") {
      next.setUTCDate(1);
      next.setUTCMonth(start.getUTCMonth() + n * rule.every);
      const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
      next.setUTCDate(Math.min(start.getUTCDate(), last));
    } else {
      next.setUTCDate(start.getUTCDate() + n * (rule.unit === "weekday" ? 1 : rule.every * (rule.unit === "week" ? 7 : 1)));
      if (rule.unit === "weekday" && [0, 6].includes(next.getUTCDay())) continue;
    }
    const iso = next.toISOString().slice(0, 10);
    if (iso > today) return iso;
  }
  return fail("Could not find the next occurrence");
}
