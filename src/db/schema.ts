import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// Money is stored as integer micro-USD. Timestamps are epoch milliseconds.

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  topic: text("topic").notNull(),
  videoBudgetMicros: integer("video_budget_micros"),
  /** Set for projects created from a script file, so re-running it finds the same project. */
  slug: text("slug"),
  createdAt: integer("created_at").notNull(),
}, (t) => [uniqueIndex("projects_slug_idx").on(t.slug)]);

export const scenes = sqliteTable(
  "scenes",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    visualType: text("visual_type").notNull(),
    narration: text("narration").notNull(),
    spec: text("spec", { mode: "json" }).$type<unknown>().notNull(),
  },
  (t) => [uniqueIndex("scenes_project_key_idx").on(t.projectId, t.key)],
);

export const jobs = sqliteTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    payload: text("payload", { mode: "json" }).$type<unknown>().notNull(),
    status: text("status", { enum: ["queued", "running", "succeeded", "failed", "cancelled"] }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull(),
    runAfter: integer("run_after").notNull(),
    lockedBy: text("locked_by"),
    leaseExpiresAt: integer("lease_expires_at"),
    cancelRequested: integer("cancel_requested", { mode: "boolean" }).notNull().default(false),
    idempotencyKey: text("idempotency_key").unique(),
    lastError: text("last_error"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("jobs_claim_idx").on(t.status, t.runAfter)],
);

export const jobEvents = sqliteTable(
  "job_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    jobId: text("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    message: text("message"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("job_events_job_idx").on(t.jobId)],
);

export const generations = sqliteTable(
  "generations",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    simulated: integer("simulated", { mode: "boolean" }).notNull(),
    request: text("request", { mode: "json" }).$type<unknown>().notNull(),
    status: text("status", {
      enum: ["planned", "submitting", "submitted", "succeeded", "failed", "cancelled", "needs_review"],
    }).notNull(),
    providerJobId: text("provider_job_id"),
    estimatedMicros: integer("estimated_micros").notNull(),
    // Amount currently held against the budget; replaced by actualMicros once the provider reports it.
    reservedMicros: integer("reserved_micros").notNull().default(0),
    actualMicros: integer("actual_micros"),
    reservedAt: integer("reserved_at"),
    submittedAt: integer("submitted_at"),
    completedAt: integer("completed_at"),
    error: text("error"),
    /** The owner's verdict on the finished clip; only approved clips can be used in a video. */
    reviewStatus: text("review_status", { enum: ["needs_review", "approved", "rejected"] }),
    reviewNote: text("review_note"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("generations_project_idx").on(t.projectId),
    index("generations_spend_idx").on(t.simulated, t.reservedAt),
  ],
);

