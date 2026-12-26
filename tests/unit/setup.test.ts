import { isOurs, signInLink } from "../../lib/token";
import { afterEach, expect, test, vi } from "vitest";
import { sameOrigin, setupAvailable } from "../../lib/setup";
afterEach(() => vi.unstubAllEnvs());
test("setup is unavailable without a safe backend address", () => {
  for (const [value, ok] of [["", false], [" ", false], ["nonsense", false], ["http://example.test", false], ["http://127.0.0.1:3211", true], ["https://example.test", true]] as const) {
    vi.stubEnv("LUMA_SITE_URL", value);
    expect(setupAvailable(), value).toBe(ok);
  }
});
test("only JSON requests from the app itself are accepted", () => {
  const request = (headers: Record<string, string>) => new Request("http://luma.test/api/luma", { method: "POST", headers });
  const json = "application/json";
  expect(sameOrigin(request({ host: "luma.test", origin: "https://luma.test", "content-type": json }))).toBe(true);
  expect(sameOrigin(request({ host: "luma.test", origin: "https://evil.test", "content-type": json }))).toBe(false);
  expect(sameOrigin(request({ host: "luma.test", origin: "null", "content-type": json }))).toBe(false);
  expect(sameOrigin(request({ host: "luma.test", "content-type": json }))).toBe(false);
  expect(sameOrigin(request({ host: "luma.test", origin: "https://luma.test", "content-type": "text/plain" }))).toBe(false);
});
test("sharing never replaces another app on the same Tailscale port", () => {
  const ours = ["http://127.0.0.1:3211", "http://127.0.0.1:3120"];
  expect(isOurs(undefined, ours)).toBe(true);
  expect(isOurs({ "/mcp": { Proxy: "http://127.0.0.1:3211/mcp" }, "/": { Proxy: "http://127.0.0.1:3120" } }, ours)).toBe(true);
  expect(isOurs({ "/": { Proxy: "http://127.0.0.1:31200" } }, ours)).toBe(false);
  expect(isOurs({ "/": {} }, ours)).toBe(false); // serves files or text, not a proxy
});
test("a sign-in link keeps the token out of requests", () => {
  const token = `luma_${"a".repeat(43)}`, link = new URL(signInLink("https://luma.test:8447", token));
  expect(link.pathname + link.search).toBe("/sign-in");
  expect(link.hash).toBe(`#${token}`);
});
