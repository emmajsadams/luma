"use client";
import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

/** A native dialog: focus stays inside, and Escape asks to close. */
export function Dialog({ title, onClose, children, side = false }: { title: string; onClose: () => void; children: ReactNode; side?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} className={side ? "dialog side" : "dialog"} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}>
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
