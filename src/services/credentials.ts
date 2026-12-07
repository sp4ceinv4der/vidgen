// API keys: the environment wins; otherwise a file in the data directory, outside the
// database and outside git. Keys are written and read here and never sent to the browser.
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

const fileSchema = z.record(z.string(), z.string());

export class Credentials {
  private readonly file: string;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, "secrets.json");
  }

  private saved(): Record<string, string> {
    return existsSync(this.file) ? fileSchema.parse(JSON.parse(readFileSync(this.file, "utf8"))) : {};
  }

  private write(values: Record<string, string>): void {
    const partial = `${this.file}.part`;
    writeFileSync(partial, JSON.stringify(values), { mode: 0o600 });
    chmodSync(partial, 0o600);
    renameSync(partial, this.file);
  }

  get(id: string, variable: string): string | undefined {
    return process.env[variable] || this.saved()[id];
  }

  source(id: string, variable: string): "environment" | "saved" | null {
    return process.env[variable] ? "environment" : this.saved()[id] ? "saved" : null;
  }

  set(id: string, key: string): void {
    this.write({ ...this.saved(), [id]: key });
  }

  remove(id: string): void {
    const { [id]: _removed, ...rest } = this.saved();
    this.write(rest);
  }
}
