import { addDays, daysBetween, instants } from "./calendar";

export type Recurrence = { every: number; unit: "day" | "weekday" | "week" | "month" | "year"; until?: string };
export type Task = { id: string; title: string; description: string; status: "todo" | "in_progress" | "done"; priority: number; dueDate: string | null; remindAt: string | null; recurrence: Recurrence | null; project: string | null; labels: string[]; parentId: string | null; version: number };
export type NoteSummary = { id: string; title: string; folder: string | null; tags: string[]; preview: string; updatedAt: string; version: number; pinned?: boolean; trashed?: boolean; links?: string[] };
export type Note = Omit<NoteSummary, "preview" | "links"> & { body: string };
export type Event = { id: string; title: string; description: string; location: string; allDay: boolean; start: string; end: string; timeZone: string; recurrence: Recurrence | null; version: number; series: { start: string; end: string } | null };
export type Snapshot = { stamp: string; tasks: Task[]; done: Task[]; notes: NoteSummary[] };

const two = (n: number) => String(n).padStart(2, "0");
export const localDay = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const localStamp = (d = new Date()) => `${localDay(d)}T${two(d.getHours())}:${two(d.getMinutes())}`;
export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const at = (value: string) => new Date(value.includes("T") ? value : `${value}T12:00`);
const format = (value: string, options: Intl.DateTimeFormatOptions) => at(value).toLocaleString(undefined, options);
export const time = (value: string) => format(value, { hour: "numeric", minute: "2-digit" });
export const longDay = (day: string) => format(day.slice(0, 10), { weekday: "long", month: "long", day: "numeric" });

export function dayLabel(day: string, today: string) {
  const away = daysBetween(today, day);
  if (away === 0) return "Today";
  if (away === 1) return "Tomorrow";
  if (away === -1) return "Yesterday";
  if (away > 1 && away < 7) return format(day, { weekday: "long" });
  return format(day, { month: "short", day: "numeric", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
}
export const reminderLabel = (value: string, due: string | null, today: string) => (value.slice(0, 10) === due ? time(value) : `${dayLabel(value.slice(0, 10), today)} ${time(value)}`);
export function repeatLabel(r: Recurrence) {
  if (r.unit === "weekday") return "Every weekday";
  return r.every === 1 ? { day: "Daily", week: "Weekly", month: "Monthly", year: "Yearly" }[r.unit] : `Every ${r.every} ${r.unit}s`;
}
export const byUrgency = (a: Task, b: Task) => a.priority - b.priority || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.title.localeCompare(b.title);
export const byDue = (a: Task, b: Task) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.priority - b.priority || a.title.localeCompare(b.title);

export type Shown = Event & { from: string; to: string };
/** Adds the event's times as they are on this device's clock. */
export function onThisClock(e: Event, here = zone()): Shown {
  if (e.allDay || e.timeZone === here) return { ...e, from: e.start, to: e.end };
  const { start, end } = instants(e, e.timeZone);
  return { ...e, from: localStamp(start), to: localStamp(end) };
}
/** An event ending exactly at midnight does not occupy the next day. */
export const onDay = (e: Shown, day: string) => e.from.slice(0, 10) <= day && (e.allDay ? e.to >= day : e.to > `${day}T00:00`);
export const eventTime = (e: Shown, day: string) => (e.allDay ? "All day" : e.from.slice(0, 10) < day ? (e.to.slice(0, 10) > day ? "All day" : `Until ${time(e.to)}`) : time(e.from));

/** Six weeks covering a month, starting on Sunday. */
export function monthGrid(month: string) {
  const first = `${month.slice(0, 7)}-01`, start = addDays(first, -new Date(`${first}T00:00:00Z`).getUTCDay());
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}
export const weekOf = (day: string) => { const start = addDays(day, -new Date(`${day}T00:00:00Z`).getUTCDay()); return Array.from({ length: 7 }, (_, i) => addDays(start, i)); };

export type Placed = { event: Shown; top: number; height: number; column: number; columns: number };
/** Lays out one day's timed events in minutes, side by side where they overlap. */
export function layoutDay(events: Shown[], day: string): Placed[] {
  const minutes = (value: string) => (value.slice(0, 10) < day ? 0 : value.slice(0, 10) > day ? 1440 : Number(value.slice(11, 13)) * 60 + Number(value.slice(14, 16)));
  const items = events.filter((e) => !e.allDay && onDay(e, day)).map((event) => ({ event, top: minutes(event.from), end: Math.max(minutes(event.to), minutes(event.from) + 24) })).sort((a, b) => a.top - b.top || b.end - a.end);
  const out: Placed[] = [];
  let group: { item: (typeof items)[number]; column: number }[] = [], ends: number[] = [];
  const close = () => { for (const g of group) out.push({ event: g.item.event, top: g.item.top, height: g.item.end - g.item.top, column: g.column, columns: ends.length }); group = []; ends = []; };
  for (const item of items) {
    if (ends.length && ends.every((end) => end <= item.top)) close();
    let column = ends.findIndex((end) => end <= item.top);
    if (column < 0) column = ends.length;
    ends[column] = item.end;
    group.push({ item, column });
  }
  close();
  return out;
}
/** 0 new, 0.5 full. Good to a few hours, which is plenty for a small picture. */
export const moonPhase = (now = new Date()) => { const p = ((now.getTime() - Date.UTC(2000, 0, 6, 18, 14)) / 86_400_000 / 29.530588853) % 1; return p < 0 ? p + 1 : p; };
