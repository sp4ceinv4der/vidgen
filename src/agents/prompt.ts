// Builds the one message an agent receives. Short on purpose: the task, the checkable criteria, where to
// look, and the shape of the answer. Bulky material (a diff) is included only up to the context budget.
import type { TaskKind, TaskSpec } from "./protocol.ts";

/** Rough token estimate (about four characters each); always labelled as an estimate where reported. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

const ROLE: Record<TaskKind, string> = {
  implement: "Implement the task in this repository. Edit files directly. Do not commit, push, merge or change branches. Run the project's typecheck and the relevant tests if you can, and report what you ran.",
  review: "Review the change independently. You did not write it. Judge it only against the acceptance criteria, correctness, and the rules in CLAUDE.md. Do not edit files. Report findings, each with a severity.",
  research: "Investigate and answer from the repository. Do not edit files. Cite file paths.",
  summarize: "Summarize for another agent that has no context. Do not edit files. Be brief and factual.",
  video: "Work read-only. For a production handoff, include the handoff object described in docs/AGENTS.md in your structured report. Each scene supplies one script paragraph. Cite only supplied or repository evidence. Never invent sources. Do not run production, publish, upload or spend money.",
};

export function buildPrompt(kind: TaskKind, spec: TaskSpec, attachment?: { label: string; text: string }, codexVerification = false): string {
  const parts = [ROLE[kind], `Goal: ${spec.goal}`];
  if (spec.acceptance.length) parts.push(`Acceptance criteria:\n${spec.acceptance.map((a, i) => `${i + 1}. ${a}`).join("\n")}`);
  if (spec.files.length) parts.push(`Start from: ${spec.files.join(", ")}`);
  if (spec.notes) parts.push(`Notes: ${spec.notes}`);
  parts.push(
    "Rules: stay inside this repository; never read or print secrets, .env files or credentials; do not use the network. " +
      (codexVerification && kind === "implement"
        ? "Continue editing and run feasible focused checks when baseline checks hit environmental restrictions. Preserve your changes for review. Report passing checks, genuine failures and environmental blocks separately. Leave exact-commit verification to the owner."
        : 'If something blocks you, stop and report outcome "blocked" with the reason instead of working around it.'),
  );
  parts.push(kind === "video"
    ? "Finish with the structured report only. Include handoff for a completed production proposal, along with outcome and a short summary."
    : "Finish with the structured report only: outcome, a summary under 1,000 characters, tests run (if any), and follow-ups.");
  const head = parts.join("\n\n");
  if (!attachment) return head;
  const budgetChars = Math.max(0, spec.limits.contextTokens * 4 - head.length);
  const text = attachment.text.length > budgetChars ? `${attachment.text.slice(0, budgetChars)}\n[truncated: ${attachment.text.length - budgetChars} more characters; read the files directly]` : attachment.text;
  return `${head}\n\n${attachment.label}:\n${text}`;
}
