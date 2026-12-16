import { parse } from "csv-parse/sync";
import type { Db } from "../db/client.ts";
import { store, videoId } from "./history.ts";
import type { Row } from "./google.ts";

function date(input?: string) {
  if (!input || !/^\d{4}-\d{2}-\d{2}$/.test(input) || !Number.isFinite(Date.parse(input)) ||
      new Date(input).toISOString().slice(0, 10) !== input) throw new Error("Supply ISO dates in the CSV or with --start and --end.");
  return input;
}

/** Preserve raw Studio values (including units and blanks) separately from API records. */
export function importCsv(db: Db, csv: string, options: { video?: string; start?: string; end?: string } = {}) {
  const [fields, ...lines] = parse(csv, { trim: true, bom: true, skip_empty_lines: true }) as string[][];
  if (!fields || fields.length < 2 || fields.some((x) => !x) || new Set(fields).size !== fields.length || !lines.length) {
    throw new Error("Expected unique CSV columns and at least one data row.");
  }
  const get = (line: string[], ...names: string[]) => line[fields.findIndex((f) => names.includes(f.toLowerCase()))];
  const groups = new Map<string, { video: string; start: string; end: string; rows: Row[] }>();
  for (const line of lines) {
    const id = get(line, "video_id", "video id", "content");
    if (id === "Total" || get(line, "date", "day") === "Total") continue;
    if (options.video && id && options.video !== id) throw new Error("CSV video differs from --video.");
    const video = id || options.video || "";
    if (video && !videoId.test(video)) throw new Error("Expected an 11-character YouTube video ID.");
    const when = get(line, "date", "day");
    const start = date(when || get(line, "start") || options.start);
    const end = date(when || get(line, "end") || options.end || start);
    if (start > end) throw new Error("Invalid CSV date range.");
    const key = JSON.stringify([video, start, end]);
    const group = groups.get(key) ?? { video, start, end, rows: [] as Row[] };
    group.rows.push(Object.fromEntries(fields.map((f, i) => [f, line[i]!])));
    groups.set(key, group);
  }
  if (!groups.size) throw new Error("No detail rows found.");
  db.transaction(() => {
    for (const { video, start, end, rows } of groups.values()) {
      const kind = "csv:" + end + ":" + JSON.stringify(fields);
      store(db, video, kind, start, end, rows);
    }
  });
  return { imported: [...groups.values()].reduce((n, g) => n + g.rows.length, 0), windows: groups.size };
}
