/**
 * Portions of this file (resolveToken, clampEffort, catalogSignature, the
 * refresh/discovery scaffolding) are adapted from opencode-blablador, MIT
 * Licensed, Copyright (c) 2026 the opencode-blablador authors,
 * https://github.com/D3mianGianoz/blablador — see LICENSE for the full
 * notices. All catalog data (measurements, family/effort tables) is original
 * to this project.
 *
 * Catalog rules for the KI:connect provider plugin.
 *
 * Everything in here was measured against the live gateway at
 * https://chat.kiconnect.nrw/api/v1 on 2026-12-17, not copied from docs:
 *
 * - Context windows: gpt-5.5 / gpt-6-luna / gpt-6-sol reject a 256,001-token
 *   input but accept 254,688, so the deployments cap at 256,000 (the OpenAI
 *   docs say 1,050,000 — the gateway enforces less). The vLLM backends report
 *   theirs verbatim in errors: max_model_len=262144 (Mistral Small 4, Qwen3)
 *   and "maximum context length (131072)" (GPT-OSS 120B).
 * - Output caps: the GPT family rejects max_completion_tokens above 128,000
 *   with the limit named in the error; the vLLM backends accept anything up to
 *   their window, so a conservative cap keeps room for the prompt.
 * - Reasoning effort: every level below was probed per model; a level the
 *   backend rejects returns HTTP 400, so only accepted levels are published
 *   as variants (and clampEffort keeps a stored variant from silently
 *   downgrading).
 * - Vision: a solid-colour 64x64 PNG was asked for its colour; gpt-5.5,
 *   gpt-6-*, Mistral Small 4 and Qwen3 answered correctly, GPT-OSS said it
 *   cannot see images.
 * - Tools: the GPT-6 family rejects function tools on /v1/chat/completions
 *   ("use /v1/responses or set reasoning_effort to 'none'"); on /v1/responses
 *   tool calls work. Those two models therefore get the Responses driver.
 *
 * Model ids are institution-specific (the RWTH docs warn that ids differ per
 * user group), so the fallback catalog is only a floor: live /v1/models
 * discovery wins, and ids that merely belong to a known family inherit that
 * family's measured defaults.
 */

export const BASE_URL = "https://chat.kiconnect.nrw/api/v1";
export const TOKEN_ENV = "KICONNECT_API_KEY";

export const CHAT_PACKAGE = "@opencode/ai/providers/openai-compatible";
export const RESPONSES_PACKAGE = "@opencode/ai/providers/openai-compatible/responses";

export type Family = "gpt6" | "gpt" | "oss" | "mistral" | "qwen" | "other";

export interface KiModel {
  id: string;
  family: Family;
  contextWindow: number;
  /** Final output cap after headroom clamp; see outputCapFor. */
  outputCap: number;
  vision: boolean;
}

export const LEVELS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type Level = (typeof LEVELS)[number];

/**
 * reasoning_effort vocabulary per family, measured 2026-12-17.
 *
 * - gpt6 (gpt-6-luna/sol): /v1/responses accepts none..max; /v1/chat/completions
 *   rejects max. These models always run through the Responses driver, so max
 *   is offered.
 * - gpt (gpt-5.5 and friends): none, low, medium, high, xhigh; minimal and max
 *   are rejected with the supported list named in the error.
 * - oss (gpt-oss): Harmony rejects 'none' outright; only low, medium, high.
 * - mistral: only none and high.
 * - qwen: none, low, medium, xhigh (xhigh is the backend default); high is
 *   rejected.
 * - other: generic guess for families KI:connect has not measured yet.
 */
