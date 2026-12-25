export type Verdict = "good" | "bad" | "unsure";
/** Compares a judge with a person. "Unsure" is left out: there is no answer to agree with. */
export function score(pairs: [Verdict, boolean][]) {
  const clear = pairs.filter(([h]) => h !== "unsure");
  const n = clear.length;
  const count = (h: Verdict, j: boolean) => clear.filter(([a, b]) => a === h && b === j).length;
  const falsePass = count("bad", true), falseFail = count("good", false);
  const agreement = n ? (n - falsePass - falseFail) / n : 0;
  const human = n ? clear.filter(([h]) => h === "good").length / n : 0, judge = n ? clear.filter(([, j]) => j).length / n : 0;
  const chance = human * judge + (1 - human) * (1 - judge);
  return { n, agreement, falsePass, falseFail, kappa: chance === 1 ? (agreement === 1 ? 1 : 0) : (agreement - chance) / (1 - chance) };
}
