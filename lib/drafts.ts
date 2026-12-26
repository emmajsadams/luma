import type { Note, NoteSummary } from "./view";

/** Text that Luma has not confirmed as saved. It outlives the editor, a sign-out and a crash, and is sent again until it gets through. */
export type Draft = { base: Note; title: string; body: string };
/** `sent` marks texts that were sent without hearing back, so finding one of them saved is not a clash. */
type Call = <T>(fn: string, args?: object) => Promise<T>;
type Kept = Draft & { sent?: string[] };
type Stored = Kept & { at: number };

const PREFIX = "luma:unsaved:";
const mine = new Map<string, Kept>(), failed = new Set<string>(), watchers = new Set<() => void>(), locks = new Map<string, Promise<unknown>>();
/** Notes open in an editor, which does its own saving. */
export const editing = new Set<string>();

const store = (kind: "localStorage" | "sessionStorage") => { try { return globalThis[kind] as Storage | undefined; } catch { return undefined; } };
const lockOf = (id: string) => `luma:tab:${id}`;
const random = () => Math.random().toString(36).slice(2);
let tab = random();
/** Gives this tab a name that no other open tab has, and holds a lock on it until the tab is gone, however it goes. */
async function claim() {
  const session = store("sessionStorage"), locks = globalThis.navigator?.locks;
  const hold = (name: string) => new Promise<boolean>((done) => { void locks!.request(lockOf(name), { ifAvailable: true }, (lock) => { done(!!lock); return lock ? new Promise(() => {}) : undefined; }).catch(() => done(false)); });
  const before = session?.getItem("luma:tab");
  // A duplicated tab starts with a copy of the other one's name.
  if (before && (!locks || (await hold(before)))) tab = before; else if (locks) await hold(tab);
  try { session?.setItem("luma:tab", tab); } catch { /* memory still works */ }
}
let claimed: Promise<void> | undefined;
const ready = () => (claimed ??= claim());
const keyOf = (id: string) => `${PREFIX}${tab}:${id}`;
function read(key: string): Stored | null { try { return JSON.parse(store("localStorage")?.getItem(key) ?? "null"); } catch { return null; } }

/** Signing out in one tab discards the text in all of them. After that nothing more is kept here: the page is about to be left. */
let ended = false;
const enders = new Set<() => void>();
const channel = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("luma:signed-out");
if (channel) channel.onmessage = () => { end(false); enders.forEach((run) => run()); };
/** A tab told to stop clears only its own: it may hear late, after someone signed in again and wrote more. */
function end(all: boolean) { ended = true; mine.clear(); failed.clear(); for (const key of keys()) if (all || key.startsWith(keyOf(""))) store("localStorage")!.removeItem(key); changed(); }

let waiting: { id: string; title: string }[] = [];
function changed() {
  const next = [...mine].filter(([id]) => failed.has(id) && !editing.has(id)).map(([id, d]) => ({ id, title: named(d.title) }));
  if (JSON.stringify(next) !== JSON.stringify(waiting)) { waiting = next; watchers.forEach((w) => w()); }
}

const keys = () => Object.keys(store("localStorage") ?? {}).filter((k) => k.startsWith(PREFIX));
/** Drafts whose tab is gone, newest first. */
async function orphans() {
  await ready();
  const open = new Set((await globalThis.navigator?.locks?.query())?.held?.map((l) => l.name));
  return keys().flatMap((key) => {
    const [owner, id] = key.slice(PREFIX.length).split(":"), kept = read(key);
    return kept && owner !== tab && !open.has(lockOf(owner)) ? [{ key, id, kept }] : [];
  }).sort((a, b) => b.kept.at - a.kept.at);
}

export const drafts = {
  get: (id: string): Draft | undefined => mine.get(id),
  /** Says whether it is stored on this device, and not just in memory. */
  set(id: string, draft: Draft, sent = mine.get(id)?.sent): boolean {
    if (ended) return false;
    let stored = false;
    const kept = { ...draft, sent };
    mine.set(id, kept);
    try { store("localStorage")?.setItem(keyOf(id), JSON.stringify({ ...kept, at: Date.now() })); stored = !!store("localStorage"); } catch { /* full or blocked: memory still has it */ }
    changed();
    return stored;
  },
  delete(id: string) { mine.delete(id); failed.delete(id); store("localStorage")?.removeItem(keyOf(id)); changed(); },
  /** Takes over text left for a note by an earlier page or a tab that is gone. One at a time: any other is offered once this one is settled. */
  async recover(id: string) {
    await ready();
    if (!mine.has(id)) { const own = read(keyOf(id)); if (own) mine.set(id, own); }
    const left = (await orphans()).find((o) => o.id === id);
    if (left && !mine.has(id)) { if (this.set(id, left.kept, left.kept.sent)) store("localStorage")?.removeItem(left.key); }
    return this.get(id);
  },
  /** Any unsaved text in this browser, whichever tab it belongs to. */
  any: () => mine.size > 0 || keys().length > 0,
  here: () => mine.size > 0,
  /** Discards everything, in every tab. */
  clear() { end(true); channel?.postMessage("clear"); },
  onEnd(run: () => void) { enders.add(run); return () => { enders.delete(run); }; },
  /** Drafts that failed to save and are not on screen. */
  waiting: () => waiting,
  watch(run: () => void) { watchers.add(run); return () => { watchers.delete(run); }; },
};
const named = (title: string) => title.trim() || "Untitled";
/** A short stand-in for a text. */
function mark(title: string, body: string) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const c of `${title}\0${body}`) { const n = c.codePointAt(0)!; a = Math.imul(a ^ n, 2654435761); b = Math.imul(b ^ n, 1597334677); }
  return `${body.length}:${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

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
  const draft = mine.get(id);
  if (!draft) return {};
  const { base, body } = draft, title = named(draft.title), before = draft.sent ?? [];
  drafts.set(id, draft, [...before, mark(title, body)].slice(-20));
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
      if ((latest.title === named(base.title) && latest.body === base.body) || (latest.title === title && latest.body === body) || before.includes(mark(latest.title, latest.body))) version = await send(latest);
      else { failed.add(id); changed(); return { theirs: latest }; }
    }
  } catch (error) { failed.add(id); changed(); throw error; }
  // The title as typed: a space still being typed at the end is not another edit.
  const saved = { ...base, title: draft.title, body, version }, now = drafts.get(id);
  failed.delete(id);
  if (!now || (now.title === draft.title && now.body === body)) drafts.delete(id); else drafts.set(id, { ...now, base: saved }, []);
  return { base: saved };
});

/** Sends every draft that no editor is looking after, including those of tabs that are gone. */
export async function pushAll(call: Call) {
  await ready();
  const ids = new Set([...mine.keys(), ...keys().filter((k) => k.startsWith(keyOf(""))).map((k) => k.slice(keyOf("").length)), ...(await orphans()).map((o) => o.id)]);
  await Promise.all([...ids].filter((id) => !editing.has(id)).map(async (id) => {
    await drafts.recover(id);
    if (!editing.has(id)) await push(call, id).catch(() => {});
  }));
}