export const EFFORT: Record<Family, Partial<Record<Level, string>>> = {
  gpt6: { none: "none", low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" },
  gpt: { none: "none", low: "low", medium: "medium", high: "high", xhigh: "xhigh" },
  oss: { low: "low", medium: "medium", high: "high" },
  mistral: { none: "none", high: "high" },
  qwen: { none: "none", low: "low", medium: "medium", xhigh: "xhigh" },
  other: { low: "low", medium: "medium", high: "high" },
};

/** Measured per exact deployment id. Institution variants fall back to family defaults. */
const KNOWN: Record<string, { contextWindow: number; outputCap: number; vision: boolean }> = {
  "gpt-5.5": { contextWindow: 256_000, outputCap: 128_000, vision: true },
  "gpt-6-luna": { contextWindow: 256_000, outputCap: 128_000, vision: true },
  "gpt-6-sol": { contextWindow: 256_000, outputCap: 128_000, vision: true },
  "mistralai-mistral-small-4-119b-2603": { contextWindow: 262_144, outputCap: 65_536, vision: true },
  "openai-gpt-oss-120b": { contextWindow: 131_072, outputCap: 32_768, vision: false },
  "qwen-qwen3-8-27b": { contextWindow: 262_144, outputCap: 65_536, vision: true },
};

const KNOWN_LABELS: Record<string, string> = {
  "gpt-5.5": "GPT-5.5",
  "gpt-6-luna": "GPT-6 Luna",
  "gpt-6-sol": "GPT-6 Sol",
  "mistralai-mistral-small-4-119b-2603": "Mistral Small 4 (119B)",
  "openai-gpt-oss-120b": "GPT-OSS 120B",
  "qwen-qwen3-8-27b": "Qwen 3.8 (27B)",
};

/**
 * Family defaults for ids that are not in KNOWN (institution-specific
 * deployments, models added after the measurement date). Vision stays false
 * unless measured: a missing capability degrades gracefully, a wrong one
 * 400s.
 */
const FAMILY_DEFAULTS: Record<Family, { contextWindow: number; outputCap: number; vision: boolean }> = {
  gpt6: { contextWindow: 256_000, outputCap: 128_000, vision: true },
  gpt: { contextWindow: 256_000, outputCap: 128_000, vision: true },
  oss: { contextWindow: 131_072, outputCap: 32_768, vision: false },
  mistral: { contextWindow: 262_144, outputCap: 65_536, vision: false },
  qwen: { contextWindow: 262_144, outputCap: 65_536, vision: false },
  other: { contextWindow: 131_072, outputCap: 32_768, vision: false },
};

/** Fallback embedding model; discovery replaces it when the key can see another. */
export const FALLBACK_EMBED_MODEL = "qwen-qwen3-embedding-8b";

/** Embeddings and rerankers are not chat models and never reach the picker. */
export function isEmbeddingId(id: string): boolean {
  return /embedding|e5-mistral|rerank/i.test(id);
}

export function familyOf(id: string): Family {
  const lower = id.toLowerCase();
  // gpt-oss must be checked before the generic gpt patterns: openai-gpt-oss-120b.
  if (lower.includes("gpt-oss") || lower.includes("gptoss")) return "oss";
  if (/gpt-6|gpt6/.test(lower)) return "gpt6";
  if (/gpt-|openai|chatgpt|^o[1-9]/.test(lower)) return "gpt";
  if (lower.includes("mistral")) return "mistral";
  if (lower.includes("qwen")) return "qwen";
  return "other";
}

/** The GPT-6 family only takes function tools on /v1/responses. */
export function driverFor(family: Family): string {
  return family === "gpt6" ? RESPONSES_PACKAGE : CHAT_PACKAGE;
}

/** Keep prompt room inside the window: never promise more output than fits. */
export function outputCapFor(contextWindow: number, cap: number): number {
  return Math.max(4096, Math.min(cap, contextWindow - 16_384));
}

/** Build a catalog entry for one live id: known deployment wins, else family defaults. */
export function modelFromId(id: string): KiModel {
  const family = familyOf(id);
  const known = KNOWN[id];
  const base = known ?? FAMILY_DEFAULTS[family];
  return {
    id,
    family,
    contextWindow: base.contextWindow,
    outputCap: outputCapFor(base.contextWindow, base.outputCap),
    vision: base.vision,
  };
}

export function displayName(id: string): string {
  return KNOWN_LABELS[id] ?? id;
}

/**
 * pi clamps a request for a level the backend rejects to the nearest available
 * one; mirror that, or a stored variant silently drops to the weakest word.
 * Upward first, then downward, then the first level the family offers.
 * A word outside LEVELS is passed through unchanged so the backend rejects it
 * with its list of supported values instead of silently turning effort off.
 */
export function clampEffort(rule: Partial<Record<Level, string>>, requested: string): string {
  const from = LEVELS.indexOf(requested as Level);
  if (from === -1) return requested;
  for (const level of LEVELS.slice(from)) {
    const word = rule[level];
    if (typeof word === "string") return word;
  }
  for (let i = from - 1; i >= 0; i--) {
    const level = LEVELS[i];
    if (!level) continue;
    const word = rule[level];
    if (typeof word === "string") return word;
  }
  const first = LEVELS.find((level) => typeof rule[level] === "string");
  return first ? (rule[first] as string) : requested;
}

/** Variants to publish for a model: only the levels its family accepts. */
export function variantsFor(model: KiModel): Array<{ id: string; reasoningEffort: string }> {
  const rule = EFFORT[model.family];
  const out: Array<{ id: string; reasoningEffort: string }> = [];
  for (const level of LEVELS) {
    const word = rule[level];
    if (typeof word === "string") out.push({ id: level, reasoningEffort: word });
  }
  return out;
}

/** Order-insensitive identity of a catalog: what a republish would actually change. */
export function catalogSignature(models: readonly KiModel[]): string {
  return models
    .map((model) => `${model.id}|${model.contextWindow}|${model.outputCap}`)
    .sort()
    .join("\n");
}

/**
 * A stored key with surrounding whitespace 401s every request even when
 * discovery is fine, because inference auth is OpenCode's own. Trim: the
 * credential is OpenCode's ({type:"key", key}) or pi's ({type:"api_key", key}),
 * the env var is the fallback.
 */
export function resolveToken(
  credential: { type?: string; key?: unknown } | null | undefined,
  envToken: string | undefined,
): string | undefined {
  const stored =
    credential &&
    (credential.type === "key" || credential.type === "api_key") &&
    typeof credential.key === "string"
      ? credential.key.trim()
      : undefined;
  const token = (stored || envToken || "").trim();
  return token === "" ? undefined : token;
}

export interface LiveCatalog {
  chat: KiModel[];
  embed: string | null;
}

/**
 * GET /v1/models carries no capability metadata and KI:connect deployments
 * come and go per user group, so the live list is the source of truth; the
 * bundled catalog only fills windows and caps. Embedding endpoints are
 * separated out for the embed tool instead of being dropped.
 */
export async function fetchLiveModels(
  token: string,
  baseURL: string,
  signal?: AbortSignal,
): Promise<LiveCatalog> {
  const res = await fetch(`${baseURL.replace(/\/$/, "")}/models`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  if (!res.ok) throw new Error(`GET /models failed: HTTP ${res.status}`);
  const payload = (await res.json()) as { data?: unknown };
  const ids = Array.isArray(payload.data)
    ? payload.data
        .map((entry) => (entry && typeof entry === "object" ? (entry as { id?: unknown }).id : undefined))
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    : [];
  const unique = [...new Set(ids)];
  const embed = unique.find(isEmbeddingId) ?? null;
  const chat = unique.filter((id) => !isEmbeddingId(id)).map(modelFromId);
  return { chat, embed };
}
