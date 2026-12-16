// What the API returns. Types only, so the web app can import them without any Node code.
import type { Fact } from "../scriptwriting/model.ts";

export type { Fact };

export const API = "/api/v1";

type Live = typeof import("../youtube/live.ts");
export interface LiveCounters {
  state: ReturnType<Live["liveState"]>;
  channel: ReturnType<Live["channelCounters"]>;
  videos: ReturnType<Live["allCounters"]>;
  note: string;
}
export type ChannelOverview = ReturnType<typeof import("../youtube/insights.ts").overview>;

export type ProjectState =
  | "not_started"
  | "writing"
  | "script_ready"
  | "script_failed"
  | "planning"
  | "scenes_ready"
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

export interface FactIssue {
  paragraph: number;
  sentence: string;
  verdict: "unsupported" | "overstated" | "contradicted" | "weak_source";
  explanation: string;
  suggestion: string;
}

export interface FactCheckInfo {
  running: boolean;
  /** Why the last check stopped. */
  error: string | null;
  /** Per chapter of the shown version; null while a chapter is unchecked as it now reads. */
  chapters: (FactIssue[] | null)[];
  /** Upper limit for checking what is unchecked; null when the model has no price. */
  costMicros: number | null;
}

export interface ScriptPage {
  project: { id: string; title: string; topic: string };
  check: FactCheckInfo | null;
  /** The latest "tell it a different way", if one was asked for. */
  retelling: { running: boolean; done: number; total: number | null; error: string | null } | null;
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

export interface CandidateInfo {
  index: number;
  kind: "video" | "image";
  title: string;
  library: string;
  previewUrl: string;
  pageUrl: string;
  durationSeconds: number | null;
  score: number | null;
  credit: string;
}

export interface SceneInfo {
  key: string;
  chapter: string;
  title: string;
  sentences: string[];
  source: "animation" | "stock" | "ai";
  template: string;
  /** The template's parameters, for editing. */
  visual: Record<string, unknown>;
  seconds: number | null;
  searched: boolean;
  note: string | null;
  /** The chosen picture or footage, if the scene shows one. */
  media: { kind: "video" | "image"; url: string; credit: string; pageUrl: string | null } | null;
  /** This scene in the latest video. */
  rendered: { url: string; animationId: string; review: "needs_review" | "approved" | "rejected" } | null;
  candidates: CandidateInfo[];
  /** An animation drawn over this scene's footage. */
  overlay: { template: string; text: string } | null;
  /** What to search the libraries for, unless the owner types something else. */
  query: string;
  clip: {
    prompt: string;
    /** Asked for in place of the picture the scene has now. */
    replacement: boolean;
    /** The example picture the owner gave; the video starts from it. */
    image: string | null;
    status: "suggested" | "sending" | "stalled" | "ready" | "approved" | "failed" | "needs_review";
    url: string | null;
    error: string | null;
    costMicros: number | null;
  } | null;
}

export interface DocumentaryCost {
  clipsMicros: number;
  narrationMicros: number;
  writingMicros: number;
  spentMicros: number;
  /** Narration still to be paid for when the video is produced. */
  toComeMicros: number;
}

export interface ScenesPage {
  cost: DocumentaryCost;
  project: { id: string; title: string; topic: string };
  /** Why scenes cannot be planned now; null when they can. */
  blocked: string | null;
  /** Upper limit for planning; null when the model has no price. */
  planCostMicros: number | null;
  voice: { id: string; speed: number; delivery?: "calm" | "documentary" | "dramatic" };
  libraries: { name: string; ready: boolean }[];
  videoProviders: string[];
  /** Tracks in the media library that can play under the narration. */
  music: { source: string; title: string }[];
  plan: {
    status: "working" | "done" | "failed" | "cancelled";
    stage: string;
    error: string | null;
    /** The script changed since these scenes were planned. */
    stale: boolean;
    scenes: SceneInfo[];
  } | null;
}

/** A finished generated clip that can be put into a scene. */
export interface OwnClip {
  generationId: string;
  prompt: string;
  seconds: number;
  url: string;
  documentary: string;
  /** Whether it already counts as an approved clip of its documentary. */
  accepted: boolean;
  rejected: boolean;
  /** The scene of this documentary that shows it now. */
  scene: number | null;
}

export interface ClipEstimate {
  clips: { key: string; title: string; prompt: string; seconds: number; model: string; micros: number; /** The same shot was already asked for. */ repeat: boolean }[];
  totalMicros: number;
}

export interface ProductionInfo {
  cost: DocumentaryCost;
  projectId: string;
  title: string;
  jobId: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  width: number;
  height: number;
  fps: number;
  total: number;
  narrated: number;
  rendered: number;
  segments: number;
  /** Every scene's own progress. */
  scenes: { id: string; title: string; template: string; narrated: boolean; rendered: boolean; assembled: boolean }[];
  /** Scenes being drawn right now. */
  active: { sceneId: string; frames: number; startedAt: number; grewAt: number; fraction: number; remainingSeconds: number | null }[];
  videoUrl: string | null;
  descriptionUrl: string | null;
  /** The quality report of the video. */
  quality: { level: "error" | "warning" | "note"; area: "technical" | "visual" | "editorial"; message: string }[];
  ideas: PublishingIdeas | null;
  /** The description with the written opening and hashtags; null until the kit is written. */
  kitDescription: string | null;
  thumbnails: ThumbnailInfo[];
  /** What a thumbnail can be made from. */
  pictures: { source: string; title: string }[];
  failures: string[];
  log: string[];
  updatedAt: number;
}

export interface FileInfo {
  name: string;
  url: string;
  bytes: number;
  modifiedAt: number;
}

export interface ProjectFiles {
  projectId: string;
  title: string;
  folder: string;
  groups: { name: string; files: FileInfo[] }[];
}

export interface KeyInfo {
  id: string;
  name: string;
  use: string;
  source: "environment" | "saved" | null;
}

export interface VideoLimitsInfo {
  maxUsdPerProject: number;
  maxApprovedClipsPerProject: number;
}

export interface ThumbnailInfo {
  slot: number;
  url: string;
  /** How it was drawn; null for one made before this was recorded. */
  settings: {
    source: string;
    words: string;
    layout: "words" | "number" | "pointer";
    number: string;
    focus: { x: number; y: number };
  } | null;
}

/** The video editor: the scenes of the video being made, and changes not yet in it. */
export interface EditorInfo {
  status: "none" | "ok";
  error: string | null;
  planError: string | null;
  /** The video file is being made, so scenes cannot be changed meanwhile. */
  building: boolean;
  output: { width: number; height: number; fps: number } | null;
  videoUrl: string | null;
  /** How long a scene's end overlaps the next scene's start in the video. */
  transitionSeconds: number;
  scenes: EditorSceneInfo[];
}

export interface EditorSceneInfo {
  key: string;
  chapter: string;
  title: string;
  sentences: string[];
  template: string;
  seconds: number | null;
  /** When the narration starts within the clip. */
  narrationOffset: number | null;
  narrationUrl: string | null;
  state: "waiting" | "narrated" | "rendering" | "ready" | "outdated" | "failed";
  /** The scene's clip in the video. */
  clipUrl: string | null;
  error: string | null;
  /** The owner's change to it, not yet in the video. */
  edit: { state: "changed" | "queued" | "rendering" | "ready" | "failed"; clipUrl: string | null; error: string | null } | null;
}

/** Title and thumbnail combinations for YouTube's Test & Compare, and generated backgrounds. */
export interface PackagingInfo {
  produced: boolean;
  packages: { title: string; words: string; number: string; subject: string; angle: string }[];
  /** Generated pictures waiting for a decision. */
  art: { name: string; slot: number; url: string }[];
  /** What one generated picture costs; null without a price. */
  pictureMicros: number | null;
  xaiReady: boolean;
}

export interface PublishingIdeas {
  titles: string[];
  hook: string;
  hashtags: string[];
  tags: string[];
  thumbnails: { words: string; picture: string; number: string }[];
  pinnedComment: string;
}

export type AiWorkspaceInfo = Awaited<ReturnType<typeof import("../mcp/workspace.ts").workspaceState>>;
