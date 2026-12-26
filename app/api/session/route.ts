import { cookies } from "next/headers";
import { callBackend, sameOrigin, SESSION, setupAvailable, TOKEN } from "../../../lib/setup";

/** Signs in by keeping the device's access token in a cookie that page scripts cannot read. */
export async function POST(request: Request) {
  if (!setupAvailable()) return Response.json({ error: "Setup unavailable" }, { status: 503 });
  if (!sameOrigin(request)) return Response.json({ error: "Refused" }, { status: 403 });
  const { token } = (await request.json().catch(() => ({}))) as { token?: unknown };
  if (typeof token !== "string" || !TOKEN.test(token)) return Response.json({ error: "That is not a Luma access token." }, { status: 400 });
  const answer = await callBackend(token, JSON.stringify({ fn: "feeds", args: {} })).catch(() => null);
  if (!answer) return Response.json({ error: "Can't reach Luma's database. It may be restarting." }, { status: 502 });
  if (!answer.ok) return Response.json({ error: answer.status === 401 ? "This token is wrong or was revoked." : "Luma could not check this token." }, { status: answer.status });
  (await cookies()).set(SESSION, token, { httpOnly: true, sameSite: "lax", secure: new URL(request.headers.get("origin")!).protocol === "https:", path: "/", maxAge: 60 * 60 * 24 * 365 });
  return Response.json({ ok: true });
}
export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: "Refused" }, { status: 403 });
  (await cookies()).delete(SESSION);
  return Response.json({ ok: true });
}
