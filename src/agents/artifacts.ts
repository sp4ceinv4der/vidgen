// Large outputs (diffs, test logs) are written to files; tasks and messages carry only the reference.
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { agentArtifacts } from "../db/schema.ts";
import type { ArtifactRef } from "./protocol.ts";

const EXTENSION = { diff: "diff", log: "log", test_report: "txt", file: "txt", summary: "md" } as const;
const MAX_BYTES = 5_000_000;

export function saveArtifact(db: Db, dataDir: string, taskId: string, kind: ArtifactRef["kind"], text: string, note = ""): ArtifactRef {
  const id = randomUUID();
  const body = Buffer.from(text.length > MAX_BYTES ? `${text.slice(0, MAX_BYTES)}\n[truncated]` : text, "utf8");
  const relative = `agent-artifacts/${taskId}/${id}.${EXTENSION[kind]}`;
  const absolute = path.join(dataDir, ...relative.split("/"));
  mkdirSync(path.dirname(absolute), { recursive: true });
  writeFileSync(absolute, body);
  db.insert(agentArtifacts).values({ id, taskId, kind, path: relative, bytes: body.length, sha256: createHash("sha256").update(body).digest("hex"), note: note.slice(0, 200), createdAt: Date.now() }).run();
  return { id, kind, bytes: body.length, note: note.slice(0, 200) };
}

/** Reads at most `maxChars` of an artifact, so a requester pays only for what it asks for. */
export function readArtifact(db: Db, dataDir: string, id: string, maxChars = 20_000): { text: string; truncated: boolean } | undefined {
  const row = db.select().from(agentArtifacts).where(eq(agentArtifacts.id, id)).get();
  if (!row) return undefined;
  const text = readFileSync(path.join(dataDir, ...row.path.split("/")), "utf8");
  return { text: text.slice(0, maxChars), truncated: text.length > maxChars };
}
