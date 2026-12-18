# Contributing

Thanks for helping improve KI:connect support for OpenCode. Bug reports, fixes, and
documentation changes are welcome.

## Where to start

- **Found a bug in the plugin?** Open a
  [bug report](https://github.com/poni-fh/opencode-kiconnect/issues/new?template=bug.yml)
  with the exact request and the gateway's answer. Redact API keys from logs and payloads.
- **Problem with KI:connect itself?** Key issues, quota, model availability, or gateway
  errors belong with the KI:connect operators — the
  [IT Center FAQ](https://help.itc.rwth-aachen.de/service/1808737e10424937b76e564ed15d8028/faq/)
  lists who to contact. This repository only covers the OpenCode plugin.
- **Have an idea?** Open an issue before a large change so the shape can be agreed first.
- **Security issue?** Follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## Development

Requires Node.js 22 or later.

```sh
npm install
npm run typecheck
npm test               # builds dist/ and runs the offline suites; no token, no network
npm run test:coverage  # text table in the log; lcov + HTML report in coverage/
npm run test:live      # checks the catalog against the real gateway; needs KICONNECT_API_KEY
```

The offline suites must stay network-free. `test:live` makes real gateway calls and needs
a KI:connect API key from the web UI (click your name -> API-Schlüsselverwaltung); see
[SECURITY.md](SECURITY.md) for keeping it out of commits and issues.

The measured catalog values (context windows, output caps, effort vocabularies, family
mapping) live in `src/catalog.ts`; the comments there and the README tables explain where
they come from. Change them only with a measurement against the live gateway.

## Pull requests

- Branch from `main` and keep the change focused.
- Link the issue the change addresses, or say why there is none.
- Add or update tests for behavior changes.
- Make sure `npm test` and `npm run typecheck` pass.
- Fill in the pull request template; say what you tested live if the change touches the
  gateway contract.

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
