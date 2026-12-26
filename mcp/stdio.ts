import { appendFileSync } from "node:fs";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { localClient, localDate } from "../lib/local/client";
import { ensureBackend } from "../lib/local/runtime";
import { createServer, type Backend } from "./server";

// LUMA_OWNER, LUMA_TODAY and LUMA_CALL_LOG exist for evals: a throwaway owner, a fixed date, and a tool-call record.
const { LUMA_OWNER = "me", LUMA_TODAY, LUMA_CALL_LOG, LUMA_ACTOR } = process.env;
let connect: (() => Promise<Backend>) | undefined;
const server = createServer({
  // Connect on first use so the handshake is instant even when the backend has to start.
  backend: async () => {
    const url = await ensureBackend();
    return (connect ??= localClient(url, LUMA_OWNER) as () => Promise<Backend>)();
  },
  today: () => LUMA_TODAY ?? localDate(),
  timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  actor: LUMA_ACTOR,
  onCall: LUMA_CALL_LOG ? (call) => appendFileSync(LUMA_CALL_LOG, `${JSON.stringify(call)}\n`) : undefined,
});
await server.connect(new StdioServerTransport());
