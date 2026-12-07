// What the API returns. Types only, so the web app can import them without any Node code.
import type { Fact } from "../scriptwriting/model.ts";

export type { Fact };

export const API = "/api/v1";

export type ProjectState =
  | "not_started"
  | "writing"
  | "script_ready"
  | "script_failed"
  | "producing"
  | "unfinished"
  | "failed"
  | "cancelled"
  | "ready";

export interface ProjectSummary {
  id: string;
  title: string;
  topic: string;
  state: ProjectState;
  sceneCount: number;
  /** True once a script has been requested; such a project has a script page. */
  hasScript: boolean;
  /** Words in the latest script version. */
  wordCount: number | null;
  /** Length of the latest finished video. */
  durationSeconds: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface JobUpdate {
  id: number;
  jobId: string;
  jobType: string;
  projectId: string | null;
  type: string;
  message: string | null;
  createdAt: number;
}

export interface ProviderInfo {
  id: string;
  name: string;
  billing: "per_token" | "subscription";
  models: { id: string; name: string }[];
  supportsTemperature: boolean;
  needsKey: boolean;
  /** Where the key comes from. The key itself is never sent. */
  keySource: "environment" | "saved" | null;
}

export interface ScriptSettingsInfo {
  provider: string;
  models: Record<string, string>;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  temperature?: number;
}

export interface BudgetInfo {
  monthlyLimitUsd: number;
  warnAtFraction: number;
  /** This calendar month, including amounts held for calls in progress. */
  spentMicros: number;
}

export interface CheckResult {
  ok: boolean;
  message: string;
}

export interface ScriptRunInfo {
  status: "writing" | "done" | "failed" | "cancelled";
  stage: string;
  chaptersDone: number;
  chaptersTotal: number;
  /** The latest failure; while writing, one that is being retried. */
  error: string | null;
  provider: string;
  model: string;
  searchErrors: string[];
  sourceCount: number;
  /** Facts dropped because their quote was not in the source. */
  discardedFacts: number;
}

export interface ScriptVersionInfo {
  version: number;
  title: string;
  summary: string;
  status: "draft" | "in_review" | "approved";
  provider: string;
  model: string;
  createdAt: number;
  wordCount: number;
  /** Estimated from the word count; the real length is measured once narration is recorded. */
  minutes: number;
  chapters: {
    title: string;
    paragraphs: { text: string; facts: string[] }[];
    facts: Fact[];
    notes: string;
    wordCount: number;
  }[];
}

export interface SourceInfo {
  ref: string;
  title: string;
  url: string;
  publisher: string;
  category: string;
  publishedAt: string | null;
  retrievedAt: number;
}

export interface ScriptPage {
  project: { id: string; title: string; topic: string };
  run: ScriptRunInfo | null;
  version: ScriptVersionInfo | null;
  versions: { version: number; wordCount: number; createdAt: number }[];
  sources: SourceInfo[];
  usage: { calls: number; inputTokens: number; outputTokens: number; costMicros: number; heldMicros: number };
}

export interface EstimateInfo {
  billing: "per_token" | "subscription";
  /** The most a run should cost; null when the model has no price. */
  costMicros: number | null;
}

export interface ResearchSettingsInfo {
  contact: string;
  tavilyKeySource: "environment" | "saved" | null;
  providers: { name: string; ready: boolean }[];
}
