import { and, eq, gte, lt, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { aiCalls, generations, projects, settings } from "../db/schema.ts";
import { formatUsd, toMicros } from "./pricing.ts";

const budgetSchema = z.object({
  monthlyLimitUsd: z.number().nonnegative(),
  warnAtFraction: z.number().min(0).max(1),
});

export type BudgetSettings = z.infer<typeof budgetSchema>;

const DEFAULT_BUDGET: BudgetSettings = { monthlyLimitUsd: 100, warnAtFraction: 0.8 };

export class BudgetExceededError extends Error {}

const videoSchema = z.object({
  /** AI video spend per documentary, unless the project sets its own. */
  maxUsdPerProject: z.number().nonnegative(),
  maxApprovedClipsPerProject: z.number().int().nonnegative(),
});

export type VideoSettings = z.infer<typeof videoSchema>;

const DEFAULT_VIDEO: VideoSettings = { maxUsdPerProject: 5, maxApprovedClipsPerProject: 6 };

export function getVideoSettings(db: Db): VideoSettings {
  const row = db.select().from(settings).where(eq(settings.key, "video")).get();
  return row ? videoSchema.parse(row.value) : DEFAULT_VIDEO;
}

export function setVideoSettings(db: Db, changes: Partial<VideoSettings>): VideoSettings {
  const value = videoSchema.parse({ ...getVideoSettings(db), ...changes });
  db.insert(settings).values({ key: "video", value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  return value;
}

export function getBudgetSettings(db: Db): BudgetSettings {
  const row = db.select().from(settings).where(eq(settings.key, "budget")).get();
  return row ? budgetSchema.parse(row.value) : DEFAULT_BUDGET;
}

export function setBudgetSettings(db: Db, changes: Partial<BudgetSettings>): BudgetSettings {
  const value = budgetSchema.parse({ ...getBudgetSettings(db), ...changes });
  db.insert(settings).values({ key: "budget", value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  return value;
}

const held = sql<number>`coalesce(sum(coalesce(${generations.actualMicros}, ${generations.reservedMicros})), 0)`;

/** Spend for the UTC calendar month containing `now`, including amounts reserved for work in flight. */
export function monthlySpend(db: Db, now: number, simulated: boolean): number {
  const date = new Date(now);
  const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const end = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  const video = db
    .select({ total: held })
    .from(generations)
    .where(
      and(eq(generations.simulated, simulated), gte(generations.reservedAt, start), lt(generations.reservedAt, end)),
    )
    .get()!.total;
  // Language model calls are always real money; there is no simulated kind.
  if (simulated) return video;
  const writing = db
    .select({ total: sql<number>`coalesce(sum(coalesce(${aiCalls.actualMicros}, ${aiCalls.reservedMicros})), 0)` })
    .from(aiCalls)
    .where(and(gte(aiCalls.createdAt, start), lt(aiCalls.createdAt, end)))
    .get()!.total;
  return video + writing;
}

/** Records a language model call and holds its largest possible cost, or refuses it. */
export function reserveAiCall(
  db: Db,
  call: Omit<typeof aiCalls.$inferInsert, "status" | "reservedMicros" | "createdAt">,
  now = Date.now(),
): { warning?: string } {
  return db.transaction(
    () => {
      const { monthlyLimitUsd, warnAtFraction } = getBudgetSettings(db);
      const limit = toMicros(monthlyLimitUsd);
      const month = monthlySpend(db, now, false) + call.estimatedMicros;
      // A call that costs nothing is never refused for money.
      if (call.estimatedMicros > 0 && month > limit) {
        throw new BudgetExceededError(`Monthly limit ${formatUsd(limit)} would be exceeded (${formatUsd(month)})`);
      }
      db.insert(aiCalls)
        .values({ ...call, status: "reserved", reservedMicros: call.estimatedMicros, createdAt: now })
        .run();
      return call.estimatedMicros > 0 && month >= limit * warnAtFraction
        ? { warning: `Monthly spend is ${formatUsd(month)} of ${formatUsd(limit)}` }
        : {};
    },
    { behavior: "immediate" },
  );
}

export function projectSpend(db: Db, projectId: string): number {
  return db.select({ total: held }).from(generations).where(eq(generations.projectId, projectId)).get()!.total;
}

/**
 * Holds the estimated cost before anything is sent to a provider.
 * Check and reservation share one write transaction, so concurrent workers cannot both pass.
 */
export function reserveBudget(db: Db, generationId: string, now = Date.now()): { warning?: string } {
  return db.transaction(
    () => {
      const generation = db.select().from(generations).where(eq(generations.id, generationId)).get();
      if (!generation) throw new Error(`Unknown generation ${generationId}`);
      const project = db.select().from(projects).where(eq(projects.id, generation.projectId)).get()!;
      const { monthlyLimitUsd, warnAtFraction } = getBudgetSettings(db);
      const amount = generation.estimatedMicros;

      const limit = toMicros(monthlyLimitUsd);
      const month = monthlySpend(db, now, generation.simulated) + amount;
      if (month > limit) {
        throw new BudgetExceededError(`Monthly limit ${formatUsd(limit)} would be exceeded (${formatUsd(month)})`);
      }

      // Without its own cap, a project gets the standard one for real money.
      const cap =
        project.videoBudgetMicros ?? (generation.simulated ? null : toMicros(getVideoSettings(db).maxUsdPerProject));
      if (cap !== null) {
        const total = projectSpend(db, project.id) + amount;
        if (total > cap) {
          throw new BudgetExceededError(
            `Project video budget ${formatUsd(cap)} would be exceeded (${formatUsd(total)})`,
          );
        }
      }

      db.update(generations)
        .set({ status: "submitting", reservedMicros: amount, reservedAt: now })
        .where(eq(generations.id, generationId))
        .run();

      if (month >= limit * warnAtFraction) {
        return { warning: `Monthly spend is ${formatUsd(month)} of ${formatUsd(limit)}` };
      }
      return {};
    },
    { behavior: "immediate" },
  );
}
