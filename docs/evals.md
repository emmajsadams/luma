# Evals

Do Luma's tools work in every harness, and does work survive moving between them?

    pnpm evals                                     # every scenario, both directions, about a minute
    pnpm evals --filter-pattern 'cut off' --repeat 5
    pnpm evals:view                                # browse results

These use real models through your Claude Code and Codex logins, so they use your plan. `EVAL_CLAUDE_MODEL`, `EVAL_CODEX_MODEL` and `EVAL_CODEX_EFFORT` override the pinned models.

## How a trial works

1. A new throwaway owner gets the scenario's data. Ownership checks keep it apart from yours.
2. The harness runs headless in an empty directory with only Luma attached. Flags in `evals/harnesses.ts` keep out your connectors, settings and instructions. Claude Code's tool list is checked on every run; Codex does not report its list, so only the calls it makes are checked.
3. The database is compared before and after. **Any change the scenario did not call for is a failure.** The route taken is recorded, not graded.
4. In a handoff, step 2 is a new session in the other harness.

Promptfoo only runs the matrix and shows results. Scenarios, seeding and grading do not depend on it (`evals/promptfoo/` is the whole adapter).

Add a scenario in `evals/scenarios.ts`. The best ones come from real failures, rewritten with made-up data. A failure can be the tool's fault: see whether a clearer tool response fixes it before blaming the model. Three runs only reveal large differences.

## Calibrating the judge

Some questions need a reader, such as whether a handoff is good enough. A model can judge those only once it agrees with you.

    pnpm evals:label       # label replies in the browser: 1 good, 2 bad, 3 unsure
    pnpm evals:judge       # both judges label the same cases; unchanged ones are skipped
    pnpm evals:calibrate   # agreement, and where you differ

Label before looking at `judge-*.json`, or the judge will influence you. Tune the wording in `evals/rubrics.ts` using the odd-numbered cases only, then rerun; the even-numbered cases show whether it really improved. The judge does not affect pass or fail today.

`labels.json`, including your notes, is meant to be committed, and this repository is public.
