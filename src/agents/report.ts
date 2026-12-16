import { handoffSchema } from "../planning/handoff.ts";
import { taskResult, type TaskKind } from "./protocol.ts";

/** What an agent itself reports. Changed files and artifacts are measured from git, never taken on trust. */
export const agentReportSchema = taskResult.omit({ filesChanged: true, artifacts: true, commit: true, verification: true });

/** A review without a verdict and findings is useless to the orchestrator, so for reviews they are required. */
const reviewReportSchema = agentReportSchema.extend({ review: taskResult.shape.review.unwrap() });

const videoReportSchema = agentReportSchema.extend({ handoff: handoffSchema.optional() });

export function reportSchemaFor(kind: TaskKind) {
  if (kind === "video") return videoReportSchema;
  if (kind === "review") return reviewReportSchema;
  return agentReportSchema;
}
