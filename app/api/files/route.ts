import { cookies } from "next/headers";
import { sameOrigin, SESSION, siteUrl, TOKEN } from "../../../lib/setup";

export async function POST(request: Request) {
  const site = siteUrl();
  if (!site) return Response.json({ error: "Setup unavailable" }, { status: 503 });
  if (!sameOrigin(request, "")) return Response.json({ error: "Refused" }, { status: 403 });
  const token = (await cookies()).get(SESSION)?.value ?? "";
  if (!TOKEN.test(token)) return Response.json({ error: "Signed out" }, { status: 401 });
  if (Number(request.headers.get("content-length") ?? 0) > 20_000_000) return Response.json({ error: "Files can be at most 20 MB" }, { status: 413 });
  try {
    const answer = await fetch(`${site}/files`, { method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(120_000), body: await request.arrayBuffer(), headers: {
      authorization: `Bearer ${token}`, "content-type": request.headers.get("content-type") || "application/octet-stream", "x-file-name": request.headers.get("x-file-name") ?? "file",
    } });
    return new Response(await answer.text(), { status: answer.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch { return Response.json({ error: "Can't reach Luma's database. It may be restarting." }, { status: 502 }); }
}
