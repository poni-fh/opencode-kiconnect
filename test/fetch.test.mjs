import test from "node:test";
import assert from "node:assert/strict";
import { fetchLiveModels } from "../dist/catalog.js";

// Swap globalThis.fetch for one test and restore it after. Deliberately not
// t.mock.method: Node 22.6's coverage reporter crashes (TypeError reading
// 'line') on mocked globals; a plain swap reports coverage fine.
async function withFetch(impl, run) {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}

const okResponse = (payload) => ({
  ok: true,
  status: 200,
  json: async () => payload,
});

test("fetchLiveModels: chat models keep measured values, embeddings are separated", async () => {
  await withFetch(async () => okResponse({
    data: [
      { id: "gpt-5.5" },
      { id: "inferenz-gpt-oss-120b" },
      { id: "qwen3-embedding-8b" },
    ],
  }), async () => {
    const live = await fetchLiveModels("token", "https://example.test/v1");
    assert.deepEqual(live.chat.map((m) => m.id), ["gpt-5.5", "inferenz-gpt-oss-120b"]);
    assert.equal(live.chat[0].contextWindow, 256_000);
    assert.equal(live.chat[0].outputCap, 128_000);
    assert.equal(live.chat[0].vision, true);
    // Institution variant: family defaults, not the measured exact id.
    assert.equal(live.chat[1].family, "oss");
    assert.equal(live.chat[1].contextWindow, 131_072);
    assert.equal(live.chat[1].vision, false);
    assert.equal(live.embed, "qwen3-embedding-8b");
  });
});

test("fetchLiveModels: duplicate ids collapse, malformed entries are skipped", async () => {
  await withFetch(async () => okResponse({
    data: [
      { id: "gpt-5.5" },
      { id: "gpt-5.5" },
      null,
      { id: 42 },
      { nope: true },
      { id: "qwen-qwen3-8-27b" },
    ],
  }), async () => {
    const live = await fetchLiveModels("token", "https://example.test/v1");
    assert.deepEqual(live.chat.map((m) => m.id), ["gpt-5.5", "qwen-qwen3-8-27b"]);
    assert.equal(live.embed, null);
  });
});

test("fetchLiveModels: a payload without a data array yields an empty catalog", async () => {
  await withFetch(async () => okResponse({}), async () => {
    const live = await fetchLiveModels("token", "https://example.test/v1");
    assert.deepEqual(live.chat, []);
    assert.equal(live.embed, null);
  });
});

test("fetchLiveModels: HTTP errors throw with the status", async () => {
  await withFetch(async () => ({ ok: false, status: 401, json: async () => ({}) }), async () => {
    await assert.rejects(() => fetchLiveModels("bad-token", "https://example.test/v1"), /HTTP 401/);
  });
});

test("fetchLiveModels: trailing slash in baseURL does not double up", async () => {
  let seenUrl = "";
  await withFetch(async (url) => {
    seenUrl = String(url);
    return okResponse({ data: [] });
  }, async () => {
    await fetchLiveModels("token", "https://example.test/v1/");
  });
  assert.equal(seenUrl, "https://example.test/v1/models");
});
