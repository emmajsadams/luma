"use client";
import { Check, Copy, LogOut, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { BRAND } from "../lib/brand";
import { drafts } from "../lib/drafts";
import { useLuma } from "./provider";

type Feed = { id: string; name: string; includeTasks: boolean; createdAt: number; lastUsedAt: number | null };
const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const newSecret = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");

export function CalendarLinks() {
  const { call, attempt } = useLuma();
  const [feeds, setFeeds] = useState<Feed[] | null>(null);
  const [tasks, setTasks] = useState(true);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const load = useCallback(() => call<Feed[]>("feeds").then(setFeeds, () => {}), [call]);
  useEffect(() => { void load(); }, [load]);
  async function create() {
    const secret = newSecret();
    // Only the hash is stored, so the link can be shown once and never again.
    const ok = await attempt(async () => call("createFeed", { hash: hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))), name: BRAND, includeTasks: tasks }));
    if (ok) { setLink(`${location.origin}/feed/${secret}.ics`); setCopied(false); await load(); }
  }
  const local = typeof location !== "undefined" && ["localhost", "127.0.0.1"].includes(location.hostname);
  return <div className="links">
    {link ? <>
      <p>Copy this link now. It isn’t shown again.</p>
      <div className="copy"><input readOnly value={link} aria-label="Calendar link" onFocus={(e) => e.target.select()} /><button className="primary" onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true), () => {})}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? "Copied" : "Copy"}</button></div>
      {local && <p className="hint bad">This link only works on this Mac. For your phone, open {BRAND} at its Tailscale address and make the link there.</p>}
      <ol>
        <li><strong>On a Mac:</strong> in Calendar, choose File, then New Calendar Subscription, and paste the link. Set Location to On My Mac and Auto-refresh to every 15 minutes.</li>
        <li><strong>On an iPhone:</strong> in Calendar, tap Calendars, Add Calendar, then Add Subscription Calendar, and paste the link.</li>
      </ol>
      <p className="hint">Don’t store it in iCloud: Apple’s servers can’t reach your tailnet, so it would never update. Each device needs Tailscale on to update. Anyone who has the link and can reach your tailnet can read this calendar, but can’t change it.</p>
    </> : <>
      <p>Make a private link that Apple Calendar can follow. Changes made here show up there; Apple Calendar can’t edit them.</p>
      <label className="switch"><input type="checkbox" checked={tasks} onChange={(e) => setTasks(e.target.checked)} />Also show tasks on the day they’re due</label>
      <button className="primary" onClick={() => void create()}>Make a link</button>
    </>}
    {!!feeds?.length && <><h3>Active links</h3><ul className="plain">{feeds.map((f) => <li key={f.id}><span>{f.includeTasks ? "Events and tasks" : "Events only"}<small>Made {new Date(f.createdAt).toLocaleDateString()}. {f.lastUsedAt ? `Last used ${new Date(f.lastUsedAt).toLocaleString()}` : "Not used yet"}</small></span>
      <button className="danger" onClick={async () => { if (confirm("Turn off this link? Calendars using it will stop updating.") && (await attempt(() => call("revokeFeed", { id: f.id })))) void load(); }}><Trash2 size={15} />Turn off</button></li>)}</ul></>}
  </div>;
}

const themeWatchers = new Set<() => void>();
const onTheme = (watch: () => void) => { themeWatchers.add(watch); return () => { themeWatchers.delete(watch); }; };
const currentTheme = () => document.documentElement.dataset.theme ?? "auto";
function chooseTheme(next: string) {
  if (next === "auto") { delete document.documentElement.dataset.theme; localStorage.removeItem("theme"); } else { document.documentElement.dataset.theme = next; localStorage.setItem("theme", next); }
  themeWatchers.forEach((watch) => watch());
}

export function SettingsPage() {
  const { attempt } = useLuma();
  const theme = useSyncExternalStore(onTheme, currentTheme, () => "auto");
  return <>
    <header className="page-head"><h1>Settings</h1></header>
    <section className="card"><h2>Appearance</h2><div className="segmented" role="group" aria-label="Appearance">{[["auto", "Match device"], ["light", "Light"], ["dark", "Dark"]].map(([value, label]) => <button key={value} aria-pressed={theme === value} onClick={() => chooseTheme(value)}>{label}</button>)}</div></section>
    <section className="card"><h2>Apple Calendar</h2><CalendarLinks /></section>
    <section className="card"><h2>This browser</h2><p>Signing out removes this browser’s access. To cancel its token for good, run <code>pnpm luma:token revoke</code> on the Mac that runs {BRAND}.</p>
      <button onClick={() => void attempt(async () => { if (drafts.all().length && !confirm("Some note text isn’t saved yet. Sign out and discard it?")) return; const r = await fetch("/api/session", { method: "DELETE", headers: { "content-type": "application/json" } }); if (!r.ok) throw new Error("Couldn’t sign out."); drafts.clear(); location.assign("/sign-in"); })}><LogOut size={16} />Sign out</button></section>
  </>;
}
