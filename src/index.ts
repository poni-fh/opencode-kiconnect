/**
 * Portions of this file (the trimAuth hook, the credential-switch watch and
 * refresh-timer scaffolding, parts of discover()) are adapted from
 * opencode-blablador, MIT Licensed, Copyright (c) 2026 the opencode-blablador
 * authors, https://github.com/D3mianGianoz/blablador — see LICENSE for the
 * full notices.
 */
import { Integration, Model, Plugin, Provider } from "@opencode/plugin";
import {
  BASE_URL,
  CHAT_PACKAGE,
  EFFORT,
  FALLBACK_EMBED_MODEL,
  TOKEN_ENV,
  catalogSignature,
  clampEffort,
  displayName,
  driverFor,
  familyOf,
  fetchLiveModels,
  modelFromId,
  resolveToken,
  variantsFor,
  type KiModel,
} from "./catalog.js";

const PROVIDER_ID = Provider.ID.make("kiconnect");
const INTEGRATION_ID = Integration.ID.make("kiconnect");
const FETCH_TIMEOUT_MS = 10_000;

/**
 * V2 has no chat.params. These hooks build every request shape, so mapping
 * here covers the agent loop plus compaction, title generation, and synthetic
 * requests. The effort vocabulary differs per family and a level the backend
 * does not know returns HTTP 400, so clamp to what is offered.
 *
 * Module scope and exported for tests: the functions capture nothing from
 * setup(), and Plugin.define is the identity function, so importing the
 * plugin module in a test has no host requirements.
 */
export const sanitize = (event: {
  model: { id: string };
  options: Record<string, unknown>;
}) => {
  const options = event.options;
  const requested = options.reasoningEffort ?? options.reasoning_effort;
  delete options.reasoningEffort;
  delete options.reasoning_effort;
  if (requested === undefined) return;
  const rule = EFFORT[familyOf(event.model.id)];
  if (!rule) return;
  options.reasoningEffort = clampEffort(rule, String(requested));
};

/**
 * A stored key with stray whitespace 401s every chat even when discovery is
 * fine, because inference auth is OpenCode's own. Trim it on the wire.
 */
export const trimAuth = (event: { request: { headers: Headers } }) => {
  const value = event.request.headers.get("authorization");
  if (!value) return;
  const bearer = /^Bearer (.*)$/.exec(value);
  const raw = bearer?.[1];
  if (raw === undefined) return;
  const token = raw.trim();
  if (token === raw) return;
  event.request.headers.set("authorization", `Bearer ${token}`);
};
// Re-discovery TTL. A TUI outlives its startup conditions: the deployment set
// moves per user group, a failed fetch has to heal, and a key exported after
// launch has to start working.
export const REFRESH_TTL_MS = 10 * 60 * 1000;

