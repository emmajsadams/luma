import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import qr from "qrcode-terminal";
import { admin, agentFile, agentLabel, buildWeb, ensureBackend, localSite, root, setup, startBackend, startWeb, WEB_PORT, type Agent } from "../lib/local/runtime";
import { isOurs, pairingLink, sha256, signInLink } from "../lib/token";

const PORT = 8447;
const backups = join(homedir(), "Library/Application Support/Luma/backups");
const [command, ...args] = process.argv.slice(2);
const sh = (file: string, ...a: string[]) => execFileSync(file, a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function tailnetOrigin() {
  const name = (JSON.parse(sh("tailscale", "status", "--json")) as { Self: { DNSName: string } }).Self.DNSName.replace(/\.$/, "");
  return `https://${name}:${PORT}`;
}
/** A second checkout runs a test database on other ports; it must not take over the services or the shared address. */
function mainCheckoutOnly() {
  if (localSite() !== "http://127.0.0.1:3211") throw new Error(`This checkout uses a test database (${localSite()}). Run this from the main one.`);
}
/** What Tailscale serves on Luma's port. */
function shared() {
  const serve = JSON.parse(sh("tailscale", "serve", "status", "--json")) as { Web?: Record<string, { Handlers: Record<string, { Proxy?: string }> }> };
  return Object.entries(serve.Web ?? {}).find(([host]) => host.endsWith(`:${PORT}`))?.[1].Handlers;
}
/** Where a browser should sign in: the shared address if there is one, otherwise only this Mac. */
function webOrigin() {
  try { if (shared()?.["/"]?.Proxy?.startsWith(`http://127.0.0.1:${WEB_PORT}`)) return tailnetOrigin(); } catch { /* no Tailscale */ }
  return `http://127.0.0.1:${WEB_PORT}`;
}
async function backup() {
  await ensureBackend();
  while (Number(await admin("run", "maintenance:purgeEvals", JSON.stringify({ olderThanMs: 86_400_000 }))) > 0);
  mkdirSync(backups, { recursive: true, mode: 0o700 });
  const file = join(backups, `luma-${new Date().toISOString().replace(/[:.]/g, "-")}.zip`);
  await admin("export", "--include-file-storage", "--path", file);
  chmodSync(file, 0o600);
  if (statSync(file).size < 100) throw new Error(`Backup looks empty: ${file}`);
  const all = readdirSync(backups).filter((f) => /^luma-.*\.zip$/.test(f)).sort();
  for (const old of all.slice(0, -30)) rmSync(join(backups, old));
  return file;
}
function installAgent(name: Agent, script: string, schedule: string) {
  const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const node = sh("/usr/bin/which", "node").trim(); // the stable path, not a version-specific one
  const argv = [node, "--import", join(root, "node_modules/tsx/dist/loader.mjs"), join(root, "scripts/local.ts"), script];
  const log = escape(join(root, ".luma", `${name}.log`));
  writeFileSync(agentFile(name), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${agentLabel(name)}</string>
<key>ProgramArguments</key><array>${argv.map((a) => `<string>${escape(a)}</string>`).join("")}</array>
<key>WorkingDirectory</key><string>${escape(root)}</string>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${escape(join(node, ".."))}:/usr/local/bin:/usr/bin:/bin</string></dict>
<key>StandardOutPath</key><string>${log}</string><key>StandardErrorPath</key><string>${log}</string>
${schedule}
</dict></plist>\n`);
  const domain = `gui/${process.getuid!()}`;
  try { sh("launchctl", "bootout", `${domain}/${agentLabel(name)}`); } catch { /* not loaded yet */ }
  for (let i = 0; ; i++) {
    try { sh("launchctl", "bootstrap", domain, agentFile(name)); return; } catch (error) { if (i === 10) throw error; } // bootout finishes asynchronously
    execFileSync("sleep", ["0.5"]);
  }
}

if (command === "setup") console.log(`Luma is ready at ${await setup()}`);
else if (command === "up") console.log(`Luma backend is running at ${await ensureBackend()}`);
else if (command === "serve" || command === "web") {
  // Foreground, for launchd: pass signals down and exit when the child does.
  const child = (command === "web" ? startWeb : startBackend)({ stdio: "inherit" });
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => child.kill(signal));
  child.on("exit", (code) => process.exit(code ?? 1));
} else if (command === "backup") console.log(`Backed up to ${await backup()}`);
else if (command === "install") {
  mainCheckoutOnly();
  await buildWeb(); // first, so a failed build leaves the running services alone
  try { sh("pkill", "-f", `convex-local-backend .*${root}/`); } catch { /* none running */ }
  installAgent("backend", "serve", "<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>");
  installAgent("backup", "backup", "<key>StartCalendarInterval</key><dict><key>Hour</key><integer>3</integer><key>Minute</key><integer>30</integer></dict>");
  const backend = await ensureBackend();
  installAgent("web", "web", "<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>");
  const web = `http://127.0.0.1:${WEB_PORT}`;
  for (let i = 0; !(await fetch(`${web}/sign-in`).then((r) => r.ok, () => false)); i++) {
    if (i === 40) throw new Error(`The web app did not start. See ${join(root, ".luma/web.log")}`);
    await new Promise((done) => setTimeout(done, 500));
  }
  console.log(`Backend starts at login and restarts if it stops: ${backend}\nSo does the web app: ${web}\nBackups run nightly at 3:30 into ${backups}`);
} else if (command === "share") {
  mainCheckoutOnly();
  const web = `http://127.0.0.1:${WEB_PORT}`;
  if (!isOurs(shared(), [localSite(), web])) throw new Error(`Tailscale port ${PORT} already serves something else; nothing was changed`);
  sh("tailscale", "serve", "--bg", `--https=${PORT}`, "--set-path=/mcp", `${localSite()}/mcp`);
  sh("tailscale", "serve", "--bg", `--https=${PORT}`, web);
  console.log(`Your tailnet can reach Luma at ${tailnetOrigin()} and its MCP server at ${tailnetOrigin()}/mcp`);
} else if (command === "token") {
  const [action, name] = args;
  await ensureBackend();
  if (["create", "pair", "web"].includes(action) && /^[\w.-]{1,60}$/.test(name ?? "")) {
    // Before the token exists, so failing here leaves none behind.
    const web = action === "web" ? webOrigin() : "", url = action === "web" ? "" : `${tailnetOrigin()}/mcp`;
    const secret = `luma_${randomBytes(32).toString("base64url")}`;
    await admin("run", "tokens:create", JSON.stringify({ hash: await sha256(secret), subject: "me", name, timeZone: args[2] ?? Intl.DateTimeFormat().resolvedOptions().timeZone }));
    if (action === "pair") qr.generate(pairingLink(url, secret), { small: true }, (code) => console.log(`Scan this with the iPhone's Camera, with Tailscale on. It gives full access to Luma, so don't share or screenshot it.\n\n${code}\nIf it was seen by anyone else: pnpm luma:token revoke ${name}`));
    else if (action === "web") console.log(`Open this once in the browser you want to sign in${web.startsWith("https") ? ", with Tailscale on" : ". It only works on this Mac; for other devices, run pnpm luma:share first"}. It gives full access to Luma, so don't share it.\n\n  ${signInLink(web, secret)}\n\nTo cancel it: pnpm luma:token revoke ${name}`);
    else console.log(`Token for ${name}. It is shown only once:\n\n  ${secret}\n\nOn that device, for Claude Code:\n  claude mcp add --scope user --transport http luma ${url} --header "Authorization: Bearer ${secret}"\n\nFor Codex, set LUMA_TOKEN to the token in your shell profile, then:\n  codex mcp add luma --url ${url} --bearer-token-env-var LUMA_TOKEN`);
  } else if (action === "list") console.log(await admin("run", "tokens:list"));
  else if (action === "revoke" && name) console.log(`Revoked ${await admin("run", "tokens:revoke", JSON.stringify({ name }))} token(s) named ${name}`);
  else { console.error("Usage: pnpm luma:token create|pair|web <device-name> [time-zone] | list | revoke <device-name>"); process.exitCode = 1; }
} else { console.error("Usage: local.ts setup|up|serve|web|install|share|backup|token"); process.exitCode = 1; }
