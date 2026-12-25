import type { FunctionArgs } from "convex/server";
import type { api } from "../../convex/_generated/api";

type NewTask = FunctionArgs<typeof api.tasks.create>["tasks"][number];
export type TodoistTask = {
  id: string; content: string; description: string; project_id: string; section_id: string | null; parent_id: string | null; labels: string[];
  priority: number; due: { date: string; string: string; is_recurring: boolean } | null; deadline?: { date: string } | null; note_count?: number;
};
export type TodoistData = { tasks: TodoistTask[]; projects: { id: string; name: string }[]; sections: { id: string; name: string }[] };

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/** Understands the simple repeats Luma supports; anything else returns undefined so it can be reported, not guessed. */
export function recurrence(text: string, date: string): NewTask["recurrence"] {
  // Times are kept in the description. "every!" counts from completion, which Luma does not do.
  const rule = text.toLowerCase().trim().replace(/\s+(at|@)\s.*$/, "").replace(/\s+\d{1,2}(:\d{2})?\s*(am|pm)$/, "");
  const simple: Record<string, NonNullable<NewTask["recurrence"]>> = { daily: { every: 1, unit: "day" }, weekly: { every: 1, unit: "week" }, monthly: { every: 1, unit: "month" }, yearly: { every: 12, unit: "month" }, "every weekday": { every: 1, unit: "weekday" }, "every workday": { every: 1, unit: "weekday" } };
  if (simple[rule]) return simple[rule];
  const m = /^every (?:(other|\d+) )?(day|week|month|year|(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*)s?$/.exec(rule);
  if (!m) return undefined;
  const n = m[1] === "other" ? 2 : Number(m[1] ?? 1);
  if (m[2] === "year") return { every: 12 * n, unit: "month" };
  if (["day", "week", "month"].includes(m[2])) return { every: n, unit: m[2] as "day" };
  return DAYS[new Date(date).getUTCDay()] === m[2].slice(0, 3) ? { every: n, unit: "week" } : undefined;
}

/** Parents come before children. `parent` is a Todoist id, resolved while writing. */
export function planTodoist(data: TodoistData, skipProjects: string[] = []) {
  const project = new Map(data.projects.map((p) => [p.id, p.name])), section = new Map(data.sections.map((s) => [s.id, s.name]));
  const skip = new Set(skipProjects.map((s) => s.toLowerCase()));
  const kept = data.tasks.filter((t) => !skip.has((project.get(t.project_id) ?? "").toLowerCase()));
  const ids = new Set(kept.map((t) => t.id)), warnings: string[] = [];
  const items = kept.map((t) => {
    const date = t.due?.date.slice(0, 10), time = t.due?.date.slice(11, 16), extra: string[] = [];
    const repeats = t.due?.is_recurring ? recurrence(t.due.string, date!) : undefined;
    if (time) extra.push(`Time: ${time}`);
    if (t.due?.is_recurring && !repeats) { extra.push(`Repeated in Todoist: ${t.due.string}`); warnings.push(`"${t.content}": repeat "${t.due.string}" is not supported; imported once and noted in its description`); }
    if (t.deadline) extra.push(`Deadline: ${t.deadline.date}`);
    if (t.note_count) warnings.push(`"${t.content}": ${t.note_count} comment(s) not imported`);
    let title = t.content.trim();
    if (title.length > 500) { extra.push(title); title = `${title.slice(0, 497)}...`; }
    const task: NewTask = {
      title, description: [t.description.trim(), ...extra].filter(Boolean).join("\n\n"), priority: 5 - t.priority, // Todoist's API counts 4 as most urgent
      labels: [...new Set([...t.labels, ...(t.section_id && section.get(t.section_id) ? [section.get(t.section_id)!] : [])])], project: project.get(t.project_id),
      ...(date ? { dueDate: date } : {}), ...(repeats ? { recurrence: repeats } : {}),
    };
    return { key: `todoist:${t.id}`, id: t.id, parent: t.parent_id && ids.has(t.parent_id) ? t.parent_id : undefined, task };
  });
  const byId = new Map(items.map((i) => [i.id, i]));
  const depth = (i: (typeof items)[number]): number => (i.parent ? 1 + depth(byId.get(i.parent)!) : 0);
  return { items: items.sort((a, b) => depth(a) - depth(b)), skipped: data.tasks.length - kept.length, warnings };
}

export async function fetchTodoist(token: string): Promise<TodoistData> {
  const all = async <T>(path: string) => {
    const rows: T[] = [];
    for (let cursor: string | null = null; ; ) {
      const url = new URL(`https://api.todoist.com/api/v1/${path}`);
      url.searchParams.set("limit", "200");
      if (cursor) url.searchParams.set("cursor", cursor);
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error(`Todoist ${path} returned ${response.status}${response.status === 401 ? ": the token was not accepted" : ""}`);
      const page = (await response.json()) as { results: T[]; next_cursor: string | null };
      rows.push(...page.results);
      if (!(cursor = page.next_cursor)) return rows;
    }
  };
  const [tasks, projects, sections] = await Promise.all([all<TodoistTask>("tasks"), all<TodoistData["projects"][number]>("projects"), all<TodoistData["sections"][number]>("sections")]);
  return { tasks, projects, sections };
}
