import type { VerificationResult } from "./protocol.ts";

type Check = VerificationResult["checks"][number];

const ENVIRONMENT_ERRORS = [
  /error: [^\n]*listen EPERM[^\n]*(127\.0\.0\.1|::1)/,
  /No usable sandbox!|Failed to move to new namespace:[^\n]*Operation not permitted/,
  /MachPortRendezvousServer[^\n]*Permission denied/,
  /browserType\.launch: Executable doesn't exist at/,
  /Kokoro could not load \(fetch failed\).*first run needs internet access/,
  /ENOENT: no such file or directory[^\n]*[/\\]node_modules[/\\]/,
];

export function classifyCheck(command: Check["command"], exitCode: number | null, output: string): Check {
  const result = { command, exitCode };
  if (exitCode === null || exitCode === 125 || exitCode === 126 || exitCode === 127) {
    return { ...result, status: "blocked", note: "Verification process could not run or complete." };
  }
  if (exitCode === 78 && output.trim() === "verification prerequisites unavailable") {
    return { ...result, status: "blocked", note: "Snapshot or matching image dependencies unavailable." };
  }
  if (exitCode === 0 && command === "test" && !/^# pass [1-9]\d*$/m.test(output)) {
    return { ...result, status: "blocked", note: "No passing TAP tests were reported." };
  }
  if (exitCode === 0) return { ...result, status: "passed", note: "Command exited successfully." };

  // Require every TAP failure to have a recognized infrastructure diagnostic.
  // An ordinary assertion failure alongside an environmental error still fails.
  const failures = output.split(/^\s*not ok \d+ - /m).slice(1);
  const diagnostics = failures.map((failure) => failure.split(/^\s*\.\.\.\s*$/m, 1)[0] ?? "");
  const leafFailures = diagnostics.filter((diagnostic) => !/^\s*failureType: ['"]?subtestsFailed['"]?\s*$/m.test(diagnostic));
  if (command === "test" && leafFailures.length && leafFailures.every((diagnostic) =>
    ENVIRONMENT_ERRORS.some((pattern) => pattern.test(diagnostic))
  )) {
    return { ...result, status: "blocked", note: "Known loopback, browser or local dependency restriction." };
  }
  return { ...result, status: "failed", note: "Command exited unsuccessfully." };
}

export function verificationStatus(checks: Check[]): Check["status"] {
  if (checks.some((check) => check.status === "failed")) return "failed";
  return checks.length === 2 && (["typecheck", "test"] as const).every((command) =>
    checks.some((check) => check.command === command && check.status === "passed")) ? "passed" : "blocked";
}
