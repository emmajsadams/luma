"use client";
import { ChevronRight, Folder, FolderOpen, NotebookPen, Pin, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { NoteSummary } from "../lib/view";
import { useLuma } from "./provider";
import { Dialog, Empty } from "./ui";

const inside = (folder: string | null, path: string) => folder === path || !!folder?.startsWith(`${path}/`);
/** Every folder that holds a note, and the folders above it. */
export const foldersOf = (notes: NoteSummary[]) => [...new Set(notes.flatMap((n) => (n.folder ?? "").split("/").filter(Boolean).map((_, i, parts) => parts.slice(0, i + 1).join("/"))))].sort((a, b) => a.localeCompare(b));
export const inFolder = (n: NoteSummary, path: string | null) => path === null || inside(n.folder, path);

export function FolderTree({ notes, folder, onPick }: { notes: NoteSummary[]; folder: string | null; onPick: (path: string | null) => void }) {
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const paths = foldersOf(notes);
  const branch = (parent: string) => {
    const here = paths.filter((p) => (parent ? p.startsWith(`${parent}/`) && !p.slice(parent.length + 1).includes("/") : !p.includes("/")));
    return here.length ? <ul>{here.map((path) => {
      const name = path.split("/").pop()!, parents = paths.some((p) => p.startsWith(`${path}/`)), open = opened.has(path) || (!!folder && folder.startsWith(`${path}/`));
      return <li key={path}><div className="folder">
        {parents ? <button className="twist" aria-label={`${open ? "Close" : "Open"} ${name}`} aria-expanded={open} onClick={() => setOpened((old) => { const next = new Set(old); if (open) next.delete(path); else next.add(path); return next; })}><ChevronRight size={15} /></button> : <span className="twist" />}
        <button aria-pressed={folder === path} onClick={() => onPick(path)}>{folder === path ? <FolderOpen size={15} aria-hidden /> : <Folder size={15} aria-hidden />}<span>{name}</span><small>{notes.filter((n) => inside(n.folder, path)).length}</small></button>
      </div>{open && branch(path)}</li>;
    })}</ul> : null;
  };
  return <nav className="folders" aria-label="Folders">
    <div className="folder"><span className="twist" /><button aria-pressed={folder === null} onClick={() => onPick(null)}><NotebookPen size={15} aria-hidden /><span>All notes</span><small>{notes.length}</small></button></div>
    {branch("")}
  </nav>;
}

export function FolderDialog({ folder, onClose, onMoved }: { folder: string; onClose: () => void; onMoved: (to: string | null) => void }) {
  const { call, attempt } = useLuma();
  const [name, setName] = useState(folder), [busy, setBusy] = useState(false);
  const [partly, setPartly] = useState(false); // stopped halfway, so the rest must go to the same place
  const after = useRef<number>(undefined); // trying again goes on from there
  async function move(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    const to = name.split("/").map((p) => p.trim()).filter(Boolean).join("/") || null;
    // Big folders move in several steps.
    if (await attempt(async () => { for (let more = true; more;) { const r = await call<{ more: boolean; after?: number }>("moveFolder", { from: folder, to, after: after.current }); more = r.more; if (more) after.current = r.after; } })) { onMoved(to); onClose(); } else { setPartly(after.current !== undefined); setBusy(false); }
  }
  return <Dialog title="Rename or move folder" onClose={onClose}><form className="form" onSubmit={(e) => void move(e)}>
    <label>Folder<input data-focus value={name} maxLength={300} readOnly={busy || partly} onChange={(e) => setName(e.target.value)} /></label>
    {partly ? <p className="hint" role="alert">Some notes are already in “{name.trim() || "no folder"}”. Save again to move the rest.</p> : <p className="hint">Use / to put it inside another folder, such as Home/Garden. Leave it empty to take its notes out of the folder. Using the name of an existing folder combines the two.</p>}
    <footer><span className="grow" /><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? "Moving…" : "Save"}</button></footer>
  </form></Dialog>;
}

