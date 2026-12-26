"use client";
import Link from "next/link";
import { addDays } from "../lib/calendar";
import { byDue, byUrgency, dayLabel, eventTime, moonPhase, onDay } from "../lib/view";
import { useEvents } from "./calendar";
import { useLuma } from "./provider";
import { Loading, QuickAdd, TaskGroup } from "./tasks";
import { Empty, Moon } from "./ui";

export function TodayPage() {
  const { data, today } = useLuma();
  const { events, problem } = useEvents(today, addDays(today, 2));
  if (!data) return <Loading />;
  const due = data.tasks.filter((t) => t.dueDate === today).sort(byUrgency), overdue = data.tasks.filter((t) => t.dueDate && t.dueDate < today).sort(byUrgency);
  const next = data.tasks.filter((t) => t.dueDate && t.dueDate > today && t.dueDate <= addDays(today, 7)).sort(byDue);
  const date = new Date(`${today}T12:00`);
  return <>
    <header className="today-head">
      <span className="numeral" aria-hidden>{date.getDate()}</span>
      <div><h1>{date.toLocaleDateString(undefined, { weekday: "long" })}</h1><p>{date.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}</p></div>
      <span className="kanji" aria-hidden>{"日月火水木金土"[date.getDay()]}</span>
      <Moon phase={moonPhase(date)} />
    </header>
    <div className="today">
      <div>
        <QuickAdd day={today} />
        {!due.length && <Empty title="Nothing due today">{overdue.length ? `${overdue.length} older ${overdue.length === 1 ? "task is" : "tasks are"} still open below.` : "Enjoy the quiet."}</Empty>}
        <TaskGroup title="Due today" tasks={due} hideDue />
        <TaskGroup title="Overdue" tone="late" tasks={overdue} limit={5} />
        <TaskGroup title="Next 7 days" tasks={next} limit={8} />
      </div>
      <aside className="agenda" aria-label="Coming up">
        {problem && <p className="hint bad" role="status">{problem}</p>}
        {[0, 1, 2].map((n) => { const day = addDays(today, n), list = (events ?? []).filter((e) => onDay(e, day));
          return <section key={day}><h2>{dayLabel(day, today)}</h2>{events && !list.length && <p className="quiet">No events</p>}
            <ul>{list.map((e) => <li key={e.id + e.start}><Link href={`/calendar?day=${day}`}><time>{eventTime(e, day)}</time><span>{e.title}{e.location && <small>{e.location}</small>}</span></Link></li>)}</ul></section>; })}
      </aside>
    </div>
  </>;
}
