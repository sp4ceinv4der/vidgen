// Large outputs (diffs, test logs) are written to files; tasks and messages carry only the reference.
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { agentArtifacts } from "../db/schema.ts";
import type { ArtifactRef } from "./protocol.ts";

const EXTENSION = { diff: "diff", log: "log", test_report: "txt", file: "txt", summary: "md" } as const;
const MAX_BYTES = 5_000_000;

export const HANDOFF_NOTE = "production-handoff-v1";

function artifactDirectory(dataDir: string, taskId: string, create: boolean) {
  z.uuid().parse(taskId);
  let dir = dataDir;
  for (const segment of ["agent-artifacts", taskId]) {
    dir = path.join(dir, segment);
    if (create) mkdirSync(dir, { recursive: true });
    if (!lstatSync(dir).isDirectory()) throw new Error("Unsafe artifact directory");
  }
  return dir;
}

export function saveArtifact(db: Db, dataDir: string, taskId: string, kind: ArtifactRef["kind"], text: string, note = ""): ArtifactRef {
  const id = randomUUID();
  const body = Buffer.from(text.length > MAX_BYTES ? `${text.slice(0, MAX_BYTES)}\n[truncated]` : text, "utf8");
  const relative = `agent-artifacts/${taskId}/${id}.${EXTENSION[kind]}`;
  const absolute = path.join(artifactDirectory(dataDir, taskId, true), path.basename(relative));
  writeFileSync(absolute, body, { flag: "wx" });
  db.insert(agentArtifacts).values({ id, taskId, kind, path: relative, bytes: body.length, sha256: createHash("sha256").update(body).digest("hex"), note: note.slice(0, 200), createdAt: Date.now() }).run();
  return { id, kind, bytes: body.length, note: note.slice(0, 200) };
}

/** Reads at most `maxChars` of an artifact, so a requester pays only for what it asks for. */
export function readArtifact(db: Db, dataDir: string, id: string, maxChars = 20_000): { text: string; truncated: boolean } | undefined {
  const row = db.select().from(agentArtifacts).where(eq(agentArtifacts.id, id)).get();
  if (!row) return undefined;
  const name = `${z.uuid().parse(row.id)}.${EXTENSION[row.kind]}`;
  if (row.path !== `agent-artifacts/${row.taskId}/${name}`) throw new Error("Unsafe artifact path");
  const absolute = path.join(artifactDirectory(dataDir, row.taskId, false), name);
  const stat = lstatSync(absolute);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size !== row.bytes) throw new Error("Invalid artifact file");
  const bytes = readFileSync(absolute);
  if (createHash("sha256").update(bytes).digest("hex") !== row.sha256) throw new Error("Artifact digest mismatch");
  const text = bytes.toString("utf8");
  return { text: text.slice(0, maxChars), truncated: text.length > maxChars };
}
