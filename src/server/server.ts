import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { z, ZodError } from "zod";
import { eq, inArray } from "drizzle-orm";
import { aiCalls, assets, generations, jobs, media, projects, scriptVersions, settings } from "../db/schema.ts";
import { projectRelativePath, ROOT_DIR, toAbsolute } from "../paths.ts";
import { API } from "./contract.ts";
import { jobUpdatesAfter, lastEventId, projectSummaries } from "./queries.ts";
import { settingsRoutes } from "./settings-routes.ts";
import { scriptRoutes } from "./script-routes.ts";
import type { ScriptDeps } from "../scriptwriting/engine.ts";
import { stagedPlanKey } from "../planning/handoff.ts";
import type { PlanningDeps } from "../planning/engine.ts";
import { studioRoutes } from "./studio-routes.ts";
import { overview } from "../youtube/insights.ts";
import { allCounters, channelCounters, COUNTER_NOTE, liveState, requestRefresh, setLiveSettings } from "../youtube/live.ts";
import { aiRoutes } from "./ai-routes.ts";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const KEEP_ALIVE_MS = 15_000;

function isLocalOrigin(origin: string): boolean {
  return URL.canParse(origin) && LOCAL_HOSTS.has(new URL(origin).hostname);
}

export function buildServer(options: {
  dataDir: string;
  scripts: ScriptDeps;
  /** Scenes, production and files; left out only by tests of scripts alone. */
  planning?: PlanningDeps;
  webDir?: string;
  tickMs?: number;
}) {
  const { dataDir, scripts, webDir = path.join(ROOT_DIR, "web", "dist"), tickMs = 500 } = options;
  const { llm } = scripts;
  const { db } = llm;
  const server = Fastify({ forceCloseConnections: true });
  // Live update streams never finish by themselves. Closing ends them first, so that none
  // reads the database after the application has shut it.
  const streams = new Set<() => void>();
  server.addHook("preClose", async () => streams.forEach((end) => end()));

  // Stops a web page elsewhere from reaching this API by pointing its domain at 127.0.0.1.
  // The second check stops such a page from sending changes straight to localhost.
  server.addHook("onRequest", async (request, reply) => {
    const { origin } = request.headers;
    const foreign = request.method !== "GET" && origin !== undefined && !isLocalOrigin(origin);
    if (!LOCAL_HOSTS.has(request.hostname) || foreign) return reply.code(403).send({ message: "Local access only" });
  });
  server.setErrorHandler((error, _request, reply) => {
    const message =
      error instanceof ZodError ? error.issues.map((i) => i.message).join("; ") : (error as Error).message;
    reply.code((error as { statusCode?: number }).statusCode ?? 400).send({ message });
  });
  settingsRoutes(server, llm);
  scriptRoutes(server, dataDir, scripts);
  if (options.planning) {
    studioRoutes(server, options.planning);
    aiRoutes(server, { db, dataDir, root: ROOT_DIR, planning: options.planning });
    // Only these two folders are served: never the database or saved keys.
    for (const [index, folder] of ["projects", "library"].entries()) {
      const root = path.join(dataDir, folder);
      mkdirSync(root, { recursive: true });
      server.register(fastifyStatic, { root, prefix: `/files/${folder}/`, decorateReply: false });
    }
  }

  server.get(`${API}/projects`, async () => projectSummaries(db));
  server.get(`${API}/youtube`, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { age } = request.query as { age?: string };
    return overview(db, Number(age ?? 7));
  });

  // Current counters. The studio holds no Google credentials: it reads saved counters and leaves a refresh
  // request that the terminal's `youtube live` process answers. Nothing here contacts Google.
  const liveView = () => ({ state: liveState(db), channel: channelCounters(db), videos: allCounters(db), note: COUNTER_NOTE });
  server.get(`${API}/youtube/live`, async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return liveView();
  });
  server.post(`${API}/youtube/live/refresh`, async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    requestRefresh(db);
    return liveView();
  });
  server.put(`${API}/youtube/live/settings`, async (request) => {
    setLiveSettings(db, z.object({ intervalMinutes: z.number().int() }).parse(request.body));
    return liveView();
  });

  // Removes a documentary and its files. Animations in the shared library and library footage stay.
  // Model calls are kept for the spending record, detached from the project. Paid clips are deleted
  // with it, which takes them out of the spending history, so that needs `?force=1`.
  server.delete(`${API}/projects/:id`, async (request, reply) => {
    const { id } = request.params as { id: string };
    const force = (request.query as { force?: string }).force === "1";
    if (!db.select().from(projects).where(eq(projects.id, id)).get()) return reply.code(404).send({ message: "Unknown documentary" });
    const busy = db.select().from(jobs).where(inArray(jobs.status, ["queued", "running"])).all();
    if (busy.some((job) => (job.payload as { projectId?: string } | null)?.projectId === id)) {
      return reply.code(409).send({ message: "Work on this documentary is still running. Cancel it first." });
    }
    const clips = db.select().from(generations).where(eq(generations.projectId, id)).all();
    const paid = clips.filter((c) => !c.simulated).reduce((sum, c) => sum + (c.actualMicros ?? c.reservedMicros), 0);
    if (paid > 0 && !force) {
      return reply.code(409).send({
        message: `Generated clips worth about $${(paid / 1_000_000).toFixed(2)} were paid for. Removing the documentary takes them out of the spending history. Remove anyway?`,
      });
    }
    db.transaction(() => {
      const ids = clips.map((c) => c.id);
      db.update(aiCalls).set({ projectId: null }).where(eq(aiCalls.projectId, id)).run();
      if (ids.length) db.update(media).set({ generationId: null }).where(inArray(media.generationId, ids)).run();
      db.delete(assets).where(eq(assets.projectId, id)).run();
      db.delete(generations).where(eq(generations.projectId, id)).run();
      // An unapproved import can still have a staged script. Keep only its duplicate-prevention receipt.
      const versions = db.select({ id: scriptVersions.id }).from(scriptVersions).where(eq(scriptVersions.projectId, id)).all();
      if (versions.length) db.delete(settings).where(inArray(settings.key, versions.map((v) => stagedPlanKey(v.id)))).run();
      db.delete(projects).where(eq(projects.id, id)).run();
    });
    rmSync(toAbsolute(dataDir, projectRelativePath(id)), { recursive: true, force: true });
    return { removed: id };
  });

  server.get(`${API}/events`, (request, reply) => {
    // A reconnecting browser says where it stopped; a new one starts from now.
    const resume = Number(request.headers["last-event-id"]);
    let last = Number.isInteger(resume) && resume >= 0 ? resume : lastEventId(db);
    reply.hijack();
    const stream = reply.raw;
    stream.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    stream.write("retry: 2000\n\n");

    let quietSince = Date.now();
    const timer = setInterval(() => {
      const updates = jobUpdatesAfter(db, last);
      for (const update of updates) {
        last = update.id;
        stream.write(`id: ${update.id}\ndata: ${JSON.stringify(update)}\n\n`);
      }
      if (updates.length === 0 && Date.now() - quietSince < KEEP_ALIVE_MS) return;
      if (updates.length === 0) stream.write(": keep-alive\n\n");
      quietSince = Date.now();
    }, tickMs);
    const end = () => {
      clearInterval(timer);
      streams.delete(end);
      stream.end();
    };
    streams.add(end);
    stream.on("close", end);
  });

  if (existsSync(webDir)) {
    server.register(fastifyStatic, { root: webDir, decorateReply: false });
  } else {
    server.get("/", async () => "The interface is not built yet. Run: npm run ui");
  }
  return server;
}
