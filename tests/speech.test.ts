// Paid narration: budgeted, paid for once, and never repeated unasked. xAI is a stand-in.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiCalls } from "../src/db/schema.ts";
import { directDelivery, voiceFor } from "../src/planning/delivery.ts";
import { loadPriceBook } from "../src/pricing/pricing.ts";
import { setBudgetSettings } from "../src/pricing/budget.ts";
import { SpeechRouter } from "../src/services/speech.ts";
import { LlmRegistry, type LlmProvider, type LlmRequest } from "../src/providers/llm/types.ts";
import { stripTags } from "../src/tts/tags.ts";
import { destroy, testApp } from "./helpers.ts";

test("pays once for a Grok line, refuses over budget and keeps possibly billed money held", async () => {
  const context = testApp();
  const { app, dataDir, tts } = context;
  const sent: { text: string; voice_id: string; speed: number }[] = [];
  let status = 200;
  const router = new SpeechRouter(tts, {
    db: app.db,
    dataDir,
    prices: loadPriceBook(),
    apiKey: () => "test-key",
    fetcher: (async (_url: unknown, init: RequestInit) => {
      sent.push(JSON.parse(init.body as string));
      return new Response(Buffer.alloc(4800, 1), { status });
    }) as typeof fetch,
  });
  const voice = voiceFor("grok:leo", "dramatic");

  try {
    assert.equal((await router.synthesize("A [pause] line.", voice)).samples.length, 2400);
    await router.synthesize("A [pause] line.", voice);
    assert.equal(sent.length, 1);
    assert.deepEqual([sent[0]!.voice_id, sent[0]!.speed], ["leo", 0.95]);
    assert.equal(app.db.select().from(aiCalls).get()!.actualMicros, 15 * "A [pause] line.".length);

    status = 500;
    await assert.rejects(router.synthesize("Another line.", voice), /500/);
    assert.ok(app.db.select().from(aiCalls).all().some((c) => c.status === "needs_review" && c.reservedMicros > 0));

    setBudgetSettings(app.db, { monthlyLimitUsd: 0 });
    await assert.rejects(router.synthesize("Too dear.", voice), /Monthly limit/);
    assert.equal(sent.length, 2);

    assert.equal(stripTags("<slow><soft>Summer [long-pause] never came.</soft></slow>"), "Summer never came.");
    assert.deepEqual(voiceFor("am_michael", "dramatic"), { id: "am_michael", speed: 1 });
    assert.equal(await directDelivery(app.llm, { purpose: "x", projectId: "x", voice: voiceFor("am_michael"), sentences: ["A."] }), undefined);
  } finally {
    destroy(context);
  }
});

test("keeps a tagged sentence only when its words are unchanged", async () => {
  const context = testApp();
  const writer: LlmProvider = {
    id: "fake",
    name: "Fake",
    billing: "subscription",
    supportsTemperature: false,
    models: [{ id: "model", name: "model" }],
    check: async () => ({ ok: true, message: "ok" }),
    generate: async <T>(request: LlmRequest<T>) => ({
      data: request.schema.parse({ sentences: ["Summer [pause] never came.", "It <emphasis>really</emphasis> rained."] }),
      model: "model",
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
    }),
  };
  try {
    const llm = { ...context.app.llm, registry: new LlmRegistry().register(writer) };
    llm.db.$client.prepare("insert into settings (key, value) values ('scriptwriting', ?)").run(
      JSON.stringify({ provider: "fake", models: {}, effort: "medium" }),
    );
    const call = { purpose: "delivery:test", voice: voiceFor("grok:leo", "documentary"), sentences: ["Summer never came.", "It rained."] };
    assert.deepEqual(await directDelivery(llm, { ...call, projectId: undefined as unknown as string }), [
      "Summer [pause] never came.",
      "It rained.",
    ]);
  } finally {
    destroy(context);
  }
});
