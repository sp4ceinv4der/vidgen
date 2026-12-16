import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyCheck, verificationStatus } from "../src/agents/verification-status.ts";

const loopbackFailure = `not ok 1 - loopback
  ---
  error: 'listen EPERM: operation not permitted 127.0.0.1:12345'
  ...
`;
const chromiumFailure = `not ok 2 - rendering
  ---
  error: 'Chromium failed to launch'
  stack: |
    No usable sandbox!
  ...
`;
const assertionFailure = `not ok 3 - assertion
  ---
  error: 'Expected true'
  code: ERR_ASSERTION
  ...
`;

test("classifies known environment blocks without suppressing mixed failures", () => {
  const parent = "not ok 1 - suite\n  ---\n  failureType: 'subtestsFailed'\n  ...\n";
  assert.equal(classifyCheck("test", 1, loopbackFailure + chromiumFailure + parent).status, "blocked");
  assert.equal(classifyCheck("test", 1, parent).status, "failed");
  assert.equal(classifyCheck("test", 1, loopbackFailure + assertionFailure).status, "failed");
  assert.equal(classifyCheck("test", 1, "unknown error").status, "failed");
  assert.equal(classifyCheck("typecheck", 2, "TS2322").status, "failed");
  assert.equal(classifyCheck("typecheck", 78, "verification prerequisites unavailable\n").status, "blocked");
  assert.equal(classifyCheck("typecheck", null, "").status, "blocked");
});

test("passing verification requires both commands", () => {
  const typecheck = classifyCheck("typecheck", 0, "");
  const tests = classifyCheck("test", 0, "# tests 5\n# pass 5\n# fail 0\n");
  assert.equal(verificationStatus([typecheck, tests]), "passed");
  assert.equal(verificationStatus([typecheck]), "blocked");
  assert.equal(verificationStatus([typecheck, classifyCheck("test", 0, "# tests 0")]), "blocked");
  assert.equal(verificationStatus([classifyCheck("typecheck", 2, ""), classifyCheck("test", 1, loopbackFailure)]), "failed");
});
