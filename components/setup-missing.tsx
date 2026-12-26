import { BRAND } from "../lib/brand";
export function SetupMissing() {
  return <main id="main" className="sign-in"><h1>Setup unavailable</h1><p>This copy of {BRAND} isn’t connected to a database, so there is nothing to show. {BRAND} runs on its owner’s own computer.</p></main>;
}
