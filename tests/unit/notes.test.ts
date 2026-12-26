import { convexTest } from "convex-test";
import { beforeEach, expect, test } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";

const modules = import.meta.glob("../../convex/**/*.ts");
let db: ReturnType<typeof convexTest>;
beforeEach(() => { db = convexTest(schema, modules); });
const as = (subject: string) => db.withIdentity({ subject, issuer: "https://t.test" });
const note = (who: ReturnType<typeof as>, title: string, folder?: string, body = "") => who.mutation(api.notes.create, { title, body, folder });

test("a folder moves with everything in it, in the trash too, and nothing else does", async () => {
  const me = as("a"), other = as("b");
  const [top, deep, near] = [await note(me, "Top", "Work"), await note(me, "Deep", " Work / Luma/ "), await note(me, "Near", "Workshop")];
  const gone = await note(me, "Gone", "Work/Old"), theirs = await note(other, "Theirs", "Work");
  await me.mutation(api.workspace.setTrashed, { type: "note", id: gone.id, trashed: true });
  await expect(me.mutation(api.notes.moveFolder, { from: "Work", to: "Work/Inner" })).rejects.toThrow("into itself");
  expect(await me.mutation(api.notes.moveFolder, { from: "Work", to: "Jobs/2026" })).toEqual({ moved: 3, more: false });
  const folder = async (who: typeof me, id: string) => (await who.query(api.notes.get, { id })).folder;
  expect([await folder(me, top.id), await folder(me, deep.id), await folder(me, near.id), await folder(other, theirs.id)]).toEqual(["Jobs/2026", "Jobs/2026/Luma", "Workshop", "Work"]);
  expect((await me.query(api.notes.find, { trashed: true })).notes[0].folder).toBe("Jobs/2026/Old");
  expect((await me.query(api.notes.get, { id: top.id })).updatedAt).toBe(top.updatedAt); // filing a note is not editing it
  await me.mutation(api.notes.moveFolder, { from: "Jobs/2026", to: null });
  expect([await folder(me, top.id), await folder(me, deep.id)]).toEqual([null, "Luma"]);
});
test("a big folder moves in steps until nothing is left", async () => {
  const me = as("a");
  for (let i = 0; i < 5; i++) await note(me, `N${i}`, "Big", "x".repeat(480_000));
  let calls = 0, moved = 0, more = true;
  let after: number | undefined;
  while (more) { const r = await me.mutation(api.notes.moveFolder, { from: "Big", to: "Small", after }); moved += r.moved; more = r.more; after = r.after; calls++; }
  expect([moved, calls > 1]).toEqual([5, true]);
  expect((await me.query(api.notes.find, { folder: "Small" })).total).toBe(5);
});
test("notes know what links to them, but not from another owner or the trash", async () => {
  const me = as("a"), target = await note(me, "Target");
  const from = await note(me, "From", undefined, `See [Target](/notes?id=${target.id}) twice: /notes?id=${target.id}`);
  await note(as("b"), "Stranger", undefined, `/notes?id=${target.id}`);
  const linked = async () => (await me.query(api.notes.get, { id: target.id })).linkedFrom;
  expect(await linked()).toEqual([{ id: from.id, title: "From" }]);
  await me.mutation(api.workspace.setTrashed, { type: "note", id: from.id, trashed: true });
  expect(await linked()).toEqual([]);
});
test("files are kept once and belong to one owner", async () => {
  const me = as("a"), other = as("b"), hash = "a".repeat(64);
  const store = () => db.run((ctx) => ctx.storage.store(new Blob(["pixels"])));
  const first = await me.mutation(api.files.add, { storageId: await store(), name: "a\nb.png", type: "image/png", hash });
  expect(first).toMatchObject({ name: "a b.png", type: "image/png" });
  const again = await store();
  expect((await me.mutation(api.files.add, { storageId: again, name: "copy.png", type: "image/png", hash })).id).toBe(first.id);
  expect(await db.run((ctx) => ctx.storage.get(again))).toBeNull();
  expect(await other.query(api.files.get, { id: first.id })).toBeNull();
  expect(await other.query(api.files.byHash, { hash })).toBeNull();
  const { storageId } = (await me.query(api.files.get, { id: first.id }))!;
  await expect(other.mutation(api.files.add, { storageId, name: "mine", type: "image/png", hash })).rejects.toThrow("Not found");
  expect((await me.mutation(api.files.add, { storageId: await db.run((ctx) => ctx.storage.store(new Blob(["<script>"]))), name: "x", type: "text/html; charset=x", hash: "b".repeat(64) })).type).toBe("application/octet-stream");
  await expect(db.query(api.files.get, { id: first.id })).rejects.toThrow("Unauthenticated");
});
test("a big folder keeps a subfolder that has its own name", async () => {
  const me = as("a");
  for (let i = 0; i < 6; i++) await note(me, `N${i}`, i % 2 ? "A/A" : "A/A/A", "x".repeat(480_000));
  for (let more = true, after: number | undefined; more;) { const r = await me.mutation(api.notes.moveFolder, { from: "A/A", to: "A", after }); more = r.more; after = r.after; }
  expect((await me.query(api.notes.find, {})).notes.map((n) => n.folder).sort()).toEqual(["A", "A", "A", "A/A", "A/A", "A/A"]);
});
test("setup tidies folder names saved before they were checked", async () => {
  const me = as("a"), { id } = await note(me, "Old", "Work");
  await db.run(async (ctx) => { await ctx.db.patch(ctx.db.normalizeId("notes", id)!, { folder: "/Work // Old " }); });
  await db.mutation(internal.maintenance.fillNoteCards, {});
  expect((await me.query(api.notes.find, { folder: "Work/Old" })).total).toBe(1);
});
test("odd file names are kept usable", async () => {
  const me = as("a"), add = async (name: string, hash: string) => (await me.mutation(api.files.add, { storageId: await db.run((ctx) => ctx.storage.store(new Blob([hash]))), name, type: "text/plain", hash: hash.repeat(64) })).name;
  expect(await add("  \n", "c")).toBe("file");
  expect(await add("a".repeat(199) + "😀.txt", "d")).toBe("a".repeat(199));
});
test("large eval notes are cleared in several calls, and nobody else's are touched", async () => {
  const evals = db.withIdentity({ subject: "eval-1", issuer: "https://mcp.luma.invalid" }), me = as("a");
  await note(me, "Mine");
  for (let i = 0; i < 12; i++) await note(evals, `N${i}`, undefined, "x".repeat(480_000));
  let calls = 0;
  while (await db.mutation(internal.maintenance.purgeEvals, { olderThanMs: -1000 })) calls++;
  expect(calls).toBeGreaterThan(1);
  expect((await db.run((ctx) => ctx.db.query("notes").collect())).map((n) => n.title)).toEqual(["Mine"]);
});
