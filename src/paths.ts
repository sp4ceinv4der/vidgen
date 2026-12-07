import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT_DIR = fileURLToPath(new URL("..", import.meta.url));

const PROJECT_FOLDERS = ["research", "scripts", "manifests", "audio", "assets", "renders", "reports"];
const SAFE_SEGMENT = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

export function resolveDataDir(override = process.env.DOCUMENTARY_DATA_DIR): string {
  return path.resolve(ROOT_DIR, override || "documentary-data");
}

/** Files shared between projects, such as rendered animations. */
export function libraryRelativePath(...segments: string[]): string {
  return safeRelativePath(["library", ...segments]);
}

/**
 * Paths stored in the database are relative to the data directory and always use "/",
 * so the data directory can be copied between Windows and macOS.
 */
export function projectRelativePath(projectId: string, ...segments: string[]): string {
  return safeRelativePath(["projects", projectId, ...segments]);
}

function safeRelativePath(parts: string[]): string {
  for (const part of parts) {
    if (!SAFE_SEGMENT.test(part)) throw new Error(`Unsafe path segment: ${JSON.stringify(part)}`);
  }
  return parts.join("/");
}

export function toAbsolute(dataDir: string, relativePath: string): string {
  return path.join(dataDir, ...relativePath.split("/"));
}

export function createProjectFolders(dataDir: string, projectId: string): void {
  for (const folder of PROJECT_FOLDERS) {
    mkdirSync(toAbsolute(dataDir, projectRelativePath(projectId, folder)), { recursive: true });
  }
}
