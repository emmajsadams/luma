import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { root } from "../lib/local/runtime";

export type HarnessName = "claude" | "codex";
export type Luma = { owner: string; today: string; callLog: string };
export type Reply = { text: string; model: string; ms: number; costUsd?: number; tokens?: number };

/** Pinned so results stay comparable; override to test another model. */
export const models: Record<HarnessName, string> = {
  claude: process.env.EVAL_CLAUDE_MODEL ?? "claude-opus-5-6",
  codex: process.env.EVAL_CODEX_MODEL ?? "gpt-6-luna",
};
const server = { command: process.execPath, args: ["--import", join(root, "node_modules/tsx/dist/loader.mjs"), join(root, "mcp/stdio.ts")] };

function exec(command: string, args: string[], cwd: string, timeoutMs = 300_000) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("error", reject);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`${command} exited with ${signal ?? code}: ${(/"message":"[^"]+"/.exec(out)?.[0] ?? (err || out)).slice(-600)}`));
    });
  });
}
const events = (out: string) => out.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));

/**
 * Runs one fresh, headless session in an empty directory. The flags matter: without them both CLIs load the
 * person's own connectors, settings and instructions, so an eval could act on real accounts.
 */
export async function runHarness(name: HarnessName, prompt: string, options: { luma?: Luma; schema?: object } = {}): Promise<Reply> {
  const { luma, schema } = options;
  const cwd = mkdtempSync(join(tmpdir(), "luma-eval-"));
  const env = luma && { LUMA_OWNER: luma.owner, LUMA_TODAY: luma.today, LUMA_CALL_LOG: luma.callLog, LUMA_ACTOR: name };
  const start = Date.now();
  try {
    if (name === "claude") {
      writeFileSync(join(cwd, "mcp.json"), JSON.stringify({ mcpServers: luma ? { luma: { ...server, env } } : {} }));
      const out = events(await exec("claude", [
        "-p", prompt, "--model", models.claude, "--output-format", "stream-json", "--verbose", "--mcp-config", join(cwd, "mcp.json"), "--strict-mcp-config",
        "--setting-sources", "", "--tools", "", "--no-chrome", "--allowedTools", "mcp__luma", "--no-session-persistence", ...(schema ? ["--json-schema", JSON.stringify(schema)] : []),
      ], cwd));
      const init = out.find((e) => e.subtype === "init");
      const foreign = init.tools.filter((t: string) => !t.startsWith("mcp__luma__") && t !== "StructuredOutput");
      if (foreign.length) throw new Error(`Eval isolation broken; Claude Code also had: ${foreign.join(", ")}`);
      const result = out.findLast((e) => e.type === "result");
      if (!result || result.is_error) throw new Error(`Claude Code failed: ${result?.result}`);
      const u = result.usage ?? {};
      return {
        text: result.structured_output ? JSON.stringify(result.structured_output) : result.result, model: init.model, ms: Date.now() - start, costUsd: result.total_cost_usd,
        tokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0),
      };
    }
    const last = join(cwd, "last.txt");
    if (schema) writeFileSync(join(cwd, "schema.json"), JSON.stringify(schema));
    const toml = (value: unknown) => JSON.stringify(value);
    const out = events(await exec("codex", [
      "exec", "--json", "--ignore-user-config", "--ignore-rules", "--ephemeral", "--skip-git-repo-check", "--no-subagents", "-s", "read-only", "-C", cwd, "-o", last,
      "-m", models.codex, "--effort", process.env.EVAL_CODEX_EFFORT ?? "medium", "--web-search", "disabled",
      ...["apps", "plugins", "multi_agent", "in_app_browser", "shell_tool"].flatMap((f) => ["--disable", f]),
      "-c", "project_doc_max_bytes=0", "-c", 'approval_policy="never"',
      ...(luma ? ["-c", `mcp_servers.luma.command=${toml(server.command)}`, "-c", `mcp_servers.luma.args=${toml(server.args)}`,
        "-c", `mcp_servers.luma.env={${Object.entries(env!).map(([k, v]) => `${k}=${toml(v)}`).join(",")}}`, "-c", 'mcp_servers.luma.default_tools_approval_mode="approve"'] : []),
      ...(schema ? ["--output-schema", join(cwd, "schema.json")] : []), prompt,
    ], cwd));
    const foreign = out.filter((e) => e.item?.type === "mcp_tool_call" && e.item.server !== "luma");
    if (foreign.length) throw new Error(`Eval isolation broken; Codex called ${foreign[0].item.server}`);
    const usage = out.findLast((e) => e.type === "turn.completed")?.usage ?? {};
    return { text: readFileSync(last, "utf8"), model: models.codex, ms: Date.now() - start, tokens: (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0) };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
