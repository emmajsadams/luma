import { cookies } from "next/headers";
import { SESSION, siteUrl, TOKEN } from "../../../lib/setup";

/** Shown in the page. Everything else downloads, so a stored file can never run as a page of this site. */
const SHOWN = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/heic", "image/heif"]);
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, site = siteUrl(), token = (await cookies()).get(SESSION)?.value ?? "";
  if (!site || !/^[a-z0-9]{20,40}$/.test(id)) return new Response("Not found", { status: 404 });
  if (!TOKEN.test(token)) return new Response("Signed out", { status: 401 });
  try {
    const answer = await fetch(`${site}/files/${id}`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(60_000) });
    if (!answer.ok) return new Response("Not found", { status: answer.status });
    const type = answer.headers.get("content-type") ?? "application/octet-stream";
    return new Response(answer.body, { headers: {
      "content-type": type, "content-disposition": `${SHOWN.has(type) ? "inline" : "attachment"}; filename*=UTF-8''${(answer.headers.get("x-file-name") ?? "file").replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
      "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "referrer-policy": "no-referrer",
    } });
  } catch { return new Response("Unavailable", { status: 502 }); }
}
