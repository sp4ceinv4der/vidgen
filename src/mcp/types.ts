import type { z } from "zod";
import type { Db } from "../db/client.ts";
import type { PlanningDeps } from "../planning/engine.ts";

export interface ToolContext {
  db: Db;
  dataDir: string;
  /** The repository folder; the only place the file tools read from. */
  root: string;
  planning: PlanningDeps;
}

export class ToolInputError extends Error {}

/** MCP tool annotations, stated per tool. A client may show them to the user; they must be true. */
export interface ToolAnnotations {
  readOnlyHint: boolean;
  /** True when the call can cancel or discard work already done. */
  destructiveHint: boolean;
  /** True when repeating the same call has no further effect (duplicates return the existing result). */
  idempotentHint: boolean;
  /** Always false: nothing here reaches outside the studio. */
  openWorldHint: false;
}

export const READ_ONLY: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
/** An action that adds records or queues work, and returns the existing one when repeated. */
export const ACTION: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
export const DESTRUCTIVE_ACTION: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

export interface Tool {
  name: string;
  title: string;
  description: string;
  group: "studio" | "youtube" | "code" | "agents";
  /** Defaults to read-only. Anything else is an action and can be switched off as a group in the AI Workspace. */
  annotations?: ToolAnnotations;
  input: z.ZodRawShape;
  run: (ctx: ToolContext, args: any) => unknown | Promise<unknown>;
}

export const isAction = (tool: Tool) => tool.annotations?.readOnlyHint === false;
