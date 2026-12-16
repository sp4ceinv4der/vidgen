import { taskResult, type TaskKind } from "./protocol.ts";

/** What an agent itself reports. Changed files and artifacts are measured from git, never taken on trust. */
export const agentReportSchema = taskResult.omit({ filesChanged: true, artifacts: true, commit: true, verification: true });

/** A review without a verdict and findings is useless to the orchestrator, so for reviews they are required. */
const reviewReportSchema = agentReportSchema.extend({ review: taskResult.shape.review.unwrap() });

export const reportSchemaFor = (kind: TaskKind) => (kind === "review" ? reviewReportSchema : agentReportSchema);
