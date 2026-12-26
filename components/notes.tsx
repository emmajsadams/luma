"use client";
import { ArrowLeft, BookHeart, Eye, Folder, Link2, Paperclip, PenLine, Pin, Plus, Search, Tag, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { flushSync } from "react-dom";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { drafts, editing, inTurn, push } from "../lib/drafts";
import type { Note, NoteSummary } from "../lib/view";
import { FolderDialog, foldersOf, FolderTree, inFolder, LinkDialog, OrganizeDialog, PinButton, TrashedNotes } from "./note-parts";
import { CallError, useLuma } from "./provider";
import { Loading } from "./tasks";
import { Empty } from "./ui";

const DIARY = "Diary";
/** A link's words, with the characters that would end it escaped. */
const words = (text: string) => text.replace(/[\\[\]`*<>&~]|(?<!\w)_|_(?!\w)/g, "\\$&").replace(/\s+/g, " ").trim();
/** Where a position in the old text is in the new one. A position inside the changed part goes to its end. */
function follow(at: number, old: string, now: string) {
  let same = 0, end = 0;
  const shorter = Math.min(old.length, now.length);
  while (same < shorter && old[same] === now[same]) same++;
  while (end < shorter - same && old[old.length - 1 - end] === now[now.length - 1 - end]) end++;
  return at < same ? at : at > old.length - end ? at + now.length - old.length : now.length - end;
}
const followAll = (places: Set<{ at: number }>, old: string, now: string) => { for (const place of places) place.at = follow(place.at, old, now); };

export function NotesPage() {
  const { data, call, attempt, today } = useLuma();
  const router = useRouter(), openId = useSearchParams().get("id");
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<{ text: string; ids: Set<string>; partial: boolean } | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [view, setView] = useState<"notes" | "trash" | "rename">("notes");
  const text = search.trim();
  useEffect(() => {
    if (!text) return;
    const timer = setTimeout(() => { call<{ notes: NoteSummary[]; total: number; partial?: boolean }>("notes", { text, limit: 100 }).then((r) => setFound({ text, ids: new Set(r.notes.map((n) => n.id)), partial: r.notes.length < r.total || !!r.partial }), () => setFound({ text, ids: new Set(), partial: true })); }, 250);
    return () => clearTimeout(timer);
  }, [text, call]);
  if (!data) return <Loading />;
  const terms = text.toLowerCase().split(/\s+/).filter(Boolean);
  const list = data.notes.filter((n) => inFolder(n, folder) && (!text || (found?.text === text && found.ids.has(n.id)) || terms.every((w) => `${n.title} ${n.preview} ${n.tags.join(" ")}`.toLowerCase().includes(w))))
    // A diary reads by date; everything else by what changed last.
    .sort((a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false) || (folder?.split("/").pop() === DIARY ? b.title.localeCompare(a.title) : b.updatedAt.localeCompare(a.updatedAt)));
  async function openToday() {
    const known = data!.notes.find((n) => n.folder === DIARY && n.title === today);
    if (known) return router.push(`/notes?id=${known.id}`);
    let made: { id: string; trashed: boolean } | undefined;
    // The same request on every device, so two of them never start two pages for one day.
    const ok = await attempt(async () => {
      made = await call("createNote", { title: today, body: "", folder: DIARY, requestId: `diary:${today}` });
      if (made!.trashed) await call("setTrashed", { type: "note", id: made!.id, trashed: false });
    });
    if (ok) router.push(`/notes?id=${made!.id}&write=1`);
  }
  async function create() {
    let made: { id: string } | undefined;
    if (await attempt(async () => { made = await call("createNote", { title: "Untitled", body: "", ...(folder ? { folder } : {}), requestId: crypto.randomUUID() }); })) router.push(`/notes?id=${made!.id}&new=1`);
  }
  return <div className={openId ? "notes has-open" : "notes"}>
    <div className="note-list">
      <header className="page-head"><h1>{view === "trash" ? "Trash" : "Notes"}</h1><button aria-label="Today’s diary" title="Today’s diary" onClick={() => void openToday()}><BookHeart size={16} />Diary</button><button className="primary" onClick={() => void create()}><Plus size={17} />New note</button></header>
      <label className="search"><Search size={16} aria-hidden /><input type="search" placeholder="Search notes" aria-label="Search notes" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      <details className="places" open={typeof innerWidth === "undefined" || innerWidth > 760}><summary>{view === "trash" ? "Trash" : folder ?? "All notes"}</summary>
        <FolderTree notes={data.notes} folder={view === "trash" ? "" : folder} onPick={(path) => { setFolder(path); setView("notes"); }} />
        <div className="folder"><span className="twist" /><button aria-pressed={view === "trash"} onClick={() => setView("trash")}><Trash2 size={15} aria-hidden /><span>Trash</span></button></div>
      </details>
      {view === "trash" ? <TrashedNotes /> : <>
      {folder && <p className="where"><strong>{folder}</strong><button className="link" onClick={() => setView("rename")}>Rename or move</button></p>}
      <ul className="cards">{list.map((n) => <li key={n.id}><button aria-current={n.id === openId ? "true" : undefined} onClick={() => router.push(`/notes?id=${n.id}`)}>
        <strong>{n.pinned && <Pin size={13} fill="currentColor" aria-label="Pinned" />}{n.title}</strong><span>{n.preview.replace(/!?\[((?:\\.|[^\]\\])*)\]\([^)]*\)?/g, (_, name: string) => name.replace(/\\(.)/g, "$1")).replace(/[#*_>`~-]+/g, " ").replace(/\s+/g, " ").trim() || "Empty note"}</span>
        <small>{new Date(n.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}{n.folder && n.folder !== folder && <><Folder size={12} />{n.folder}</>}{n.tags.slice(0, 3).map((t) => <span className="tag" key={t}>{t}</span>)}</small></button></li>)}</ul>
      {text && found?.text === text && found.partial && <p className="hint">Some long notes were not searched all the way through. Add another word to narrow it down.</p>}
      {!list.length && <Empty title={text ? "No notes match" : "No notes yet"}>{text ? undefined : "Write one here, or ask any connected AI to save one."}</Empty>}
      </>}
      {view === "rename" && folder && <FolderDialog folder={folder} onClose={() => setView("notes")} onMoved={setFolder} />}
    </div>
    <div className="note-pane">{openId ? <NoteEditor key={openId} id={openId} onClose={() => router.push("/notes")} /> : <Empty title="Pick a note to read">Or start a new one.</Empty>}</div>
  </div>;
}

