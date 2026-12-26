import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { convexTest } from "convex-test";
import { beforeEach, expect, test } from "vitest";
import schema from "../../convex/schema";
import { api } from "../../convex/_generated/api";
import { nextDue } from "../../convex/model";
import { createServer, type Backend } from "../../mcp/server";
import { pairingLink } from "../../lib/token";

const modules = import.meta.glob("../../convex/**/*.ts");
let db: ReturnType<typeof convexTest>;
beforeEach(() => { db = convexTest(schema, modules); });

async function connect(subject = "emma", name = "test-client") {
  const backend = (subject ? db.withIdentity({ subject, issuer: "https://t.test" }) : db) as unknown as Backend;
  const server = createServer({ backend: async () => backend, today: () => "2026-03-10", timeZone: () => "America/Los_Angeles" });
  const client = new Client({ name, version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const raw = async (tool: string, args: Record<string, unknown> = {}) => (await client.callTool({ name: tool, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  return {
    client, raw,
    ok: async (tool: string, args: Record<string, unknown> = {}) => { const r = await raw(tool, args); if (r.isError) throw new Error(r.content[0].text); return JSON.parse(r.content[0].text); },
    fails: async (tool: string, args: Record<string, unknown> = {}) => { const r = await raw(tool, args); expect(r.isError).toBe(true); return r.content[0].text; },
  };
}

test("lists annotated tools and usage instructions", async () => {
  const { client } = await connect();
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual(["close_handoff", "create_events", "create_note", "create_tasks", "find_events", "find_notes", "find_tasks", "get_activity", "get_handoff", "get_note", "get_overview", "restore_item", "save_handoff", "trash_item", "update_events", "update_note", "update_tasks"]);
  expect(tools.find((t) => t.name === "trash_item")?.annotations?.destructiveHint).toBe(true);
  expect(client.getInstructions()).toContain("Never guess");
});
test("anonymous calls fail closed on every tool that needs no id", async () => {
  const anon = await connect("");
  for (const [tool, args] of [["get_overview", {}], ["find_tasks", {}], ["find_notes", {}], ["get_handoff", {}], ["get_activity", {}], ["create_tasks", { tasks: [{ title: "x" }] }], ["create_note", { title: "x", body: "" }], ["save_handoff", { goal: "g", summary: "s", nextSteps: [] }]] as const)
    expect(await anon.fails(tool, args)).toBe("Unauthenticated");
});
test("another owner cannot read, change or link an item", async () => {
  const a = await connect("a"), b = await connect("b");
  const [task] = await a.ok("create_tasks", { tasks: [{ title: "secret plan" }] });
  const note = await a.ok("create_note", { title: "secret note", body: "secret" });
  const handoff = await a.ok("save_handoff", { goal: "secret", summary: "s", nextSteps: ["n"] });
  expect((await b.ok("find_tasks", { text: "secret", status: "any" })).total).toBe(0);
  expect((await b.ok("find_notes", { text: "secret" })).total).toBe(0);
  expect((await b.ok("get_handoff")).handoff).toBeNull();
  for (const [tool, args] of [["update_tasks", { updates: [{ id: task.id, title: "x" }] }], ["get_note", { id: note.id }], ["update_note", { id: note.id, append: "x" }], ["trash_item", { type: "task", id: task.id }], ["trash_item", { type: "note", id: note.id }], ["get_handoff", { id: handoff.id }], ["close_handoff", { id: handoff.id, outcome: "x" }], ["create_tasks", { tasks: [{ title: "t", noteIds: [note.id] }] }], ["create_tasks", { tasks: [{ title: "t", parentId: task.id }] }]] as const)
    expect(await b.fails(tool, args)).toContain("Not found");
});
test("task lifecycle: filters, null clears, batches are atomic", async () => {
  const c = await connect();
  const [rent, plan] = await c.ok("create_tasks", { tasks: [{ title: "Pay rent", dueDate: "2026-03-08", project: "Home" }, { title: "Plan trip", dueDate: "2026-03-12" }] });
  expect((await c.ok("get_overview")).overdue).toMatchObject({ total: 1, tasks: [{ title: "Pay rent" }] });
  expect(await c.fails("update_tasks", { updates: [{ id: rent.id, dueDate: "2026-03-13" }, { id: "nope", dueDate: "2026-03-13" }] })).toContain('"nope"');
  expect((await c.ok("find_tasks", { project: "home" })).tasks).toMatchObject([{ dueDate: "2026-03-08" }]);
  await c.ok("update_tasks", { updates: [{ id: rent.id, status: "done" }, { id: plan.id, dueDate: null }] });
  expect((await c.ok("find_tasks")).tasks).toMatchObject([{ title: "Plan trip", dueDate: null }]);
  await c.ok("trash_item", { type: "task", id: plan.id });
  expect((await c.ok("find_tasks")).total).toBe(0);
  await c.ok("restore_item", { type: "task", id: plan.id });
  expect((await c.ok("find_tasks")).total).toBe(1);
});
test("completing a recurring task advances it past today", async () => {
  const c = await connect();
  const [plants] = await c.ok("create_tasks", { tasks: [{ title: "Water plants", dueDate: "2026-02-24", recurrence: { every: 1, unit: "week" } }] });
  expect(await c.ok("update_tasks", { updates: [{ id: plants.id, status: "done" }] })).toMatchObject([{ status: "todo", dueDate: "2026-03-17" }]);
  expect(await c.fails("create_tasks", { tasks: [{ title: "x", recurrence: { every: 1, unit: "day" } }] })).toContain("needs a dueDate");
  expect(nextDue("2026-01-31", { every: 1, unit: "month" }, "2026-01-31")).toBe("2026-02-28");
  expect(nextDue("2026-01-31", { every: 1, unit: "month" }, "2026-03-10")).toBe("2026-03-31");
  expect(nextDue("2026-03-13", { every: 1, unit: "weekday" }, "2026-03-13")).toBe("2026-03-16");
});
test("retries with a requestId do not duplicate", async () => {
  const c = await connect();
  const args = { tasks: [{ title: "a" }, { title: "b" }], requestId: "r1" };
  expect(await c.ok("create_tasks", args)).toEqual(await c.ok("create_tasks", args));
  expect((await c.ok("find_tasks")).total).toBe(2);
});
test("notes: append, exact replace, stale versions and search", async () => {
  const c = await connect();
  const note = await c.ok("create_note", { title: "Wifi", body: "Network: attic\nPassword: old", folder: "Home/Tech" });
  await c.ok("update_note", { id: note.id, replace: { old: "Password: old", new: "Password: $& new" }, expectedVersion: 1 });
  expect(await c.fails("update_note", { id: note.id, append: "x", expectedVersion: 1 })).toContain("Conflict");
  expect(await c.fails("update_note", { id: note.id, replace: { old: "t", new: "x" } })).toContain("exactly once");
  expect((await c.ok("get_note", { id: note.id })).body).toBe("Network: attic\nPassword: $& new");
  expect((await c.ok("find_notes", { text: "attic", folder: "home" })).notes).toMatchObject([{ title: "Wifi" }]);
});
test("a different client can pick up a handoff with live linked state", async () => {
  const a = await connect("emma", "claude-code"), b = await connect("emma", "codex");
  const [task] = await a.ok("create_tasks", { tasks: [{ title: "Book venue" }] });
  await a.ok("save_handoff", { goal: "Plan party", summary: "Picked a date", nextSteps: ["Book venue"], taskIds: [task.id] });
  await b.ok("update_tasks", { updates: [{ id: task.id, status: "done" }] });
  const got = await b.ok("get_handoff");
  expect(got).toMatchObject({ handoff: { goal: "Plan party", from: "claude-code" }, tasks: [{ title: "Book venue", status: "done" }] });
  await b.ok("close_handoff", { id: got.handoff.id, outcome: "Booked" });
  expect((await b.ok("get_handoff")).handoff).toBeNull();
  expect((await b.ok("get_activity")).slice(0, 2)).toMatchObject([{ actor: "codex", action: "handoff.closed" }, { actor: "codex", action: "task.completed" }]);
});
test("unknown fields are rejected instead of silently dropped", async () => {
  const c = await connect();
  expect((await c.raw("find_tasks", { due: "2026-01-01" })).isError).toBe(true);
  expect((await c.raw("create_tasks", { tasks: [{ title: "x", owner: "victim" }] })).isError).toBe(true);
});
test("an empty filtered search says which projects and labels exist", async () => {
  const c = await connect();
  await c.ok("create_tasks", { tasks: [{ title: "Draft", project: "Writing" }] });
  expect((await c.ok("find_tasks", { label: "Writing" })).hint).toContain("Projects in use: Writing");
});
test("a handoff flags linked tasks finished since it was written", async () => {
  const c = await connect();
  const [task] = await c.ok("create_tasks", { tasks: [{ title: "Get quotes" }] });
  await c.ok("save_handoff", { goal: "Move", summary: "Quotes pending", nextSteps: ["Get quotes"], taskIds: [task.id] });
  await c.ok("update_tasks", { updates: [{ id: task.id, status: "done" }] });
  expect((await c.ok("get_handoff")).currentState).toContain('Already done: "Get quotes"');
});
test("a note search lists titles that word matching may have missed", async () => {
  const c = await connect();
  await c.ok("create_note", { title: "Home wifi", body: "x" });
  await c.ok("create_note", { title: "Guest network", body: "y" });
  expect(await c.ok("find_notes", { text: "wifi" })).toMatchObject({ notes: [{ title: "Home wifi" }], otherNotes: [{ title: "Guest network" }] });
});
test("the overview gives the true overdue total, most urgent first", async () => {
  const c = await connect();
  await c.ok("create_tasks", { tasks: [...Array.from({ length: 30 }, (_, i) => ({ title: `Old ${i}`, dueDate: "2026-01-01" })), { title: "Urgent", dueDate: "2026-03-09", priority: 1 }] });
  const { overdue } = await c.ok("get_overview");
  expect(overdue.total).toBe(31);
  expect(overdue.tasks).toHaveLength(25);
  expect(overdue.tasks[0].title).toBe("Urgent");
});
test("reminders: set, validate, clear", async () => {
  const c = await connect();
  const [t] = await c.ok("create_tasks", { tasks: [{ title: "Refill", remindAt: "2026-03-11T09:00" }] });
  expect(t).toMatchObject({ remindAt: "2026-03-11T09:00", dueDate: null });
  for (const bad of ["2026-03-11", "2026-02-30T09:00", "2026-03-11T24:00", "2026-03-11T09:00Z"])
    expect(await c.fails("update_tasks", { updates: [{ id: t.id, remindAt: bad }] })).toContain("Invalid reminder");
  expect(await c.ok("update_tasks", { updates: [{ id: t.id, remindAt: null }] })).toMatchObject([{ remindAt: null }]);
});
test("a reminder moves with its due date unless a new one is given", async () => {
  const c = await connect();
  const [t, plain] = await c.ok("create_tasks", { tasks: [{ title: "Meds", dueDate: "2026-03-10", remindAt: "2026-03-09T21:30", recurrence: { every: 1, unit: "week" } }, { title: "x", dueDate: "2026-03-10" }] });
  const update = async (change: object) => (await c.ok("update_tasks", { updates: [{ id: t.id, ...change }] }))[0];
  expect(await update({ dueDate: "2026-03-12" })).toMatchObject({ remindAt: "2026-03-11T21:30" });
  expect(await update({ dueDate: "2026-03-10", remindAt: "2026-03-10T08:00" })).toMatchObject({ remindAt: "2026-03-10T08:00" });
  expect(await update({ status: "done" })).toMatchObject({ status: "todo", dueDate: "2026-03-17", remindAt: "2026-03-17T08:00" });
  expect(await c.fails("update_tasks", { updates: [{ id: t.id }] })).toContain("Nothing to change");
  expect(await update({ dueDate: null, recurrence: null })).toMatchObject({ dueDate: null, remindAt: "2026-03-17T08:00" });
  expect((await c.ok("update_tasks", { updates: [{ id: plain.id, dueDate: "2026-03-12" }] }))[0].remindAt).toBeNull();
});
test("find_tasks pages through every match", async () => {
  const c = await connect();
  await c.ok("create_tasks", { tasks: Array.from({ length: 5 }, (_, i) => ({ title: `T${i}` })) });
  const pages = [await c.ok("find_tasks", { limit: 3 }), await c.ok("find_tasks", { limit: 3, offset: 3 })];
  expect(pages.map((p) => [p.tasks.length, p.total, p.truncated])).toEqual([[3, 5, true], [2, 5, false]]);
  expect(new Set(pages.flatMap((p) => p.tasks.map((t: { id: string }) => t.id))).size).toBe(5);
});
test("the iPhone pairing link survives URL characters", () => {
  const link = new URL(pairingLink("https://mac.example.ts.net:8447/mcp", "luma_a-b_c"));
  expect([link.protocol, link.host, link.searchParams.get("url"), link.searchParams.get("token")]).toEqual(["luma:", "connect", "https://mac.example.ts.net:8447/mcp", "luma_a-b_c"]);
});
test("completing in the web app moves the reminder too", async () => {
  const c = await connect();
  const [t] = await c.ok("create_tasks", { tasks: [{ title: "Meds", dueDate: "2099-03-10", remindAt: "2099-03-10T09:00", recurrence: { every: 1, unit: "day" } }] });
  await db.withIdentity({ subject: "emma", issuer: "https://t.test" }).mutation(api.tasks.toggle, { id: t.id });
  expect((await c.ok("find_tasks")).tasks).toMatchObject([{ dueDate: "2099-03-11", remindAt: "2099-03-11T09:00" }]);
});
test("moving and completing in one call shifts the reminder once per date", async () => {
  const c = await connect();
  const [t] = await c.ok("create_tasks", { tasks: [{ title: "Meds", dueDate: "2026-03-08", remindAt: "2026-03-08T09:00", recurrence: { every: 1, unit: "week" } }] });
  expect(await c.ok("update_tasks", { updates: [{ id: t.id, dueDate: "2026-03-10", status: "done" }] })).toMatchObject([{ dueDate: "2026-03-17", remindAt: "2026-03-17T09:00" }]);
});
