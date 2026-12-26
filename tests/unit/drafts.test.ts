import { beforeEach, expect, test, vi } from "vitest";
import type { Note } from "../../lib/view";

const memory = () => { const m = new Map<string, string>(); return new Proxy({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }, { ownKeys: () => [...m.keys()], getOwnPropertyDescriptor: (_, k) => (m.has(k as string) ? { enumerable: true, configurable: true } : undefined) }) as unknown as Storage; };
const base: Note = { id: "n1", title: "Draft", body: "One", folder: null, tags: [], updatedAt: "", version: 1 };
/** A new page in the same browser. */
const open = async (tab: Storage) => { vi.resetModules(); vi.stubGlobal("sessionStorage", tab); return import("../../lib/drafts"); };
beforeEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.stubGlobal("localStorage", memory()); });

test("unsaved text survives a reload and is sent from there", async () => {
  const tab = memory();
  (await open(tab)).drafts.set("n1", { base, title: "Draft", body: "One and two" });
  const after = await open(tab), call = vi.fn(async () => ({ version: 2 }));
  await after.pushAll(call as never);
  expect(call).toHaveBeenCalledExactlyOnceWith("updateNote", { id: "n1", expectedVersion: 1, body: "One and two" });
  expect(after.drafts.all()).toEqual([]);
});
test("another tab's text is left alone until that tab is gone", async () => {
  (await open(memory())).drafts.set("n1", { base, title: "Draft", body: "Theirs" });
  const other = await open(memory());
  expect(other.drafts.all()).toEqual([]);
  vi.useFakeTimers({ now: Date.now() + 130_000 });
  expect(other.drafts.all()).toEqual(["n1"]);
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
