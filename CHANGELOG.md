# Changelog

All notable changes to yf-mcp are recorded here. From 0.4.0 on, each section is
written by [release-please](https://github.com/googleapis/release-please) from the
[Conventional Commits](https://www.conventionalcommits.org/) messages merged since
the release before, so a change is described by its commit subject. The project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). While the version is
0.x, a minor release (0.4 to 0.5) can change what existing callers get back; those
changes are listed under **⚠ BREAKING CHANGES** in each release.

No version before 0.4.0 was published as a package. 0.2.0 is the version the server
reported to clients from 7 to 13 December 2026; it is reconstructed here from the git
history so the breaking changes in 0.4.0 have something to be measured against. The
server reported 0.3.0 for part of 13 December 2026 and 0.4.0 after that, both
unpublished; everything since 0.2.0 is listed under 0.4.0.

## [0.2.0] - 2026-12-12

Never published. The version the server reported from the typed-inputs rewrite
until 0.3.0.

### Breaking

- Every tool takes typed, named arguments instead of free-form `queryOptions`:
  `quote` and `recommendationsBySymbol` take `symbols`, `screener` takes `screen`,
  `fundamentalsTimeSeries` takes `statement`, and dates are `YYYY-MM-DD` or ISO 8601
  date-times. `quoteCombine` is removed; use `quote`. `moduleOptions` is gone.
- Results are lean: each is sent once as compact JSON text with no
  `structuredContent`, empty values dropped, floats rounded and dates shortened.
  `chart` and `historical` return `{ columns, rows }`, the most recent 250 rows by
  default (`maxRows` up to 2,000). `quote` and `screener` return key fields unless
  `fields` is given. `chart` no longer offers the `earn` event.

### Added

- Run locally over stdio (`npx github:ryya04/yf-mcp`), or self-host over HTTP with
  `--http`, Docker or Node, alongside the Vercel function.
- `options` narrows a chain by `type`, `strikeWindowPct` and `fields`, and notes an
  empty strike window.
- CI runs the tests and builds and probes the Docker image; Dependabot groups
  updates per ecosystem.

### Fixed

- The secret in the URL is compared in constant time.
- Plain Node listens on 127.0.0.1 unless `HOST` is set, and serves only
  `/mcp/<secret>`.
- Impossible dates that come with a time, such as `2026-02-31T10:00:00Z`, are
  rejected instead of rolling over to March.
- Rounding keeps every digit before the decimal point.

### Before 0.2.0

The first deployment (19 November 2026) served yahoo-finance2's built-in MCP tools
from one Vercel function behind a secret path, with dependencies unpinned.

[0.2.0]: https://github.com/ryya04/yf-mcp/commits/163bc06
