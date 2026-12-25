import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { root } from "../../lib/local/runtime";
import { rubrics } from "../rubrics";
import { cases } from "./cases";
import { read, write, type Labels } from "./files";

const port = Number(process.env.PORT ?? 4410);
const page = readFileSync(join(root, "evals/calibration/label.html"));
const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
createServer(async (req, res) => {
  const send = (code: number, type: string, body: string | Buffer) => res.writeHead(code, { "content-type": type, "cache-control": "no-store" }).end(body);
  // Loopback alone does not stop other websites in the browser from posting here.
  if (!hosts.includes(req.headers.host ?? "") || (req.headers.origin && !hosts.includes(new URL(req.headers.origin).host))) return send(403, "text/plain", "Forbidden");
  if (req.method === "GET" && req.url === "/") return send(200, "text/html; charset=utf-8", page);
  if (req.method === "GET" && req.url === "/data") return send(200, "application/json", JSON.stringify({ rubrics, cases, labels: read<Labels>("labels.json") }));
  if (req.method === "POST" && req.url === "/label") {
    let body = "";
    for await (const chunk of req) if ((body += chunk).length > 10_000) return send(413, "text/plain", "Too large");
    try {
      const { id, verdict, note } = JSON.parse(body);
      if (!cases.some((c) => c.id === id) || !["good", "bad", "unsure"].includes(verdict) || typeof note !== "string") throw new Error();
      write("labels.json", { ...read<Labels>("labels.json"), [id]: { verdict, note: note.slice(0, 2000) } });
      return send(200, "application/json", "{}");
    } catch { return send(400, "text/plain", "Invalid label"); }
  }
  send(404, "text/plain", "Not found");
}).listen(port, "127.0.0.1", () => console.log(`Label at http://localhost:${port} (Ctrl+C to stop). Saves to evals/calibration/labels.json`));
