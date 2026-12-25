import { ensureBackend, setup } from "../lib/local/runtime";
const command = process.argv[2];
if (command === "setup") console.log(`Luma is ready at ${await setup()}`);
else if (command === "up") console.log(`Luma backend is running at ${await ensureBackend()}`);
else { console.error("Usage: local.ts setup|up"); process.exitCode = 1; }
