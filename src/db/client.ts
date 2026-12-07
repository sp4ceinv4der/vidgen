import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { ROOT_DIR } from "../paths.ts";
import * as schema from "./schema.ts";

export type Db = ReturnType<typeof openDatabase>;

export function openDatabase(dataDir: string) {
  const dir = path.join(dataDir, "database");
  mkdirSync(dir, { recursive: true });
  const sqlite = new Database(path.join(dir, "documentary.sqlite"));
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(ROOT_DIR, "drizzle") });
  return db;
}