/** A template with specific data, timing and output format. Its rendered file is a row in assets. */
export const animationInstances = sqliteTable(
  "animation_instances",
  {
    id: text("id").primaryKey(),
    contentHash: text("content_hash").notNull().unique(),
    templateId: text("template_id").notNull(),
    templateVersion: integer("template_version").notNull(),
    templateFingerprint: text("template_fingerprint").notNull(),
    spec: text("spec", { mode: "json" }).$type<unknown>().notNull(),
    description: text("description").notNull(),
    tags: text("tags", { mode: "json" }).$type<string[]>().notNull(),
    renderStatus: text("render_status", { enum: ["rendering", "succeeded", "failed"] }).notNull(),
    reviewStatus: text("review_status", { enum: ["needs_review", "approved", "rejected"] }).notNull(),
    reviewNote: text("review_note"),
    error: text("error"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("animation_instances_template_idx").on(t.templateId)],
);

export const animationUsages = sqliteTable(
  "animation_usages",
  {
    instanceId: text("instance_id")
      .notNull()
      .references(() => animationInstances.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    sceneKey: text("scene_key").notNull(),
    firstUsedAt: integer("first_used_at").notNull(),
    lastUsedAt: integer("last_used_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.instanceId, t.projectId, t.sceneKey] })],
);

export const assets = sqliteTable(
  "assets",
  {
    id: text("id").primaryKey(),
    /** Null for animation library files, which are shared between projects. */
    projectId: text("project_id").references(() => projects.id, { onDelete: "restrict" }),
    instanceId: text("instance_id")
      .references(() => animationInstances.id, { onDelete: "restrict" })
      .unique(),
    fileHash: text("file_hash"),
    generationId: text("generation_id")
      .references(() => generations.id)
      .unique(),
    kind: text("kind", { enum: ["video", "image", "audio"] }).notNull(),
    relativePath: text("relative_path").notNull().unique(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sceneKey: text("scene_key"),
    /** Hash of everything that produced the file; an unchanged hash means no regeneration. */
    cacheKey: text("cache_key"),
    metadata: text("metadata", { mode: "json" }).$type<unknown>(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("assets_project_idx").on(t.projectId)],
);

export const renders = sqliteTable(
  "renders",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    cacheKey: text("cache_key").notNull(),
    relativePath: text("relative_path").notNull().unique(),
    durationSeconds: real("duration_seconds").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    fps: integer("fps").notNull(),
    config: text("config", { mode: "json" }).$type<unknown>().notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("renders_project_idx").on(t.projectId)],
);

/** Every language model call, with what it used and cost. */
export const aiCalls = sqliteTable(
  "ai_calls",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").references(() => projects.id, { onDelete: "restrict" }),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    purpose: text("purpose").notNull(),
    billing: text("billing", { enum: ["per_token", "subscription"] }).notNull(),
    status: text("status", { enum: ["reserved", "succeeded", "failed", "needs_review"] }).notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    estimatedMicros: integer("estimated_micros").notNull(),
    reservedMicros: integer("reserved_micros").notNull(),
    /** Calculated from reported usage and config/pricing.json. */
    actualMicros: integer("actual_micros"),
    error: text("error"),
    createdAt: integer("created_at").notNull(),
    completedAt: integer("completed_at"),
  },
  (t) => [index("ai_calls_created_idx").on(t.createdAt), index("ai_calls_project_idx").on(t.projectId)],
);

/** One attempt to write a script, with what each finished stage produced. */
export const scriptRuns = sqliteTable(
  "script_runs",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    jobId: text("job_id").notNull(),
    params: text("params", { mode: "json" }).$type<unknown>().notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    state: text("state", { mode: "json" }).$type<unknown>().notNull(),
    retryApprovedAt: integer("retry_approved_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("script_runs_project_idx").on(t.projectId)],
);

/** A retrieved page, kept as it was so that claims can be checked against it later. */
export const researchSources = sqliteTable(
  "research_sources",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => scriptRuns.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    ref: text("ref").notNull(),
    provider: text("provider").notNull(),
    url: text("url").notNull(),
    title: text("title").notNull(),
    publisher: text("publisher").notNull(),
    category: text("category").notNull(),
    publishedAt: text("published_at"),
    retrievedAt: integer("retrieved_at").notNull(),
    text: text("text").notNull(),
  },
  (t) => [uniqueIndex("research_sources_ref_idx").on(t.runId, t.ref)],
);

export const scriptVersions = sqliteTable(
  "script_versions",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    runId: text("run_id").references(() => scriptRuns.id),
    version: integer("version").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    status: text("status", { enum: ["draft", "in_review", "approved"] }).notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    wordCount: integer("word_count").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("script_versions_project_idx").on(t.projectId, t.version)],
);

export const scriptChapters = sqliteTable(
  "script_chapters",
  {
    id: text("id").primaryKey(),
    versionId: text("version_id")
      .notNull()
      .references(() => scriptVersions.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    paragraphs: text("paragraphs", { mode: "json" }).$type<{ text: string; facts: string[] }[]>().notNull(),
    facts: text("facts", { mode: "json" }).$type<unknown[]>().notNull(),
    notes: text("notes").notNull(),
    wordCount: integer("word_count").notNull(),
  },
  (t) => [uniqueIndex("script_chapters_position_idx").on(t.versionId, t.position)],
);

/**
 * Pictures and footage from outside the animation templates. The file is named by its content
 * hash, and nothing gets in without a known licence and the credit to show with it.
 */
export const media = sqliteTable("media", {
  hash: text("hash").primaryKey(),
  kind: text("kind", { enum: ["video", "image", "audio"] }).notNull(),
  relativePath: text("relative_path").notNull().unique(),
  origin: text("origin", { enum: ["stock", "archival", "own", "generated"] }).notNull(),
  licence: text("licence").notNull(),
  credit: text("credit").notNull(),
  sourceUrl: text("source_url"),
  description: text("description").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  durationSeconds: real("duration_seconds"),
  generationId: text("generation_id").references(() => generations.id),
  createdAt: integer("created_at").notNull(),
});

/**
 * Library cut-outs the owner has looked at and cast for cut-out animation: what part each plays,
 * from which side it is seen, and which way it faces. Only these replace drawn figures.
 */
export const castMembers = sqliteTable("cast_members", {
  hash: text("hash")
    .primaryKey()
    .references(() => media.hash, { onDelete: "cascade" }),
  role: text("role", { enum: ["walker", "bystander", "cheering", "speaker", "car", "bus", "bicycle", "truck", "plane"] }).notNull(),
  view: text("view", { enum: ["side", "away", "toward"] }).notNull(),
  faces: text("faces", { enum: ["left", "right"] }).notNull(),
  createdAt: integer("created_at").notNull(),
});

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).$type<unknown>().notNull(),
});

/** The result of fact-checking one chapter as it then read; the key is a hash of that. */
export const factChecks = sqliteTable("fact_checks", {
  key: text("key").primaryKey(),
  projectId: text("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  issues: text("issues", { mode: "json" }).$type<unknown[]>().notNull(),
  createdAt: integer("created_at").notNull(),
});

/** The scenes planned from one approved script version. */
export const scenePlans = sqliteTable(
  "scene_plans",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    versionId: text("version_id")
      .notNull()
      .references(() => scriptVersions.id, { onDelete: "cascade" }),
    jobId: text("job_id").notNull(),
    voice: text("voice", { mode: "json" }).$type<{ id: string; speed: number }>().notNull(),
    chaptersPlanned: integer("chapters_planned").notNull().default(0),
    retryApprovedAt: integer("retry_approved_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("scene_plans_project_idx").on(t.projectId)],
);

export const plannedScenes = sqliteTable(
  "planned_scenes",
  {
    id: text("id").primaryKey(),
    planId: text("plan_id")
      .notNull()
      .references(() => scenePlans.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    /** The scene id used in production; narration is cached under it. */
    key: text("key").notNull(),
    data: text("data", { mode: "json" }).$type<unknown>().notNull(),
  },
  (t) => [uniqueIndex("planned_scenes_key_idx").on(t.planId, t.key)],
);

// One authorized channel per data directory. No OAuth secrets in SQLite.
export const ytChannel = sqliteTable("yt_channel", {
  slot: integer("slot").primaryKey(),
  id: text("id").notNull(),
  title: text("title").notNull(),
  verified: integer("verified").notNull(),
});

export const ytVideos = sqliteTable("yt_videos", {
  id: text("id").primaryKey(),
  published: text("published").notNull(),
  seconds: real("seconds").notNull(),
  render: text("render").references(() => renders.id, { onDelete: "set null" }),
});

export const ytPackages = sqliteTable("yt_packages", {
  video: text("video").notNull().references(() => ytVideos.id, { onDelete: "cascade" }),
  observed: integer("observed").notNull(),
  title: text("title").notNull(),
  thumbnail: text("thumbnail"),
}, (t) => [primaryKey({ columns: [t.video, t.observed] })]);

// Preserve report dimensions, exact intervals and origin. Replace a complete window atomically
// on backfill. An empty video denotes the channel. CSV imports never overwrite API data.
export const ytReports = sqliteTable("yt_reports", {
  video: text("video").notNull(),
  kind: text("kind").notNull(),
  start: text("start").notNull(),
  end: text("end").notNull(),
  fetched: integer("fetched").notNull(),
  revision: text("revision"),
  rows: text("rows", { mode: "json" }).$type<Record<string, string | number | null>[]>().notNull(),
}, (t) => [primaryKey({ columns: [t.video, t.kind, t.start] })]);

/** Every call a connected AI assistant made to the read-only MCP server; arguments are redacted and short. */
export const mcpCalls = sqliteTable("mcp_calls", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  at: integer("at").notNull(),
  tool: text("tool").notNull(),
  status: text("status", { enum: ["ok", "error", "disabled"] }).notNull(),
  ms: integer("ms").notNull(),
  /** Size of the answer sent back, a measure of the assistant's context use. */
  bytes: integer("bytes").notNull(),
  args: text("args").notNull(),
  error: text("error"),
}, (t) => [index("mcp_calls_at_idx").on(t.at)]);

// ---- Agent orchestration (docs/AGENTS.md). Paths are data-directory-relative with "/". ----

/** One unit of delegated work. Execution leases and retries reuse the `jobs` row named by `jobId`. */
export const agentTasks = sqliteTable("agent_tasks", {
  effort: text("effort", { enum: ["minimal", "low", "medium", "high", "xhigh"] }),
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  kind: text("kind", { enum: ["implement", "review", "research", "summarize", "video"] }).notNull(),
  complexity: text("complexity", { enum: ["low", "medium", "high"] }).notNull(),
  status: text("status", { enum: ["created", "queued", "running", "awaiting_approval", "succeeded", "failed", "cancelled"] }).notNull(),
  /** TaskSpec: goal, acceptance criteria, file references, limits. */
  spec: text("spec", { mode: "json" }).$type<unknown>().notNull(),
  /** TaskResult once finished. */
  result: text("result", { mode: "json" }).$type<unknown>(),
  /** Chosen by the router at dispatch, or pinned by the requester. */
  agent: text("agent"),
  model: text("model"),
  billing: text("billing", { enum: ["subscription", "per_token", "local"] }),
  jobId: text("job_id").references(() => jobs.id, { onDelete: "set null" }),
  sessionId: text("session_id"),
  /** The task this one revises or reviews, and the revision round (1 = first attempt). */
  parentId: text("parent_id"),
  reviewOf: text("review_of"),
  iteration: integer("iteration").notNull().default(1),
  /** Worktree and branch for coding tasks. */
  worktreePath: text("worktree_path"),
  branch: text("branch"),
  baseCommit: text("base_commit"),
  requestedBy: text("requested_by", { enum: ["chatgpt", "ui", "cli", "agent"] }).notNull(),
  idempotencyKey: text("idempotency_key").unique(),
  error: text("error"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  startedAt: integer("started_at"),
  finishedAt: integer("finished_at"),
}, (t) => [index("agent_tasks_status_idx").on(t.status), index("agent_tasks_parent_idx").on(t.parentId)]);

export const agentTaskDeps = sqliteTable("agent_task_deps", {
  taskId: text("task_id").notNull().references(() => agentTasks.id, { onDelete: "cascade" }),
  dependsOnId: text("depends_on_id").notNull().references(() => agentTasks.id, { onDelete: "restrict" }),
}, (t) => [primaryKey({ columns: [t.taskId, t.dependsOnId] })]);

/** A resumable CLI or API conversation. `externalId` is the tool's own session id. */
export const agentSessions = sqliteTable("agent_sessions", {
  id: text("id").primaryKey(),
  agent: text("agent").notNull(),
  externalId: text("external_id"),
  model: text("model"),
  cwd: text("cwd"),
  turns: integer("turns").notNull().default(0),
  createdAt: integer("created_at").notNull(),
  lastUsedAt: integer("last_used_at").notNull(),
});

/** Large outputs (diffs, test logs) live in files; tasks and messages carry only these references. */
export const agentArtifacts = sqliteTable("agent_artifacts", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull().references(() => agentTasks.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["diff", "log", "test_report", "file", "summary"] }).notNull(),
  path: text("path").notNull(),
  bytes: integer("bytes").notNull(),
  sha256: text("sha256").notNull(),
  note: text("note").notNull().default(""),
  createdAt: integer("created_at").notNull(),
}, (t) => [index("agent_artifacts_task_idx").on(t.taskId)]);

/** Owner decisions. Requests may come from anywhere; granting happens only in src/agents/decide.ts. */
export const agentApprovals = sqliteTable("agent_approvals", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull().references(() => agentTasks.id, { onDelete: "cascade" }),
  action: text("action", { enum: ["dispatch", "merge", "publish", "deploy", "paid_fallback", "budget"] }).notNull(),
  status: text("status", { enum: ["pending", "granted", "denied", "expired"] }).notNull(),
  requestedBy: text("requested_by").notNull(),
  /** What the owner is shown: short, no secrets. */
  detail: text("detail").notNull(),
  decidedBy: text("decided_by", { enum: ["ui"] }),
  note: text("note"),
  createdAt: integer("created_at").notNull(),
  decidedAt: integer("decided_at"),
}, (t) => [index("agent_approvals_status_idx").on(t.status)]);

/** Token use per attempt. `provenance` and `costBasis` keep measured figures apart from estimates. */
export const agentUsage = sqliteTable("agent_usage", {
  effort: text("effort"),
  id: integer("id").primaryKey({ autoIncrement: true }),
  taskId: text("task_id").notNull().references(() => agentTasks.id, { onDelete: "cascade" }),
  agent: text("agent").notNull(),
  model: text("model").notNull(),
  billing: text("billing", { enum: ["subscription", "per_token", "local"] }).notNull(),
  inputTokens: integer("input_tokens").notNull(),
  outputTokens: integer("output_tokens").notNull(),
  cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
  cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
  provenance: text("provenance", { enum: ["measured", "estimated", "unknown"] }).notNull(),
  costBasis: text("cost_basis", { enum: ["billed", "list_equivalent", "none"] }).notNull(),
  costMicros: integer("cost_micros"),
  /** Link to the budget reservation for per-token calls. */
  aiCallId: text("ai_call_id"),
  createdAt: integer("created_at").notNull(),
}, (t) => [index("agent_usage_task_idx").on(t.taskId), index("agent_usage_created_idx").on(t.createdAt)]);

/** Who said what to whom: requester, router, agents, owner. Short messages and references only. */
export const agentMessages = sqliteTable("agent_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  taskId: text("task_id").notNull().references(() => agentTasks.id, { onDelete: "cascade" }),
  /** e.g. "chatgpt", "router", "claude-cli", "owner". */
  actor: text("actor").notNull(),
  type: text("type").notNull(),
  body: text("body").notNull(),
  createdAt: integer("created_at").notNull(),
}, (t) => [index("agent_messages_task_idx").on(t.taskId)]);

