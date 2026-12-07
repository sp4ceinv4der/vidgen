import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { projects } from "../db/schema.ts";
import { createProjectFolders } from "../paths.ts";
import { toMicros } from "../pricing/pricing.ts";

const newProjectSchema = z.object({
  title: z.string().trim().min(1),
  topic: z.string().trim().min(1),
  videoBudgetUsd: z.number().nonnegative().optional(),
});

export type NewProject = z.input<typeof newProjectSchema>;

export function createProject(db: Db, dataDir: string, input: NewProject) {
  const { title, topic, videoBudgetUsd } = newProjectSchema.parse(input);
  const id = randomUUID();
  createProjectFolders(dataDir, id);
  return db
    .insert(projects)
    .values({
      id,
      title,
      topic,
      videoBudgetMicros: videoBudgetUsd === undefined ? null : toMicros(videoBudgetUsd),
      createdAt: Date.now(),
    })
    .returning()
    .get();
}

export function listProjects(db: Db) {
  return db.select().from(projects).orderBy(asc(projects.createdAt)).all();
}

export function getProject(db: Db, id: string) {
  const project = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!project) throw new Error(`Unknown project ${id}`);
  return project;
}
