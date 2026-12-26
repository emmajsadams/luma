import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { expect, test } from "vitest";
import { linkedPaths, planNotion, relink } from "../../lib/import/notion";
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
  expect(page("Lisbon: spring")).toMatchObject({ key: `notion:${h("b")}`, folder: "Trips", body: expect.stringContaining("Tags: not a property here") });
  expect(page("2026-01-02")).toMatchObject({ folder: "Diary", tags: ["Home", "Health"], body: "**Summary:** Rain: all day\n\n- Tea\n- Note: not a property" });
  expect(plan.files.map((f) => basename(f.path)).sort()).toEqual([`Diary ${h("c")}.csv`, "photo (1).png", "unused.png"]);
  expect(plan.warnings).toEqual([expect.stringMatching(/^1 file\(s\) are not used.*unused\.png$/), expect.stringMatching(/^1 database/)]);
});
test("notion links point at the imported notes and files, and other text is untouched", () => {
  const plan = planNotion(notionExport()), lisbon = plan.pages.find((p) => p.title.startsWith("Lisbon"))!;
  const ids = new Map([...plan.pages.map((p) => [p.path, `/notes?id=${p.title}`] as const), ...plan.files.map((f) => [f.path, "/files/f1"] as const)]);
  const body = relink(lisbon, ids);
  expect(body).toContain("![Harbor (old)](/files/f1)");
  expect(body).toContain("Back to [Trips](/notes?id=Trips), [a site](https://example.test/x.md), [gone](Gone.md)");
  expect(body).toContain(`\`[Trips](../Trips%20${h("a")}.md)\``);
});
test("notion plan loses nothing unusual without saying so", () => {
  const dir = mkdtempSync(join(tmpdir(), "notion-test-"));
  const write = (path: string, text: string) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
  const long = "t".repeat(101);
  write(`.NET notes ${h("1")}.md`, "# .NET notes\n\n[prices](NET/prices.csv) [backup](NET/Export-files.zip) [table](NET/Books%20" + h("2") + ".csv)");
  write("NET/prices.csv", "a,b\n1,2");
  write("NET/Export-files.zip", "not really a zip");
  write(`NET/Books ${h("2")}.csv`, "Name\nshown");
  write(`NET/Books ${h("2")}_all.csv`, "Name\nshown\nhidden");
  write(`Alone ${h("3")}.csv`, "Name\nrow");
  write(`Plan ${h("4")}.csv`, "Name,Tags,Labels");
  write(`Plan/One ${h("5")}.md`, `# One\n\nTags: ${long}, ok\nLabels: Two (Two%20${h("6")}.md)\n\nText`);
  write(`Wordy ${h("7")}.md`, `# ${"w".repeat(600)}\n\nText`);
  const plan = planNotion(dir), page = (start: string) => plan.pages.find((p) => p.title.startsWith(start))!;
  expect(page(".NET").folder).toBeUndefined();
  expect(linkedPaths(page(".NET")).every((path) => plan.files.some((f) => f.path === path))).toBe(true);
  expect(readFileSync(plan.files.find((f) => f.path.includes("Books"))!.source, "utf8")).toContain("hidden");
  expect(page("One")).toMatchObject({ tags: [], body: expect.stringContaining(`**Tags:** ${long}, ok`) });
  expect(page("One").body).toContain("**Labels:** Two (Two");
  expect(page("www")).toMatchObject({ title: "w".repeat(500), body: `${"w".repeat(600)}\n\nText` });
  expect(plan.warnings[0]).toContain(`Alone ${h("3")}.csv`);
});
test("zips inside an export open under every name Notion gives them", () => {
  for (const name of ["Export-1a2b3c4d-Part-1.zip", "ExportBlock-1a2b3c4d-5e6f-Part-1.zip", "1a2b3c4d-5e6f_ExportBlock-1a2b3c4d-5e6f.zip"]) {
    const inner = mkdtempSync(join(tmpdir(), "notion-test-")), outer = mkdtempSync(join(tmpdir(), "notion-test-"));
    mkdirSync(join(inner, "ExportBlock-1a2b3c4d-5e6f"));
    writeFileSync(join(inner, "ExportBlock-1a2b3c4d-5e6f", `Tea ${h("a")}.md`), "# Tea\n\nGreen");
    execFileSync("/usr/bin/ditto", ["-c", "-k", inner, join(outer, name)]);
    const plan = planNotion(outer);
    expect(plan.pages.map((p) => [p.title, p.folder]), name).toEqual([["Tea", undefined]]);
    expect(plan.warnings).toEqual([]);
  }
});
test("two attached files that only look like one database stay apart", () => {
  const dir = mkdtempSync(join(tmpdir(), "notion-test-"));
  writeFileSync(join(dir, `Page ${h("a")}.md`), "# Page\n\n[one](q.csv) [all](q_all.csv)");
  writeFileSync(join(dir, "q.csv"), "one"); writeFileSync(join(dir, "q_all.csv"), "all");
  expect(planNotion(dir).files.map((f) => [f.path, readFileSync(f.source, "utf8")]).sort()).toEqual([["q.csv", "one"], ["q_all.csv", "all"]]);
});
