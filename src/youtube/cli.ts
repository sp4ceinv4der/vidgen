import { existsSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { desc } from "drizzle-orm";
import { openDatabase, type Db } from "../db/client.ts";
import { renders } from "../db/schema.ts";
import { ROOT_DIR, resolveDataDir } from "../paths.ts";
import { askSecret } from "../services/secret-prompt.ts";
import { accessToken, authorize, loadGrant, saveGrant } from "./auth.ts";
import { YouTube } from "./google.ts";
import { checkChannel, current, link, sync } from "./history.ts";
import { importCsv } from "./import.ts";
import { reachAvailability } from "./status.ts";
import { ensureFresh, forget, overview, reports, retention } from "./insights.ts";
import { allCounters, channelCounters, getLiveSettings, refreshCounters, runLive, setLiveSettings } from "./live.ts";

export function youtubeCommands(program: Command) {
  const group = program.command("youtube").description("Local YouTube intelligence with read-only access");
  const dir = resolveDataDir();
  const vault = path.join(dir, "youtube.ytvault");
  async function run(action: (db: Db) => unknown) {
    const db = openDatabase(dir);
    try {
      const output = await action(db);
      console.log(JSON.stringify(output, null, 2));
    } finally {
      db.$client.close();
    }
  }
  async function connect() {
    if (!existsSync(vault)) throw new Error("Run youtube auth first.");
    const password = await askSecret("Local vault passphrase: ");
    return new YouTube(accessToken(loadGrant(vault, password), (value) => saveGrant(vault, password, value)));
  }

  group.command("auth [clientFile]").description("Authorize a Desktop OAuth client in your browser")
    .action((file?: string) => run(async (db) => {
      if (!file) {
        const files = readdirSync(ROOT_DIR).filter((f) => /^client_secret_.*\.json$/.test(f));
        if (files.length !== 1) throw new Error("Specify the Desktop JSON path with youtube auth <clientFile>.");
        file = path.join(ROOT_DIR, files[0]!);
      }
      const password = await askSecret("New local vault passphrase (12+ characters): ");
      if (password.length < 12 || password !== await askSecret("Confirm passphrase: ")) throw new Error("Passphrases must match and contain 12+ characters.");
      const value = await authorize(file, (url) => console.log("Open in your system browser and choose the Flibustier channel:\n" + url));
      const api = new YouTube(accessToken(value, (updated) => Object.assign(value, updated)));
      const channel = await api.channel();
      checkChannel(db, channel.id);
      console.log("Google selected", channel.title, channel.id);
      if (await askSecret("Type YES to save this channel locally: ") !== "YES") throw new Error("Authorization not saved.");
      saveGrant(vault, password, value);
      return { authorized: channel.id, next: "youtube sync" };
    }));

  group.command("enable-reach").description("Explicitly create or reuse a daily Google reach reporting job")
    .action(() => run(async (db) => {
      const api = await connect();
      checkChannel(db, (await api.channel()).id);
      return api.enableReach();
    }));

  group.command("reach-status").description("List Google reach jobs and what has been downloaded (read-only)")
    .action(() => run(async (db) => {
      const api = await connect();
      checkChannel(db, (await api.channel()).id);
      const jobs = await api.jobs();
      const saved = reachAvailability(db, "");
      return {
        jobs: jobs.map((j) => ({ id: j.id, type: j.reportTypeId, created: j.createTime ?? null, expires: j.expireTime ?? null })),
        reportsAvailable: await Promise.all(jobs.map(async (j) => ({ job: j.id, reports: (await api.reports(j.id)).length }))),
        saved,
      };
    }));
  group.command("sync").description("Backfill historical reports and refresh recent periods")
    .option("--full", "Requery even completed historical Analytics windows")
    .action(({ full }) => run(async (db) => sync(db, await connect(), full, (line) => console.error(line))));
  group.command("live").description("Keep current counters fresh (Data API, read-only). Unlocks the vault once and runs until Ctrl+C")
    .option("--interval <minutes>", "Minutes between refreshes (5-1440). Saved; default 15")
    .option("--once", "Refresh once now and exit")
    .action(({ interval, once }: { interval?: string; once?: boolean }) => run(async (db) => {
      if (interval !== undefined) setLiveSettings(db, { intervalMinutes: Number(interval) });
      const api = await connect();
      if (once) return { ...(await refreshCounters(db, api, { force: true })), channel: channelCounters(db) };
      const stop = new AbortController();
      process.once("SIGINT", () => stop.abort());
      process.once("SIGTERM", () => stop.abort());
      await runLive(db, api, { signal: stop.signal, log: (line) => console.error(line) });
      return { stopped: true, intervalMinutes: getLiveSettings(db).intervalMinutes };
    }));
  group.command("counters").description("Show the saved current counters (no Google request)")
    .action(() => run((db) => ({ channel: channelCounters(db), videos: allCounters(db) })));
  group.command("status").action(() => run((db) => ({ vault: existsSync(vault), channel: current(db) ?? null })));
  group.command("overview").option("--age <days>", "First 1, 7 or 28 complete Pacific days", "7")
    .action(({ age }) => run((db) => overview(db, Number(age))));
  group.command("report <kind>").description("daily, total, traffic, geography, suggested, reach, reachCombined, retention, csv or age7")
    .option("--video <id>", "Omit for channel reports").action((kind: string, { video = "" }) => run((db) => {
      ensureFresh(db);
      return /^retention(1|7|28)?$/.test(kind) && video ? retention(db, video, kind) : reports(db, video, kind);
    }));
  group.command("renders").action(() => run((db) => db.select({
    id: renders.id, file: renders.relativePath, seconds: renders.durationSeconds,
  }).from(renders).orderBy(desc(renders.createdAt)).all()));
  group.command("link <video> <render>").description("Link a YouTube video to the exact local render or use 'none' to unlink")
    .action((video: string, render: string) => run((db) => {
      link(db, video, render === "none" ? null : render);
      return { video, render };
    }));
  group.command("import <file>").description("Import Studio CSV into separate local reports")
    .option("--video <id>").option("--start <date>").option("--end <date>")
    .action((file: string, options) => run((db) => importCsv(db, readFileSync(file, "utf8"), options)));
  group.command("disconnect").description("Remove local Google credentials, cached API history and links. Manual imports remain.")
    .requiredOption("--confirm").action(() => run((db) => {
      forget(db);
      if (existsSync(vault)) unlinkSync(vault);
      return { disconnected: true };
    }));
}
