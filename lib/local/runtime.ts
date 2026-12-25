import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { exportJWK, exportPKCS8, generateKeyPair, importPKCS8, SignJWT } from "jose";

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
  return new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: "luma-local", typ: "JWT" })
    .setIssuer("https://local.luma.invalid").setAudience("luma-local").setSubject(subject).setIssuedAt().setExpirationTime("1h")
    .sign(await importPKCS8(readFileSync(keyFile, "utf8"), "ES256"));
}
const up = async (url: string) => fetch(`${url}/version`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false);

/** Starts the backend if needed. It is detached, so it outlives the harness that started it and others share it. */
export async function ensureBackend() {
  const url = localUrl();
  if (await up(url)) return url;
  // Launched directly rather than through `convex dev`, which listens on every network interface.
  const state = join(root, ".convex/local/default");
  const config = JSON.parse(readFileSync(join(state, "config.json"), "utf8")) as { ports: { cloud: number; site: number }; backendVersion: string; deploymentName: string; instanceSecret: string };
  const binary = join(homedir(), ".cache/convex/binaries", config.backendVersion, "convex-local-backend");
  if (!existsSync(binary)) throw new Error("The Convex local backend is missing. Run `pnpm luma:setup`.");
  const log = openSync(join(dir, "backend.log"), "a", 0o600);
  spawn(binary, [
    "--interface", "127.0.0.1", "--port", String(config.ports.cloud), "--site-proxy-port", String(config.ports.site),
    "--instance-name", config.deploymentName, "--instance-secret", config.instanceSecret, "--disable-beacon",
    "--local-storage", join(state, "convex_local_storage"), join(state, "convex_local_backend.sqlite3"),
  ], { cwd: state, detached: true, stdio: ["ignore", log, log] }).unref();
  for (let i = 0; i < 60; i++) {
    await new Promise((done) => setTimeout(done, 500));
    if (await up(url)) return url;
  }
  throw new Error(`Luma's local backend did not start. See ${join(dir, "backend.log")}`);
}

export async function setup() {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!existsSync(join(root, ".env.local"))) {
    // The first push fails because auth variables are not set yet; it still creates the deployment.
    await convex("dev", "--once", "--typecheck", "disable", "--codegen", "disable").catch(() => {});
  }
  const url = await ensureBackend();
  // Address the running backend directly; the CLI's anonymous mode insists on starting its own.
  const { adminKey } = JSON.parse(readFileSync(join(root, ".convex/local/default/config.json"), "utf8")) as { adminKey: string };
  const envFile = join(dir, "deploy.env");
  writeFileSync(envFile, `CONVEX_SELF_HOSTED_URL=${url}\nCONVEX_SELF_HOSTED_ADMIN_KEY="${adminKey}"\n`, { mode: 0o600 });
  const push = (...args: string[]) => run(convexBin, [...args, "--env-file", envFile], { cwd: root, maxBuffer: 10_000_000 });
  if (!existsSync(keyFile)) {
    const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
    const jwks = JSON.stringify({ keys: [{ ...(await exportJWK(publicKey)), kid: "luma-local", alg: "ES256", use: "sig" }] });
    await push("env", "set", "CLERK_JWT_ISSUER_DOMAIN", "local");
    await push("env", "set", "LUMA_LOCAL_JWKS", `data:application/json;base64,${Buffer.from(jwks).toString("base64")}`);
    writeFileSync(keyFile, await exportPKCS8(privateKey), { mode: 0o600 }); // last, so a failed setup can be rerun
  }
  await push("dev", "--once", "--typecheck", "disable");
  return url;
}
