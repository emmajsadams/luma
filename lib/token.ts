import { importPKCS8, SignJWT } from "jose";
/** Mints the short-lived identity Convex verifies on every call. Must match convex/auth.config.ts. */
export async function signOwner(pem: string, subject: string, expires = "1h") {
  return new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: "luma", typ: "JWT" })
    .setIssuer("https://mcp.luma.invalid").setAudience("luma-mcp").setSubject(subject).setIssuedAt().setExpirationTime(expires)
    .sign(await importPKCS8(pem, "ES256"));
}
export function dateIn(timeZone: string, now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
export async function sha256(text: string) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** Opens the iOS app with a connection filled in. Read by Connection(link:) in ios/Luma/Core/LumaAPI.swift. */
export function pairingLink(url: string, token: string) {
  return `luma://connect?${new URLSearchParams({ url, token })}`;
}
/** Signs a browser in. The token sits after #, which browsers never send to a server. Read by components/sign-in.tsx. */
export const signInLink = (origin: string, token: string) => `${origin}/sign-in#${token}`;
type Handlers = Record<string, { Proxy?: string }>;
/** Whether a Tailscale port is free or already Luma's, so sharing never replaces another app. */
export const isOurs = (handlers: Handlers | undefined, targets: string[]) =>
  Object.values(handlers ?? {}).every((h) => !!h.Proxy && targets.includes(new URL(h.Proxy).origin));
