import type { Note, NoteSummary } from "./view";

/** Text that Luma has not confirmed as saved. It outlives the editor, a sign-out and a crash, and is sent again until it gets through. */
export type Draft = { base: Note; title: string; body: string };
type Call = <T>(fn: string, args?: object) => Promise<T>;
type Stored = Draft & { at: number };

const PREFIX = "luma:unsaved:";
const ABANDONED = 120_000; // an open tab rewrites its drafts far more often than this
const mine = new Map<string, Draft>(), failed = new Set<string>(), watchers = new Set<() => void>(), locks = new Map<string, Promise<unknown>>();
/** Notes open in an editor, which does its own saving. */
export const editing = new Set<string>();

const store = (kind: "localStorage" | "sessionStorage") => { try { return globalThis[kind] as Storage | undefined; } catch { return undefined; } };
let tabId: string | undefined;
/** Kept across reloads. Two tabs must not overwrite each other's text for the same note. */
function tab() {
  if (tabId) return tabId;
  tabId = store("sessionStorage")?.getItem("luma:tab") ?? Math.random().toString(36).slice(2);
  try { store("sessionStorage")?.setItem("luma:tab", tabId); } catch { /* memory still works */ }
  return tabId;
}
const keyOf = (id: string) => `${PREFIX}${tab()}:${id}`;
function read(key: string): Stored | null { try { return JSON.parse(store("localStorage")?.getItem(key) ?? "null"); } catch { return null; } }

let waiting: { id: string; title: string }[] = [];
function changed() {
  const next = [...mine].filter(([id]) => failed.has(id) && !editing.has(id)).map(([id, d]) => ({ id, title: d.title.trim() || "Untitled" }));
  if (JSON.stringify(next) !== JSON.stringify(waiting)) { waiting = next; watchers.forEach((w) => w()); }
}

export const drafts = {
  get(id: string) {
    const kept = mine.get(id) ?? read(keyOf(id));
    if (kept) mine.set(id, kept);
    return kept ?? undefined;
  },
  set(id: string, draft: Draft) {
    mine.set(id, draft);
    try { store("localStorage")?.setItem(keyOf(id), JSON.stringify({ ...draft, at: Date.now() })); } catch { /* full or blocked: memory still has it */ }
    changed();
  },
  delete(id: string) { mine.delete(id); failed.delete(id); store("localStorage")?.removeItem(keyOf(id)); changed(); },
  /** This tab's drafts, plus any left behind by a tab that is gone. */
  all() {
    const s = store("localStorage");
    for (const key of s ? Object.keys(s).filter((k) => k.startsWith(PREFIX)) : []) {
      const [owner, id] = key.slice(PREFIX.length).split(":"), kept = read(key);
      if (!kept) continue;
      if (owner === tab()) { if (!mine.has(id)) mine.set(id, kept); }
      else if (Date.now() - kept.at > ABANDONED && !mine.has(id)) { this.set(id, kept); s!.removeItem(key); }
    }
    return [...mine.keys()];
  },
  clear() { for (const id of this.all()) this.delete(id); },
  /** Drafts that failed to save and are not on screen. */
  waiting: () => waiting,
  watch(run: () => void) { watchers.add(run); return () => { watchers.delete(run); }; },
};

/** One request at a time for each note, so a save never races an earlier one. */
export function inTurn<T>(id: string, run: () => Promise<T>): Promise<T> {
  const turn = (locks.get(id) ?? Promise.resolve()).then(run, run);
  const settled = turn.catch(() => {});
  locks.set(id, settled);
  void settled.then(() => { if (locks.get(id) === settled) locks.delete(id); });
  return turn;
}

/** Sends a note's draft. Returns what is saved now, or the other version when both changed and a person must choose. */
export const push = (call: Call, id: string): Promise<{ base?: Note; theirs?: Note }> => inTurn(id, async () => {
  const draft = drafts.get(id);
  if (!draft) return {};
  const { base } = draft, title = draft.title.trim() || "Untitled", body = draft.body;
  const send = async (from: Note) => {
    const change = { ...(title !== from.title ? { title } : {}), ...(body !== from.body ? { body } : {}) };
    return Object.keys(change).length ? (await call<NoteSummary>("updateNote", { id, expectedVersion: from.version, ...change })).version : from.version;
  };
  let version: number;
  try {
    try { version = await send(base); } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith("Conflict:")) throw error;
      const latest = await call<Note>("note", { id });
      // Only its folder or tags changed, or an earlier save got through without us hearing back: safe to go on.
      if ((latest.title === base.title.trim() && latest.body === base.body) || (latest.title === title && latest.body === body)) version = await send(latest);
      else { failed.add(id); changed(); return { theirs: latest }; }
    }
  } catch (error) { failed.add(id); changed(); throw error; }
  // The title as typed: a space still being typed at the end is not another edit.
  const saved = { ...base, title: draft.title, body, version }, now = drafts.get(id);
  failed.delete(id);
  if (!now || (now.title === draft.title && now.body === body)) drafts.delete(id); else drafts.set(id, { ...now, base: saved });
  return { base: saved };
});

/** Sends every draft that no editor is looking after. */
export async function pushAll(call: Call) {
  await Promise.all(drafts.all().filter((id) => !editing.has(id)).map((id) => push(call, id).catch(() => {})));
}
