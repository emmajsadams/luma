import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, relative } from "node:path";

const HASH = / ([0-9a-f]{32})$/;
const clean = (name: string) => name.replace(HASH, "").trim();
/** One exported Markdown file. Folders come from the page's parents. */
export function notionPage(path: string, text: string) {
  const file = basename(path, ".md"), id = HASH.exec(file)?.[1] ?? path;
  const heading = /^# (.*)\r?\n*/.exec(text);
  const folder = dirname(path) === "." ? "" : dirname(path).split("/").map(clean).filter((part) => !/^(Export-|Private & Shared$)/.test(part)).join("/");
  return { key: `notion:${id}`, title: (heading?.[1].trim() || clean(file) || "Untitled").slice(0, 500), body: heading ? text.slice(heading[0].length) : text, folder: folder.slice(0, 300) || undefined };
}
/** Accepts Notion's "Markdown & CSV" export, zipped or not. Large exports contain zips inside the zip. */
export function planNotion(source: string) {
  const unzip = (file: string) => { const to = mkdtempSync(join(tmpdir(), "luma-notion-")); execFileSync("/usr/bin/ditto", ["-x", "-k", file, to]); return to; };
  const pages: ReturnType<typeof notionPage>[] = [], warnings: string[] = [], temporary: string[] = [];
  let attachments = 0, tables = 0;
  const walk = (root: string, dir = root) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name), type = extname(entry.name).toLowerCase();
      if (entry.name.startsWith(".") || entry.name === "__MACOSX") continue;
      if (entry.isDirectory()) walk(root, path);
      else if (type === ".zip" && HASH.test(basename(entry.name, type)) === false && /^(Export|Part)/i.test(entry.name)) { const to = unzip(path); temporary.push(to); walk(to); }
      else if (type === ".md") {
        const page = notionPage(relative(root, path), readFileSync(path, "utf8"));
        if (page.body.length > 500_000) warnings.push(`"${page.title}" is too long for one note and was skipped`);
        else pages.push(page);
      } else if (type === ".csv") tables += entry.name.endsWith("_all.csv") ? 0 : 1;
      else attachments++;
    }
  };
  const isZip = statSync(source).isFile(), root = isZip ? unzip(source) : source;
  if (isZip) temporary.push(root);
  walk(root);
  if (attachments) warnings.push(`${attachments} image(s) or file(s) are not imported; keep the export`);
  if (tables) warnings.push(`${tables} database table(s): their pages are imported, but not as tables`);
  return { pages, warnings, temporary };
}
