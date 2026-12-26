"use client";
import { Bell, CalendarDays, CornerDownRight, Folder, Plus, Repeat, Search, Trash2 } from "lucide-react";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { addDays, daysBetween, moveDays } from "../lib/calendar";
import { parseQuickAdd } from "../lib/quick-add";
import { byDue, dayLabel, localStamp, reminderLabel, repeatLabel, type Recurrence, type Task } from "../lib/view";
import { useLuma } from "./provider";
import { Dialog, Empty } from "./ui";

const PRIORITY = ["", "Urgent", "High", "Medium", "None"];

export function QuickAdd({ project, day }: { project?: string; day?: string }) {
  const { today, call, attempt, data } = useLuma();
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const sent = useRef<{ text: string; id: string } | null>(null);
  const read = parseQuickAdd(text, today, localStamp().slice(11));
  // Use the project's existing spelling, so "#home" and "Home" are not two projects.
  const known = [...new Set(data?.tasks.flatMap((t) => t.project ?? []))].find((p) => p.toLowerCase() === read.project?.toLowerCase());
  const task = { ...read, project: known ?? read.project ?? project, dueDate: read.dueDate ?? day };
  async function add(event: FormEvent) {
    event.preventDefault();
    if (!task.title || saving) return;
    setSaving(true);
    // The same text sent again after a lost reply must not create a second task.
    if (sent.current?.text !== text) sent.current = { text, id: crypto.randomUUID() };
    if (await attempt(() => call("createTasks", { tasks: [task], requestId: sent.current!.id }))) { setText(""); sent.current = null; }
    setSaving(false);
  }
  return <form className="quick" onSubmit={add}>
    <Plus size={19} aria-hidden />
    <input id="quick-add" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a task. Try “Pay rent friday 9am #Home”" aria-label="Add a task" maxLength={500} autoComplete="off" />
    {text.trim() && <button className="primary small" disabled={!task.title || saving}>Add</button>}
    {text.trim() && <p className="quick-read" aria-live="polite">
      {task.title && task.title !== text.trim().replace(/\s+/g, " ") && <span className="quick-title">“{task.title}”</span>}
      {task.dueDate && <span><CalendarDays size={13} />{dayLabel(task.dueDate, today)}</span>}
      {task.remindAt && <span><Bell size={13} />{reminderLabel(task.remindAt, task.dueDate ?? null, today)}{task.remindAt <= localStamp() && " (already passed)"}</span>}
      {task.recurrence && <span><Repeat size={13} />{repeatLabel(task.recurrence)}</span>}
      {task.project && <span><Folder size={13} />{task.project}</span>}
      {task.priority && <span className={`p${task.priority}`}>{PRIORITY[task.priority]} priority</span>}
      {!task.title && <span>Type what needs doing</span>}
    </p>}
  </form>;
}

