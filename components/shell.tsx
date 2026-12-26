"use client";
import { CalendarDays, CircleCheck, NotebookPen, Search, Settings, Sun } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { BRAND } from "../lib/brand";
import { drafts } from "../lib/drafts";
import { moonPhase } from "../lib/view";
import { LumaProvider, useLuma } from "./provider";
import { TaskDialog } from "./tasks";
import { Dialog, Moon } from "./ui";

const LINKS = [["/", "Today", Sun], ["/tasks", "Tasks", CircleCheck], ["/calendar", "Calendar", CalendarDays], ["/notes", "Notes", NotebookPen], ["/settings", "Settings", Settings]] as const;

export function Shell({ children }: { children: ReactNode }) { return <LumaProvider><Frame>{children}</Frame></LumaProvider>; }

function Frame({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { openedTask, problem, data } = useLuma();
  const [finding, setFinding] = useState(false);
  const waiting = useSyncExternalStore(drafts.watch, drafts.waiting, drafts.waiting);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setFinding((f) => !f); }
      const typing = (e.target as HTMLElement).closest?.("input, textarea, select, dialog");
      if (e.key === "n" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { const box = document.getElementById("quick-add"); if (box) { e.preventDefault(); box.focus(); } }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return <div className="app">
    <a className="skip" href="#main">Skip to content</a>
    <nav className="rail" aria-label="Main">
      <Link href="/" className="brand"><Moon phase={moonPhase()} size={30} /><span>{BRAND}</span></Link>
      <button className="find" onClick={() => setFinding(true)}><Search size={17} aria-hidden /><span>Find</span><kbd>⌘K</kbd></button>
      {LINKS.map(([href, title, Icon]) => <Link key={href} href={href} aria-current={path === href ? "page" : undefined}><Icon size={20} aria-hidden /><span>{title}</span></Link>)}
    </nav>
    <main id="main" tabIndex={-1}>{problem && data && <p className="offline" role="alert">{problem} What you see may be out of date.</p>}
      {waiting.map((d) => <p key={d.id} className="offline" role="alert">Changes to “{d.title}” aren’t saved yet. <Link href={`/notes?id=${d.id}`}>Open the note</Link></p>)}
      {children}</main>
    {openedTask && <TaskDialog key={openedTask.id} task={openedTask} />}
    {finding && <Finder onClose={() => setFinding(false)} />}
  </div>;
}

function Finder({ onClose }: { onClose: () => void }) {
  const { data, openTask } = useLuma();
  const router = useRouter();
  const [text, setText] = useState("");
  const [picked, setPicked] = useState(0);
  const words = text.toLowerCase().split(/\s+/).filter(Boolean), match = (s: string) => words.every((w) => s.toLowerCase().includes(w));
  const results = [
    ...LINKS.filter(([, title]) => match(title)).map(([href, title, Icon]) => ({ key: href, title, kind: "Go to", Icon, run: () => router.push(href) })),
    ...(words.length ? (data?.tasks ?? []).filter((t) => match(`${t.title} ${t.project ?? ""}`)).slice(0, 8).map((t) => ({ key: t.id, title: t.title, kind: t.project ?? "Task", Icon: CircleCheck, run: () => openTask(t) })) : []),
    ...(words.length ? (data?.notes ?? []).filter((n) => match(`${n.title} ${n.preview}`)).slice(0, 8).map((n) => ({ key: n.id, title: n.title, kind: n.folder ?? "Note", Icon: NotebookPen, run: () => router.push(`/notes?id=${n.id}`) })) : []),
  ];
  const at = Math.min(picked, Math.max(0, results.length - 1));
  const run = (i: number) => { const r = results[i]; if (r) { onClose(); r.run(); } };
  return <Dialog title="Find" onClose={onClose}>
    <input className="finder" data-focus role="combobox" aria-expanded aria-controls="found" aria-activedescendant={results[at] && `found-${at}`} aria-label="Find a task, note or page" placeholder="Find a task, note or page" value={text} onChange={(e) => { setText(e.target.value); setPicked(0); }}
      onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setPicked(Math.min(at + 1, results.length - 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setPicked(Math.max(at - 1, 0)); } if (e.key === "Enter") { e.preventDefault(); run(at); } }} />
    <ul id="found" role="listbox" aria-label="Results" className="found">{results.map((r, i) => <li key={r.key} id={`found-${i}`} role="option" aria-selected={i === at} onMouseMove={() => setPicked(i)} onClick={() => run(i)}><r.Icon size={17} aria-hidden /><span>{r.title}</span><small>{r.kind}</small></li>)}</ul>
    {!results.length && <p className="quiet">Nothing found</p>}
  </Dialog>;
}
