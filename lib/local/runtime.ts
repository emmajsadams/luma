import { execFile, spawn, type SpawnOptions } from "node:child_process";
import { cpSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { exportJWK, exportPKCS8, generateKeyPair } from "jose";
import { signOwner } from "../token";

/** Local-only runtime: a loopback Convex backend plus a key pair that signs tokens for it. */
export const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dir = join(root, ".luma");
const keyFile = join(dir, "signing-key.pem");
const run = promisify(execFile);
const convexBin = join(root, "node_modules/.bin/convex");
const env = { ...process.env, CONVEX_AGENT_MODE: "anonymous" };
const convex = (...args: string[]) => run(convexBin, args, { cwd: root, env, maxBuffer: 10_000_000 });

export function localUrl() {
  const file = join(root, ".env.local");
  const url = existsSync(file) ? /^NEXT_PUBLIC_CONVEX_URL=(\S+)/m.exec(readFileSync(file, "utf8"))?.[1] : undefined;
  if (!url) throw new Error("Luma is not set up on this machine. Run `pnpm luma:setup` in the luma repo.");
  // A locally signed token must never be offered to a remote deployment.
  if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname)) throw new Error(`Refusing to use local auth with a non-local Convex URL: ${url}`);
  return url;
}
export async function localToken(subject: string) {
  if (!existsSync(keyFile)) throw new Error("Missing local signing key. Run `pnpm luma:setup` in the luma repo.");
  return signOwner(readFileSync(keyFile, "utf8"), subject);
}
const up = async (url: string) => fetch(`${url}/version`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false);

export type Agent = "backend" | "backup" | "web";
export const WEB_PORT = 3120;
export const agentLabel = (name: Agent) => `dev.luma.${name}`;
export const agentFile = (name: Agent) => join(homedir(), "Library/LaunchAgents", `${agentLabel(name)}.plist`);

const state = join(root, ".convex/local/default");
const config = () => JSON.parse(readFileSync(join(state, "config.json"), "utf8")) as { ports: { cloud: number; site: number }; backendVersion: string; deploymentName: string; instanceSecret: string; adminKey: string };
/** Where this checkout's backend answers /mcp, /app and /feed. */
export const localSite = () => `http://127.0.0.1:${config().ports.site}`;

/** Launched directly rather than through `convex dev`, which listens on every network interface. */
export function startBackend(options: SpawnOptions) {
  const c = config();
  const binary = join(homedir(), ".cache/convex/binaries", c.backendVersion, "convex-local-backend");
  if (!existsSync(binary)) throw new Error("The Convex local backend is missing. Run `pnpm luma:setup`.");
  return spawn(binary, [
    "--interface", "127.0.0.1", "--port", String(c.ports.cloud), "--site-proxy-port", String(c.ports.site),
    "--instance-name", c.deploymentName, "--instance-secret", c.instanceSecret, "--disable-beacon",
    "--local-storage", join(state, "convex_local_storage"), join(state, "convex_local_backend.sqlite3"),
  ], { cwd: state, ...options });
}

/** Runs the Convex CLI against the local backend, as its owner. */
export async function admin(...args: string[]) {
  const { adminKey } = config();
  const envFile = join(dir, "deploy.env");
  writeFileSync(envFile, `CONVEX_SELF_HOSTED_URL=${localUrl()}\nCONVEX_SELF_HOSTED_ADMIN_KEY="${adminKey}"\n`, { mode: 0o600 });
  return (await run(convexBin, [...args, "--env-file", envFile], { cwd: root, maxBuffer: 10_000_000 })).stdout.trim();
}

