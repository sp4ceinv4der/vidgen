import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { redact } from "./settings.ts";

/**
 * The only part of the disk an assistant can see: source, tests, documents and configuration of
 * the repository. Never the data directory (database, saved keys, YouTube vault, media).
 */
const ROOTS = ["src", "web/src", "tests", "docs", "config", "scripts", "drizzle"];
const TOP_FILES = ["README.md", "CLAUDE.md", "AGENTS.md", "package.json", "tsconfig.json", "drizzle.config.ts"];
const TEXT = /\.(ts|tsx|js|mjs|json|md|sql|css|html|txt)$/i;
const SKIP_DIR = new Set(["node_modules", ".git", "dist", "documentary-data", "cache", "snapshots"]);
// Secrets and anything that looks like one, by name.
const DENIED = /(^|[\\/])(\.env[^\\/]*|secrets?\.json|[^\\/]*\.ytvault[^\\/]*|client_secret[^\\/]*|[^\\/]*token[^\\/]*\.json|[^\\/]*\.(pem|key|p12|sqlite[^\\/]*|db))$/i;
const MAX_BYTES = 1_000_000;

export class FileAccessError extends Error {}

export function normalise(root: string, requested: string): { relative: string; absolute: string } {
  if (!requested || requested.includes("\0")) throw new FileAccessError("Give a path inside the repository.");
  const absolute = path.resolve(root, requested.replaceAll("\\", "/"));
  const relative = path.relative(root, absolute).split(path.sep).join("/");
  const allowed = TOP_FILES.includes(relative) || ROOTS.some((r) => relative === r || relative.startsWith(r + "/"));
  if (relative.startsWith("..") || path.isAbsolute(relative) || !allowed) {
    throw new FileAccessError("Only these places can be read: " + [...ROOTS.map((r) => r + "/"), ...TOP_FILES].join(", "));
  }
  if (DENIED.test(relative) || relative.split("/").some((part) => SKIP_DIR.has(part))) throw new FileAccessError("That file is not available.");
  return { relative, absolute };
}

/** Resolves links too, so a symlink cannot lead out of the repository. */
function checked(root: string, requested: string) {
  const { relative, absolute } = normalise(root, requested);
  let real: string;
  try {
    real = realpathSync(absolute);
  } catch {
    throw new FileAccessError("No such file: " + relative);
  }
  if (path.relative(realpathSync(root), real).startsWith("..")) throw new FileAccessError("That file is not available.");
  return { relative, absolute: real };
}

export function readProjectFile(root: string, requested: string, from = 1, lines = 150, maxChars = 12_000) {
  const { relative, absolute } = checked(root, requested);
  const info = statSync(absolute);
  if (!info.isFile() || !TEXT.test(relative)) throw new FileAccessError("Only text files can be read.");
  if (info.size > MAX_BYTES) throw new FileAccessError("File is larger than 1 MB; search it instead.");
  const all = readFileSync(absolute, "utf8").split("\n");
  const start = Math.max(1, Math.floor(from));
  let text = "";
  let end = start - 1;
  for (const line of all.slice(start - 1, start - 1 + Math.min(lines, 400))) {
    if (text.length + line.length + 1 > maxChars) break;
    text += (text ? "\n" : "") + line;
    end++;
  }
  return { path: relative, from: start, to: end, totalLines: all.length, truncated: end < all.length, text: redact(text) };
}

function* walk(root: string, directory: string): Generator<string> {
  for (const entry of readdirSync(path.join(root, directory), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = directory ? directory + "/" + entry.name : entry.name;
    if (entry.isSymbolicLink() || SKIP_DIR.has(entry.name) || DENIED.test(relative)) continue;
    if (entry.isDirectory()) yield* walk(root, relative);
    else if (TEXT.test(entry.name)) yield relative;
  }
}

export function searchCodebase(root: string, query: string, options: { regex?: boolean; folder?: string; limit?: number } = {}) {
  const limit = Math.min(options.limit ?? 20, 50);
  let test: (line: string) => boolean;
  if (options.regex) {
    let pattern: RegExp;
    try {
      pattern = new RegExp(query, "i");
    } catch {
      throw new FileAccessError("Invalid regular expression.");
    }
    test = (line) => pattern.test(line);
  } else {
    const needle = query.toLowerCase();
    test = (line) => line.toLowerCase().includes(needle);
  }
  const start = options.folder ? normalise(root, options.folder).relative : "";
  const folders = start ? [start] : [...ROOTS];
  const files = start && TOP_FILES.includes(start) ? [start] : [];
  for (const folder of folders) {
    try {
      if (!files.length && statSync(path.join(root, folder)).isDirectory()) files.push(...walk(root, folder));
    } catch { /* A folder that does not exist yet. */ }
  }
  if (!start) files.push(...TOP_FILES.filter((f) => TEXT.test(f)));
  const hits: { path: string; line: number; text: string }[] = [];
  let matched = 0;
  for (const file of files) {
    let content: string;
    try {
      if (statSync(path.join(root, file)).size > MAX_BYTES) continue;
      content = readFileSync(path.join(root, file), "utf8");
    } catch { continue; }
    const rows = content.split("\n");
    for (let i = 0; i < rows.length; i++) {
      if (!test(rows[i]!)) continue;
      matched++;
      if (hits.length < limit) hits.push({ path: file, line: i + 1, text: redact(rows[i]!.trim().slice(0, 160)) });
    }
  }
  return { query, matches: matched, shown: hits.length, hits };
}
