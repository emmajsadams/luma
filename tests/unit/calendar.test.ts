import { convexTest } from "convex-test";
import ICAL from "ical.js";
import { expect, test } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";
import { addDays, instants, occurrences, toICS, toInstant, type FeedEvent, type Rule } from "../../lib/calendar";
import { sha256 } from "../../lib/token";

const modules = import.meta.glob("../../convex/**/*.ts");
const zone = "America/Los_Angeles";
const starts = (e: Parameters<typeof occurrences>[0], from: string, to: string) => occurrences(e, from, to).map((o) => o.start);

test("repeats land on the right days", () => {
  expect(starts({ start: "2026-01-31", end: "2026-01-31", recurrence: { every: 1, unit: "month" } }, "2026-02-01", "2026-04-30")).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"]);
  expect(starts({ start: "2024-02-29", end: "2024-02-29", recurrence: { every: 1, unit: "year" } }, "2026-01-01", "2028-12-31")).toEqual(["2026-02-28", "2027-02-28", "2028-02-29"]);
  expect(starts({ start: "2026-03-13T09:00", end: "2026-03-13T10:00", recurrence: { every: 1, unit: "weekday" } }, "2026-03-13", "2026-03-17")).toEqual(["2026-03-13T09:00", "2026-03-16T09:00", "2026-03-17T09:00"]);
  expect(starts({ start: "2026-03-01", end: "2026-03-01", recurrence: { every: 2, unit: "week", until: "2026-03-29" } }, "2026-01-01", "2026-12-31")).toEqual(["2026-03-01", "2026-03-15", "2026-03-29"]);
});
test("events that began before the window but reach into it are included", () => {
  expect(starts({ start: "2026-03-01", end: "2026-03-10" }, "2026-03-09", "2026-03-20")).toEqual(["2026-03-01"]);
  expect(starts({ start: "2020-01-01", end: "2020-01-03", recurrence: { every: 7, unit: "day" } }, "2026-03-07", "2026-03-07")).toHaveLength(starts({ start: "2020-01-01", end: "2020-01-03", recurrence: { every: 1, unit: "week" } }, "2026-03-07", "2026-03-07").length);
});
test("a 9:00 event stays at 9:00 across clock changes", () => {
  expect(toInstant("2026-03-07T09:00", zone).toISOString()).toBe("2026-03-07T17:00:00.000Z");
  expect(toInstant("2026-03-09T09:00", zone).toISOString()).toBe("2026-03-09T16:00:00.000Z");
  expect(toInstant("2026-03-08T02:30", zone).toISOString()).toBe("2026-03-08T10:30:00.000Z"); // skipped time
  expect(toInstant("2026-11-01T01:30", zone).toISOString()).toBe("2026-11-01T08:30:00.000Z"); // happens twice: the first
});
test("the calendar file is valid: escaping, folding, all-day ends", () => {
  const event: FeedEvent = { id: "e1", title: "Dinner, drinks; 日本語".repeat(4), description: "one\ntwo\r\nEND:VCALENDAR", location: "", allDay: true, start: "2026-03-10", end: "2026-03-11", timeZone: zone, updatedAt: 0 };
  const ics = toICS("Luma", [event], [{ id: "t1", title: "Pay rent", description: "", dueDate: "2026-03-12", updatedAt: 0 }], "2026-01-01", "2026-12-31");
  const lines = ics.split("\r\n");
  expect(ics).not.toMatch(/[^\r]\n/);
  expect(lines.every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  const whole = ics.replace(/\r\n /g, "");
  expect(whole).toContain("DTSTART;VALUE=DATE:20260310\r\nDTEND;VALUE=DATE:20260312");
  expect(whole).toContain("SUMMARY:Dinner\\, drinks\\; 日本語");
  expect(whole).toContain("DESCRIPTION:one\\ntwo\\nEND:VCALENDAR");
  expect(whole.match(/^END:VCALENDAR$/gm)).toHaveLength(1);
  expect(whole).toContain("SUMMARY:☐ Pay rent");
});

/** Start and end of every occurrence up to a day, as another calendar program works them out from the file. */
function readBack(ics: string, until: string) {
  const root = new ICAL.Component(ICAL.parse(ics)), found: string[] = [];
  for (const zone of root.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(new ICAL.Timezone(zone));
  for (const part of root.getAllSubcomponents("vevent")) {
    const event = new ICAL.Event(part), show = (t: InstanceType<typeof ICAL.Time>) => (t.isDate ? t.toString() : t.toJSDate().toISOString().slice(0, 16));
    if (!event.isRecurring()) { found.push(`${show(event.startDate)} ${show(event.endDate)}`); continue; }
    const next = event.iterator();
    for (let at = next.next(), n = 0; at && at.toString().slice(0, 10) <= until && n < 5000; at = next.next(), n++) { const o = event.getOccurrenceDetails(at); found.push(`${show(o.startDate)} ${show(o.endDate)}`); }
  }
  ICAL.TimezoneService.reset();
  return found.sort();
}
const feedEvent = (e: Partial<FeedEvent>): FeedEvent => ({ id: "e", title: "x", description: "", location: "", allDay: !e.start?.includes("T"), start: "", end: "", timeZone: zone, updatedAt: 0, ...e });
test.each<[string, string, string, Rule, string?]>([
  ["daily across both clock changes", "2026-01-05T09:30", "2026-01-05T10:15", { every: 1, unit: "day" }],
  ["every third day, overnight", "2025-06-01T22:00", "2025-06-02T06:30", { every: 3, unit: "day" }],
  ["every night, starting the night the clocks change", "2026-03-07T22:00", "2026-03-08T06:00", { every: 1, unit: "day" }],
  ["weekdays, starting on a Saturday", "2026-01-03T08:00", "2026-01-03T09:00", { every: 1, unit: "weekday" }],
  ["every other week until a date", "2026-01-07T18:00", "2026-01-07T19:00", { every: 2, unit: "week", until: "2026-07-22" }],
  ["the 31st of every month", "2025-12-31", "2025-12-31", { every: 1, unit: "month" }],
  ["the 30th, every 2 months", "2025-12-30T12:00", "2025-12-30T13:00", { every: 2, unit: "month" }],
  ["the 29th, two days long", "2025-10-29", "2025-10-30", { every: 1, unit: "month", until: "2027-02-28" }],
  ["a leap day birthday", "2024-02-29", "2024-02-29", { every: 1, unit: "year" }],
  ["yearly", "2020-07-04T21:00", "2020-07-04T22:00", { every: 1, unit: "year" }],
  ["another time zone", "2026-02-02T09:00", "2026-02-02T10:00", { every: 1, unit: "week" }, "Europe/Paris"],
  ["half-hour zone, southern summer", "2026-01-02T09:00", "2026-01-02T10:00", { every: 5, unit: "day" }, "Australia/Adelaide"],
])("the feed repeats events as the app does: %s", (_name, start, end, recurrence, timeZone = zone) => {
  const e = feedEvent({ start, end, recurrence, timeZone }), until = "2028-06-30";
  const ours = occurrences(e, start.slice(0, 10), until).filter((o) => o.start.slice(0, 10) <= until).map((o) => {
    if (e.allDay) return `${o.start} ${addDays(o.end, 1)}`;
    const real = instants(o, timeZone);
    return `${real.start.toISOString().slice(0, 16)} ${real.end.toISOString().slice(0, 16)}`;
  }).sort();
  expect(ours.length).toBeGreaterThan(4);
  expect(readBack(toICS("Luma", [e], [], "2020-01-01", until), until)).toEqual(ours);
});
test("an event inside the hour a clock change skips still ends after it starts", () => {
  for (const [start, end] of [["2027-03-14T02:30", "2027-03-14T03:15"], ["2027-03-14T02:00", "2027-03-14T03:00"]]) {
    const real = instants({ start, end }, zone);
    expect(real.end.getTime() - real.start.getTime()).toBe(Date.parse(`${end}Z`) - Date.parse(`${start}Z`));
  }
});
test("a busy calendar stays small and quick", () => {
  const events = Array.from({ length: 300 }, (_, i) => feedEvent({ id: `e${i}`, start: "2020-01-01T09:00", end: "2020-01-01T10:00", description: "x".repeat(5000), recurrence: { every: 1, unit: "day" } }));
  const began = Date.now(), ics = toICS("Luma", events, [], "2025-03-10", "2027-09-10");
  expect(ics.length).toBeLessThan(2_500_000);
  expect(Date.now() - began).toBeLessThan(5000);
});

const setup = () => {
  const db = convexTest(schema, modules);
  return { db, as: (subject: string) => db.withIdentity({ subject, issuer: "https://t.test" }) };
};
test("events: defaults, moving keeps the length, bad input is refused", async () => {
  const me = setup().as("me");
  const [e] = await me.mutation(api.events.create, { timeZone: zone, events: [{ title: "Checkup", start: "2026-03-10T23:30" }] });
  expect(e).toMatchObject({ end: "2026-03-11T00:30", allDay: false, timeZone: zone });
  expect((await me.mutation(api.events.update, { updates: [{ id: e.id, start: "2026-03-12T09:00" }] }))[0]).toMatchObject({ end: "2026-03-12T10:00", version: 2 });
  expect((await me.mutation(api.events.update, { updates: [{ id: e.id, start: "2026-03-14" }] }))[0]).toMatchObject({ allDay: true, end: "2026-03-14" });
  for (const bad of [{ start: "2026-02-30" }, { start: "2026-03-10", end: "2026-03-09" }, { start: "2026-03-10", end: "2026-03-10T09:00" }, { start: "2026-03-10T09:00", timeZone: "Mars/Base" }, { start: "2026-03-10T09:00", timeZone: "+05:30" }, { start: "2026-03-10", recurrence: { every: 0, unit: "day" as const } }])
    await expect(me.mutation(api.events.create, { timeZone: zone, events: [{ title: "x", ...bad }] })).rejects.toThrow();
  await expect(me.mutation(api.events.update, { updates: [{ id: e.id, title: "x", expectedVersion: 1 }] })).rejects.toThrow("Conflict");
});
test("events and calendar links belong to one owner", async () => {
  const { as } = setup(), me = as("me"), other = as("other");
  const [e] = await me.mutation(api.events.create, { timeZone: zone, events: [{ title: "Private", start: "2026-03-10" }] });
  await me.mutation(api.feeds.create, { hash: "a".repeat(64), name: "Mine", includeTasks: false });
  const [link] = await me.query(api.feeds.list, {});
  expect((await other.query(api.events.find, { from: "2026-01-01", to: "2026-12-31" })).total).toBe(0);
  expect(await other.query(api.feeds.list, {})).toEqual([]);
  await expect(other.mutation(api.events.update, { updates: [{ id: e.id, title: "x" }] })).rejects.toThrow("Not found");
  await expect(other.mutation(api.workspace.setTrashed, { type: "event", id: e.id, trashed: true })).rejects.toThrow("Not found");
  await expect(other.mutation(api.feeds.revoke, { id: link.id })).rejects.toThrow("Not found");
});
test("a calendar link serves only its owner's calendar until it is revoked", async () => {
  const { db, as } = setup(), me = as("me");
  const today = new Date().toISOString().slice(0, 10), secret = "s".repeat(43);
  await me.mutation(api.events.create, { timeZone: zone, events: [{ title: "Mine", start: today }] });
  await me.mutation(api.tasks.create, { tasks: [{ title: "Pay rent", dueDate: today }, { title: "Undated" }] });
  await as("other").mutation(api.events.create, { timeZone: zone, events: [{ title: "Theirs", start: today }] });
  await me.mutation(api.feeds.create, { hash: await sha256(secret), name: "Luma", includeTasks: true });
  const response = await db.fetch(`/feed/${secret}.ics`);
  expect(response.headers.get("content-type")).toContain("text/calendar");
  const ics = await response.text();
  expect(ics).toContain("SUMMARY:Mine");
  expect(ics).toContain("Pay rent");
  expect(ics).not.toMatch(/Theirs|Undated/);
  expect((await db.fetch(`/feed/${"x".repeat(43)}.ics`)).status).toBe(404);
  await me.mutation(api.feeds.revoke, { id: (await me.query(api.feeds.list, {}))[0].id });
  expect((await db.fetch(`/feed/${secret}.ics`)).status).toBe(404);
});
test("the web endpoint needs a token", async () => {
  const { db } = setup();
  expect((await db.fetch("/app", { method: "POST", body: JSON.stringify({ fn: "snapshot", args: {} }) })).status).toBe(401);
});
test("the snapshot is skipped until something changes", async () => {
  const me = setup().as("me");
  const first = (await me.query(api.web.snapshot, {}))!;
  expect(await me.query(api.web.snapshot, { stamp: first.stamp })).toBeNull();
  await me.mutation(api.tasks.create, { tasks: [{ title: "New" }] });
  expect((await me.query(api.web.snapshot, { stamp: first.stamp }))!.tasks).toMatchObject([{ title: "New" }]);
});
test("lists of notes do not read whole notes, and older notes are filled in", async () => {
  const { db, as } = setup(), me = as("me");
  const note = await me.mutation(api.notes.create, { title: "Long", body: "a".repeat(400_000), folder: "Home" });
  const card = async () => (await me.query(api.web.snapshot, {}))!.notes;
  expect(await card()).toMatchObject([{ id: note.id, title: "Long", folder: "Home", version: 1, preview: "a".repeat(200) }]);
  await me.mutation(api.notes.update, { id: note.id, title: "Longer" });
  expect(await card()).toMatchObject([{ title: "Longer", version: 2 }]);
  await me.mutation(api.workspace.setTrashed, { type: "note", id: note.id, trashed: true });
  expect(await card()).toEqual([]);
  expect((await me.query(api.notes.find, { trashed: true })).notes).toMatchObject([{ id: note.id, trashed: true }]);
  await me.mutation(api.workspace.setTrashed, { type: "note", id: note.id, trashed: false });
  await db.run(async (ctx) => { for (const c of await ctx.db.query("noteCards").collect()) await ctx.db.delete(c._id); });
  expect(await card()).toEqual([]);
  for (let i = 0; i < 2; i++) expect(await db.mutation(internal.maintenance.fillNoteCards, {})).toBeNull();
  expect(await card()).toMatchObject([{ id: note.id, title: "Longer", version: 4 }]);
});
test("one event can be read whole, and trashed events can be found", async () => {
  const { as } = setup(), me = as("me"), week = { from: "2026-03-09", to: "2026-03-15" };
  const [e] = await me.mutation(api.events.create, { timeZone: zone, events: [{ title: "Class", start: "2026-03-02T18:00", recurrence: { every: 1, unit: "week" } }] });
  expect(await me.query(api.events.get, { id: e.id })).toMatchObject({ start: "2026-03-02T18:00", version: 1 });
  await expect(as("other").query(api.events.get, { id: e.id })).rejects.toThrow("Not found");
  await me.mutation(api.workspace.setTrashed, { type: "event", id: e.id, trashed: true });
  expect((await me.query(api.events.find, week)).total).toBe(0);
  expect((await me.query(api.events.find, { ...week, trashed: true })).events).toMatchObject([{ id: e.id, trashed: true }]);
});
