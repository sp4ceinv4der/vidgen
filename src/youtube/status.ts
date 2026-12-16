// What the saved analytics can honestly say. Every answer is one of four states, never a guess:
// unavailable (cannot be had as things stand), pending (requested, not delivered yet),
// stale (delivered, but older than it should be) and ok.
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { ytReports } from "../db/schema.ts";
import { day, report, shift } from "./history.ts";

export type DataState = "unavailable" | "pending" | "stale" | "ok";
export interface Availability { state: DataState; reason: string; asOf: string | null }

/** Reach reports reach the account about two days late; beyond this they are stale. */
const REACH_STALE_DAYS = 5;
const RETENTION_STALE_DAYS = 14;

export function reachAvailability(db: Db, video: string, now = Date.now()): Availability {
  const job = report(db, "", "reachJob");
  if (!job) return { state: "unavailable", reason: "Not known whether a reach job exists. Run youtube sync.", asOf: null };
  if (!Number(job.rows[0]?.jobs)) return { state: "unavailable", reason: "No reach reporting job. Run youtube enable-reach (or import Studio CSV).", asOf: null };
  const delivered = report(db, "", "reach") ?? report(db, "", "reachCombined");
  if (!delivered) return { state: "pending", reason: "A reach job exists but Google has delivered no report yet (about 48 hours for a new job). Run youtube sync later.", asOf: null };
  const own = report(db, video, "reach");
  if (video && !own) return { state: "unavailable", reason: "Reach reports were delivered but none include this video (published before the job began, or no impressions).", asOf: delivered.end };
  const latest = own ?? delivered;
  const old = latest.end < shift(day(now), -REACH_STALE_DAYS);
  return { state: old ? "stale" : "ok", reason: old ? `Latest reach data is from ${latest.end}. Run youtube sync.` : "Delivered by the Reporting API.", asOf: latest.end };
}

export function retentionAvailability(db: Db, video: string, now = Date.now()): Availability {
  const saved = report(db, video, "retention");
  if (!saved) return { state: "unavailable", reason: "No retention query saved. Run youtube sync.", asOf: null };
  if (!saved.rows.length) return { state: "unavailable", reason: "YouTube returned no rows (low-volume privacy threshold or too new).", asOf: saved.end };
  const old = saved.end < shift(day(now), -RETENTION_STALE_DAYS);
  return { state: old ? "stale" : "ok", reason: old ? `Retention is from ${saved.end}. Run youtube sync.` : "Returned by the Analytics API.", asOf: saved.end };
}

/** Recent daily impressions and CTR for one video, newest first, as saved. */
export function reachHistory(db: Db, video: string, limit = 14) {
  return db.select().from(ytReports).where(and(eq(ytReports.video, video), eq(ytReports.kind, "reach")))
    .orderBy(desc(ytReports.start)).limit(limit).all().map((r) => ({
      date: r.start, impressions: r.rows[0]?.video_thumbnail_impressions == null ? null : Number(r.rows[0].video_thumbnail_impressions),
      ctr: r.rows[0]?.video_thumbnail_impressions_ctr == null ? null : Number(r.rows[0].video_thumbnail_impressions_ctr),
    }));
}

/** The combined report's own breakdown columns (such as traffic source), exactly as Google sent them. */
export function reachBreakdown(db: Db, video: string, limit = 8) {
  const saved = report(db, video, "reachCombined");
  if (!saved) return null;
  return { date: saved.start, rows: saved.rows.slice(0, limit).map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !["channel_id", "video_id"].includes(key)))) };
}
