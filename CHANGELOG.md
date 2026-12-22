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

## [0.4.2](https://github.com/ryya04/yf-mcp/compare/v0.4.1...v0.4.2) (2026-12-22)


### Tests

* read the expected version from package.json ([#35](https://github.com/ryya04/yf-mcp/issues/35)) ([155beb4](https://github.com/ryya04/yf-mcp/commit/155beb4f88261ab46c5e6a3229ac386f7c67d6c6))

## [0.4.1](https://github.com/ryya04/yf-mcp/compare/v0.4.0...v0.4.1) (2026-12-22)


### Bug Fixes

* **showChart:** keep the summary under its 400-character limit ([#33](https://github.com/ryya04/yf-mcp/issues/33)) ([01b3bbc](https://github.com/ryya04/yf-mcp/commit/01b3bbcf5c5a27af2129b2cbb251016d9052a077))

## [0.4.0](https://github.com/ryya04/yf-mcp/compare/v0.3.0...v0.4.0) (2026-12-22)


### ⚠ BREAKING CHANGES

* **fundamentalsTimeSeries:** return one table with periods newest first and key lines by default; fields names others or "all", 0 stays 0 and null means no value, and trailing twelve months works
* **trendingSymbols:** return each symbol with its name, price and percent change
* **quoteSummary:** keep the first 20 items of every list, with maxItems to raise it, and a note naming the lists that were cut
* **quote:** answer in the order asked, with an error row for each symbol Yahoo leaves out or answers with a placeholder (such as BRK.B), and split "AAPL,MSFT" into symbols
* **quote:** note units such as London prices in pence, remove false zeros such as Treasury yield ranges, and reject unknown field names with close matches
* **quoteSummary:** remove the income statement fields Yahoo sends as 0, with a note pointing to fundamentalsTimeSeries
* **recommendationsBySymbol:** answer in the order asked, with an error row for each symbol Yahoo has nothing for
* **chart:** fold Yahoo's extra row for now into its week, month or quarter bar; historical gains adjclose and keeps 300 rows by default
* **search:** drop rows without a symbol, and ask for the English name when a search in another script finds nothing
* **client:** report NetworkError and TimeoutError instead of fetch failed or a call that hangs
* **health:** answer a symbol without a quote with an error row and status 200, and an empty or overlong check with 400

### Features

* accept Node 22, 24 and 26, and publish each release as a Docker image and a Claude Desktop bundle ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **client:** replace a session Yahoo rejects, retry network errors and 5xx, and give each tool call one deadline (YF_MCP_DEADLINE_MS) and at most 4 requests at once (YF_MCP_CONCURRENCY) ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **fundamentalsTimeSeries:** return one table with periods newest first and key lines by default; fields names others or "all", 0 stays 0 and null means no value, and trailing twelve months works ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* notes and errors for missing data name the next call, and the server instructions list Yahoo's symbol forms ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **priceStats:** add return, volatility, drawdown, moving averages, beta and correlation for 1 to 10 symbols, computed on the server ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **quoteSummary:** keep the first 20 items of every list, with maxItems to raise it, and a note naming the lists that were cut ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **showChart:** show an interactive price chart in the conversation, with ranges, volume, dividends and splits, drag to measure and a phone layout; the assistant gets a short summary and the rows go to the chart only ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **trendingSymbols:** return each symbol with its name, price and percent change ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))


### Bug Fixes

* **chart:** fold Yahoo's extra row for now into its week, month or quarter bar; historical gains adjclose and keeps 300 rows by default ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **client:** keep the session crumb out of logs, send library logs to stderr, and stop the library calling the npm registry ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **client:** report NetworkError and TimeoutError instead of fetch failed or a call that hangs ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **errors:** stop blaming the symbol for Yahoo's own failures, and recognise rate limits with or without a status code ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **health:** answer a symbol without a quote with an error row and status 200, and an empty or overlong check with 400 ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* one field the library doesn't expect no longer fails a whole quote, quoteSummary, screener, trendingSymbols or insights response, so insights works again without the technical outlook ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **options:** say when a date is not an expiry or a symbol has no options ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **quote:** answer in the order asked, with an error row for each symbol Yahoo leaves out or answers with a placeholder (such as BRK.B), and split "AAPL,MSFT" into symbols ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **quote:** note units such as London prices in pence, remove false zeros such as Treasury yield ranges, and reject unknown field names with close matches ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **quoteSummary:** remove the income statement fields Yahoo sends as 0, with a note pointing to fundamentalsTimeSeries ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **recommendationsBySymbol:** answer in the order asked, with an error row for each symbol Yahoo has nothing for ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **search:** drop rows without a symbol, and ask for the English name when a search in another script finds nothing ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))
* **showChart:** stop the assistant from claiming the chart was shown in apps that cannot show it ([f7e577c](https://github.com/ryya04/yf-mcp/commit/f7e577c47d8ec6a18ed2a0f4fe5a18d90b538bc6))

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
