import { rubrics, type Rubric } from "../rubrics";
import { cases } from "./cases";
import { read, type Judgments, type Labels } from "./files";
import { score, type Verdict } from "./score";

const labels = read<Labels>("labels.json");
const labeled = cases.filter((c) => labels[c.id]);
console.log(`${labeled.length} of ${cases.length} cases labeled.`);
if (!labeled.length) { console.log("Label some with `pnpm evals:label` first."); process.exit(); }
const pct = (n: number) => `${Math.round(n * 100)}%`;
// Odd cases are for tuning rubrics; even cases are held out to check the result.
const heldOut = (id: string) => Number(id.slice(1)) % 2 === 0;
for (const judge of ["claude", "codex"]) {
  const verdicts = read<Judgments>(`judge-${judge}.json`);
  const judged = labeled.filter((c) => verdicts[c.id]);
  if (!judged.length) continue;
  const pairs = (list: typeof cases) => list.map((c) => [labels[c.id].verdict, verdicts[c.id].good] as [Verdict, boolean]);
  console.log(`\n== ${judge} judge (${verdicts[judged[0].id].model})`);
  const row = (name: string, list: typeof cases) => { const s = score(pairs(list)); if (s.n) console.log(`${name.padEnd(22)} n=${String(s.n).padEnd(3)} agree ${pct(s.agreement).padEnd(5)} kappa ${s.kappa.toFixed(2)}  passed your bad: ${s.falsePass}  failed your good: ${s.falseFail}`); };
  row("all", judged);
  for (const r of Object.keys(rubrics) as Rubric[]) row(`  ${r}`, judged.filter((c) => c.rubric === r));
  row("  tuning half", judged.filter((c) => !heldOut(c.id)));
  row("  held-out half", judged.filter((c) => heldOut(c.id)));
  for (const c of judged) {
    const { verdict, note } = labels[c.id], j = verdicts[c.id];
    if (verdict === "unsure" || (verdict === "good") === j.good) continue;
    console.log(heldOut(c.id) ? `  ${c.id} ${c.rubric}: disagrees (held out; do not tune the rubric to it)` : `  ${c.id} ${c.rubric}: you said ${verdict}${note ? ` ("${note}")` : ""}; judge said ${j.good ? "good" : "bad"}: ${j.reason}`);
  }
}
console.log("\nRule of thumb: let a judge gate results only at 90%+ agreement on the held-out half, with no passed-your-bad cases on handoffs. With this few cases, treat that as a minimum.");
