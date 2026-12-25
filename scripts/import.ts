import { readFileSync, rmSync } from "node:fs";
import { api } from "../convex/_generated/api";
import { fetchTodoist, planTodoist } from "../lib/import/todoist";
import { planNotion } from "../lib/import/notion";
import { localClient } from "../lib/local/client";
import { ensureBackend } from "../lib/local/runtime";

// Previews by default. Items keep their original id, so running an import again adds only what is new.
const [source, ...args] = process.argv.slice(2);
const apply = args.includes("--apply");
const option = (name: string) => args.flatMap((a, i) => (a === name ? [args[i + 1]] : []));
const connect = localClient(await ensureBackend(), "me");
const list = (warnings: string[]) => { for (const w of warnings) console.log(`  ! ${w}`); };
const tally = (names: (string | null | undefined)[]) => { const counts = new Map<string, number>(); for (const n of names) counts.set(n ?? "(none)", (counts.get(n ?? "(none)") ?? 0) + 1); for (const [n, c] of counts) console.log(`  ${String(c).padStart(4)}  ${n}`); };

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
      const [made] = await (await connect()).mutation(api.tasks.create, { tasks: [{ ...task, ...(parent ? { parentId: ids.get(parent) } : {}) }], requestId: key, actor: "todoist-import" });
      ids.set(id, made.id);
    }
    console.log(`Imported. ${ids.size} tasks from Todoist are in Luma.`);
  }
} else if (source === "notion" && args[0] && !args[0].startsWith("--")) {
  const plan = planNotion(args[0]);
  try {
    console.log(`${plan.pages.length} Notion pages`);
    tally(plan.pages.map((p) => p.folder?.split("/")[0])); list(plan.warnings);
    if (apply) {
      for (const { key, ...page } of plan.pages) await (await connect()).mutation(api.notes.create, { ...page, requestId: key, actor: "notion-import" });
      console.log(`Imported. ${plan.pages.length} notes from Notion are in Luma.`);
    }
  } finally { for (const dir of plan.temporary) rmSync(dir, { recursive: true, force: true }); }
} else { console.error("Usage: pnpm luma:import todoist [--token-file F] [--skip-project NAME] [--apply]\n       pnpm luma:import notion EXPORT.zip [--apply]"); process.exit(1); }
if (!apply) console.log("\nPreview only; nothing was written. Add --apply to import.");
