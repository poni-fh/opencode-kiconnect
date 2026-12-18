# opencode-kiconnect

KI:connect provider for [OpenCode](https://opencode.ai) v2. KI:connect is the NRW-wide
AI platform for universities ([chat.kiconnect.nrw](https://chat.kiconnect.nrw), operated by
RWTH Aachen). The plugin registers the gateway with the models, context ceilings, and
reasoning levels the service actually supports — measured against the live API, not copied
from docs.

- **Live catalog**: model ids differ per user group and institution, so `GET /v1/models` is
  the source of truth. A bundled fallback catalog (measured 2026-12-17) keeps the picker
  usable when discovery fails.
- **Measured context windows**: 256,000 (GPT-5.5 / GPT-6 Luna / GPT-6 Sol — the gateway
  caps below the 1,050,000 the OpenAI docs state), 262,144 (Mistral Small 4, Qwen3),
  131,072 (GPT-OSS 120B).
- **Per-family reasoning variants** that offer only the levels each backend accepts —
  a rejected level is an HTTP 400.
- **Responses-API routing**: the GPT-6 family rejects function tools on
  `/v1/chat/completions`; those models run through `@opencode/ai/providers/openai-compatible/responses`,
  where tool calls work.
- **embed tool**: KI:connect has no `/tokenize` and no rerank endpoint, but its embedding
  endpoint works (qwen3-embedding-8b, 4096 dimensions).
- **`/connect` or env authentication**, no plaintext token in the config file.

## Requirements

- OpenCode v2 with `@opencode/plugin` 2.1.4 or newer.
- Node.js 22 or newer.

## Install

```bash
opencode plugin add opencode-kiconnect
```

Or add it to `opencode.jsonc`:

```jsonc
{
  "plugins": ["opencode-kiconnect"]
}
```

For a local checkout, point the entry at the repo directory (after `npm install && npm run build`):

```jsonc
{
  "plugins": ["/absolute/path/to/opencode-ki-connect"]
}
```

## Authenticate

Either store a key through OpenCode:

```text
/connect -> KI:connect -> API key
```

Or export it before starting OpenCode:

```bash
export KICONNECT_API_KEY="your-kiconnect-api-key"
```

Get a key in the KI:connect web UI: click your name (bottom left) → **API-Schlüsselverwaltung**
→ **Schlüssel erstellen**. Virtual keys have a **one-month lifetime that renews
automatically** whenever you sign in to the web UI during that window, so regular use never
expires them; only keys left unused for a month lapse and need the **Rotieren** action.
`/connect` lets you swap the key without touching any config file.

The provider is `auto`-activated: it appears once OpenCode can see an env or `/connect`
connection. On first load the plugin queries `/v1/models` with that credential. If discovery
fails or returns no chat models, the bundled catalog is used and a warning is logged.
Switching the credential with `/connect` re-runs discovery without a restart.

## Use

Select **KI:connect** in the model picker. Models that reason expose variants such as
`low`, `medium`, `high`; picking no variant leaves the field unset, so the backend default
applies. The measured vocabulary per family:

| Family | Models | Levels offered |
| --- | --- | --- |
| GPT-6 | `gpt-6-luna`, `gpt-6-sol` (Responses driver) | `none`, `low`, `medium`, `high`, `xhigh`, `max` |
| GPT | `gpt-5.5` and friends | `none`, `low`, `medium`, `high`, `xhigh` |
| Mistral | `mistral-small-4-*` | `none`, `high` |
| gpt-oss | `openai-gpt-oss-120b` | `low`, `medium`, `high` (Harmony rejects `none`) |
| Qwen | `qwen-qwen3-*` | `none`, `low`, `medium`, `xhigh` (xhigh is the default) |
| Generic | unlisted families | `low`, `medium`, `high` (guess) |

Vision: GPT-5.5, the GPT-6 family, Mistral Small 4 and Qwen3 accept images (verified with
a solid-colour test image); GPT-OSS does not.

### embed

The plugin registers an `embed` tool: it sends texts to the gateway's `/v1/embeddings`
endpoint (default `qwen-qwen3-embedding-8b`, 4096 dimensions) and returns a preview per
vector. Pass `full: true` when the complete vectors are needed. Embedding endpoints never
appear in the model picker.

## Known gateway behaviour

Facts measured against the gateway (2026-12-17) that change how you should use this plugin:

- The GPT family (GPT-5.5, GPT-6) accepts `max_completion_tokens` only; `max_tokens` is a
  400. All other backends accept both. The plugin sets the field explicitly.
- `gpt-6-luna` / `gpt-6-sol` reject function tools on `/v1/chat/completions` with
  "use /v1/responses or set reasoning_effort to 'none'". The plugin routes them through
  the Responses API, where tool calls work.
- API requests count against the same limits as the web UI — there is no separate quota,
  and parallel requests per person are limited. A 429 means back off, not retry hot.
- Model ids are user-group specific (the RWTH docs warn ids differ per institution);
  unknown ids inherit their family's measured defaults.
- `/tokenize` and `/v1/rerank` do not exist on this gateway (404), so there is no
  count_tokens or rerank tool.

## Development

```bash
npm install
npm run typecheck
npm test          # builds dist/ and runs the catalog rule tests
npm run test:coverage # c8 report over dist/ (catalog rules ~99%, plugin wiring via test:live)
npm run test:live # checks the catalog against the real gateway; needs KICONNECT_API_KEY
```

Coverage uses c8 rather than Node's built-in `--experimental-test-coverage`: on Node 22.6
the built-in reporter crashes (TypeError reading 'line') on source-mapped modules once an
async function runs. `src/index.ts` stays low by design — the `setup()` wiring is covered
by `test:live` and a real OpenCode session, the hook logic by `test/hooks.test.mjs`.
CI runs `test:coverage` on every push and pull request, writes the c8 table to the workflow
run summary (`scripts/coverage-summary.mjs` → `$GITHUB_STEP_SUMMARY`), and uploads the lcov
HTML report as an artifact.

`npm audit` flags dev-only transitive deps (`glob`/`minimatch`/`tar` via `@opencode/util`
and `test-exclude`). The published package has no runtime dependencies, so consumers never
install them; upstream pins exclude the fixed versions, and the only automated fixes are
breaking downgrades — revisit when upstream repins.

To point a local OpenCode at the built plugin, use a **directory** entry in `plugins`
(a `.ts` file path is ignored with a warning); relative paths resolve against the config
file's directory.

## Related

- [opencode-kiconnect-status](https://github.com/e-kotov/opencode-kiconnect-status): a
  companion widget that shows which model actually answered and the hourly quota left.
  It observes the `kiconnect` provider id this plugin registers.

## Acknowledgements

Portions of this plugin (credential resolution, effort clamping, the catalog-signature
check, and the refresh/discovery scaffolding) are adapted from
[opencode-blablador](https://github.com/D3mianGianoz/blablador), MIT Licensed, Copyright
(c) 2026 the opencode-blablador authors. All KI:connect catalog data and measurements are
original to this project. See [LICENSE](./LICENSE) for the full notices.

Built with the assistance of an AI coding agent (OpenCode); all design decisions, gateway
measurements, and review by the author.

## Community

- [Contributing](CONTRIBUTING.md)
- [Accessibility](ACCESSIBILITY.md)
- [Security policy](SECURITY.md)
- [License](LICENSE)
