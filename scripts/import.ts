import { createHash } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { basename } from "node:path";
import { ConvexError } from "convex/values";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { fetchTodoist, planTodoist } from "../lib/import/todoist";
import { linkedPaths, planNotion, relink } from "../lib/import/notion";
import { localClient } from "../lib/local/client";
import { ensureBackend } from "../lib/local/runtime";

// Previews by default. Items keep their original id, so running an import again adds only what is new.
const [source, ...args] = process.argv.slice(2);
const apply = args.includes("--apply");
const option = (name: string) => args.flatMap((a, i) => (a === name ? [args[i + 1]] : []));
const connect = localClient(await ensureBackend(), "me");
const list = (warnings: string[]) => { for (const w of warnings) console.log(`  ! ${w}`); };
const tally = (names: (string | null | undefined)[]) => { const counts = new Map<string, number>(); for (const n of names) counts.set(n ?? "(none)", (counts.get(n ?? "(none)") ?? 0) + 1); for (const [n, c] of counts) console.log(`  ${String(c).padStart(4)}  ${n}`); };

/** The database refuses more than a few MB of changes a second. Large imports wait and go on. */
async function patiently<T>(write: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) try { return await write(); } catch (error) {
    if (tries === 12 || !/TooManyWrites/i.test(String(error))) throw error;
    await new Promise((done) => setTimeout(done, 1000));
  }
}

if (source === "todoist") {
  const file = option("--token-file")[0];
  const token = (file ? readFileSync(file, "utf8") : (process.env.TODOIST_TOKEN ?? "")).trim();
  if (!token) throw new Error("Set TODOIST_TOKEN or pass --token-file. Find the token in Todoist: Settings > Integrations > Developer.");
  const plan = planTodoist(await fetchTodoist(token), option("--skip-project"));
  console.log(`${plan.items.length} open Todoist tasks${plan.skipped ? ` (${plan.skipped} skipped)` : ""}`);
  tally(plan.items.map((i) => i.task.project)); list(plan.warnings);
  if (apply) {
    const ids = new Map<string, string>();
    for (const { id, key, parent, task } of plan.items) {
      const [made] = await patiently(async () => (await connect()).mutation(api.tasks.create, { tasks: [{ ...task, ...(parent ? { parentId: ids.get(parent) } : {}) }], requestId: key, actor: "todoist-import" }));
      ids.set(id, made.id);
    }
    console.log(`Imported. ${ids.size} tasks from Todoist are in Luma.`);
  }
} else if (source === "notion" && args[0] && !args[0].startsWith("--")) {
  const plan = planNotion(args[0]);
  try {
    if (!plan.pages.length) { list(plan.warnings); throw new Error("No Notion pages were found here. Use the zip file from Notion's Markdown & CSV export, or the folder it unpacks to."); }
    console.log(`${plan.pages.length} Notion pages, ${plan.files.length} images and files`);
    tally(plan.pages.map((p) => p.folder?.split("/")[0])); list(plan.warnings);
    if (apply) {
      const actor = "notion-import", ids = new Map<string, string>(), fresh: { id: string; version: number; page: (typeof plan.pages)[number] }[] = [], failed: string[] = [];
      for (const page of plan.pages) {
        let made: Awaited<ReturnType<typeof create>>;
        const create = () => patiently(async () => (await connect()).mutation(api.notes.create, { title: page.title, body: page.body, folder: page.folder, tags: page.tags, requestId: page.key, actor }));
        // One page that cannot be a note must not hold up the rest.
        try { made = await create(); } catch (error) { if (!(error instanceof ConvexError)) throw error; failed.push(`"${page.title}": ${String(error.data)}`); continue; }
        ids.set(page.path, `/notes?id=${made.id}`);
        // Links are filled in only where the text is still exactly as imported. Filing or pinning a note doesn't count as editing it.
        if (made.trashed || !linkedPaths(page).length) continue;
        if (made.version === 1) fresh.push({ id: made.id, version: 1, page });
        else if (page.body.startsWith(made.preview)) { const now = await (await connect()).query(api.notes.get, { id: made.id }); if (now.body === page.body) fresh.push({ id: made.id, version: now.version, page }); }
      }
      const wanted = new Set(fresh.flatMap(({ page }) => linkedPaths(page)));
      for (const path of plan.files.filter((f) => wanted.has(f.path))) {
        const bytes = readFileSync(path.source), hash = createHash("sha256").update(bytes).digest("hex"), db = await connect();
        let file = await db.query(api.files.byHash, { hash });
        if (!file) {
          const answer = await fetch(await db.mutation(api.files.uploadUrl, {}), { method: "POST", headers: { "content-type": path.type }, body: bytes });
          if (!answer.ok) throw new Error(`Could not store ${path.path}. Run this again to continue.`);
          const { storageId } = (await answer.json()) as { storageId: Id<"_storage"> };
          file = await patiently(() => db.mutation(api.files.add, { storageId, name: basename(path.path), type: path.type, hash }));
        }
        ids.set(path.path, `/files/${file.id}`);
      }
      // Links need every note to exist first, so they are filled in last.
      let linked = 0;
      for (const { id, version, page } of fresh) {
        const body = relink(page, ids);
        if (body !== page.body) { await patiently(async () => (await connect()).mutation(api.notes.update, { id, body, expectedVersion: version, actor })); linked++; }
      }
      console.log(`Imported. ${plan.pages.length - failed.length} notes from Notion are in Luma; links or files were connected in ${linked}.`);
      if (failed.length) { console.log("Not imported:"); list(failed); process.exitCode = 1; }
    }
  } finally { for (const dir of plan.temporary) rmSync(dir, { recursive: true, force: true }); }
} else { console.error("Usage: pnpm luma:import todoist [--token-file F] [--skip-project NAME] [--apply]\n       pnpm luma:import notion EXPORT.zip [--apply]"); process.exit(1); }
if (!apply) console.log("\nPreview only; nothing was written. Add --apply to import.");
