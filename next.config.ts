import type { NextConfig } from "next";
const dev = process.env.NODE_ENV !== "production";
// Notes can hold text written by other people or by AI. Even if some of it became markup, it could not load or send anything outside.
const csp = `default-src 'self'; script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'${dev ? " ws:" : ""}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'`;
const config: NextConfig = {
  distDir: process.env.LUMA_DIST ?? ".next",
  turbopack: { root: process.cwd() },
  outputFileTracingRoot: process.cwd(),
  poweredByHeader: false,
  experimental: { proxyClientMaxBodySize: "21mb" }, // files in notes; the default would cut them off at 10 MB
  // Stored files set stricter headers of their own (app/files), which these would replace.
  headers: async () => [{ source: "/((?!files/[^/]+$).*)", headers: [
    { key: "Content-Security-Policy", value: csp }, { key: "Referrer-Policy", value: "no-referrer" }, { key: "X-Content-Type-Options", value: "nosniff" },
  ] }],
};
export default config;