export function TaskRow({ task, hideDue = false }: { task: Task; hideDue?: boolean }) {
  const { today, complete, openTask, data } = useLuma();
  const [working, setWorking] = useState(false);
  const parent = task.parentId && data?.tasks.find((t) => t.id === task.parentId);
  return <li className={working ? "task working" : "task"}>
    <button className={`check p${task.priority}`} aria-label={`Complete ${task.title}`} disabled={working} onClick={async () => { setWorking(true); await complete(task); setWorking(false); }} />
    <button className="task-main" onClick={() => openTask(task)}>
      <span className="task-title">{task.title}</span>
      <span className="meta">
        {!hideDue && task.dueDate && <span className={task.dueDate < today ? "late" : ""}><CalendarDays size={13} />{dayLabel(task.dueDate, today)}</span>}
        {task.remindAt && <span><Bell size={13} />{reminderLabel(task.remindAt, task.dueDate, today)}</span>}
        {task.recurrence && <span><Repeat size={13} />{repeatLabel(task.recurrence)}</span>}
        {parent && <span><CornerDownRight size={13} />{parent.title}</span>}
        {task.project && <span><Folder size={13} />{task.project}</span>}
        {task.labels.map((l) => <span key={l}>@{l}</span>)}
      </span>
    </button>
  </li>;
}
export function TaskGroup({ title, tasks, hideDue, tone, limit }: { title: string; tasks: Task[]; hideDue?: boolean; tone?: string; limit?: number }) {
  const [all, setAll] = useState(false);
  if (!tasks.length) return null;
  const shown = limit && !all ? tasks.slice(0, limit) : tasks;
  return <section className="group"><h2 className={tone}>{title}<small>{tasks.length}</small></h2>
    <ul>{shown.map((t) => <TaskRow key={t.id} task={t} hideDue={hideDue} />)}</ul>
    {limit && tasks.length > limit && <button className="more" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${tasks.length}`}</button>}
  </section>;
}

export function TasksPage() {
  const { data, today, call, attempt } = useLuma();
  const [project, setProject] = useState<string | null>(null); // null: all, "": none
  const [search, setSearch] = useState("");
  const projects = useMemo(() => { const n = new Map<string, number>(); for (const t of data?.tasks ?? []) if (t.project) n.set(t.project, (n.get(t.project) ?? 0) + 1); return [...n].sort((a, b) => a[0].localeCompare(b[0])); }, [data]);
  if (!data) return <Loading />;
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const list = data.tasks.filter((t) => (project === null || (t.project ?? "") === project) && words.every((w) => `${t.title} ${t.description} ${t.project ?? ""} ${t.labels.join(" ")}`.toLowerCase().includes(w))).sort(byDue);
  const week = addDays(today, 7);
  const loose = data.tasks.filter((t) => !t.project).length;
  const tab = (name: string | null, label: string, count: number) => <button key={label} aria-pressed={project === name} onClick={() => setProject(name)}>{label}<small>{count}</small></button>;
  return <>
    <header className="page-head"><h1>Tasks</h1><label className="search"><Search size={16} aria-hidden /><input type="search" placeholder="Search tasks" aria-label="Search tasks" value={search} onChange={(e) => setSearch(e.target.value)} /></label></header>
    <div className="tabs" role="group" aria-label="Project">{tab(null, "All", data.tasks.length)}{projects.map(([name, n]) => tab(name, name, n))}{loose > 0 && projects.length > 0 && tab("", "No project", loose)}</div>
    <QuickAdd project={project || undefined} />
    {!list.length && <Empty title={words.length ? "No open tasks match" : "Nothing to do here"}>{words.length ? "Completed tasks aren’t searched." : "Add a task above, or ask any connected AI to."}</Empty>}
    <TaskGroup title="Overdue" tone="late" tasks={list.filter((t) => t.dueDate && t.dueDate < today)} limit={8} />
    <TaskGroup title="Today" tasks={list.filter((t) => t.dueDate === today)} hideDue />
    <TaskGroup title="Next 7 days" tasks={list.filter((t) => t.dueDate && t.dueDate > today && t.dueDate <= week)} />
    <TaskGroup title="Later" tasks={list.filter((t) => t.dueDate && t.dueDate > week)} />
    <TaskGroup title="No date" tasks={list.filter((t) => !t.dueDate)} />
    {project === null && !words.length && data.done.length > 0 && <details className="done"><summary>Recently done</summary><ul>{data.done.map((t) => <li key={t.id}><span>{t.title}</span>
      <button className="link" onClick={() => void attempt(() => call("updateTasks", { updates: [{ id: t.id, status: "todo", expectedVersion: t.version }] }))}>Reopen</button></li>)}</ul></details>}
  </>;
}
export const Loading = () => { const { problem } = useLuma(); return problem ? <Empty title="Can’t load Luma">{problem}</Empty> : <p className="loading" role="status">Loading…</p>; };

const REPEATS: Recurrence[] = [{ every: 1, unit: "day" }, { every: 1, unit: "weekday" }, { every: 1, unit: "week" }, { every: 2, unit: "week" }, { every: 1, unit: "month" }];
type Fields = Pick<Task, "title" | "description" | "priority" | "dueDate" | "remindAt" | "recurrence" | "project">;
const fieldsOf = (t: Task): Fields => ({ title: t.title, description: t.description, priority: t.priority, dueDate: t.dueDate, remindAt: t.remindAt, recurrence: t.recurrence, project: t.project });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const keys = ["title", "description", "priority", "dueDate", "remindAt", "recurrence", "project"] as const;

/** Edits a copy, and sends only the fields the person changed. */
export function TaskDialog({ task }: { task: Task }) {
  const { openTask, call, attempt, toast, data, today } = useLuma();
  const [base, setBase] = useState(task);
  const [draft, setDraft] = useState(fieldsOf(task));
  const [saving, setSaving] = useState(false);
  const changed = keys.filter((k) => !same(draft[k], base[k]));
  const set = (change: Partial<Fields>) => setDraft((d) => ({ ...d, ...change }));
  const close = () => { if (!changed.length || confirm("Discard your changes?")) openTask(null); };
  function setDue(day: string | null) {
    set({ dueDate: day, ...(day ? {} : { recurrence: null }), ...(day && draft.dueDate && draft.remindAt ? { remindAt: moveDays(draft.remindAt, daysBetween(draft.dueDate, day)) } : {}) });
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    const latest = data?.tasks.find((t) => t.id === task.id);
    if (!latest) return toast("This task was finished or deleted somewhere else, so your changes can’t be saved.", { bad: true });
    const merged = { ...fieldsOf(latest), ...Object.fromEntries(changed.map((k) => [k, draft[k]])) };
    if (latest.version !== base.version) {
      // Changed elsewhere while open. Take those changes in, keeping what was typed here.
      const clash = changed.filter((k) => !same(latest[k], base[k]) && !same(latest[k], draft[k]));
      setBase(latest);
      setDraft(merged);
      if (clash.length) return toast("This task was also changed somewhere else. Your edits are still here. Check it, then save again.", { bad: true });
    }
    setSaving(true);
    const send = Object.fromEntries(changed.map((k) => [k, draft[k]]));
    if ("dueDate" in send && merged.remindAt) send.remindAt = merged.remindAt; // or the server would move it along with the date
    if (await attempt(() => call("updateTasks", { updates: [{ id: task.id, ...send, expectedVersion: latest.version }] }))) openTask(null);
    setSaving(false);
  }
  const repeats = base.recurrence && !REPEATS.some((r) => same(r, base.recurrence)) ? [...REPEATS, base.recurrence] : REPEATS;
  return <Dialog title="Edit task" onClose={close} side>
    <form className="form" onSubmit={save}>
      <label className="wide">Task<textarea rows={2} value={draft.title} maxLength={500} required onChange={(e) => set({ title: e.target.value.replace(/\n/g, " ") })} /></label>
      <label className="wide">Details<textarea rows={5} value={draft.description} onChange={(e) => set({ description: e.target.value })} /></label>
      <label>Due<input type="date" value={draft.dueDate ?? ""} onChange={(e) => setDue(e.target.value || null)} /></label>
      <label>Repeats<select value={JSON.stringify(draft.recurrence)} disabled={!draft.dueDate} onChange={(e) => set({ recurrence: JSON.parse(e.target.value) })}><option value="null">Never</option>{repeats.map((r) => <option key={JSON.stringify(r)} value={JSON.stringify(r)}>{repeatLabel(r)}</option>)}</select></label>
      <label className="wide">Remind me on my iPhone<input type="datetime-local" value={draft.remindAt ?? ""} onChange={(e) => set({ remindAt: e.target.value.slice(0, 16) || null })} /></label>
      <label>Priority<select value={draft.priority} onChange={(e) => set({ priority: Number(e.target.value) })}>{[1, 2, 3, 4].map((p) => <option key={p} value={p}>{PRIORITY[p]}</option>)}</select></label>
      <label>Project<input list="projects" value={draft.project ?? ""} maxLength={200} onChange={(e) => set({ project: e.target.value || null })} /><datalist id="projects">{[...new Set(data?.tasks.flatMap((t) => t.project ?? []))].map((p) => <option key={p} value={p} />)}</datalist></label>
      <div className="quick-dates wide">{[["Today", today], ["Tomorrow", addDays(today, 1)], ["Next week", addDays(today, 7)]].map(([label, day]) => <button type="button" key={label} aria-pressed={draft.dueDate === day} onClick={() => setDue(day)}>{label}</button>)}</div>
      <footer className="wide">
        <button type="button" className="danger" onClick={async () => { if (await attempt(() => call("setTrashed", { type: "task", id: task.id, trashed: true }))) { openTask(null); toast(`Moved to trash: ${task.title}`, { action: { label: "Undo", run: () => void attempt(() => call("setTrashed", { type: "task", id: task.id, trashed: false })) } }); } }}><Trash2 size={16} />Trash</button>
        <button className="primary" disabled={saving || !changed.length || !draft.title.trim()}>{saving ? "Saving…" : "Save"}</button>
      </footer>
    </form>
  </Dialog>;
}
