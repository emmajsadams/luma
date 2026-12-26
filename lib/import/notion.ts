import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, normalize, relative } from "node:path";

const HASH = / ([0-9a-f]{32})$/;
const TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".heic": "image/heic", ".svg": "image/svg+xml", ".pdf": "application/pdf", ".txt": "text/plain", ".csv": "text/csv" };
const clean = (name: string) => name.replace(HASH, "").trim();
/** The Luma folder for an exported directory. */
const folderOf = (dir: string) => {
  const parts = dir.split("/").map(clean).filter((part) => part && part !== ".");
  while (parts.length && /^(Export(Block)?-[0-9a-f-]{8,}.*|Part-\d+|Private & Shared)$/.test(parts[0])) parts.shift(); // wrappers Notion adds
  return parts.join("/").slice(0, 300) || undefined;
};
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
      // A link to another page is written "Name (path.md)". What cannot be a tag stays as text.
      const found = /^(tags?|labels?)$/i.test(name) ? value.split(",").map((t) => t.trim()).filter(Boolean) : null;
      if (found && found.length <= 50 && found.every((t) => t.length <= 100 && !t.endsWith(".md)"))) tags.push(...found); else if (value.trim()) kept.push(`**${name}:** ${value}`);
    }
    if (n) body = [kept.join("  \n"), lines.slice(n).join("\n").replace(/^\n+/, "")].filter(Boolean).join("\n\n");
  }
  // Callouts are the only HTML in an export that Markdown cannot show.
  body = body.replace(/<aside>\n?([\s\S]*?)\n?<\/aside>/g, (_, inner: string) => inner.trim().split("\n").map((line) => `> ${line}`.trimEnd()).join("\n"));
  if (heading && heading[1].trim().length > 500) body = `${heading[1].trim()}\n\n${body}`; // the title is cut below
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
  const unzip = (file: string) => { const to = mkdtempSync(join(tmpdir(), "luma-notion-")); if (process.platform === "darwin") execFileSync("/usr/bin/ditto", ["-x", "-k", file, to]); else execFileSync("unzip", ["-qq", file, "-d", to]); return to; };
  const pages: NotionPage[] = [], files: { path: string; source: string; type: string }[] = [], warnings: string[] = [], temporary: string[] = [];
  const found: { path: string; source: string }[] = [];
  const walk = (root: string, dir = root) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name), type = extname(entry.name).toLowerCase();
      if (entry.name === ".DS_Store" || entry.name.startsWith("._") || entry.name === "__MACOSX") continue; // added by macOS
      if (entry.isDirectory()) walk(root, path);
      // Only at the top: a zip deeper down is something attached to a page.
      else if (type === ".zip" && !folderOf(relative(root, dir)) && /^([0-9a-f-]{8,}_)?(Export(Block)?-[0-9a-f-]{8,}|Part-\d+)/.test(entry.name)) { const to = unzip(path); temporary.push(to); walk(to); }
      else if (entry.isFile()) found.push({ path: relative(root, path), source: path });
    }
  };
  const isZip = statSync(source).isFile(), root = isZip ? unzip(source) : source;
  if (isZip) temporary.push(root);
  walk(root);
  const directories = new Set(found.filter(({ path }) => /\.md$/i.test(path)).flatMap(({ path }) => { const up: string[] = []; for (let d = dirname(path); d !== "."; d = dirname(d)) up.push(d); return up; }));
  // A database is a CSV file beside a folder of its rows. Either may carry the id. Any other CSV file is an attachment.
  const databases = new Map<string, Set<string>>(), rowsKept = new Set<string>();
  const rowFolders = new Set([...directories].map((d) => join(dirname(d), clean(basename(d))))), everything = new Map(found.map((f) => [f.path, f.source]));
  for (const { path, source: file } of found) if (/\.csv$/i.test(path)) {
    const place = join(dirname(path), clean(basename(path).replace(/(_all)?\.csv$/i, "")));
    if (rowFolders.has(place)) { databases.set(place, new Set([...(databases.get(place) ?? []), ...columnsOf(readFileSync(file, "utf8"))])); rowsKept.add(path); }
  }
  const hasChildren = (path: string) => { const bare = path.slice(0, -3); return [bare, join(dirname(bare), clean(basename(bare)))].find((d) => directories.has(d)); };
  for (const { path, source } of found) {
    if (/\.md$/i.test(path)) {
      const dir = dirname(path), page = notionPage(path, readFileSync(source, "utf8"), { columns: databases.get(join(dirname(dir), clean(basename(dir)))), hasChildren: !!hasChildren(path) });
      if (page.body.length > 500_000) warnings.push(`"${page.title}" is too long for one note and was skipped`); else pages.push(page);
    } else {
      // Notion writes a database twice: as shown in its view, and with "_all" for every row. Links point at the first; keep the second.
      // Attached files may have such names too, so this needs a page id in the name, or a folder of rows.
      const shown = path.replace(/_all\.csv$/i, ".csv"), twice = HASH.test(basename(shown, extname(shown))) || rowsKept.has(shown);
      if (twice && shown !== path && everything.has(shown)) continue;
      const file = (twice && everything.get(path.replace(/\.csv$/i, "_all.csv"))) || source;
      if (statSync(file).size > 20_000_000) warnings.push(`"${basename(path)}" is over 20 MB and was skipped; keep the export`);
      else if (statSync(file).size) files.push({ path, source: file, type: TYPES[extname(path).toLowerCase()] ?? "application/octet-stream" });
    }
  }
  const used = new Set(pages.flatMap(linkedPaths)), loose = files.filter((f) => !used.has(f.path) && !rowsKept.has(f.path));
  if (loose.length) warnings.push(`${loose.length} file(s) are not used in any page and are left out; keep the export: ${loose.slice(0, 20).map((f) => f.path).join(", ")}${loose.length > 20 ? " and more" : ""}`);
  if (databases.size) warnings.push(`${databases.size} database(s) become folders of notes: tags stay tags, other properties go at the top of each note`);
  return { pages, files, warnings, temporary };
}
