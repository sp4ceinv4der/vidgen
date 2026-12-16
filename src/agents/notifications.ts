import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Db } from "../db/client.ts";
import { pendingCompletions, setCompletionDelivery } from "./store.ts";

const exec = promisify(execFile);

export async function deliverCompletions(db: Db, enabled: boolean): Promise<void> {
  for (const { taskId, event } of pendingCompletions(db)) {
    if (!enabled || process.platform !== "darwin") {
      setCompletionDelivery(db, taskId, "pending", "disabled");
      continue;
    }
    // Claim before contacting macOS. If interrupted, delivery is unknown and is never retried.
    if (!setCompletionDelivery(db, taskId, "pending", "attempted")) continue;
    let delivered = false;
    try {
      await exec("/usr/bin/osascript", [
        "-e", "on run argv",
        "-e", 'display notification (item 1 of argv) with title "Flibustier"',
        "-e", "end run",
        `Agent task ${event.status} (${taskId.slice(0, 8)})`,
      ], { env: {}, timeout: 3_000 });
      delivered = true;
    } catch {
      // Local notifications are best effort. Do not persist subprocess output.
    }
    setCompletionDelivery(db, taskId, "attempted", delivered ? "delivered" : "failed");
  }
}
