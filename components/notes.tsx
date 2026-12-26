"use client";
import { ArrowLeft, Eye, Folder, PenLine, Plus, Search, Trash2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { drafts, editing, inTurn, push } from "../lib/drafts";
import type { Note, NoteSummary } from "../lib/view";
import { CallError, useLuma } from "./provider";
import { Loading } from "./tasks";
import { Empty } from "./ui";

export function NotesPage() {
  const { data, call, attempt } = useLuma();
  const router = useRouter(), openId = useSearchParams().get("id");
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<{ text: string; ids: Set<string>; partial: boolean } | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const text = search.trim();
  useEffect(() => {
    if (!text) return;
    const timer = setTimeout(() => { call<{ notes: NoteSummary[]; total: number; partial?: boolean }>("notes", { text, limit: 100 }).then((r) => setFound({ text, ids: new Set(r.notes.map((n) => n.id)), partial: r.notes.length < r.total || !!r.partial }), () => setFound({ text, ids: new Set(), partial: true })); }, 250);
    return () => clearTimeout(timer);
  }, [text, call]);
  if (!data) return <Loading />;
  const folders = [...new Set(data.notes.flatMap((n) => n.folder ?? []))].sort();
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const list = data.notes.filter((n) => (folder === null || n.folder === folder || n.folder?.startsWith(`${folder}/`)) && (!text || (found?.text === text && found.ids.has(n.id)) || words.every((w) => `${n.title} ${n.preview} ${n.tags.join(" ")}`.toLowerCase().includes(w))))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  async function create() {
    let made: { id: string } | undefined;
    if (await attempt(async () => { made = await call("createNote", { title: "Untitled", body: "", ...(folder ? { folder } : {}), requestId: crypto.randomUUID() }); })) router.push(`/notes?id=${made!.id}&new=1`);
  }
  return <div className={openId ? "notes has-open" : "notes"}>
    <div className="note-list">
      <header className="page-head"><h1>Notes</h1><button className="primary" onClick={() => void create()}><Plus size={17} />New note</button></header>
      <label className="search"><Search size={16} aria-hidden /><input type="search" placeholder="Search notes" aria-label="Search notes" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      {folders.length > 0 && <div className="tabs" role="group" aria-label="Folder"><button aria-pressed={folder === null} onClick={() => setFolder(null)}>All</button>{folders.map((f) => <button key={f} aria-pressed={folder === f} onClick={() => setFolder(f)}>{f}</button>)}</div>}
      <ul>{list.map((n) => <li key={n.id}><button aria-current={n.id === openId ? "true" : undefined} onClick={() => router.push(`/notes?id=${n.id}`)}>
        <strong>{n.title}</strong><span>{n.preview.replace(/[#*_>`~-]+/g, " ").replace(/\s+/g, " ").trim() || "Empty note"}</span>
        <small>{new Date(n.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}{n.folder && <><Folder size={12} />{n.folder}</>}</small></button></li>)}</ul>
      {text && found?.text === text && found.partial && <p className="hint">Some long notes were not searched all the way through. Add another word to narrow it down.</p>}
      {!list.length && <Empty title={text ? "No notes match" : "No notes yet"}>{text ? undefined : "Write one here, or ask any connected AI to save one."}</Empty>}
    </div>
    <div className="note-pane">{openId ? <NoteEditor key={openId} id={openId} onClose={() => router.push("/notes")} /> : <Empty title="Pick a note to read">Or start a new one.</Empty>}</div>
  </div>;
}

type Status = "saved" | "typing" | "saving" | "failed";
function NoteEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const { call, attempt, toast, data } = useLuma();
  const router = useRouter();
  const isNew = useSearchParams().get("new") === "1";
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [writing, setWriting] = useState(isNew);
  const [status, setStatus] = useState<Status>("saved");
  const [theirs, setTheirs] = useState<Note | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [gone, setGone] = useState(false); // trashed elsewhere while there was unsaved text
  // The editor's truth, readable from timers and while leaving. Text not saved yet is in lib/drafts.ts.
  const state = useRef<{ base: Note | null; title: string; body: string; busy: Promise<void> | null; blocked: boolean; left: boolean }>({ base: null, title: "", body: "", busy: null, blocked: false, left: false });

  const show = useCallback((note: Note, draft?: { title: string; body: string }) => {
    const next = draft ?? note;
    Object.assign(state.current, { base: note, title: next.title, body: next.body, blocked: false });
    setTitle(next.title); setBody(next.body); setReady(true); setProblem(null); setTheirs(null); setGone(false);
  }, []);

  /** Saves until nothing is left to save. Calls made meanwhile join the one running. */
  const save = useCallback((): Promise<void> => {
    const s = state.current;
    return (s.busy ??= (async () => {
      try {
        while (drafts.get(id) && !s.blocked && !s.left) {
          setStatus("saving");
          const { base, theirs } = await push(call, id);
          if (base) s.base = base;
          if (theirs) { s.blocked = true; setTheirs(theirs); }
        }
        setStatus(s.blocked ? "failed" : "saved");
      } catch (error) {
        const e = error as CallError;
        if (e.message.startsWith("Not found")) { s.blocked = true; setGone(true); }
        // Said once: the status line keeps showing it while this retries.
        else if (e.status !== 0) setStatus((old) => { if (old !== "failed") queueMicrotask(() => toast(e.message, { bad: true })); return old; });
        setStatus("failed");
      } finally { s.busy = null; }
    })());
  }, [call, id, toast]);

  useEffect(() => {
    const s = state.current;
    s.left = false;
    editing.add(id);
    // After any save still running from the last time this note was open.
    void inTurn(id, async () => { await drafts.recover(id); return call<Note>("note", { id }); }).then((note) => {
      if (s.left) return;
      const kept = drafts.get(id);
      if (kept) { show(kept.base, kept); setStatus("typing"); void save(); } else show(note);
    }, (error: Error) => {
      const kept = drafts.get(id);
      if (!kept) return setProblem(error.message);
      show(kept.base, kept); setStatus("failed");
      if (error.message.startsWith("Not found")) { s.blocked = true; setGone(true); }
    });
    return () => { s.left = true; editing.delete(id); void push(call, id).catch(() => {}); };
  }, [call, id, show, save]);

  // Pick up changes made elsewhere, but never over unsaved typing.
  const version = data?.notes.find((n) => n.id === id)?.version;
  useEffect(() => {
    const s = state.current;
    if (!version || !s.base || version <= s.base.version || drafts.get(id) || s.busy) return;
    void call<Note>("note", { id }).then((note) => { if (!drafts.get(id) && !s.busy && note.version > (s.base?.version ?? 0)) show(note); }, () => {});
  }, [version, call, id, show]);

  useEffect(() => { if (status !== "typing") return; const t = setTimeout(() => void save(), 700); return () => clearTimeout(t); }, [status, title, body, save]);
  useEffect(() => { if (status !== "failed" || theirs || gone) return; const t = setInterval(() => void save(), 8000); return () => clearInterval(t); }, [status, theirs, gone, save]);
  useEffect(() => {
    const hiding = () => { if (document.visibilityState === "hidden") void save(); };
    document.addEventListener("visibilitychange", hiding);
    return () => document.removeEventListener("visibilitychange", hiding);
  }, [save]);

  const [moving, setMoving] = useState(false); // typing waits meanwhile, or it would be lost with the old note
  async function saveAsNew() {
    let made: { id: string } | undefined;
    setMoving(true);
    const { title, body } = state.current;
    if (!(await attempt(async () => { made = await call("createNote", { title: title.trim() || "Untitled", body, requestId: crypto.randomUUID() }); }))) return setMoving(false);
    drafts.delete(id);
    router.replace(`/notes?id=${made!.id}`);
  }
  const type = (change: { title?: string; body?: string }) => {
    Object.assign(state.current, change);
    if (change.title !== undefined) setTitle(change.title);
    if (change.body !== undefined) setBody(change.body);
    drafts.set(id, { base: state.current.base!, title: state.current.title, body: state.current.body });
    if (!state.current.blocked) setStatus("typing");
  };
  if (problem) return <Empty title="Couldn’t open this note">{problem}</Empty>;
  if (!ready) return <p className="loading" role="status">Loading…</p>;
  return <article className="note">
    <header>
      <button className="icon back" aria-label="Back to notes" onClick={onClose}><ArrowLeft size={19} /></button>
      <span className={`save-state ${status}`} role="status">{{ saved: "Saved", typing: "Editing", saving: "Saving…", failed: "Not saved yet" }[status]}</span>
      <button onClick={() => setWriting(!writing)}>{writing ? <Eye size={16} /> : <PenLine size={16} />}{writing ? "Read" : "Edit"}</button>
      <button className="icon" aria-label="Move note to trash" onClick={async () => { await save(); if (await attempt(() => call("setTrashed", { type: "note", id, trashed: true }))) { drafts.delete(id); onClose(); toast(`Moved to trash: ${title}`, { action: { label: "Undo", run: () => void attempt(() => call("setTrashed", { type: "note", id, trashed: false })) } }); } }}><Trash2 size={17} /></button>
    </header>
    {theirs && <div className="clash" role="alert"><p>This note was also changed somewhere else. Your version isn’t saved yet.</p>
      <button onClick={() => { drafts.delete(id); show(theirs); setStatus("saved"); }}>Use the other version</button>
      <button className="primary" onClick={() => { state.current.base = theirs; state.current.blocked = false; drafts.set(id, { base: theirs, title: state.current.title, body: state.current.body }); setTheirs(null); void save(); }}>Replace it with mine</button></div>}
    {gone && <div className="clash" role="alert"><p>This note was moved to trash somewhere else. Your latest text isn’t saved.</p>
      <button className="danger" disabled={moving} onClick={() => { drafts.delete(id); onClose(); }}>Discard my text</button>
      <button className="primary" disabled={moving} onClick={() => void saveAsNew()}>Save as a new note</button></div>}
    {!writing ? <h1 className="note-title">{title}</h1> : <input className="note-title" aria-label="Note title" readOnly={moving} value={title} maxLength={500} autoFocus={isNew} onFocus={(e) => { if (isNew && title === "Untitled") e.target.select(); }} onChange={(e) => type({ title: e.target.value })} />}
    {writing ? <textarea aria-label="Note text" readOnly={moving} value={body} placeholder="Write in Markdown…" onChange={(e) => type({ body: e.target.value })} />
      : <div className="prose">{body.trim() ? <Markdown remarkPlugins={[remarkGfm]} components={{
          a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>,
          input: ({ checked }) => <input type="checkbox" checked={!!checked} disabled readOnly aria-label={checked ? "Done" : "Not done"} />,
          // Loading an outside picture would tell its server the note was opened.
          img: ({ src, alt }) => <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noreferrer noopener">{alt || "Picture"}</a>,
        }}>{body}</Markdown> : <button className="link" onClick={() => setWriting(true)}>This note is empty. Start writing</button>}</div>}
  </article>;
}
