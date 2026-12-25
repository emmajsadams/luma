import { scenarios } from "../scenarios";
const tests = () => scenarios.map((s) => ({
  description: `${s.kind}: ${s.about}`, vars: { scenario: s.id }, metadata: { scenario: s.id, kind: s.kind },
  assert: [{ type: "javascript", value: "file://state-check.ts", metric: s.kind }],
}));
export default tests;