export default Plugin.define({
  id: "opencode-kiconnect",
  async setup(ctx) {
    // Optional override for custom gateways/proxies: { "package": "...", "options": { "baseURL": "..." } }
    const optionBaseURL = ctx.options?.baseURL;
    const baseURL = typeof optionBaseURL === "string" && optionBaseURL.length > 0 ? optionBaseURL : BASE_URL;

    // Auth entry points: /connect stores a key, or the integration reads the env var directly.
    await ctx.integration.transform((integrations) => {
      integrations.update(INTEGRATION_ID, (integration) => {
        integration.name = "KI:connect";
      });
      integrations.method.update({
        integrationID: INTEGRATION_ID,
        method: { type: "env", names: [TOKEN_ENV] },
      });
      integrations.method.update({
        integrationID: INTEGRATION_ID,
        method: { type: "key", label: "KI:connect API key" },
      });
    });

    // The active catalog. The provider transform reads it on every rebuild, so
    // a refresh plus ctx.provider.reload() republishes models without a restart.
    const catalog: { models: KiModel[]; embed: string | null } = {
      models: [],
      embed: FALLBACK_EMBED_MODEL,
    };

    // Discovery must use the same credential the model resolver uses for
    // inference: the active connection first (a stored /connect key wins over
    // the env var), env as the fallback. resolveToken trims: a pasted key with
    // surrounding whitespace is what the gateway 401s on.
    async function currentToken(): Promise<string | undefined> {
      const connection = await ctx.integration.connection
        .active(INTEGRATION_ID)
        .catch(() => undefined);
      const credential = connection
        ? await ctx.integration.connection.resolve(connection).catch(() => undefined)
        : undefined;
      return resolveToken(credential, process.env[TOKEN_ENV]);
    }

    let lastError = "";
    async function discover(): Promise<boolean> {
      const token = await currentToken();
      if (!token) return false;
      try {
        const live = await fetchLiveModels(token, baseURL, AbortSignal.timeout(FETCH_TIMEOUT_MS));
        lastError = "";
        // KI:connect reports no capability metadata; the bundled catalog fills
        // windows, caps and vision. Keep the live list only when it actually
        // found chat models — an empty or failed payload must not wipe the picker.
        if (live.chat.length === 0) return false;
        catalog.embed = live.embed ?? catalog.embed;
        if (catalogSignature(live.chat) === catalogSignature(catalog.models)) return false;
        catalog.models = live.chat;
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // One line per distinct failure: an offline TUI would otherwise log the
        // same error every tick.
        if (message !== lastError) {
          lastError = message;
          console.warn(`kiconnect: keeping the ${catalog.models.length}-model catalog; ${message}`);
        }
        return false;
      }
    }

    // Without a credential (fresh install, no /connect yet) publish the bundled
    // floor so the provider is at least visible; discovery replaces it as soon
    // as a key is reachable.
    if (catalog.models.length === 0) {
      catalog.models = [
        "gpt-5.5",
        "gpt-6-luna",
        "gpt-6-sol",
        "mistralai-mistral-small-4-119b-2603",
        "openai-gpt-oss-120b",
        "qwen-qwen3-8-27b",
      ].map((id) => modelFromId(id));
    }

    await discover();
    await ctx.provider.transform((providers) => {
      providers.add({
        info: {
          ...Provider.Info.empty(PROVIDER_ID),
          name: "KI:connect",
          activation: "auto",
          package: CHAT_PACKAGE,
          settings: { baseURL },
          integrationID: INTEGRATION_ID,
        },
        models: catalog.models.map(modelInfo),
      });
    });

    // embed: KI:connect has no /tokenize and no /v1/rerank, but its embedding
    // endpoint works and is the one extra capability worth exposing as a tool.
    await ctx.tool.transform((editor) => {
      editor.add({
        name: "embed",
        description:
          "Embed texts with the KI:connect embedding endpoint (default qwen3-embedding-8b, 4096 dimensions). Returns the dimension count and, per text, a preview of the vector; pass full=true when the complete vectors are needed. Use it to compare or cluster texts before spending a chat request on them.",
        input: {
          type: "object",
          properties: {
            texts: {
              type: "array",
              items: { type: "string" },
              minItems: 1,
              description: "The texts to embed",
            },
            model: {
              type: "string",
              description: "Embedding model id (default: the model this key can see)",
            },
            full: {
              type: "boolean",
              description: "Include the complete vectors in the result (default: previews only)",
            },
          },
          required: ["texts"],
        },
        async execute(input, context) {
          const { texts, model, full } = input as { texts?: string[]; model?: string; full?: boolean };
          const token = await currentToken();
          if (!token)
            return { content: `No KI:connect API key configured (/connect or ${TOKEN_ENV}).` };
          if (!texts || texts.length === 0) return { content: "Pass at least one text." };
          const modelId = model ?? catalog.embed ?? FALLBACK_EMBED_MODEL;
          try {
            const res = await fetch(`${baseURL.replace(/\/$/, "")}/embeddings`, {
              method: "POST",
              headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
              body: JSON.stringify({ model: modelId, input: texts }),
              signal: context.signal,
            });
            if (!res.ok) {
              const body = await res.text().catch(() => "");
              return { content: `Embedding failed: HTTP ${res.status} ${body.slice(0, 200)}` };
            }
            const payload = (await res.json()) as {
              model?: string;
              data?: Array<{ index?: number; embedding?: number[] }>;
            };
            const vectors = [...(payload.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
            const dimensions = vectors[0]?.embedding?.length ?? 0;
            const lines = vectors.map((vector, position) => {
              const embedding = vector.embedding ?? [];
              const norm = Math.sqrt(embedding.reduce((sum, value) => sum + value * value, 0));
              const preview = embedding.slice(0, 6).map((value) => value.toFixed(4)).join(", ");
              return `${position + 1}. [${preview}, ...] (dim ${embedding.length}, norm ${norm.toFixed(3)})`;
            });
            const content =
              `Embedded ${vectors.length} text(s) with ${payload.model ?? modelId} (${dimensions} dimensions):\n\n` +
              lines.join("\n") +
              (full ? "" : "\n\nPass full=true for the complete vectors.");
            return {
              content,
              // Full vectors travel as metadata: the model reads the preview,
              // tooling downstream can read the exact numbers.
              metadata: {
                model: payload.model ?? modelId,
                dimensions,
                embeddings: full ? vectors.map((vector) => vector.embedding ?? []) : undefined,
              },
            };
          } catch (error) {
            return { content: `Embedding failed: ${error instanceof Error ? error.message : String(error)}` };
          }
        },
      });
    });

    // Register the request-shape hooks (sanitize, trimAuth — see module scope)
    // for every place a request body gets built.
    const registrations = await Promise.all([
      ctx.session.hook("context", sanitize, { providerID: PROVIDER_ID }),
      ctx.session.hook("compaction", sanitize, { providerID: PROVIDER_ID }),
      ctx.session.hook("generate", sanitize, { providerID: PROVIDER_ID }),
      ctx.session.hook("title", sanitize, { providerID: PROVIDER_ID }),
      ctx.session.hook("http.request", trimAuth, { providerID: PROVIDER_ID }),
    ]);

    // /connect or a credential switch changes the key and the reachable
    // deployments, and the deployment set moves under a long-running TUI
    // anyway: re-discover on either and reload only if the catalog actually
    // moved. A bad key just keeps the last good catalog with a warning.
    const watch = new AbortController();
    let refreshing = false;
    async function refreshCatalog() {
      if (refreshing) return;
      refreshing = true;
      try {
        if (await discover()) await ctx.provider.reload();
      } catch (error) {
        console.warn("kiconnect: catalog refresh failed", error);
      } finally {
        refreshing = false;
      }
    }
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({ signal: watch.signal })) {
          if (event.type !== "credential.switched") continue;
          if (event.data.integrationID !== INTEGRATION_ID) continue;
          await refreshCatalog();
        }
      } catch (error) {
        if (!watch.signal.aborted) console.warn("kiconnect: credential watch stopped", error);
      }
    })();
    // unref: a pending refresh must not hold the process open, or a one-shot CLI
    // command hangs for ten minutes after it has printed its models.
    const refresh = setInterval(() => void refreshCatalog(), REFRESH_TTL_MS);
    refresh.unref?.();

    return async () => {
      clearInterval(refresh);
      watch.abort();
      await Promise.all(registrations.map((registration) => registration.dispose()));
    };
  },
});

function modelInfo(model: KiModel): Model.Info {
  const base = Model.Info.default(PROVIDER_ID, Model.ID.make(model.id));
  return {
    ...base,
    // The GPT-6 family only takes function tools on /v1/responses.
    package: driverFor(model.family),
    name: displayName(model.id),
    capabilities: {
      ...base.capabilities,
      input: model.vision ? ["text", "image"] : ["text"],
    },
    limit: { context: model.contextWindow, output: model.outputCap },
    // Every KI:connect backend accepts max_completion_tokens (measured); the
    // GPT family rejects max_tokens outright. Set it explicitly so the driver
    // never has to guess from the provider id.
    compatibility: { maxTokensField: "max_completion_tokens" },
    variants: variantsFor(model).map((variant) => ({
      id: Model.VariantID.make(variant.id),
      settings: { reasoningEffort: variant.reasoningEffort },
    })),
  };
}