type Status = "saved" | "typing" | "saving" | "failed";
function NoteEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const { call, attempt, toast, data } = useLuma();
  const router = useRouter();
  const params = useSearchParams(), isNew = params.get("new") === "1";
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [writing, setWriting] = useState(isNew || params.get("write") === "1");
  const [asking, setAsking] = useState<"organize" | "link" | null>(null);
  const [adding, setAdding] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);
  const places = useRef(new Set<{ at: number }>()); // where files still uploading, and a link being picked, will go
  const linking = useRef<{ at: number; chosen: string }>(null);
  const composing = useRef(false); // halfway through a word in Japanese, Chinese and others
  const [status, setStatus] = useState<Status>("saved");
  const [theirs, setTheirs] = useState<Note | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [gone, setGone] = useState(false); // trashed elsewhere while there was unsaved text
  // The editor's truth, readable from timers and while leaving. Text not saved yet is in lib/drafts.ts.
  const state = useRef<{ base: Note | null; title: string; body: string; busy: Promise<void> | null; blocked: boolean; left: boolean }>({ base: null, title: "", body: "", busy: null, blocked: false, left: false });

  const show = useCallback((note: Note, draft?: { title: string; body: string }) => {
    const next = draft ?? note;
    followAll(places.current, state.current.body, next.body);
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
    if (change.body !== undefined) followAll(places.current, state.current.body, change.body);
    Object.assign(state.current, change);
    if (change.title !== undefined) setTitle(change.title);
    if (change.body !== undefined) setBody(change.body);
    drafts.set(id, { base: state.current.base!, title: state.current.title, body: state.current.body });
    if (!state.current.blocked) setStatus("typing");
  };
  /** Puts a finished upload in its place. Nothing is replaced, and whoever is typing or selecting carries on undisturbed. */
  const place = (text: string, at: number) => {
    const el = area.current, now = state.current.body, active = document.activeElement;
    const from = el?.selectionStart ?? 0, to = el?.selectionEnd ?? 0, moved = (n: number, after: boolean) => (n > at || (after && n === at) ? n + text.length : n);
    flushSync(() => type({ body: now.slice(0, at) + text + now.slice(at) }));
    if (el && (active === el || !active?.matches("input:not([type=file]), textarea"))) el.setSelectionRange(moved(from, true), moved(to, from === to));
  };
  /** Remembers what to link, because the text can change while the note is being picked. */
  const askLink = () => {
    const now = state.current.body, start = area.current?.selectionStart ?? now.length, picked = now.slice(start, area.current?.selectionEnd ?? start), chosen = picked.trim();
    linking.current = chosen ? { at: start + picked.indexOf(chosen), chosen } : now.slice(0, start).endsWith("[[") ? { at: start - 2, chosen: "[[" } : { at: start, chosen: "" };
    places.current.add(linking.current); setAsking("link");
  };
  const stopAsking = () => { if (linking.current) places.current.delete(linking.current); linking.current = null; setAsking(null); };
  /** Links the selected words, or puts the note's title where the cursor was. */
  const linkTo = (note: NoteSummary) => {
    const now = state.current.body, { at: from, chosen } = linking.current!, found = now.startsWith(chosen, from); // it may have been changed on another device
    const to = from + (found ? chosen.length : 0);
    const link = `[${found && chosen && chosen !== "[[" ? chosen.replace(/[\\[\]]/g, "\\$&").replace(/\s*\n\s*/g, " ") : words(note.title)}](/notes?id=${note.id})`;
    type({ body: now.slice(0, from) + link + now.slice(to) });
    requestAnimationFrame(() => { area.current?.focus(); area.current?.setSelectionRange(from + link.length, from + link.length); });
  };
  async function add(files: File[]) {
    const spot = { at: area.current?.selectionEnd ?? state.current.body.length };
    places.current.add(spot);
    for (const file of files) {
      setAdding((n) => n + 1);
      try {
        const answer = await fetch("/api/files", { method: "POST", headers: { "content-type": file.type || "application/octet-stream", "x-file-name": encodeURIComponent(file.name) }, body: file });
        const { value, error } = (await answer.json().catch(() => ({}))) as { value?: { id: string; name: string; type: string }; error?: string };
        if (!value) throw new Error(error ?? "This file could not be added.");
        while (composing.current && !state.current.left) await new Promise((done) => setTimeout(done, 100)); // or the word would be typed twice
        if (state.current.left || state.current.blocked) throw new Error(`${file.name} was not added, because the note was closed or changed first.`);
        place(`${value.type.startsWith("image/") ? "!" : ""}[${words(value.name)}](/files/${value.id})\n`, spot.at);
      } catch (error) { toast(error instanceof TypeError ? "Can’t reach Luma, so the file was not added." : (error as Error).message, { bad: true }); }
      finally { setAdding((n) => n - 1); }
    }
    places.current.delete(spot);
  }
  const drop = (event: ClipboardEvent | DragEvent, from: DataTransfer | null) => { const files = [...(from?.files ?? [])]; if (files.length && !moving) { event.preventDefault(); void add(files); } };
  /** Ticks a box in the text itself. */
  const tick = (offset: number) => { const body = state.current.body, line = body.slice(offset).replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/, (_, open: string, mark: string, close: string) => open + (mark === " " ? "x" : " ") + close); if (!moving && !state.current.blocked) type({ body: body.slice(0, offset) + line }); };
  const card = data?.notes.find((n) => n.id === id), linkedFrom = data?.notes.filter((n) => n.id !== id && n.links?.includes(id)) ?? [];
  if (problem) return <Empty title="Couldn’t open this note">{problem}</Empty>;
  if (!ready) return <p className="loading" role="status">Loading…</p>;
  return <article className="note">
    <header>
      <button className="icon back" aria-label="Back to notes" onClick={onClose}><ArrowLeft size={19} /></button>
      <span className={`save-state ${status}`} role="status">{{ saved: "Saved", typing: "Editing", saving: "Saving…", failed: "Not saved yet" }[status]}{adding > 0 && " · Adding file…"}</span>
      {writing && <><button className="icon" aria-label="Link to a note" onClick={askLink}><Link2 size={17} /></button>
        <label className="icon attach" title="Add a picture or file"><Paperclip size={17} aria-hidden /><input type="file" multiple aria-label="Add a picture or file" disabled={moving} onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = ""; }} /></label></>}
      <button onClick={() => setWriting(!writing)}>{writing ? <Eye size={16} /> : <PenLine size={16} />}{writing ? "Read" : "Edit"}</button>
      {card && <PinButton note={card} />}
      <button className="icon" aria-label="Move note to trash" onClick={async () => { await save(); if (await attempt(() => call("setTrashed", { type: "note", id, trashed: true }))) { drafts.delete(id); onClose(); toast(`Moved to trash: ${title}`, { action: { label: "Undo", run: () => void attempt(() => call("setTrashed", { type: "note", id, trashed: false })) } }); } }}><Trash2 size={17} /></button>
    </header>
    {theirs && <div className="clash" role="alert"><p>This note was also changed somewhere else. Your version isn’t saved yet.</p>
      <button onClick={() => { drafts.delete(id); show(theirs); setStatus("saved"); }}>Use the other version</button>
      <button className="primary" onClick={() => { state.current.base = theirs; state.current.blocked = false; drafts.set(id, { base: theirs, title: state.current.title, body: state.current.body }); setTheirs(null); void save(); }}>Replace it with mine</button></div>}
    {gone && <div className="clash" role="alert"><p>This note was moved to trash somewhere else. Your latest text isn’t saved.</p>
      <button className="danger" disabled={moving} onClick={() => { drafts.delete(id); onClose(); }}>Discard my text</button>
      <button className="primary" disabled={moving} onClick={() => void saveAsNew()}>Save as a new note</button></div>}
    {!writing ? <h1 className="note-title">{title}</h1> : <><h1 className="unseen">{title}</h1><input className="note-title" aria-label="Note title" readOnly={moving} value={title} maxLength={500} autoFocus={isNew} onFocus={(e) => { if (isNew && title === "Untitled") e.target.select(); }} onChange={(e) => type({ title: e.target.value })} /></>}
    {writing ? <textarea ref={area} aria-label="Note text" readOnly={moving} value={body} placeholder="Write in Markdown. Type [[ to link a note, or paste a picture." onPaste={(e) => drop(e, e.clipboardData)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(e, e.dataTransfer)}
        onChange={(e) => { type({ body: e.target.value }); if ((e.nativeEvent as InputEvent).data === "[" && e.target.value.slice(0, e.target.selectionStart).endsWith("[[")) askLink(); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
      : <div className="prose">{body.trim() ? <Markdown remarkPlugins={[remarkGfm]} components={{
          a: ({ href, children }) => (href?.startsWith("/notes?id=") ? <Link href={href}>{children}</Link> : <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>),
          li: ({ node, children, className }) => <li className={className} onClick={(e) => { if (e.target instanceof HTMLInputElement && e.target.closest("li") === e.currentTarget && node?.position?.start.offset !== undefined) tick(node.position.start.offset); }}>{children}</li>,
          input: ({ checked }) => <input type="checkbox" checked={!!checked} readOnly aria-label={checked ? "Done" : "Not done"} />,
          // Loading an outside picture would tell its server the note was opened.
          img: ({ src, alt }) => (typeof src === "string" && /^\/files\/[a-z0-9]+$/.test(src)) ? <Picture src={src} alt={alt ?? ""} /> : <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noreferrer noopener">{alt || "Picture"}</a>,
        }}>{body}</Markdown> : <button className="link" onClick={() => setWriting(true)}>This note is empty. Start writing</button>}</div>}
    {card && <footer className="note-about">
      <button className="link" onClick={() => setAsking("organize")}><Folder size={14} />{card.folder ?? "No folder"}{card.tags.length > 0 && <><Tag size={14} />{card.tags.join(", ")}</>}</button>
      {linkedFrom.length > 0 && <div><h2>Linked from</h2><ul>{linkedFrom.map((n) => <li key={n.id}><Link href={`/notes?id=${n.id}`}>{n.title}</Link></li>)}</ul></div>}
    </footer>}
    {asking === "organize" && card && <OrganizeDialog note={card} folders={foldersOf(data?.notes ?? [])} onClose={() => setAsking(null)} />}
    {asking === "link" && <LinkDialog notes={(data?.notes ?? []).filter((n) => n.id !== id)} onClose={stopAsking} onPick={(n) => { linkTo(n); stopAsking(); }} />}
  </article>;
}

/** A picture kept in Luma. Some kinds, such as HEIC, only show in Safari; elsewhere it becomes a link to download. */
function Picture({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  // eslint-disable-next-line @next/next/no-img-element -- private, so it can't go through the image optimizer
  return failed ? <a href={src} target="_blank" rel="noreferrer noopener">{alt || "Picture"}</a> : <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />;
}
