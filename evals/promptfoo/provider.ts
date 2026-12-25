import type { HarnessName } from "../harnesses";
import { runTrial } from "../trial";

/** Promptfoo runs the matrix and shows results; everything specific to Luma stays outside this folder. */
export default class LumaTrial {
  private config: { start: HarnessName; finish: HarnessName };
  private name: string;
  constructor(options: { id?: string; config: { start: HarnessName; finish: HarnessName } }) {
    this.config = options.config;
    this.name = options.id ?? options.config.start;
  }
  id() { return this.name; }
  async callApi(_prompt: string, context: { vars: Record<string, unknown> }) {
    try {
      const r = await runTrial(String(context.vars.scenario), this.config.start, this.config.finish);
      const sum = (pick: (s: (typeof r.steps)[number]) => number | undefined) => r.steps.reduce((n, s) => n + (pick(s) ?? 0), 0);
      return {
        output: r.steps.map((s) => `[${s.harness}] ${s.reply.text}`).join("\n\n") + `\n\n--- changes ---\n${r.changes}`,
        cost: sum((s) => s.reply.costUsd) || undefined, latencyMs: sum((s) => s.reply.ms), tokenUsage: { total: sum((s) => s.reply.tokens) },
        metadata: { pass: r.pass, problems: r.problems, tools: r.calls.map((c) => `${c.tool}${c.ok ? "" : " (error)"}`) },
      };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }; // the run broke; not the same as a failed scenario
    }
  }
}
