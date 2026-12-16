// The ONLY place an approval can be granted or denied. It is imported by the studio's HTTP routes
// (loopback, same-origin) and by tests. src/mcp must never import this file; tests/agents.test.ts enforces it.
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { agentApprovals } from "../db/schema.ts";
import { addMessage, TaskError } from "./store.ts";

export function decideApproval(db: Db, approvalId: string, decision: "granted" | "denied", note?: string) {
  const row = db.update(agentApprovals)
    .set({ status: decision, decidedBy: "ui", note: note?.slice(0, 300) ?? null, decidedAt: Date.now() })
    .where(and(eq(agentApprovals.id, approvalId), eq(agentApprovals.status, "pending"))).returning().get();
  if (!row) throw new TaskError("Unknown or already decided approval.");
  addMessage(db, row.taskId, "owner", `approval_${decision}`, `${row.action}${note ? `: ${note}` : ""}`);
  return row;
}
