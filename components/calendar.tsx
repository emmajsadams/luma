"use client";
import { ChevronLeft, ChevronRight, MapPin, Plus, Repeat, Rss, Trash2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { addDays, daysBetween } from "../lib/calendar";
import { dayLabel, eventTime, layoutDay, localStamp, longDay, monthGrid, onDay, onThisClock, repeatLabel, time, weekOf, zone, type Event, type Recurrence, type Shown, type Task } from "../lib/view";
import { useLuma, type CallError } from "./provider";
import { Loading } from "./tasks";
import { Dialog } from "./ui";
import { CalendarLinks } from "./settings";

/** Events overlapping from..to on this device's clock. Null until loaded; with keep, the previous days' events until then. */
export function useEvents(from: string, to: string, keep = false) {
  const { call, changes } = useLuma();
  const [found, setFound] = useState<{ key: string; events: Shown[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const key = `${from} ${to}`;
  useEffect(() => {
    let current = true, retry: ReturnType<typeof setTimeout>;
    // A day more on each side, because an event's own time zone can put it on a neighbouring date.
    const load = () => call<{ events: Event[] }>("events", { from: addDays(from, -1), to: addDays(to, 1), limit: 2000 }).then((r) => {
      if (!current) return;
      setProblem(null);
      setFound({ key, events: r.events.map((e) => onThisClock(e)).sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.from.localeCompare(b.from)) });
    }, () => { if (current) { setProblem("Couldn’t load your events. Trying again."); retry = setTimeout(load, 4000); } });
    void load();
    return () => { current = false; clearTimeout(retry); };
  }, [call, changes, from, to, key]);
  return { events: keep || found?.key === key ? (found?.events ?? null) : null, problem };
}

type Draft = { event: Event | null; start: string; end: string };
type Fields = Pick<Event, "title" | "location" | "description" | "allDay" | "start" | "end" | "timeZone" | "recurrence">;
const fieldsOf = (e: Event): Fields => ({ title: e.title, location: e.location, description: e.description, allDay: e.allDay, start: e.series?.start ?? e.start, end: e.series?.end ?? e.end, timeZone: e.timeZone, recurrence: e.recurrence });
const KEYS = ["title", "location", "description", "allDay", "start", "end", "timeZone", "recurrence"] as const, TIMES: readonly string[] = ["allDay", "start", "end", "timeZone"];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const HOUR = 52;

export function CalendarPage() {
  const { data, today, openTask } = useLuma();
  const router = useRouter(), asked = useSearchParams().get("day");
  const day = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && Number.isFinite(Date.parse(asked)) ? asked : today;
  const [mode, setMode] = useState<"month" | "week">("month");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sharing, setSharing] = useState(false);
  const days = useMemo(() => (mode === "month" ? monthGrid(day) : weekOf(day)), [mode, day]);
  const loaded = useEvents(days[0], days[days.length - 1], true), events = loaded.events ?? [];
  if (!data) return <Loading />;
  const go = (to: string) => router.replace(`/calendar?day=${to}`, { scroll: false });
  const move = (n: number) => {
    if (mode === "week") return go(addDays(day, 7 * n));
    const [y, m, d] = day.split("-").map(Number), last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
    go(new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10));
  };
  const add = (on: string, hour?: number) => {
    const start = hour === undefined ? `${on}T${on === today ? localStamp(new Date(Date.now() + 3_600_000)).slice(11, 13) : "09"}:00` : `${on}T${String(hour).padStart(2, "0")}:00`;
    const h = Number(start.slice(11, 13));
    setDraft({ event: null, start, end: h === 23 ? `${addDays(on, 1)}T00:00` : `${on}T${String(h + 1).padStart(2, "0")}:00` });
  };
  const edit = (e: Event) => setDraft({ event: e, start: e.series?.start ?? e.start, end: e.series?.end ?? e.end });
  const tasksOn = (d: string) => data.tasks.filter((t) => t.dueDate === d);
  const title = new Date(`${day}T12:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  return <>
    <header className="page-head cal-head">
      <h1>{title}</h1>
      <div className="row">
        <button className="icon" aria-label={mode === "month" ? "Previous month" : "Previous week"} onClick={() => move(-1)}><ChevronLeft size={20} /></button>
        <button onClick={() => go(today)}>Today</button>
        <button className="icon" aria-label={mode === "month" ? "Next month" : "Next week"} onClick={() => move(1)}><ChevronRight size={20} /></button>
      </div>
      <div className="segmented" role="group" aria-label="View"><button aria-pressed={mode === "month"} onClick={() => setMode("month")}>Month</button><button aria-pressed={mode === "week"} onClick={() => setMode("week")}>Week</button></div>
      <span className="grow" />
      <button onClick={() => setSharing(true)}><Rss size={16} />Apple Calendar</button>
      <button className="primary" onClick={() => add(day)}><Plus size={17} />New event</button>
    </header>
    {loaded.problem && <p className="offline" role="alert">{loaded.problem}</p>}
    <div className="cal">
      {mode === "month" ? <Month days={days} day={day} events={events} tasksOn={tasksOn} onPick={go} onAdd={add} onEdit={edit} /> : <Week days={days} events={events} tasksOn={tasksOn} onAdd={add} onEdit={edit} onPick={go} onTask={openTask} />}
      <aside className="agenda day" aria-label={longDay(day)}>
        <h2>{longDay(day)}<small>{Math.abs(daysBetween(today, day)) <= 1 ? dayLabel(day, today) : ""}</small></h2>
        <ul>
          {events.filter((e) => onDay(e, day)).map((e) => <li key={e.id + e.start}><button onClick={() => edit(e)}><time>{eventTime(e, day)}</time><span>{e.title}{e.location && <small><MapPin size={12} />{e.location}</small>}{e.recurrence && <small><Repeat size={12} />{repeatLabel(e.recurrence)}</small>}</span></button></li>)}
          {tasksOn(day).map((t) => <li key={t.id} className="is-task"><button onClick={() => openTask(t)}><time>Task</time><span>{t.title}</span></button></li>)}
        </ul>
        {!events.some((e) => onDay(e, day)) && !tasksOn(day).length && loaded.events && !loaded.problem && <p className="quiet">Nothing planned</p>}
        <button className="more" onClick={() => add(day)}><Plus size={15} />Add an event</button>
      </aside>
    </div>
    {draft && <EventDialog draft={draft} onClose={() => setDraft(null)} />}
    {sharing && <Dialog title="Show Luma in Apple Calendar" onClose={() => setSharing(false)}><CalendarLinks /></Dialog>}
  </>;
}

type GridProps = { days: string[]; events: Shown[]; tasksOn: (day: string) => Task[]; onAdd: (day: string, hour?: number) => void; onEdit: (e: Event) => void; onPick: (day: string) => void };
const weekday = (day: string, style: "short" | "narrow") => new Date(`${day}T12:00`).toLocaleDateString(undefined, { weekday: style });

function Month({ days, day, events, tasksOn, onPick, onAdd, onEdit }: GridProps & { day: string }) {
  const { today } = useLuma();
  return <div className="month">
    <div className="week-names" aria-hidden>{days.slice(0, 7).map((d) => <span key={d}>{weekday(d, "short")}</span>)}</div>
    <div className="cells">{days.map((d) => {
      const list = events.filter((e) => onDay(e, d)), tasks = tasksOn(d), room = 3, total = list.length + tasks.length, shownEvents = list.slice(0, total > room ? room - 1 : room), shownTasks = tasks.slice(0, Math.max(0, (total > room ? room - 1 : room) - shownEvents.length));
      const rest = total - shownEvents.length - shownTasks.length;
      return <div key={d} className={["cell", d.slice(0, 7) !== day.slice(0, 7) && "outside", d === today && "today-cell", d === day && "picked"].filter(Boolean).join(" ")} onDoubleClick={() => onAdd(d)}>
        <button className="date" aria-current={d === today ? "date" : undefined} aria-pressed={d === day} aria-label={`${longDay(d)}, ${total} ${total === 1 ? "item" : "items"}`} onClick={() => onPick(d)}><span>{Number(d.slice(8))}</span></button>
        {shownEvents.map((e) => <button key={e.id + e.start} className={e.allDay ? "chip all" : "chip"} onClick={() => onEdit(e)}>{!e.allDay && e.from.slice(0, 10) === d && <time>{time(e.from).replace(":00", "").toLowerCase()}</time>}{e.title}</button>)}
        {shownTasks.map((t) => <span key={t.id} className="chip task-chip">{t.title}</span>)}
        {rest > 0 && <span className="rest">{rest} more</span>}
        {total > 0 && <span className="dots" aria-hidden>{list.slice(0, 3).map((e) => <i key={e.id + e.start} />)}{tasks.length > 0 && <i className="task-dot" />}</span>}
      </div>;
    })}</div>
  </div>;
}

function Week({ days, events, tasksOn, onAdd, onEdit, onPick, onTask }: GridProps & { onTask: (t: Task) => void }) {
  const { today } = useLuma();
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => { const box = scroll.current, column = box?.querySelector<HTMLElement>(".week-head .today-cell");
    box?.scrollTo({ top: 7 * HOUR - 12, left: column ? column.offsetLeft - 58 : 0 }); // narrow screens show about three days
  }, []);
  const now = new Date(), minutes = now.getHours() * 60 + now.getMinutes();
  return <div className="week" ref={scroll} tabIndex={0} role="region" aria-label="Week">
    <div className="week-head"><span />{days.map((d) => <div key={d} className={d === today ? "today-cell" : ""}>
      <button className="date" onClick={() => onPick(d)} aria-label={longDay(d)}>{weekday(d, "short")} <span>{Number(d.slice(8))}</span></button>
      {events.filter((e) => e.allDay && onDay(e, d)).map((e) => <button key={e.id + e.start} className="chip all" onClick={() => onEdit(e)}>{e.title}</button>)}
      {tasksOn(d).slice(0, 3).map((t) => <button key={t.id} className="chip task-chip" onClick={() => onTask(t)}>{t.title}</button>)}
      {tasksOn(d).length > 3 && <span className="rest">{tasksOn(d).length - 3} more tasks</span>}
    </div>)}</div>
    <div className="week-body" style={{ height: 24 * HOUR }}>
      <div className="hours" aria-hidden>{Array.from({ length: 23 }, (_, i) => <span key={i} style={{ top: (i + 1) * HOUR }}>{time(`2026-01-01T${String(i + 1).padStart(2, "0")}:00`).replace(":00", "")}</span>)}</div>
      {days.map((d) => <div key={d} className="day-column" onClick={(e) => { if (e.target === e.currentTarget) onAdd(d, Math.min(23, Math.floor((e.nativeEvent as MouseEvent).offsetY / HOUR))); }}>
        {layoutDay(events, d).map(({ event: e, top, height, column, columns }) => <button key={e.id + e.start} className={columns > 1 ? "block tight" : "block"} title={`${e.title}, ${time(e.from)}`} onClick={() => onEdit(e)}
          style={{ top: (top / 60) * HOUR, height: Math.max(20, (height / 60) * HOUR - 2), left: `${(column / columns) * 100}%`, width: `calc(${100 / columns}% - 3px)` }}><strong>{e.title}</strong><time>{time(e.from)}</time></button>)}
        {d === today && <i className="now" style={{ top: (minutes / 60) * HOUR }} />}
      </div>)}
    </div>
  </div>;
}

const REPEATS: Recurrence["unit"][] = ["day", "weekday", "week", "month", "year"];
function EventDialog({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { call, attempt, toast } = useLuma();
  const old = draft.event;
  const [form, setForm] = useState<Fields>(() => (old ? fieldsOf(old) : { title: "", location: "", description: "", allDay: false, start: draft.start, end: draft.end, timeZone: zone(), recurrence: null }));
  const [first, setFirst] = useState(form); // what this form started from, or last took in from elsewhere
  const [version, setVersion] = useState(old?.version);
  const [saving, setSaving] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }));
  const dirty = JSON.stringify(form) !== JSON.stringify(first);
  const close = () => { if (!dirty || confirm("Discard your changes?")) onClose(); };
  const elsewhere = old && !form.allDay && form.timeZone !== zone() ? form.timeZone : null;
  function setAllDay(allDay: boolean) {
    // An event until midnight does not reach into the next day.
    const last = form.end.endsWith("T00:00") && form.end.slice(0, 10) > form.start.slice(0, 10) ? addDays(form.end, -1) : form.end.slice(0, 10);
    set(allDay ? { allDay, start: form.start.slice(0, 10), end: last } : { allDay, start: `${form.start}T09:00`, end: `${form.end}T10:00` });
  }
  function setStart(start: string) {
    if (!start) return;
    // Moving the start moves the end with it, keeping the length.
    const at = (v: string) => Date.parse(form.allDay ? v : `${v}:00Z`);
    const end = new Date(at(start) + at(form.end) - at(form.start)).toISOString().slice(0, form.allDay ? 10 : 16);
    set({ start, end, ...(form.recurrence?.until && form.recurrence.until < start.slice(0, 10) ? { recurrence: { ...form.recurrence, until: undefined } } : {}) });
  }
  const bad = form.end < form.start || (!form.allDay && form.end === form.start);
  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    const { allDay: _, ...all } = form;
    const ok = await attempt(async () => {
      if (!old) return call("createEvents", { timeZone: zone(), requestId, events: [{ ...all, recurrence: all.recurrence ?? undefined }] });
      const typed = KEYS.filter((k) => !same(form[k], first[k])), mine = KEYS.filter((k) => typed.includes(k) || (TIMES.includes(k) && typed.some((t) => TIMES.includes(t))));
      const changes = Object.fromEntries(mine.filter((k) => k !== "allDay").map((k) => [k, form[k]]));
      const send = (expectedVersion?: number) => call("updateEvents", { updates: [{ id: old.id, expectedVersion, ...changes }] });
      try { return await send(version); } catch (error) {
        if (!(error as CallError).conflict) throw error;
        // Changed elsewhere while open. Take those changes in, keeping what was typed here.
        const event = await call<Event>("event", { id: old.id }), latest = fieldsOf(event);
        const clash = mine.some((k) => !same(latest[k], first[k]) && !same(latest[k], form[k]));
        setFirst(latest); setVersion(event.version);
        setForm({ ...latest, ...Object.fromEntries(mine.map((k) => [k, form[k]])) });
        if (clash) throw new Error("This event was also changed somewhere else. Your edits are still here. Check it, then save again.");
        return send(event.version);
      }
    });
    setSaving(false);
    if (ok) onClose();
  }
  const type = form.allDay ? "date" : "datetime-local";
  return <Dialog title={old ? "Edit event" : "New event"} onClose={close}>
    <form className="form" onSubmit={save}>
      <label className="wide">Event<input data-focus value={form.title} maxLength={500} required onChange={(e) => set({ title: e.target.value })} /></label>
      <label className="wide switch"><input type="checkbox" checked={form.allDay} onChange={(e) => setAllDay(e.target.checked)} />All day</label>
      <label>Starts<input type={type} required value={form.start} onChange={(e) => setStart(e.target.value)} /></label>
      <label>Ends<input type={type} required value={form.end} min={form.start} onChange={(e) => e.target.value && set({ end: e.target.value })} /></label>
      {elsewhere && <p className="wide hint">Times are in {elsewhere.replace(/_/g, " ")}.</p>}
      {bad && <p className="wide hint bad" role="alert">The event ends before it starts.</p>}
      <label>Repeats<select value={form.recurrence ? `${form.recurrence.every} ${form.recurrence.unit}` : ""} onChange={(e) => { const [every, unit] = e.target.value.split(" "); set({ recurrence: unit ? { every: Number(every), unit: unit as Recurrence["unit"], ...(form.recurrence?.until ? { until: form.recurrence.until } : {}) } : null }); }}>
        <option value="">Never</option>{[...REPEATS.map((unit) => ({ every: 1, unit })), { every: 2, unit: "week" as const }, ...(first.recurrence && first.recurrence.every > 1 && !(first.recurrence.every === 2 && first.recurrence.unit === "week") ? [first.recurrence] : [])].map((r) => <option key={`${r.every} ${r.unit}`} value={`${r.every} ${r.unit}`}>{repeatLabel(r)}</option>)}</select></label>
      <label>Until<input type="date" disabled={!form.recurrence} min={form.start.slice(0, 10)} value={form.recurrence?.until ?? ""} onChange={(e) => form.recurrence && set({ recurrence: { ...form.recurrence, until: e.target.value || undefined } })} /></label>
      {old?.recurrence && <p className="wide hint">This changes every occurrence. The dates above are the first one.</p>}
      <label className="wide">Location<input value={form.location} maxLength={500} onChange={(e) => set({ location: e.target.value })} /></label>
      <label className="wide">Notes<textarea rows={3} value={form.description} onChange={(e) => set({ description: e.target.value })} /></label>
      <footer className="wide">
        {old ? <button type="button" className="danger" onClick={async () => { if (await attempt(() => call("setTrashed", { type: "event", id: old.id, trashed: true }))) { onClose(); toast(`Moved to trash: ${old.title}`, { action: { label: "Undo", run: () => void attempt(() => call("setTrashed", { type: "event", id: old.id, trashed: false })) } }); } }}><Trash2 size={16} />{old.recurrence ? "Trash all" : "Trash"}</button> : <span />}
        <button className="primary" disabled={saving || bad || !form.title.trim() || (!!old && !dirty)}>{saving ? "Saving…" : "Save"}</button>
      </footer>
    </form>
  </Dialog>;
}
