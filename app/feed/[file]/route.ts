import { siteUrl } from "../../../lib/setup";
/** Calendar apps fetch this without signing in; the secret file name is checked by the backend. */
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params, site = siteUrl();
  if (!site || !/^[A-Za-z0-9_-]{43}\.ics$/.test(file)) return new Response("Not found", { status: 404 });
  try {
    const answer = await fetch(`${site}/feed/${file}`, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20_000) });
    if (!answer.ok) return new Response("Not found", { status: answer.status });
    return new Response(await answer.text(), { headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, no-store" } });
  } catch { return new Response("Unavailable", { status: 502 }); } // an error, so calendar apps keep what they have
}
