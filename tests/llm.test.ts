import assert from "node:assert/strict";
import { test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { aiCalls } from "../src/db/schema.ts";
import { monthlySpend, setBudgetSettings } from "../src/pricing/budget.ts";
import { AnthropicProvider } from "../src/providers/llm/anthropic.ts";
import { ClaudeCodeProvider, subscriptionEnvironment, type RunClaude } from "../src/providers/llm/claude-code.ts";
import { LlmError, LlmRegistry, type LlmProvider } from "../src/providers/llm/types.ts";
import { callModel, selectModel, setScriptSettings, type LlmDeps } from "../src/services/llm.ts";
import { API } from "../src/server/contract.ts";
import { buildServer } from "../src/server/server.ts";
import { destroy, testApp } from "./helpers.ts";

// No test here reaches a real model.

const schema = z.object({ word: z.string() });
const request = { model: "claude-opus-5-5", system: "s", prompt: "p", schema, maxOutputTokens: 1000 };

/** A stand-in for the SDK client that answers or fails as told. */
function fakeClient(reply: object | Error) {
  const sent: any[] = [];
  const client = {
    beta: {
      messages: {
        stream: (body: unknown) => {
          sent.push(body);
          return { finalMessage: async () => { if (reply instanceof Error) throw reply; return reply; } };
        },
      },
    },
  } as unknown as Anthropic;
  return { sent, provider: new AnthropicProvider({ apiKey: () => "test-key", createClient: () => client }) };
}

const answer = (extra: object = {}) => ({
  model: "claude-opus-5-5",
  stop_reason: "end_turn",
  content: [{ type: "text", text: '{"word":"ready"}' }],
  usage: { input_tokens: 1000, output_tokens: 100 },
  ...extra,
});

test("the Claude API provider returns a checked answer with usage", async () => {
  const { provider, sent } = fakeClient(answer());
  const result = await provider.generate({ ...request, effort: "high", temperature: 0.5 });
  assert.deepEqual(result.data, { word: "ready" });
  assert.equal(result.usage.inputTokens, 1000);
  assert.equal(sent[0].output_config.effort, "high");
  assert.equal(sent[0].fallbacks, "default");
  assert.equal("temperature" in sent[0], false);
});

test("the Claude API provider says whether a failure may have been billed", async () => {
  const fails = async (reply: object | Error) =>
    (await fakeClient(reply).provider.generate(request).then(() => assert.fail(), (e: unknown) => e)) as LlmError;
  const apiError = (status: number) => Anthropic.APIError.generate(status, {}, "failed", new Headers());

  assert.equal((await fails(apiError(401))).billed, "no");
  assert.deepEqual([(await fails(apiError(429))).billed, (await fails(apiError(429))).retryable], ["no", true]);
  assert.equal((await fails(apiError(500))).billed, "unknown");
  assert.equal((await fails(new Anthropic.APIConnectionError({ message: "reset" }))).billed, "unknown");
  assert.equal((await fails(answer({ stop_reason: "refusal" }))).billed, "yes");
  assert.equal((await fails(answer({ stop_reason: "max_tokens" }))).billed, "yes");
  assert.equal((await fails(answer({ content: [{ type: "text", text: "not json" }] }))).billed, "yes");
});

test("Claude Code runs without API credentials, tools or project instructions", async () => {
  const calls: Parameters<RunClaude>[] = [];
  const run: RunClaude = async (args, options) => {
    calls.push([args, options]);
    const stdout = args[0] === "auth"
      ? { loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }
      : { is_error: false, structured_output: { word: "ready" }, modelUsage: { "claude-helper": { inputTokens: 7, outputTokens: 1 }, "claude-x": { inputTokens: 5, outputTokens: 20 } } };
    return { code: 0, stdout: JSON.stringify(stdout), stderr: "" };
  };
  const result = await new ClaudeCodeProvider({ run }).generate({ ...request, model: "opus" });
  assert.deepEqual(result.data, { word: "ready" });
  assert.equal(result.model, "claude-x", "not the helper that is listed first");
  assert.deepEqual([result.usage.inputTokens, result.usage.outputTokens], [12, 21]);
  const [args, options] = calls[1]!;
  assert.equal(args[args.indexOf("--tools") + 1], "");
  assert.equal(options.input, "p");
  assert.deepEqual(
    subscriptionEnvironment({ ANTHROPIC_API_KEY: "k", CLAUDECODE: "1", CLAUDE_CODE_OAUTH_TOKEN: "t", PATH: "x" }),
    { CLAUDE_CODE_OAUTH_TOKEN: "t", PATH: "x" },
  );
});

test("a dropped Claude Code connection can be retried", async () => {
  const run: RunClaude = async (args) => ({
    code: 0,
    stderr: "",
    stdout: args[0] === "auth"
      ? '{"loggedIn":true,"authMethod":"claude.ai"}'
      : '{"is_error":true,"result":"API Error: Connection lost mid-response."}',
  });
  await assert.rejects(new ClaudeCodeProvider({ run }).generate(request), (e: LlmError) => e.retryable && e.billed === "no");
});

test("Claude Code refuses to run when it would bill the API", async () => {
  const run: RunClaude = async () => ({ code: 0, stdout: '{"loggedIn":true,"authMethod":"api_key"}', stderr: "" });
  await assert.rejects(new ClaudeCodeProvider({ run }).generate(request), /API billing/);
});

function fakeProvider(id: string, billing: LlmProvider["billing"], fail?: LlmError): LlmProvider {
  return {
    id,
    name: id,
    billing,
    supportsTemperature: false,
    models: [{ id: "claude-opus-5-5", name: "model" }],
    keyVariable: billing === "per_token" ? "DOCUMENTARY_TEST_KEY" : undefined,
    check: async () => ({ ok: true, message: "ok" }),
    generate: async <T>() => {
      if (fail) throw fail;
      const usage = { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 };
      return { data: { word: id } as T, model: "claude-opus-5-5", usage };
    },
  };
}

function setUp(...providers: LlmProvider[]) {
  const context = testApp();
  const registry = providers.reduce((r, p) => r.register(p), new LlmRegistry());
  // Priced like the real provider, so costs are checked against config/pricing.json.
  const prices = context.app.prices.flatMap((p) =>
    p.provider === "anthropic" ? providers.map((x) => ({ ...p, provider: x.id })) : [],
  );
  const deps: LlmDeps = { ...context.app.llm, registry, prices };
  const call = (extra: { provider?: string } = {}) => callModel(deps, { purpose: "test", ...request, model: undefined, ...extra });
  return { context, deps, call, rows: () => context.app.db.select().from(aiCalls).all() };
}

test("records tokens and cost, and lets one call use another provider", async () => {
  const { context, deps, call, rows } = setUp(fakeProvider("paid", "per_token"), fakeProvider("plan", "subscription"));
  try {
    setScriptSettings(deps, { provider: "paid", models: {}, effort: "high" });
    assert.equal((await call()).costMicros, 1000 * 4 + 100 * 20);
    assert.equal((await call({ provider: "plan" })).costMicros, 0);
    assert.equal(selectModel(deps).provider.id, "paid", "a one-off choice leaves the default alone");
    assert.deepEqual(rows().map((r) => [r.provider, r.status, r.actualMicros, r.inputTokens]), [
      ["paid", "succeeded", 6000, 1000],
      ["plan", "succeeded", 0, 1000],
    ]);
    assert.equal(monthlySpend(deps.db, Date.now(), false), 6000);
  } finally {
    destroy(context);
  }
});

test("holds the money for a call that may have been billed, and refuses past the limit", async () => {
  const broken = fakeProvider("broken", "per_token", new LlmError("lost", { billed: "unknown" }));
  const refused = fakeProvider("refused", "per_token", new LlmError("no", { billed: "no" }));
  const { context, deps, call, rows } = setUp(broken, refused);
  try {
    await assert.rejects(call({ provider: "broken" }), /lost/);
    await assert.rejects(call({ provider: "refused" }), /no/);
    const [held, released] = rows();
    assert.equal(held!.status, "needs_review");
    assert.equal(monthlySpend(deps.db, Date.now(), false), held!.estimatedMicros);
    assert.equal(released!.reservedMicros, 0);

    setBudgetSettings(deps.db, { monthlyLimitUsd: 0.001 });
    await assert.rejects(call({ provider: "refused" }), /Monthly limit/);
    assert.equal(rows().length, 2, "a refused call is never sent or recorded");
  } finally {
    destroy(context);
  }
});

test("the settings API saves keys without ever returning them, for local pages only", async () => {
  const { context, deps } = setUp(fakeProvider("paid", "per_token"), fakeProvider("plan", "subscription"));
  const server = buildServer({ dataDir: context.dataDir, scripts: { ...context.app.scripts, llm: deps } });
  try {
    const send = (method: "GET" | "PUT", url: string, payload?: object, origin = "http://localhost:4310") =>
      server.inject({ method, url: `${API}${url}`, payload, headers: { host: "localhost:4310", origin } });

    const key = "sk-secret-value-123";
    const saved = await send("PUT", "/providers/paid/credential", { apiKey: key });
    assert.equal(saved.json().keySource, "saved");
    assert.ok(!(saved.body + (await send("GET", "/providers")).body).includes(key));
    assert.equal(deps.credentials.get("paid", "DOCUMENTARY_TEST_KEY"), key);

    await send("PUT", "/settings/scriptwriting", { provider: "plan", models: {}, effort: "low" });
    assert.equal((await send("GET", "/settings/scriptwriting")).json().provider, "plan");
    assert.equal((await send("PUT", "/settings/scriptwriting", { provider: "gone", models: {}, effort: "low" })).statusCode, 400);

    const foreign = await send("PUT", "/providers/paid/credential", { apiKey: "sk-attacker-key" }, "https://evil.example");
    assert.equal(foreign.statusCode, 403);
  } finally {
    await server.close();
    destroy(context);
  }
});
