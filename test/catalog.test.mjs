import test from "node:test";
import assert from "node:assert/strict";
import {
  CHAT_PACKAGE,
  RESPONSES_PACKAGE,
  catalogSignature,
  clampEffort,
  driverFor,
  familyOf,
  isEmbeddingId,
  modelFromId,
  outputCapFor,
  resolveToken,
  variantsFor,
} from "../dist/catalog.js";

test("familyOf: gpt-oss wins over generic gpt patterns", () => {
  assert.equal(familyOf("openai-gpt-oss-120b"), "oss");
  assert.equal(familyOf("inferenz-gpt-oss-120b"), "oss");
});

test("familyOf: known families and generic fallback", () => {
  assert.equal(familyOf("gpt-6-luna"), "gpt6");
  assert.equal(familyOf("gpt-6-sol"), "gpt6");
  assert.equal(familyOf("gpt-5.5"), "gpt");
  assert.equal(familyOf("openai-gpt5.5"), "gpt");
  assert.equal(familyOf("mistralai-mistral-small-4-119b-2603"), "mistral");
  assert.equal(familyOf("inferenz-mistral-small-4-119b"), "mistral");
  assert.equal(familyOf("qwen-qwen3-8-27b"), "qwen");
  assert.equal(familyOf("glm-4.7"), "other");
  assert.equal(familyOf("deepseek-r1-distill-llama-70b"), "other");
});

test("isEmbeddingId: embeddings and rerankers are not chat models", () => {
  assert.equal(isEmbeddingId("qwen-qwen3-embedding-8b"), true);
  assert.equal(isEmbeddingId("qwen3-embedding-8b"), true);
  assert.equal(isEmbeddingId("e5-mistral-7b-instruct"), true);
  assert.equal(isEmbeddingId("some-reranker"), true);
  assert.equal(isEmbeddingId("gpt-5.5"), false);
  assert.equal(isEmbeddingId("mistralai-mistral-small-4-119b-2603"), false);
});

test("modelFromId: known deployments carry the measured values", () => {
  const m = modelFromId("gpt-5.5");
  assert.equal(m.contextWindow, 256_000);
  assert.equal(m.outputCap, 128_000);
  assert.equal(m.vision, true);
  const oss = modelFromId("openai-gpt-oss-120b");
  assert.equal(oss.contextWindow, 131_072);
  assert.equal(oss.outputCap, 32_768);
  assert.equal(oss.vision, false);
});

test("modelFromId: institution variants inherit family defaults", () => {
  const m = modelFromId("inferenz-gpt-oss-120b");
  assert.equal(m.family, "oss");
  assert.equal(m.contextWindow, 131_072);
  const unknown = modelFromId("glm-4.7");
  assert.equal(unknown.family, "other");
  assert.equal(unknown.contextWindow, 131_072);
  assert.equal(unknown.vision, false);
});

test("outputCapFor: keeps prompt room inside the window", () => {
  assert.equal(outputCapFor(256_000, 128_000), 128_000);
  assert.equal(outputCapFor(131_072, 32_768), 32_768);
  // Tiny window: the headroom clamp wins, floor keeps something usable.
  assert.equal(outputCapFor(20_000, 65_536), 4096);
});

test("clampEffort: mirrors the nearest accepted level", () => {
  const mistral = { none: "none", high: "high" };
  assert.equal(clampEffort(mistral, "none"), "none");
  assert.equal(clampEffort(mistral, "low"), "high"); // upward first
  assert.equal(clampEffort(mistral, "xhigh"), "high"); // nothing above -> downward
  const qwen = { none: "none", low: "low", medium: "medium", xhigh: "xhigh" };
  assert.equal(clampEffort(qwen, "high"), "xhigh");
  assert.equal(clampEffort(qwen, "max"), "xhigh");
  const oss = { low: "low", medium: "medium", high: "high" };
  assert.equal(clampEffort(oss, "none"), "low"); // Harmony has no none
  assert.equal(clampEffort(oss, "minimal"), "low");
});

test("clampEffort: an empty rule falls back to the requested word", () => {
  assert.equal(clampEffort({}, "low"), "low");
});

test("clampEffort: unknown words pass through for the backend to reject", () => {
  assert.equal(clampEffort({ none: "none", low: "low", high: "high" }, "hgih"), "hgih");
  assert.equal(clampEffort({ none: "none", high: "high" }, ""), "");
});

test("variantsFor: only accepted levels are published", () => {
  const gpt6 = variantsFor(modelFromId("gpt-6-luna"));
  assert.deepEqual(gpt6.map((v) => v.id), ["none", "low", "medium", "high", "xhigh", "max"]);
  const gpt55 = variantsFor(modelFromId("gpt-5.5"));
  assert.deepEqual(gpt55.map((v) => v.id), ["none", "low", "medium", "high", "xhigh"]);
  const mistral = variantsFor(modelFromId("mistralai-mistral-small-4-119b-2603"));
  assert.deepEqual(mistral.map((v) => v.id), ["none", "high"]);
  const oss = variantsFor(modelFromId("openai-gpt-oss-120b"));
  assert.deepEqual(oss.map((v) => v.id), ["low", "medium", "high"]);
  const qwen = variantsFor(modelFromId("qwen-qwen3-8-27b"));
  assert.deepEqual(qwen.map((v) => v.id), ["none", "low", "medium", "xhigh"]);
});

test("driverFor: GPT-6 family runs through the Responses driver", () => {
  assert.equal(driverFor("gpt6"), RESPONSES_PACKAGE);
  assert.equal(driverFor("gpt"), CHAT_PACKAGE);
  assert.equal(driverFor("oss"), CHAT_PACKAGE);
  assert.equal(driverFor("mistral"), CHAT_PACKAGE);
  assert.equal(driverFor("qwen"), CHAT_PACKAGE);
  assert.equal(driverFor("other"), CHAT_PACKAGE);
});

test("catalogSignature: order-insensitive identity", () => {
  const a = modelFromId("gpt-5.5");
  const b = modelFromId("qwen-qwen3-8-27b");
  assert.equal(catalogSignature([a, b]), catalogSignature([b, a]));
  assert.notEqual(catalogSignature([a]), catalogSignature([a, b]));
});

test("resolveToken: stored key wins, everything is trimmed, empty is undefined", () => {
  assert.equal(resolveToken({ type: "key", key: "  abc " }, "env"), "abc");
  assert.equal(resolveToken({ type: "api_key", key: "x" }, "env"), "x");
  assert.equal(resolveToken(undefined, "  env-key \n"), "env-key");
  assert.equal(resolveToken({ type: "key", key: "   " }, "  "), undefined);
  assert.equal(resolveToken(undefined, undefined), undefined);
});

test("resolveToken: a whitespace-only stored key falls back to the environment", () => {
  assert.equal(resolveToken({ type: "key", key: "   " }, "env-key"), "env-key");
  assert.equal(resolveToken({ type: "api_key", key: "" }, "env-key"), "env-key");
});
