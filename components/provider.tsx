"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { drafts, pushAll } from "../lib/drafts";
import { localDay, type Snapshot, type Task } from "../lib/view";
import { useTopDialog } from "./ui";

export class CallError extends Error { constructor(message: string, readonly status: number) { super(message); } get conflict() { return this.message.startsWith("Conflict:"); } }
type Toast = { id: number; text: string; bad?: boolean; action?: { label: string; run: () => void } };
type Luma = {
  data: Snapshot | null; today: string; problem: string | null; changes: number;
  call: <T = unknown>(fn: string, args?: object) => Promise<T>;
  /** Runs a change. A failure is always shown. True if it was saved. */
  attempt: (change: () => Promise<unknown>) => Promise<boolean>;
  toast: (text: string, options?: Omit<Toast, "id" | "text">) => void;
  complete: (task: Task) => Promise<boolean>;
  openTask: (task: Task | null) => void; openedTask: Task | null;
};
const Context = createContext<Luma | null>(null);
export function useLuma() { const value = useContext(Context); if (!value) throw new Error("Missing LumaProvider"); return value; }
const READS = new Set(["snapshot", "note", "notes", "events", "event", "feeds"]);
let leaving = false; // signed out: drafts are kept on this device, so there is nothing to warn about

export function LumaProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Snapshot | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [today, setToday] = useState(() => localDay());
  const [changes, setChanges] = useState(0);
  const [openedTask, openTask] = useState<Task | null>(null);
  const stamp = useRef<string | undefined>(undefined), writes = useRef(0), loading = useRef<Promise<void> | null>(null), nextToast = useRef(0);

  const toast = useCallback<Luma["toast"]>((text, options) => {
    const id = nextToast.current++;
    setToasts((all) => [...all.slice(-2), { id, text, ...options }]);
    setTimeout(() => setToasts((all) => all.filter((t) => t.id !== id)), options?.bad ? 9000 : 6000);
  }, []);

  const request = useCallback(async <T,>(fn: string, args: object = {}): Promise<T> => {
    let answer: Response;
    try { answer = await fetch("/api/luma", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fn, args }) }); }
    catch { throw new CallError(READS.has(fn) ? "Can't reach Luma. Check your connection." : "Can't reach Luma, so this may not have been saved.", 0); }
    if (answer.status === 401) { leaving = true; location.assign("/sign-in?again=1"); throw new CallError("You were signed out.", 401); }
    const body = (await answer.json().catch(() => ({ error: "Luma gave an unexpected answer." }))) as { value?: T; error?: string };
    if (!answer.ok) throw new CallError(body.error ?? "Something went wrong.", answer.status);
    return body.value as T;
  }, []);

  const refresh = useCallback((): Promise<void> => (loading.current ??= (async () => {
    try {
      for (;;) {
        const before = writes.current;
        const next = await request<Snapshot | null>("snapshot", { stamp: stamp.current });
        if (before !== writes.current) continue; // something was saved meanwhile; this answer may be older than it
        if (next) { stamp.current = next.stamp; setData(next); setChanges((n) => n + 1); }
        setProblem(null);
        return;
      }
    } catch (error) { if ((error as CallError).status !== 401) setProblem((error as Error).message); }
    finally { loading.current = null; }
  })()), [request]);

  const call = useCallback(async <T,>(fn: string, args?: object) => {
    if (READS.has(fn)) return request<T>(fn, args);
    writes.current++;
    try { return await request<T>(fn, args); } finally { writes.current++; await refresh(); }
  }, [request, refresh]);

  const attempt = useCallback<Luma["attempt"]>(async (change) => {
    try { await change(); return true; } catch (error) {
      const e = error as CallError;
      toast(e.conflict ? "This was just changed somewhere else, so nothing was saved. Try again." : e.message, { bad: true });
      return false;
    }
  }, [toast]);

  const complete = useCallback<Luma["complete"]>((task) => attempt(async () => {
    const [after] = await call<Task[]>("updateTasks", { updates: [{ id: task.id, status: "done", expectedVersion: task.version }] });
    toast(task.recurrence ? `Done until next time: ${task.title}` : `Done: ${task.title}`, { action: { label: "Undo", run: () => void attempt(() =>
      call("updateTasks", { updates: [{ id: task.id, status: task.status, dueDate: task.dueDate, remindAt: task.remindAt, expectedVersion: after.version }] })) } });
  }), [attempt, call, toast]);

  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") { setToday(localDay()); void refresh(); } };
    tick();
    const timer = setInterval(tick, 3000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", tick); window.removeEventListener("focus", tick); };
  }, [refresh]);

  useEffect(() => {
    const send = () => void pushAll(call);
    const warn = (e: BeforeUnloadEvent) => { if (!leaving && drafts.here()) { send(); e.preventDefault(); } };
    send();
    const stop = drafts.onEnd(() => { leaving = true; location.assign("/sign-in"); });
    // A page brought back whole by the Back button may be from before a sign-out.
    const back = (e: PageTransitionEvent) => { if (e.persisted) location.reload(); };
    window.addEventListener("pageshow", back);
    const timer = setInterval(send, 8000);
    window.addEventListener("online", send); window.addEventListener("beforeunload", warn);
    return () => { stop(); window.removeEventListener("pageshow", back); clearInterval(timer); window.removeEventListener("online", send); window.removeEventListener("beforeunload", warn); };
  }, [call]);

  const dialog = useTopDialog();
  const messages = <div className="toasts" role="status" aria-live="polite">
    {toasts.map((t) => <div key={t.id} className={t.bad ? "toast bad" : "toast"}>
      <span>{t.text}</span>
      {t.action && <button onClick={() => { t.action!.run(); setToasts((all) => all.filter((x) => x.id !== t.id)); }}>{t.action.label}</button>}
    </div>)}
  </div>;
  const value = useMemo(() => ({ data, today, problem, changes, call, attempt, toast, complete, openTask, openedTask }), [data, today, problem, changes, call, attempt, toast, complete, openedTask]);
  return <Context.Provider value={value}>
    {children}
    {dialog ? createPortal(messages, dialog) : messages}
  </Context.Provider>;
}
