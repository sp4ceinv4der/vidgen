import { randomUUID } from "node:crypto";
import { setImmediate as yieldToEvents, setTimeout as sleep } from "node:timers/promises";
import type { Job, JobQueue } from "./queue.ts";

export interface JobContext {
  job: Job;
  /** Aborted when cancellation is requested while the handler is running. */
  signal: AbortSignal;
  cancelRequested: boolean;
}

export type JobResult = { status: "done" } | { status: "wait"; delayMs: number } | { status: "cancelled" };

export type JobHandler = (context: JobContext) => Promise<JobResult>;

export class NonRetryableError extends Error {}

export interface WorkerOptions {
  leaseMs?: number;
}

export class Worker {
  private readonly id = randomUUID();
  private readonly queue: JobQueue;
  private readonly handlers: Record<string, JobHandler>;
  private readonly leaseMs: number;

  constructor(queue: JobQueue, handlers: Record<string, JobHandler>, options: WorkerOptions = {}) {
    this.queue = queue;
    this.handlers = handlers;
    this.leaseMs = options.leaseMs ?? 60_000;
  }

  /** Runs at most one job of a type this worker handles. Returns false when nothing is runnable. */
  async runOnce(): Promise<boolean> {
    const types = Object.keys(this.handlers);
    const job = this.queue.claim(this.id, this.leaseMs, types);
    if (!job) return false;

    const handler = this.handlers[job.type]!;

    const abort = new AbortController();
    const heartbeat = setInterval(
      () => {
        if (!this.queue.heartbeat(job.id, this.id, this.leaseMs)) abort.abort();
      },
      Math.min(this.leaseMs / 3, 1_000),
    );

    try {
      const result = await handler({ job, signal: abort.signal, cancelRequested: job.cancelRequested });
      if (result.status === "done") this.queue.succeed(job.id, this.id);
      else if (result.status === "wait") this.queue.defer(job.id, this.id, result.delayMs);
      else this.queue.markCancelled(job.id, this.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Interrupted by a new cancel request: run again so the handler can cancel cleanly.
      if (abort.signal.aborted && !job.cancelRequested) this.queue.defer(job.id, this.id, 0);
      else this.queue.fail(job.id, this.id, message, !(error instanceof NonRetryableError));
    } finally {
      clearInterval(heartbeat);
    }
    return true;
  }

  /**
   * Processes jobs until stopped. With untilIdle, returns once no job is queued or running,
   * waiting out delayed retries and polls.
   */
  async run(options: { untilIdle?: boolean; signal?: AbortSignal } = {}): Promise<void> {
    while (!options.signal?.aborted) {
      if (await this.runOnce()) {
        // A handler that returns at once must not starve other workers' processes and timers.
        await yieldToEvents();
        continue;
      }
      if (options.untilIdle && this.queue.pending(Object.keys(this.handlers)) === 0) return;
      await sleep(500);
    }
  }
}
