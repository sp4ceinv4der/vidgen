// Trusted owner CLI only. No caller-supplied paths, project ids or job payloads.
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { agentArtifacts, settings } from "../db/schema.ts";
import { importReceiptKey, MAX_HANDOFF_BYTES, stagedPlanKey, validateHandoff } from "../planning/handoff.ts";
import { importDraft } from "../scriptwriting/import.ts";
import { HANDOFF_NOTE, readArtifact } from "./artifacts.ts";
import { taskResult } from "./protocol.ts";
import { addMessage, getTask } from "./store.ts";

export function previewHandoff(db: Db, dataDir: string, artifact: string) {
  const row = db.select().from(agentArtifacts).where(eq(agentArtifacts.id, z.uuid().parse(artifact))).get();
  if (!row || row.kind !== "file" || row.note !== HANDOFF_NOTE || row.bytes > MAX_HANDOFF_BYTES) {
    throw new Error("Expected a production handoff artifact");
  }
  const task = getTask(db, row.taskId);
  if (task?.kind !== "video" || task.status !== "succeeded" || task.billing !== "subscription") {
    throw new Error("Expected a completed subscription video task");
  }
  const result = taskResult.parse(task.result);
  if (result.outcome !== "done" || !result.artifacts.some((a) => a.id === artifact && a.kind === row.kind && a.note === row.note)) {
    throw new Error("Handoff is not in the finished task result");
  }
  const body = readArtifact(db, dataDir, artifact, MAX_HANDOFF_BYTES);
  if (!body || body.truncated) throw new Error("Incomplete handoff");
  const { handoff } = validateHandoff(JSON.parse(body.text));
  if (JSON.stringify(handoff) !== body.text) throw new Error("Expected a normalized studio artifact");
  return { taskId: task.id, artifact, sha256: row.sha256, handoff };
}

export function importHandoff(db: Db, dataDir: string, artifact: string, approvedDigest: string) {
  return db.transaction(() => {
    const { handoff, sha256, taskId } = previewHandoff(db, dataDir, artifact);
    if (sha256 !== approvedDigest) throw new Error("Approve the exact SHA-256 shown by preview-handoff");
    const key = importReceiptKey(sha256);
    if (db.select().from(settings).where(eq(settings.key, key)).get()) throw new Error("Handoff already imported");
    const draft = importDraft(db, dataDir, {
      ...handoff,
      chapters: handoff.chapters.map(({ title, scenes }) => ({
        title, notes: "", paragraphs: scenes.map(({ text, facts }) => ({ text, facts })),
      })),
    }, "agent-handoff-v1");
    const receipt = { taskId, artifact, sha256, ...draft, importedAt: Date.now() };
    db.insert(settings).values([
      { key, value: receipt },
      { key: stagedPlanKey(draft.versionId), value: handoff },
    ]).run();
    addMessage(db, taskId, "owner", "handoff_imported", draft.projectId);
    return { ...receipt, status: "draft", next: "Review and approve script v1 in the studio to load the scenes." };
  }, { behavior: "immediate" });
}
