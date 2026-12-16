// Stand-in for the `claude` binary, tests only. FAKE_MODE selects the behaviour; every call is logged to FAKE_LOG.
import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
let stdin = "";
process.stdin.setEncoding("utf8").on("data", (d) => (stdin += d)).on("end", () => {
  if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args, stdin, cwd: process.cwd(), leaked: Object.keys(process.env).filter((k) => /API_KEY|AUTH_TOKEN|OPENAI|CONTROL_PLANE/.test(k)) }) + "\n");
  if (args[0] === "--version") return console.log("9.9.9 (Fake)");
  if (args[0] === "auth") return console.log(JSON.stringify({ loggedIn: process.env.FAKE_MODE !== "loggedout", authMethod: process.env.FAKE_MODE === "console" ? "console" : "claude.ai" }));
  const mode = process.env.FAKE_MODE ?? "ok";
  const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 };
  const base = { type: "result", subtype: "success", is_error: false, session_id: "sess-1", num_turns: 3, total_cost_usd: 0.0123, usage, modelUsage: { "claude-test": { costUSD: 0.0123, costBasis: "list" } }, permission_denials: [{ tool_name: "Bash" }, { tool_name: "Bash" }] };
  if (mode === "hang") return setInterval(() => {}, 1000);
  if (mode === "autherror") return console.log(JSON.stringify({ ...base, is_error: true, subtype: "error_during_execution", result: "Please log in again (401)" }));
  if (mode === "limit") return console.log(JSON.stringify({ ...base, is_error: true, subtype: "error_during_execution", result: "Usage limit reached" }));
  if (mode === "maxturns") return console.log(JSON.stringify({ ...base, subtype: "error_max_turns", result: "" }));
  if (mode === "nostructure") return console.log(JSON.stringify({ ...base, result: "I did it, trust me." }));
  if (mode === "garbage") { console.log("not json"); process.exit(1); }
  console.log(JSON.stringify({ ...base, result: "ok", structured_output: { outcome: "done", summary: "Fixed it.", tests: { ran: true, passed: 3, failed: 0 }, followUps: [] } }));
});
