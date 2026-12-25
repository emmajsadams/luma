import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { api } from "../convex/_generated/api";
import { localClient } from "../lib/local/client";
import { ensureBackend, root } from "../lib/local/runtime";
import { runHarness, type HarnessName, type Reply } from "./harnesses";
import { scenarios, TODAY, type Scenario } from "./scenarios";
import { describe, diff, type State } from "./state";

export const resultsDir = join(root, "evals/results");
export type Record_ = {
  scenario: string; chain: HarnessName[]; at: string; pass: boolean; problems: string[]; steps: { harness: HarnessName; prompt: string; reply: Reply }[];
  before: State; after: State; changes: string; calls: { tool: string; args: unknown; ok: boolean; ms: number; error?: string }[];
};

async function seed(scenario: Scenario, client: Awaited<ReturnType<ReturnType<typeof localClient>>>) {
  const ids: Record<string, string> = {};
  for (const [key, note] of Object.entries(scenario.notes ?? {})) ids[key] = (await client.mutation(api.notes.create, note)).id;
  for (const [key, { status, notes, ...task }] of Object.entries(scenario.tasks ?? {})) {
    const [made] = await client.mutation(api.tasks.create, { tasks: [{ ...task, noteIds: notes?.map((n) => ids[n]) }] });
    if (status) await client.mutation(api.tasks.update, { updates: [{ id: made.id, status }], today: TODAY });
    ids[key] = made.id;
  }
  for (const { tasks, ...handoff } of scenario.handoffs ?? []) await client.mutation(api.workspace.saveHandoff, { ...handoff, taskIds: tasks?.map((t) => ids[t]), actor: "previous-assistant" });
  return ids;
}

/** One trial under a brand-new owner, so it starts empty and cannot see or touch anyone else's data. */
export async function runTrial(scenarioId: string, start: HarnessName, finish: HarnessName): Promise<Record_> {
  const scenario = scenarios.find((s) => s.id === scenarioId);
  if (!scenario) throw new Error(`Unknown scenario ${scenarioId}`);
  const owner = `eval-${randomUUID()}`;
  const client = await localClient(await ensureBackend(), owner)();
  mkdirSync(resultsDir, { recursive: true });
  const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${scenarioId}-${start}-${owner.slice(5, 9)}`;
  const callLog = join(resultsDir, `${name}.calls.jsonl`);
  writeFileSync(callLog, "");
  const ids = await seed(scenario, client);
  const before = await client.query(api.workspace.exportAll, {});
  const steps: Record_["steps"] = [];
  for (const [i, prompt] of scenario.steps.entries()) {
    const harness = i === 0 ? start : finish;
    const reply = await runHarness(harness, `Today is Tuesday, March 10, 2026. My tasks and notes are in Luma.\n\n${prompt}`, { luma: { owner, today: TODAY, callLog } });
    steps.push({ harness, prompt, reply });
  }
  const after = await client.query(api.workspace.exportAll, {});
  const d = diff(before, after);
  const problems = scenario.check({ ids, diff: d, before, replies: steps.map((s) => s.reply.text) });
  const calls = readFileSync(callLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const record: Record_ = { scenario: scenarioId, chain: steps.map((s) => s.harness), at: new Date().toISOString(), pass: !problems.length, problems, steps, before, after, changes: describe(d), calls };
  writeFileSync(join(resultsDir, `${name}.json`), JSON.stringify(record, null, 2));
  return record;
}
