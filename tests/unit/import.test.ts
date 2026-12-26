import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { expect, test } from "vitest";
import { planNotion, relink } from "../../lib/import/notion";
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
const h = (c: string) => c.repeat(32);
/** A made-up export, laid out as Notion does it. */
function notionExport() {
  const dir = mkdtempSync(join(tmpdir(), "notion-test-")), top = join(dir, "Private & Shared");
  const write = (path: string, text: string) => { mkdirSync(dirname(join(top, path)), { recursive: true }); writeFileSync(join(top, path), text); };
  write(`Trips ${h("a")}.md`, `# Trips\n\n[Lisbon: spring](Trips/Lisbon%20${h("b")}.md)\n\n<aside>\n✅\n\n**Go in May.**\n\n</aside>`);
  write(`Trips/Lisbon ${h("b")}.md`, `# Lisbon: spring\n\nTags: not a property here\n\n![Harbor (old)](Lisbon/photo%20(1).png)\n\nBack to [Trips](../Trips%20${h("a")}.md), [a site](https://example.test/x.md), [gone](Gone.md)\n\n\`[Trips](../Trips%20${h("a")}.md)\``);
  write("Trips/Lisbon/photo (1).png", "x");
  write("Trips/Lisbon/unused.png", "y");
  write(`Diary ${h("c")}.csv`, "\uFEFFDate,Summary,Tags\n2026-01-02,Rain,Home");
  write(`Diary ${h("c")}_all.csv`, '\uFEFFDate,"Summary",Tags\n2026-01-02,Rain,Home');
  write(`Diary/2026-01-02 ${h("d")}.md`, "# 2026-01-02\n\nSummary: Rain: all day\nTags: Home, Health\n\n- Tea\n- Note: not a property");
  return dir;
}
test("notion plan strips ids, keeps nesting, tags, properties and callouts", () => {
  const plan = planNotion(notionExport()), page = (title: string) => plan.pages.find((p) => p.title === title)!;
  expect(plan.pages).toHaveLength(3);
  expect(page("Trips")).toMatchObject({ key: `notion:${h("a")}`, folder: "Trips", tags: [], body: expect.stringContaining("> ✅\n>\n> **Go in May.**") });
  expect(page("Lisbon: spring")).toMatchObject({ key: `notion:${h("b")}`, folder: "Trips/Lisbon", body: expect.stringContaining("Tags: not a property here") });
  expect(page("2026-01-02")).toMatchObject({ folder: "Diary", tags: ["Home", "Health"], body: "**Summary:** Rain: all day\n\n- Tea\n- Note: not a property" });
  expect(plan.files.map((f) => basename(f.path)).sort()).toEqual(["photo (1).png", "unused.png"]);
  expect(plan.warnings).toEqual([expect.stringMatching(/^1 file\(s\) are not used/), expect.stringMatching(/^1 database/)]);
});
test("notion links point at the imported notes and files, and other text is untouched", () => {
  const plan = planNotion(notionExport()), lisbon = plan.pages.find((p) => p.title.startsWith("Lisbon"))!;
  const ids = new Map([...plan.pages.map((p) => [p.path, `/notes?id=${p.title}`] as const), ...plan.files.map((f) => [f.path, "/files/f1"] as const)]);
  const body = relink(lisbon, ids);
  expect(body).toContain("![Harbor (old)](/files/f1)");
  expect(body).toContain("Back to [Trips](/notes?id=Trips), [a site](https://example.test/x.md), [gone](Gone.md)");
  expect(body).toContain(`\`[Trips](../Trips%20${h("a")}.md)\``);
});
