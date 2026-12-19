import test from "node:test";
import assert from "node:assert/strict";
// Plugin.define is the identity function, so importing the plugin module
// needs no OpenCode host.
import { sanitize, trimAuth } from "../dist/index.js";

test("sanitize: no effort requested leaves the options untouched", () => {
  const options = { temperature: 0.5 };
  sanitize({ model: { id: "gpt-5.5" }, options });
  assert.deepEqual(options, { temperature: 0.5 });
});

test("sanitize: qwen high clamps up to xhigh (high is rejected by the backend)", () => {
  const options = { reasoningEffort: "high" };
  sanitize({ model: { id: "qwen-qwen3-8-27b" }, options });
  assert.equal(options.reasoningEffort, "xhigh");
});

test("sanitize: mistral low clamps up to high (only none/high exist)", () => {
  const options = { reasoningEffort: "low" };
  sanitize({ model: { id: "mistralai-mistral-small-4-119b-2603" }, options });
  assert.equal(options.reasoningEffort, "high");
});

test("sanitize: gpt-6 accepts max (responses driver family)", () => {
  const options = { reasoningEffort: "max" };
  sanitize({ model: { id: "gpt-6-sol" }, options });
  assert.equal(options.reasoningEffort, "max");
});

test("sanitize: gpt-5.5 rejects max by clamping down to xhigh", () => {
  const options = { reasoningEffort: "max" };
  sanitize({ model: { id: "gpt-5.5" }, options });
  assert.equal(options.reasoningEffort, "xhigh");
});

test("sanitize: gpt-oss none clamps up to low (Harmony has no none)", () => {
  const options = { reasoningEffort: "none" };
  sanitize({ model: { id: "openai-gpt-oss-120b" }, options });
  assert.equal(options.reasoningEffort, "low");
});

test("sanitize: unknown family uses the generic guess rule", () => {
  const options = { reasoningEffort: "low" };
  sanitize({ model: { id: "glm-4.7" }, options });
  assert.equal(options.reasoningEffort, "low");
});

test("sanitize: unknown effort word is passed through unchanged", () => {
  const options = { reasoningEffort: "hgih" };
  sanitize({ model: { id: "gpt-6-sol" }, options });
  assert.equal(options.reasoningEffort, "hgih");
});

test("sanitize: snake_case key is read, normalized to camelCase, both deleted first", () => {
  const options = { reasoning_effort: "low", other: 1 };
  sanitize({ model: { id: "gpt-5.5" }, options });
  assert.equal(options.reasoningEffort, "low");
  assert.equal("reasoning_effort" in options, false);
});

test("sanitize: camelCase wins when both keys are present", () => {
  const options = { reasoningEffort: "high", reasoning_effort: "low" };
  sanitize({ model: { id: "mistralai-mistral-small-4-119b-2603" }, options });
  assert.equal(options.reasoningEffort, "high");
  assert.equal("reasoning_effort" in options, false);
});

test("sanitize: institution variant ids clamp like their family", () => {
  const options = { reasoningEffort: "high" };
  sanitize({ model: { id: "inferenz-gpt-oss-120b" }, options });
  assert.equal(options.reasoningEffort, "high");
});

function authEvent(value) {
  const headers = new Headers();
  if (value !== null) headers.set("authorization", value);
  return { request: { headers } };
}

test("trimAuth: trims whitespace around a pasted key", () => {
  const event = authEvent("Bearer  fake-key-with-spaces  ");
  trimAuth(event);
  assert.equal(event.request.headers.get("authorization"), "Bearer fake-key-with-spaces");
});

test("trimAuth: clean key is left byte-identical", () => {
  const event = authEvent("Bearer clean-key");
  trimAuth(event);
  assert.equal(event.request.headers.get("authorization"), "Bearer clean-key");
});

test("trimAuth: missing header does not throw", () => {
  const event = authEvent(null);
  trimAuth(event);
  assert.equal(event.request.headers.get("authorization"), null);
});

test("trimAuth: non-Bearer scheme is untouched", () => {
  const event = authEvent("Basic dXNlcjpwYXNz");
  trimAuth(event);
  assert.equal(event.request.headers.get("authorization"), "Basic dXNlcjpwYXNz");
});
