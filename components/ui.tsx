"use client";
import { X } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";

// Everything outside an open dialog is behind it and can't be used, so messages have to be shown inside the top one.
let open: HTMLDialogElement[] = [];
const watchers = new Set<() => void>();
const setOpen = (next: HTMLDialogElement[]) => { open = next; watchers.forEach((w) => w()); };
export const useTopDialog = () => useSyncExternalStore((run) => { watchers.add(run); return () => { watchers.delete(run); }; }, () => open.at(-1) ?? null, () => null);

/** A native dialog: focus stays inside, and Escape asks to close. */
export function Dialog({ title, onClose, children, side = false }: { title: string; onClose: () => void; children: ReactNode; side?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!, before = document.activeElement;
    if (!d.open) d.showModal();
    // React's autoFocus runs before the dialog is showing, when nothing in it can take focus yet.
    d.querySelector<HTMLElement>("[data-focus]")?.focus();
    setOpen([...open, d]);
    return () => {
      setOpen(open.filter((x) => x !== d)); d.close();
      if (before instanceof HTMLElement && before.isConnected && (!document.activeElement || document.activeElement === document.body)) before.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={ref} className={side ? "dialog side" : "dialog"} aria-label={title}
    // Browsers let a page refuse only some Escapes before closing the dialog anyway, so take the key before they see it.
    onKeyDown={(e) => { if (e.key === "Escape" && !e.nativeEvent.isComposing) { e.preventDefault(); onClose(); } }} onCancel={(e) => { e.preventDefault(); onClose(); }}
    onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}>
    <div className="dialog-body">
      <header><h2>{title}</h2><button className="icon" aria-label="Close" onClick={onClose}><X size={18} /></button></header>
      {children}
    </div>
  </dialog>;
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) { return <div className="empty"><p className="empty-title">{title}</p>{children && <p>{children}</p>}</div>; }
/** Tonight's moon, drawn from its real phase. */
export function Moon({ phase, size = 44 }: { phase: number; size?: number }) {
  const r = 20, lit = Math.cos(phase * 2 * Math.PI), waxing = phase < 0.5;
  const edge = `A ${Math.abs(lit) * r} ${r} 0 0 ${(lit > 0) === waxing ? 0 : 1} 24 4`;
  const name = ["New moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full moon", "Waning gibbous", "Last quarter", "Waning crescent"][Math.round(phase * 8) % 8];
  return <svg className="moon" width={size} height={size} viewBox="0 0 48 48" role="img" aria-label={`Tonight: ${name.toLowerCase()}`}><title>{name}</title>
    <circle cx="24" cy="24" r={r} className="moon-dark" /><path className="moon-lit" d={`M 24 4 A ${r} ${r} 0 0 ${waxing ? 1 : 0} 24 44 ${edge}`} /></svg>;
}
