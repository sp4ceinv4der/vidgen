import assert from "node:assert/strict";
import { test } from "node:test";
import { projectTitle } from "../src/server/script-routes.ts";

test("a project is named by its working title, else by whole words of the topic", () => {
  assert.equal(projectTitle({ topic: "x".repeat(200), instructions: 'Working title: "Sea at One Metre".\nMore.' }), "Sea at One Metre");
  assert.equal(projectTitle({ topic: "Sea level rise: which countries lose land", instructions: "" }), "Sea level rise");
  const long = projectTitle({ topic: "word ".repeat(40).trim(), instructions: "" });
  assert.ok(long.length <= 81 && long.endsWith("…") && !/wor…$/.test(long));
});
