import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { planNotion } from "../../lib/import/notion";
import { planTodoist, recurrence, type TodoistTask } from "../../lib/import/todoist";

const task = (x: Partial<TodoistTask>): TodoistTask => ({ id: "1", content: "T", description: "", project_id: "p", section_id: null, parent_id: null, labels: [], priority: 1, due: null, ...x });
test("repeats convert only when the meaning is exact", () => {
  const sunday = "2026-12-20";
  expect(recurrence("every Sunday", sunday)).toEqual({ every: 1, unit: "week" });
  expect(recurrence("every sun at 9am", sunday)).toEqual({ every: 1, unit: "week" });
  expect(recurrence("every other week", sunday)).toEqual({ every: 2, unit: "week" });
  expect(recurrence("every 3 months", sunday)).toEqual({ every: 3, unit: "month" });
  for (const text of ["every! week", "every mon, wed", "every 3rd friday", "every Monday", "every 15th"]) expect(recurrence(text, sunday)).toBeUndefined();
});
test("todoist plan orders parents first, flips priority and reports what is lost", () => {
  const plan = planTodoist({
    projects: [{ id: "p", name: "Inbox" }, { id: "x", name: "Getting Started" }], sections: [{ id: "s", name: "Health" }],
    tasks: [task({ id: "child", parent_id: "top" }), task({ id: "top", priority: 4, section_id: "s", due: { date: "2026-12-20T09:00:00", string: "every mon, wed", is_recurring: true }, note_count: 2 }), task({ id: "tutorial", project_id: "x" })],
  }, ["getting started"]);
  expect(plan.skipped).toBe(1);
  expect(plan.items.map((i) => i.id)).toEqual(["top", "child"]);
  expect(plan.items[0].task).toMatchObject({ priority: 1, labels: ["Health"], project: "Inbox", dueDate: "2026-12-20", description: "Time: 09:00\n\nRepeated in Todoist: every mon, wed" });
  expect(plan.items[1]).toMatchObject({ parent: "top", task: { priority: 4 } });
  expect(plan.warnings).toHaveLength(2);
});
test("notion plan strips ids, keeps nesting and counts what is not imported", () => {
  const dir = mkdtempSync(join(tmpdir(), "notion-test-")), h = (c: string) => c.repeat(32);
  mkdirSync(join(dir, "Private & Shared", `Trips ${h("a")}`), { recursive: true });
  writeFileSync(join(dir, "Private & Shared", `Trips ${h("a")}.md`), "# Trips\n\nBody");
  writeFileSync(join(dir, "Private & Shared", `Trips ${h("a")}`, `Lisbon ${h("b")}.md`), "# Lisbon: spring\n\nPack");
  writeFileSync(join(dir, "Private & Shared", `Trips ${h("a")}`, "photo.png"), "x");
  const plan = planNotion(dir);
  expect(plan.pages).toContainEqual({ key: `notion:${h("a")}`, title: "Trips", body: "Body", folder: undefined });
  expect(plan.pages).toContainEqual({ key: `notion:${h("b")}`, title: "Lisbon: spring", body: "Pack", folder: "Trips" });
  expect(plan.warnings).toHaveLength(1);
});
