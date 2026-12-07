import { createInterface } from "node:readline";
import { Writable } from "node:stream";

/** Reads one line without echoing it, so a key does not end up on screen or in shell history. */
export function askSecret(question: string): Promise<string> {
  process.stdout.write(question);
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const reader = createInterface({ input: process.stdin, output: silent, terminal: Boolean(process.stdin.isTTY) });
  return new Promise((resolve) => {
    // Closing emits "close" at once, so the answer is settled before closing.
    reader.once("line", (line) => {
      resolve(line.trim());
      reader.close();
    });
    reader.once("close", () => {
      resolve("");
      process.stdout.write("\n");
    });
  });
}
