// Live check against the real KI:connect gateway. Needs KICONNECT_API_KEY;
// skips (exit 0) without it, like the Blablador live test.
//
//   KICONNECT_API_KEY=... npm run test:live
//
// Verifies the catalog's assumptions: the models endpoint answers, every
// fallback model the key can see completes a tiny request, the Responses
// endpoint takes a tool call for the GPT-6 family, and the embedding endpoint
// returns vectors.
import {
  BASE_URL,
  FALLBACK_EMBED_MODEL,
  fetchLiveModels,
  isEmbeddingId,
} from "../dist/catalog.js";

const token = (process.env.KICONNECT_API_KEY ?? "").trim();
if (!token) {
  console.log("live: KICONNECT_API_KEY not set, skipping.");
  process.exit(0);
}

const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

async function post(path, body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

// 1) Discovery
const live = await fetchLiveModels(token, BASE_URL, AbortSignal.timeout(15_000));
check("GET /v1/models returns chat models", live.chat.length > 0, `${live.chat.length} chat, embed=${live.embed}`);
check("embedding endpoint separated", live.embed === null || isEmbeddingId(live.embed), String(live.embed));

const ids = new Set(live.chat.map((m) => m.id));

// 2) One tiny completion per fallback model the key can see
for (const model of live.chat) {
  const field = model.family === "gpt6" || model.family === "gpt" ? "max_completion_tokens" : "max_tokens";
  const { status, data } = await post("/chat/completions", {
    model: model.id,
    messages: [{ role: "user", content: "Say ok" }],
    [field]: 2000,
  });
  const content = data?.choices?.[0]?.message?.content;
  check(`chat completion ${model.id}`, status === 200 && typeof content === "string", `HTTP ${status}`);
}

// 3) GPT-6 family: tool call through /v1/responses (chat completions rejects tools)
const gpt6 = live.chat.find((m) => m.family === "gpt6");
if (gpt6) {
  const { status, data } = await post("/responses", {
    model: gpt6.id,
    max_output_tokens: 2000,
    input: "What is the weather in Aachen? Use the tool.",
    tools: [
      {
        type: "function",
        name: "get_weather",
        description: "Get weather for a city",
        parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
      },
    ],
  });
  const call = (data?.output ?? []).find((item) => item.type === "function_call");
  check(`responses tool call ${gpt6.id}`, status === 200 && call?.name === "get_weather", `HTTP ${status}`);
}

// 4) Embeddings
const embedModel = live.embed ?? FALLBACK_EMBED_MODEL;
const known = ids.has(embedModel) || live.embed !== null;
if (known || ids.size > 0) {
  const { status, data } = await post("/embeddings", { model: embedModel, input: "hello" });
  const dims = data?.data?.[0]?.embedding?.length;
  check(`embeddings ${embedModel}`, status === 200 && typeof dims === "number" && dims > 0, `HTTP ${status}, dims=${dims}`);
}

console.log(failures === 0 ? "\nlive: all checks passed." : `\nlive: ${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