export function OrganizeDialog({ note, folders, onClose }: { note: NoteSummary; folders: string[]; onClose: () => void }) {
  const { call, attempt } = useLuma();
  const [folder, setFolder] = useState(note.folder ?? ""), [tags, setTags] = useState(note.tags.join(", "));
  async function save(event: FormEvent) {
    event.preventDefault();
    const change = { ...(folder.trim() !== (note.folder ?? "") ? { folder: folder.trim() || null } : {}), ...(tags !== note.tags.join(", ") ? { tags: tags.split(",").map((t) => t.trim()).filter(Boolean) } : {}) };
    if (!Object.keys(change).length || (await attempt(() => call("updateNote", { id: note.id, ...change })))) onClose();
  }
  return <Dialog title="Folder and tags" onClose={onClose}><form className="form" onSubmit={(e) => void save(e)}>
    <label>Folder<input data-focus list="note-folders" value={folder} maxLength={300} placeholder="Such as Home/Garden" onChange={(e) => setFolder(e.target.value)} /></label>
    <datalist id="note-folders">{folders.map((f) => <option key={f} value={f} />)}</datalist>
    <label>Tags<input value={tags} placeholder="Separated by commas" onChange={(e) => setTags(e.target.value)} /></label>
    <footer><span className="grow" /><button type="button" onClick={onClose}>Cancel</button><button className="primary">Save</button></footer>
  </form></Dialog>;
}

export function LinkDialog({ notes, onPick, onClose }: { notes: NoteSummary[]; onPick: (note: NoteSummary) => void; onClose: () => void }) {
  const [text, setText] = useState(""), [picked, setPicked] = useState(0);
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const results = notes.filter((n) => words.every((w) => `${n.title} ${n.folder ?? ""}`.toLowerCase().includes(w))).slice(0, 12), at = Math.min(picked, Math.max(0, results.length - 1));
  return <Dialog title="Link to a note" onClose={onClose}>
    <input className="finder" data-focus role="combobox" aria-expanded aria-controls="linkable" aria-activedescendant={results[at] && `link-${at}`} aria-label="Find a note to link to" placeholder="Find a note" value={text} onChange={(e) => { setText(e.target.value); setPicked(0); }}
      onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setPicked(Math.min(at + 1, results.length - 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setPicked(Math.max(at - 1, 0)); } if (e.key === "Enter") { e.preventDefault(); if (results[at]) onPick(results[at]); } }} />
    <ul id="linkable" role="listbox" aria-label="Notes" className="found">{results.map((n, i) => <li key={n.id} id={`link-${i}`} role="option" aria-selected={i === at} onMouseMove={() => setPicked(i)} onClick={() => onPick(n)}><NotebookPen size={17} aria-hidden /><span>{n.title}</span><small>{n.folder}</small></li>)}</ul>
    {!results.length && <p className="quiet">No notes match</p>}
  </Dialog>;
}

export function TrashedNotes() {
  const { call, attempt, changes, toast } = useLuma();
  const [notes, setNotes] = useState<{ list: NoteSummary[]; total: number } | null>(null), [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { let here = true; call<{ notes: NoteSummary[]; total: number }>("notes", { trashed: true, limit: 100 }).then((r) => { if (here) { setNotes({ list: r.notes, total: r.total }); setProblem(null); } }, (e: Error) => { if (here) setProblem(e.message); }); return () => { here = false; }; }, [call, changes]);
  if (problem) return <p className="hint bad" role="alert">{problem}</p>;
  if (!notes) return <p className="loading" role="status">Loading…</p>;
  if (!notes.list.length) return <Empty title="The trash is empty" />;
  return <><ul className="plain">{notes.list.map((n) => <li key={n.id}><span>{n.title}<small>{n.folder ?? "No folder"}</small></span>
    <button aria-label={`Restore ${n.title}`} onClick={async () => { if (await attempt(() => call("setTrashed", { type: "note", id: n.id, trashed: false }))) toast(`Restored: ${n.title}`); }}><RotateCcw size={15} />Restore</button></li>)}</ul>
    {notes.total > notes.list.length && <p className="hint">Showing the latest {notes.list.length} of {notes.total}.</p>}</>;
}

export function PinButton({ note }: { note: NoteSummary }) {
  const { call, attempt } = useLuma();
  return <button className="icon" aria-label="Keep at the top" aria-pressed={note.pinned} onClick={() => void attempt(() => call("updateNote", { id: note.id, pinned: !note.pinned }))}><Pin size={17} fill={note.pinned ? "currentColor" : "none"} /></button>;
}
