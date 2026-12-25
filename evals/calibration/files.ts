import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "../../lib/local/runtime";
import type { Verdict } from "./score";
export type Labels = Record<string, { verdict: Verdict; note: string }>;
export type Judgments = Record<string, { key: string; good: boolean; reason: string; model: string }>;
const dir = join(root, "evals/calibration");
export const read = <T extends object>(name: string): T => (existsSync(join(dir, name)) ? JSON.parse(readFileSync(join(dir, name), "utf8")) : {}) as T;
export const write = (name: string, data: Record<string, unknown>) =>
  writeFileSync(join(dir, name), JSON.stringify(Object.fromEntries(Object.entries(data).sort(([a], [b]) => a.localeCompare(b))), null, 2) + "\n");
