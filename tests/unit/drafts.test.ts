import { beforeEach, expect, test, vi } from "vitest";
import type { Note } from "../../lib/view";

const memory = () => { const m = new Map<string, string>(); return new Proxy({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }, { ownKeys: () => [...m.keys()], getOwnPropertyDescriptor: (_, k) => (m.has(k as string) ? { enumerable: true, configurable: true } : undefined) }) as unknown as Storage; };
const base: Note = { id: "n1", title: "Draft", body: "One", folder: null, tags: [], updatedAt: "", version: 1 };
let held: Set<string>;
/** A new page in the same browser. Its locks last until the returned close() is called. */
const open = async (session: Storage) => {
  vi.resetModules();
  const own = new Set<string>();
  vi.stubGlobal("sessionStorage", session);
  vi.stubGlobal("navigator", { locks: {
    request: async (name: string, _: object, run: (lock: object | null) => unknown) => { if (held.has(name)) return run(null); held.add(name); own.add(name); return run({ name }); },
    query: async () => ({ held: [...held].map((name) => ({ name })) }),
  } });
  const page = await import("../../lib/drafts");
  await page.drafts.recover("none"); // settles its name
  return { ...page, close: () => own.forEach((n) => held.delete(n)) };
};
/** Messages reach every other page at once. */
let channels: Set<{ onmessage?: () => void }>;
class Channel { onmessage?: () => void; constructor() { channels.add(this); } postMessage() { for (const c of channels) if (c !== this) c.onmessage?.(); } }
beforeEach(() => { vi.unstubAllGlobals(); channels = new Set(); vi.stubGlobal("BroadcastChannel", Channel); held = new Set(); vi.stubGlobal("localStorage", memory()); });
const accept = () => vi.fn(async () => ({ version: 2 }));

test("unsaved text survives a reload and is sent from there", async () => {
  const session = memory(), before = await open(session);
  before.drafts.set("n1", { base, title: "Draft", body: "One and two" });
  before.close();
  const after = await open(session), call = accept();
  await after.pushAll(call as never);
  expect(call).toHaveBeenCalledExactlyOnceWith("updateNote", { id: "n1", expectedVersion: 1, body: "One and two" });
  expect(after.drafts.any()).toBe(false);
});
test("text from a closed tab is shown when its note opens; an open tab's is left alone", async () => {
  const first = await open(memory());
  first.drafts.set("n1", { base, title: "Draft", body: "An hour of writing" });
  const second = await open(memory());
  expect(await second.drafts.recover("n1")).toBeUndefined();
  first.close();
  expect(await second.drafts.recover("n1")).toMatchObject({ body: "An hour of writing" });
});
test("text from a closed tab never replaces, or is replaced by, what is being typed", async () => {
  const first = await open(memory());
  first.drafts.set("n1", { base, title: "Draft", body: "Old tab" });
  const second = await open(memory());
  second.editing.add("n1");
  second.drafts.set("n1", { base, title: "Draft", body: "New tab" });
  first.close();
  await second.pushAll(accept() as never);
  expect(second.drafts.get("n1")?.body).toBe("New tab");
  await second.push(accept() as never, "n1");
  second.editing.delete("n1");
  expect(await second.drafts.recover("n1")).toMatchObject({ body: "Old tab" });
});
test("a duplicated tab gets its own name", async () => {
  const session = memory(), first = await open(session);
  first.drafts.set("n1", { base, title: "Draft", body: "First" });
  const copy = await open(session);
  copy.drafts.set("n1", { base, title: "Draft", body: "Copy" });
  expect(Object.keys(localStorage)).toHaveLength(2);
});
test("signing out clears every tab's text", async () => {
  const first = await open(memory()), left = vi.fn();
  first.drafts.set("n1", { base, title: "Draft", body: "Private" });
  first.drafts.onEnd(left);
  const other = await open(memory());
  expect(other.drafts.any()).toBe(true);
  other.drafts.clear();
  expect(left).toHaveBeenCalledOnce();
  const call = accept();
  first.drafts.set("n1", { base, title: "Draft", body: "Private!" }); // one last key press
  await first.pushAll(call as never);
  expect(call).not.toHaveBeenCalled();
  expect(Object.keys(localStorage)).toEqual([]);
});
test("text from a closed tab stays stored when there is no room to copy it", async () => {
  const first = await open(memory());
  first.drafts.set("n1", { base, title: "Draft", body: "Only copy" });
  first.close();
  const second = await open(memory()), room = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("Full"); });
  expect(await second.drafts.recover("n1")).toMatchObject({ body: "Only copy" });
  expect(Object.keys(localStorage)).toHaveLength(1);
  room.mockRestore();
});
test("a lost reply, or an untitled note filed elsewhere, is not a clash", async () => {
  const d = await open(memory());
  let server = { ...base };
  let lose = true;
  const call = async (fn: string, args: { expectedVersion: number; title?: string; body?: string }) => {
    if (fn === "note") return server;
    if (args.expectedVersion !== server.version) throw new Error("Conflict: newer");
    server = { ...server, ...(args.title !== undefined ? { title: args.title } : {}), ...(args.body !== undefined ? { body: args.body } : {}), version: server.version + 1 };
    if (lose) { lose = false; throw new Error("No reply"); }
    return { version: server.version };
  };
  d.drafts.set("n1", { base, title: "", body: "A" });
  await d.push(call as never, "n1").catch(() => {});
  d.drafts.set("n1", { base, title: "", body: "AB" });
  expect(await d.push(call as never, "n1")).not.toHaveProperty("theirs");
  const after = (await d.push(call as never, "n1")).base ?? { ...base, title: "", body: "AB", version: server.version };
  server = { ...server, folder: "Home", version: server.version + 1 };
  d.drafts.set("n1", { base: after, title: "", body: "ABC" });
  expect(await d.push(call as never, "n1")).not.toHaveProperty("theirs");
  expect(server).toMatchObject({ title: "Untitled", body: "ABC", folder: "Home" });
});
test("a failure keeps the text and says so; a clash waits for a person", async () => {
  const d = await open(memory());
  d.drafts.set("n1", { base, title: "Draft", body: "Mine" });
  await d.pushAll(async () => { throw new Error("Down"); });
  expect(d.drafts.waiting()).toEqual([{ id: "n1", title: "Draft" }]);
  const call = async (fn: string) => { if (fn === "note") return { ...base, body: "Theirs", version: 2 }; throw new Error("Conflict: this item is now version 2"); };
  expect(await d.push(call as never, "n1")).toMatchObject({ theirs: { body: "Theirs" } });
  expect(d.drafts.get("n1")?.body).toBe("Mine");
});
test("text typed while a save is on its way is kept and based on that save", async () => {
  const d = await open(memory());
  d.drafts.set("n1", { base, title: "Draft", body: "A" });
  await d.push((async () => { d.drafts.set("n1", { base, title: "Draft", body: "AB" }); return { version: 2 }; }) as never, "n1");
  expect(d.drafts.get("n1")).toMatchObject({ body: "AB", base: { body: "A", version: 2 } });
});
