/** Where the Luma backend's HTTP endpoint is. Server-only. Without it the app shows a setup message and no data. */
export function siteUrl() {
  const value = process.env.LUMA_SITE_URL?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    // Access tokens travel over this link, so plain HTTP is only allowed inside this machine.
    return url.protocol === "https:" || ["127.0.0.1", "localhost"].includes(url.hostname) ? url.origin : null;
  } catch { return null; }
}
export const setupAvailable = () => siteUrl() !== null;
export const SESSION = "luma_session";
export const TOKEN = /^luma_[A-Za-z0-9_-]{43}$/;

/** Another website must not be able to act through a signed-in browser. */
export function sameOrigin(request: Request, type = "application/json") {
  const origin = request.headers.get("origin"), host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try { return !!origin && new URL(origin).host === host && (request.headers.get("content-type") ?? "").startsWith(type); } catch { return false; }
}
export const callBackend = (token: string, body: string) =>
  fetch(`${siteUrl()}/app`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20_000) });
