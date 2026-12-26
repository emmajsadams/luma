"use client";
import { useEffect, useState, type FormEvent } from "react";
import { BRAND } from "../lib/brand";
import { moonPhase } from "../lib/view";
import { Moon } from "./ui";

export function SignIn() {
  const [token, setToken] = useState("");
  const [fromLink, setFromLink] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const read = () => {
      // The token arrives after the #, which browsers never send to a server. Clear it from the address bar and history.
      const found = /^#(luma_[\w-]{43})$/.exec(location.hash)?.[1];
      if (found) { history.replaceState(null, "", "/sign-in"); setToken(found); setFromLink(true); }
    };
    read();
    // Opening the link in a tab already on this page changes only the part after the #.
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  async function signIn(event: FormEvent) {
    event.preventDefault(); setBusy(true); setProblem("");
    try {
      const answer = await fetch("/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: token.trim() }) });
      if (answer.ok) return location.assign("/");
      setProblem(((await answer.json()) as { error: string }).error);
    } catch { setProblem(`Can’t reach ${BRAND}.`); }
    setBusy(false);
  }
  return <main id="main" className="sign-in"><Moon phase={moonPhase()} size={72} />
    <h1>{BRAND}</h1>
    <form onSubmit={signIn}>
      {fromLink ? <p>This link signs this browser in. Continue if it’s your device.</p> : <>
        <p>On the Mac that runs {BRAND}, run <code>pnpm luma:token web laptop</code> and open the link it prints here.</p>
        <label>Or paste an access token<input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} required /></label></>}
      {problem && <p className="hint bad" role="alert">{problem}</p>}
      <button className="primary" disabled={busy || !token.trim()}>{busy ? "Signing in…" : "Sign in"}</button>
    </form></main>;
}
