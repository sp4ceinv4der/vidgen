// Every text the interface shows through t() has a Ukrainian translation with the same values.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ROOT_DIR } from "../src/paths.ts";
import { UK } from "../web/src/lib/uk.ts";

const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

test("translates everything the interface shows", () => {
  const source = path.join(ROOT_DIR, "web", "src");
  const keys = readdirSync(source, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name))
    .flatMap((name) =>
      [...readFileSync(path.join(source, name), "utf8").matchAll(/\bt\(("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1]!) as string),
    );
  assert.ok(keys.length > 150, `only ${keys.length} texts found`);
  assert.deepEqual(keys.filter((key) => !(key in UK)), []);
  for (const [english, ukrainian] of Object.entries(UK)) {
    assert.deepEqual(placeholders(ukrainian), placeholders(english), english);
  }
});
