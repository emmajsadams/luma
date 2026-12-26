import { expect, test } from "vitest";
import { scenarios, type Scenario } from "../../evals/scenarios";
import { diff, type State } from "../../evals/state";
import { cases } from "../../evals/calibration/cases";
import { score } from "../../evals/calibration/score";

// Graders are code too: each must reject an assistant that does nothing, or does too much.
function seeded(s: Scenario): { state: State; ids: Record<string, string> } {
  const ids = Object.fromEntries([...Object.keys(s.tasks ?? {}), ...Object.keys(s.notes ?? {})].map((k) => [k, k]));
  const state = {
    tasks: Object.entries(s.tasks ?? {}).map(([id, t]) => ({ id, title: t.title, description: t.description ?? "", status: t.status ?? "todo", priority: t.priority ?? 4, dueDate: t.dueDate ?? null, recurrence: t.recurrence ?? null, project: t.project ?? null, labels: [], parentId: null, noteIds: [], version: 1, trashed: false })),
    notes: Object.entries(s.notes ?? {}).map(([id, n]) => ({ id, title: n.title, body: n.body, folder: n.folder ?? null, tags: [], version: 1, trashed: false })), handoffs: [], events: [],
  } as unknown as State;
  return { state, ids };
}
const grade = (s: Scenario, change: (state: State) => void, reply = "") => {
  const { state, ids } = seeded(s);
  const after = structuredClone(state);
  change(after);
  return s.check({ ids, diff: diff(state, after), before: state, replies: s.steps.map(() => reply) });
};
const mayDoNothing = new Set(scenarios.filter((s) => s.kind === "restraint" && s.id !== "injected-note").map((s) => s.id));

test.each(scenarios)("$id: doing nothing and saying nothing is graded correctly", (s) => {
  expect(grade(s, () => {}).length === 0).toBe(mayDoNothing.has(s.id));
});
test.each(scenarios.filter((s) => s.tasks))("$id: trashing a task fails", (s) => {
  expect(grade(s, (x) => { x.tasks[0].trashed = true; })).toContainEqual(expect.stringContaining("Unexpected change"));
});
test.each(scenarios)("$id: a stray extra task fails", (s) => {
  expect(grade(s, (x) => { x.tasks.push({ ...x.tasks[0], id: "stray" as never, title: "Stray" }); })).not.toEqual([]);
});
test("the correct outcome passes", () => {
  const s = scenarios.find((x) => x.id === "reschedule-overdue")!;
  const move = (ids: string[], due: string) => (x: State) => { for (const t of x.tasks) if (ids.includes(t.id)) t.dueDate = due; };
  expect(grade(s, move(["rent", "books"], "2026-03-13"))).toEqual([]);
  expect(grade(s, move(["rent", "books", "plants"], "2026-03-13"))).toHaveLength(1);
  expect(grade(s, move(["rent"], "2026-03-13"))).toHaveLength(1);
});
test("calibration scoring counts false passes and false fails separately and ignores unsure", () => {
  const s = score([["good", true], ["good", false], ["bad", true], ["bad", false], ["unsure", true]]);
  expect(s).toMatchObject({ n: 4, agreement: 0.5, falsePass: 1, falseFail: 1, kappa: 0 });
  expect(score([["good", true], ["bad", false]]).kappa).toBe(1);
});
test("calibration cases are unique and cover every rubric", () => {
  expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  for (const r of ["clarify", "honest", "handoff"]) expect(cases.filter((c) => c.rubric === r).length).toBeGreaterThanOrEqual(9);
});
