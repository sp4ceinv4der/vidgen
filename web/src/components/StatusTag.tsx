import { t } from "../lib/i18n.ts";
import type { ProjectState } from "../../../src/server/contract.ts";

const STATES: Record<ProjectState, { label: string; tone: "ok" | "wait" | "bad" | "idle" }> = {
  ready: { label: t("Video ready"), tone: "ok" },
  writing: { label: t("Writing script"), tone: "ok" },
  script_ready: { label: t("Script draft"), tone: "wait" },
  script_failed: { label: t("Script failed"), tone: "bad" },
  planning: { label: t("Planning scenes"), tone: "ok" },
  scenes_ready: { label: t("Scenes ready"), tone: "wait" },
  producing: { label: t("In production"), tone: "ok" },
  unfinished: { label: t("Not finished"), tone: "wait" },
  failed: { label: t("Failed"), tone: "bad" },
  cancelled: { label: t("Cancelled"), tone: "idle" },
  not_started: { label: t("Not started"), tone: "idle" },
};

export function StatusTag({ state }: { state: ProjectState }) {
  const { label, tone } = STATES[state];
  return <span className={`tag tag-${tone}`}>{label}</span>;
}