/** Starts the backend if needed. It is detached, so it outlives the harness that started it and others share it. */
export async function ensureBackend() {
  const url = localUrl();
  if (await up(url)) return url;
  // Only this checkout's own service: another worktree must not start, or wait for, the installed one.
  if (existsSync(agentFile("backend")) && readFileSync(agentFile("backend"), "utf8").includes(`<string>${root}</string>`)) {
    // launchd owns the backend; a second copy would fight it for the port and the database.
    await run("launchctl", ["kickstart", `gui/${process.getuid!()}/${agentLabel("backend")}`]).catch(() => {});
  } else {
    const log = openSync(join(dir, "backend.log"), "a", 0o600);
    startBackend({ detached: true, stdio: ["ignore", log, log] }).unref();
  }
  for (let i = 0; i < 60; i++) {
    await new Promise((done) => setTimeout(done, 500));
    if (await up(url)) return url;
  }
  throw new Error(`Luma's local backend did not start. See ${join(dir, "backend.log")}`);
}

const liveFile = join(dir, "web-live");
const servingFile = join(dir, "web-serving");
const live = () => (existsSync(liveFile) ? readFileSync(liveFile, "utf8").trim() : "");
/** Builds the web app, then copies it for the service to run, so neither a failed build nor later ones touch the running copy. */
export async function buildWeb() {
  await new Promise<void>((done, stop) => spawn(join(root, "node_modules/.bin/next"), ["build"], { cwd: root, stdio: "inherit" }).on("exit", (code) => (code === 0 ? done() : stop(new Error("The web app did not build. Whatever was running before still is.")))));
  // Beside .next, because its links to node_modules are relative.
  const serving = existsSync(servingFile) ? readFileSync(servingFile, "utf8").trim() : live(); // may be older than live, if an install stopped halfway
  const next = serving === ".next-live-a" ? ".next-live-b" : ".next-live-a";
  rmSync(join(root, next), { recursive: true, force: true });
  cpSync(join(root, ".next"), join(root, next), { recursive: true, verbatimSymlinks: true, filter: (from) => !/\.next\/(cache|dev)(\/|$)/.test(from) });
  writeFileSync(liveFile, next);
}
/** The built web app, on loopback only; Tailscale is what other devices reach. */
export function startWeb(options: SpawnOptions) {
  writeFileSync(servingFile, live());
  return spawn(join(root, "node_modules/.bin/next"), ["start", "--hostname", "127.0.0.1", "--port", String(WEB_PORT)],
    { cwd: root, ...options, env: { ...process.env, LUMA_SITE_URL: localSite(), LUMA_DIST: live() || ".next" } });
}

export async function newKey() {
  const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
  const jwks = JSON.stringify({ keys: [{ ...(await exportJWK(publicKey)), kid: "luma", alg: "ES256", use: "sig" }] });
  return { pem: await exportPKCS8(privateKey), jwks: `data:application/json;base64,${Buffer.from(jwks).toString("base64")}` };
}

export async function setup() {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!existsSync(join(root, ".env.local"))) {
    // The first push fails because auth variables are not set yet; it still creates the deployment.
    // LUMA_PORT keeps a second checkout away from the ports of the one in use.
    const port = Number(process.env.LUMA_PORT ?? 3210);
    await convex("dev", "--once", "--typecheck", "disable", "--codegen", "disable", "--local-cloud-port", String(port), "--local-site-port", String(port + 1)).catch(() => {});
  }
  const url = await ensureBackend();
  if (!existsSync(keyFile)) {
    const { pem, jwks } = await newKey();
    await admin("env", "set", "CLERK_JWT_ISSUER_DOMAIN", "none");
    await admin("env", "set", "LUMA_JWKS", jwks);
    await admin("env", "set", "LUMA_SIGNING_KEY", Buffer.from(pem).toString("base64"));
    writeFileSync(keyFile, pem, { mode: 0o600 }); // last, so a failed setup can be rerun
  }
  await admin("dev", "--once", "--typecheck", "disable");
  for (let cursor: string | null = null; ;) {
    cursor = JSON.parse((await admin("run", "maintenance:fillNoteCards", JSON.stringify({ cursor }))) || "null") as string | null; // the CLI prints nothing for null
    if (cursor === null) break;
  }
  return url;
}
