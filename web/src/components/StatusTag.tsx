import type { ProjectState } from "../../../src/server/contract.ts";

const STATES: Record<ProjectState, { label: string; tone: "ok" | "wait" | "bad" | "idle" }> = {
  ready: { label: "Video ready", tone: "ok" },
  writing: { label: "Writing script", tone: "ok" },
  script_ready: { label: "Script draft", tone: "wait" },
  script_failed: { label: "Script failed", tone: "bad" },
  producing: { label: "In production", tone: "ok" },
  unfinished: { label: "Not finished", tone: "wait" },
  failed: { label: "Failed", tone: "bad" },
  cancelled: { label: "Cancelled", tone: "idle" },
  not_started: { label: "Not started", tone: "idle" },
};

export function StatusTag({ state }: { state: ProjectState }) {
  const { label, tone } = STATES[state];
  return <span className={`tag tag-${tone}`}>{label}</span>;
}
