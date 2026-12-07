import { randomUUID } from "node:crypto";
import { and, asc, count, eq, inArray, lte, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { jobEvents, jobs } from "../db/schema.ts";

export type Job = typeof jobs.$inferSelect;

export interface EnqueueOptions {
  idempotencyKey?: string;
  maxAttempts?: number;
}

export class JobQueue {
  private readonly db: Db;
  private readonly now: () => number;

  constructor(db: Db, now: () => number = Date.now) {
    this.db = db;
    this.now = now;
  }

  enqueue(type: string, payload: unknown, options: EnqueueOptions = {}): Job {
    return this.db.transaction(
      () => {
        if (options.idempotencyKey) {
          const existing = this.db.select().from(jobs).where(eq(jobs.idempotencyKey, options.idempotencyKey)).get();
          if (existing) return existing;
        }
        const now = this.now();
        const job = this.db
          .insert(jobs)
          .values({
            id: randomUUID(),
            type,
            payload,
            status: "queued",
            maxAttempts: options.maxAttempts ?? 3,
            runAfter: now,
            idempotencyKey: options.idempotencyKey,
            createdAt: now,
            updatedAt: now,
          })
          .returning()
          .get();
        this.event(job.id, "queued");
        return job;
      },
      { behavior: "immediate" },
    );
  }

  /** Requeues jobs whose worker stopped renewing its lease, then takes the oldest runnable job. */
  claim(workerId: string, leaseMs: number, types?: string[]): Job | undefined {
    return this.db.transaction(
      () => {
        this.recoverExpired();
        const now = this.now();
        const next = this.db
          .select()
          .from(jobs)
          .where(and(eq(jobs.status, "queued"), lte(jobs.runAfter, now), types && inArray(jobs.type, types)))
          .orderBy(asc(jobs.runAfter), asc(jobs.createdAt))
          .limit(1)
          .get();
        if (!next) return undefined;
        const claimed = this.db
          .update(jobs)
          .set({
            status: "running",
            attempts: next.attempts + 1,
            lockedBy: workerId,
            leaseExpiresAt: now + leaseMs,
            updatedAt: now,
          })
          .where(eq(jobs.id, next.id))
          .returning()
          .get();
        this.event(next.id, "started", `attempt ${claimed.attempts}`);
        return claimed;
      },
      { behavior: "immediate" },
    );
  }

  /** Returns false if this worker no longer owns the job or cancellation was requested. */
  heartbeat(jobId: string, workerId: string, leaseMs: number): boolean {
    const row = this.db
      .update(jobs)
      .set({ leaseExpiresAt: this.now() + leaseMs })
      .where(this.ownedBy(jobId, workerId))
      .returning()
      .get();
    return row !== undefined && !row.cancelRequested;
  }

  succeed(jobId: string, workerId: string): void {
    this.finish(jobId, workerId, { status: "succeeded", lastError: null }, "succeeded");
  }

  fail(jobId: string, workerId: string, error: string, retry: boolean): void {
    const job = this.get(jobId);
    if (!job) return;
    if (job.cancelRequested) {
      this.finish(jobId, workerId, { status: "cancelled", lastError: error }, "cancelled", error);
    } else if (retry && job.attempts < job.maxAttempts) {
      const delay = Math.min(5 * 60_000, 2_000 * 2 ** (job.attempts - 1));
      this.finish(
        jobId,
        workerId,
        { status: "queued", runAfter: this.now() + delay, lastError: error },
        "retry_scheduled",
        error,
      );
    } else {
      this.finish(jobId, workerId, { status: "failed", lastError: error }, "failed", error);
    }
  }

  /** Puts a job back to wait on external work. This does not use up an attempt. */
  defer(jobId: string, workerId: string, delayMs: number): void {
    const job = this.get(jobId);
    if (!job) return;
    // A cancel that arrived during this run still needs one more run to reach the provider.
    const runAfter = this.now() + (job.cancelRequested ? 0 : delayMs);
    this.finish(jobId, workerId, { status: "queued", runAfter, attempts: job.attempts - 1 }, "waiting");
  }

  /**
   * Flags a job for cancellation and runs it promptly, so its handler can cancel
   * work already started elsewhere.
   */
  cancel(jobId: string): boolean {
    const job = this.get(jobId);
    if (!job || (job.status !== "queued" && job.status !== "running")) return false;
    const now = this.now();
    this.db.update(jobs).set({ cancelRequested: true, runAfter: now, updatedAt: now }).where(eq(jobs.id, jobId)).run();
    this.event(jobId, "cancel_requested");
    return true;
  }

  /** Requeues a failed job. Handlers resume from recorded state, so completed steps are not repeated. */
  retry(jobId: string): boolean {
    return this.requeue(jobId, ["failed"]);
  }

  /** Requeues any finished job, for work whose output has to be produced again. */
  reopen(jobId: string): boolean {
    return this.requeue(jobId, ["failed", "cancelled", "succeeded"]);
  }

  private requeue(jobId: string, from: Job["status"][]): boolean {
    const now = this.now();
    const result = this.db
      .update(jobs)
      .set({ status: "queued", attempts: 0, runAfter: now, cancelRequested: false, lastError: null, updatedAt: now })
      .where(and(eq(jobs.id, jobId), inArray(jobs.status, from)))
      .run();
    if (result.changes > 0) this.event(jobId, "retry_requested");
    return result.changes > 0;
  }

  markCancelled(jobId: string, workerId: string): void {
    this.finish(jobId, workerId, { status: "cancelled" }, "cancelled");
  }

  get(jobId: string): Job | undefined {
    return this.db.select().from(jobs).where(eq(jobs.id, jobId)).get();
  }

  list(): Job[] {
    return this.db.select().from(jobs).orderBy(asc(jobs.createdAt)).all();
  }

  /** How many jobs of these types are queued or running, optionally for one project. */
  pending(types: string[], projectId?: string): number {
    const row = this.db
      .select({ jobs: count() })
      .from(jobs)
      .where(
        and(
          inArray(jobs.status, ["queued", "running"]),
          inArray(jobs.type, types),
          projectId === undefined ? undefined : sql`json_extract(${jobs.payload}, '$.projectId') = ${projectId}`,
        ),
      )
      .get();
    return row!.jobs;
  }

  events(jobId: string) {
    return this.db.select().from(jobEvents).where(eq(jobEvents.jobId, jobId)).orderBy(asc(jobEvents.id)).all();
  }

  private recoverExpired(): void {
    const now = this.now();
    const expired = this.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.status, "running"), lt(jobs.leaseExpiresAt, now)))
      .all();
    for (const job of expired) {
      const status = job.attempts < job.maxAttempts || job.cancelRequested ? "queued" : "failed";
      this.db
        .update(jobs)
        .set({ status, runAfter: now, lockedBy: null, leaseExpiresAt: null, updatedAt: now })
        .where(eq(jobs.id, job.id))
        .run();
      this.event(job.id, "lease_expired", status);
    }
  }

  private ownedBy(jobId: string, workerId: string) {
    return and(eq(jobs.id, jobId), eq(jobs.lockedBy, workerId), eq(jobs.status, "running"));
  }

  private finish(
    jobId: string,
    workerId: string,
    values: Partial<typeof jobs.$inferInsert>,
    eventType: string,
    message?: string,
  ): void {
    const result = this.db
      .update(jobs)
      .set({ ...values, lockedBy: null, leaseExpiresAt: null, updatedAt: this.now() })
      .where(this.ownedBy(jobId, workerId))
      .run();
    // A worker that lost its lease must not overwrite the new owner's state.
    if (result.changes > 0) this.event(jobId, eventType, message);
  }

  private event(jobId: string, type: string, message?: string): void {
    this.db.insert(jobEvents).values({ jobId, type, message, createdAt: this.now() }).run();
  }
}
