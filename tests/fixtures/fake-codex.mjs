// Stand-in for the `codex` binary, tests only. FAKE_MODE selects the behaviour; every call is logged to FAKE_LOG.
import { appendFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
let stdin = "";
process.stdin.setEncoding("utf8").on("data", (d) => (stdin += d)).on("end", () => {
  const mode = process.env.FAKE_MODE ?? "ok";
  if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args, stdin, cwd: process.cwd(), leaked: Object.keys(process.env).filter((k) => /API_KEY|AUTH_TOKEN|OPENAI|CODEX_API|CONTROL_PLANE/.test(k)) }) + "\n");
  if (args[0] === "--version") return console.log("codex-cli 9.9.9");
  if (args.join(" ") === "debug models --bundled") {
    return console.log(JSON.stringify({ models: [{ slug: "gpt-x", supported_reasoning_levels: [{ effort: "low" }] }] }));
  }
  if (args[0] === "login") {
    if (mode === "apikey") return console.log("Logged in using an API key - sk-***");
    if (mode === "loggedout") { console.error("Not logged in"); process.exit(1); }
    return console.error("Logged in using ChatGPT");
  }
  const emit = (e) => console.log(JSON.stringify(e));
  const usage = { input_tokens: 1000, cached_input_tokens: 800, cache_write_input_tokens: 5, output_tokens: 50, reasoning_output_tokens: 20 };
  const report = { outcome: "done", summary: "Fixed it.", tests: { ran: true, passed: 3, failed: 0 }, followUps: [] };
  if (mode === "hang") { emit({ type: "thread.started", thread_id: "th-hang" }); return setInterval(() => {}, 1000); }
  emit({ type: "thread.started", thread_id: args.includes("resume") ? args[args.indexOf("resume") + 1] : "th-1" });
  emit({ type: "turn.started" });
  if (mode === "limit") { emit({ type: "error", message: "You've hit your usage limit. Try again at 9:00 PM." }); emit({ type: "turn.failed", error: { message: "Your workspace is out of credits" } }); process.exit(1); }
  if (mode === "autherror") { emit({ type: "turn.failed", error: { message: "401 Unauthorized: please log in again" } }); process.exit(1); }
  if (mode === "crash") { console.error("segfault"); process.exit(2); }
  if (mode === "edit" && args.some((a) => a === 'sandbox_mode="workspace-write"')) writeFileSync("feature.txt", "hi\n");
  if (mode === "noreport") emit({ type: "item.completed", item: { type: "agent_message", text: "I did it, trust me." } });
  else if (mode === "fenced") emit({ type: "item.completed", item: { type: "agent_message", text: "```json\n" + JSON.stringify(report) + "\n```" } });
  else if (mode === "declined") { emit({ type: "item.completed", item: { type: "command_execution", status: "declined" } }); emit({ type: "item.completed", item: { type: "agent_message", text: JSON.stringify(report) } }); }
  else emit({ type: "item.completed", item: { type: "agent_message", text: JSON.stringify(report) } });
  emit({ type: "turn.completed", usage });
  process.stdout.write("not json at all\n");
});