// ---- Current YouTube counters (Data API v3). Kept apart from yt_reports, which holds delayed Analytics and
// Reporting API data for explicit date ranges. A null counter means YouTube did not supply it (hidden or
// disabled), never zero. ----

/** Latest lifetime counters per video. `fetched` is when we last asked; `changed` when a value last moved. */
export const ytCounters = sqliteTable("yt_counters", {
  video: text("video").primaryKey(),
  views: integer("views"),
  likes: integer("likes"),
  comments: integer("comments"),
  fetched: integer("fetched").notNull(),
  changed: integer("changed").notNull(),
  /** Set when a request for this id returned nothing (deleted, private); the last values are kept, not zeroed. */
  missingSince: integer("missing_since"),
});

/** One row per observed change, so growth between fetches can be shown without re-asking Google. */
export const ytCounterSamples = sqliteTable("yt_counter_samples", {
  video: text("video").notNull(),
  fetched: integer("fetched").notNull(),
  views: integer("views"),
  likes: integer("likes"),
  comments: integer("comments"),
}, (t) => [primaryKey({ columns: [t.video, t.fetched] })]);

export const ytChannelCounters = sqliteTable("yt_channel_counters", {
  channel: text("channel").primaryKey(),
  /** Null when the channel hides its subscriber count. YouTube also rounds this figure publicly. */
  subscribers: integer("subscribers"),
  hiddenSubscribers: integer("hidden_subscribers", { mode: "boolean" }).notNull(),
  views: integer("views"),
  videos: integer("videos"),
  uploads: text("uploads"),
  fetched: integer("fetched").notNull(),
  changed: integer("changed").notNull(),
});
