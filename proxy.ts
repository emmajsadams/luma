import { NextResponse, type NextRequest } from "next/server";
import { SESSION, setupAvailable } from "./lib/setup";

/** Convenience only: every API call checks the token itself. */
export default function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (!setupAvailable()) return pathname.startsWith("/api") ? NextResponse.json({ error: "Setup unavailable" }, { status: 503 }) : NextResponse.next();
  if (pathname.startsWith("/api") || pathname.startsWith("/feed/") || pathname === "/sign-in" || req.cookies.has(SESSION)) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = "/sign-in"; url.search = "";
  return NextResponse.redirect(url);
}
export const config = { matcher: ["/((?!_next|icons/|[^?]*\\.(?:png|ico|svg|webmanifest|css|js)$).*)", "/api/:path*"] };
