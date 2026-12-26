import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, normalize, relative } from "node:path";

const HASH = / ([0-9a-f]{32})$/;
const TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".heic": "image/heic", ".svg": "image/svg+xml", ".pdf": "application/pdf", ".txt": "text/plain" };
const clean = (name: string) => name.replace(HASH, "").trim();
/** The Luma folder for an exported directory. */
const folderOf = (dir: string) => dir.split("/").map(clean).filter((part) => part && part !== "." && !/^(Export-|Part-\d+$|Private & Shared$)/.test(part)).join("/").slice(0, 300) || undefined;
export type NotionPage = { path: string; key: string; title: string; body: string; folder?: string; tags: string[] };

/** One exported Markdown file. `columns` are its database's property names, if it is a database row. */
export function notionPage(path: string, text: string, options: { columns?: Set<string>; hasChildren?: boolean } = {}): NotionPage {
  const file = basename(path, ".md"), id = HASH.exec(file)?.[1] ?? path, tags: string[] = [];
  text = text.replace(/\r\n/g, "\n");
  const heading = /^# (.*)\n*/.exec(text);
  let body = heading ? text.slice(heading[0].length) : text;
  if (options.columns) {
    // A row's properties come first, one per line, as "Name: value".
    const lines = body.split("\n"), kept: string[] = [];
    let n = 0;
    for (; n < lines.length; n++) {
      const [, name, value] = /^([^:]+): (.*)$/.exec(lines[n]) ?? [];
      if (!name || !options.columns.has(name)) break;
      if (/^(tags?|labels?)$/i.test(name)) tags.push(...value.split(",").map((t) => t.trim()).filter(Boolean)); else if (value.trim()) kept.push(`**${name}:** ${value}`);
    }
    if (n) body = [kept.join("  \n"), lines.slice(n).join("\n").replace(/^\n+/, "")].filter(Boolean).join("\n\n");
  }
  // Callouts are the only HTML in an export that Markdown cannot show.
  body = body.replace(/<aside>\n?([\s\S]*?)\n?<\/aside>/g, (_, inner: string) => inner.trim().split("\n").map((line) => `> ${line}`.trimEnd()).join("\n"));
  // A page with pages inside it goes in its own folder, next to them.
  return { path, key: `notion:${id}`, title: (heading?.[1].trim() || clean(file) || "Untitled").slice(0, 500), body, folder: folderOf(options.hasChildren ? path.slice(0, -3) : dirname(path)), tags: [...new Set(tags)].slice(0, 50) };
}

/** Every link in the text, outside code, with the exported file it points at if it is one. */
function eachLink(page: NotionPage, visit: (target: string, whole: string) => string) {
  return page.body.split(/(^```[\s\S]*?^```|`[^`\n]*`)/m).map((part, i) => (i % 2 ? part : part.replace(/(\]\()((?:[^()\s]|\([^()\s]*\))+)(\))/g, (whole, open: string, url: string, close: string) => {
    if (/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(url)) return whole;
    let path: string;
    try { path = decodeURIComponent(url.split("#")[0]); } catch { return whole; }
    const target = visit(normalize(join(dirname(page.path), path)), "");
    return target ? `${open}${target}${close}` : whole;
  }))).join("");
}
export function linkedPaths(page: NotionPage) { const found: string[] = []; eachLink(page, (path) => { found.push(path); return ""; }); return found; }
/** Points links between exported files at the notes and files made from them. */
export const relink = (page: NotionPage, ids: Map<string, string>) => eachLink(page, (path) => ids.get(path) ?? "");

/** Reads the header of a CSV file, where names may be quoted. */
const columnsOf = (csv: string) => new Set([...(csv.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "").matchAll(/"((?:[^"]|"")*)"|([^,]+)/g)].map((m) => (m[1]?.replace(/""/g, '"') ?? m[2]).trim()));

/** Accepts Notion's "Markdown & CSV" export, zipped or not. Large exports contain zips inside the zip. */
export function planNotion(source: string) {
  const unzip = (file: string) => { const to = mkdtempSync(join(tmpdir(), "luma-notion-")); execFileSync("/usr/bin/ditto", ["-x", "-k", file, to]); return to; };
  const pages: NotionPage[] = [], files: { path: string; source: string; type: string }[] = [], warnings: string[] = [], temporary: string[] = [];
  const found: { path: string; source: string }[] = [];
  const walk = (root: string, dir = root) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name), type = extname(entry.name).toLowerCase();
      if (entry.name.startsWith(".") || entry.name === "__MACOSX") continue;
      if (entry.isDirectory()) walk(root, path);
      else if (type === ".zip" && HASH.test(basename(entry.name, type)) === false && /^(Export|Part)/i.test(entry.name)) { const to = unzip(path); temporary.push(to); walk(to); }
      else if (entry.isFile()) found.push({ path: relative(root, path), source: path });
    }
  };
  const isZip = statSync(source).isFile(), root = isZip ? unzip(source) : source;
  if (isZip) temporary.push(root);
  walk(root);
  const directories = new Set(found.flatMap(({ path }) => { const up: string[] = []; for (let d = dirname(path); d !== "."; d = dirname(d)) up.push(d); return up; }));
  // A database is a CSV file beside a folder of its rows. Either may carry the id.
  const databases = new Map<string, Set<string>>();
  for (const { path, source: file } of found) if (/\.csv$/i.test(path)) databases.set(join(dirname(path), clean(basename(path).replace(/(_all)?\.csv$/i, ""))), columnsOf(readFileSync(file, "utf8")));
  const hasChildren = (path: string) => { const bare = path.slice(0, -3); return [bare, join(dirname(bare), clean(basename(bare)))].find((d) => directories.has(d)); };
  for (const { path, source: file } of found) {
    if (/\.md$/i.test(path)) {
      const dir = dirname(path), page = notionPage(path, readFileSync(file, "utf8"), { columns: databases.get(join(dirname(dir), clean(basename(dir)))), hasChildren: !!hasChildren(path) });
      if (page.body.length > 500_000) warnings.push(`"${page.title}" is too long for one note and was skipped`); else pages.push(page);
    } else if (!/\.csv$/i.test(path)) {
      if (statSync(file).size > 20_000_000) warnings.push(`"${basename(path)}" is over 20 MB and was skipped; keep the export`);
      else if (statSync(file).size) files.push({ path, source: file, type: TYPES[extname(path).toLowerCase()] ?? "application/octet-stream" });
    }
  }
  const used = new Set(pages.flatMap(linkedPaths)), loose = files.filter((f) => !used.has(f.path)).length;
  if (loose) warnings.push(`${loose} file(s) are not used in any page and are left out; keep the export`);
  if (databases.size) warnings.push(`${databases.size} database(s) become folders of notes: tags stay tags, other properties go at the top of each note`);
  return { pages, files, warnings, temporary };
}
