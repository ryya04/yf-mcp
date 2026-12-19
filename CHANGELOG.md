# Changelog

All notable changes to yf-mcp are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). While the version is
0.x, a minor release (0.3 to 0.4) can change what existing callers get back; those
changes are listed under **Breaking** in each release.

No version before 0.4.0 was published as a package. 0.2.0 is the version the server
reported to clients from 7 to 13 December 2026; it is reconstructed here from the git
history so the breaking changes in 0.4.0 have something to be measured against. The
server reported 0.3.0 for part of 13 December 2026 and 0.4.0 after that, both
unpublished; everything since 0.2.0 is listed under 0.4.0.

## [0.4.0] - Unreleased

The first release, published as a Docker image and a Claude Desktop bundle. The npm
package and the MCP Registry entry are ready and follow in a later release. Most of
the changes make results say when something is missing instead of leaving it out
quietly.

### Breaking

These change what a caller gets back without changing its call.

- `trendingSymbols` returns each symbol with its name, price and percent change.
  `count`, `jobTimestamp`, `startInterval` and `keyVersion` are gone from the result,
  and each call makes a second request to Yahoo. If that lookup fails, the symbols
  come back alone with a `note`.
- `quoteSummary` keeps the first 20 items of every list, such as insider
  transactions; `maxItems` (up to 500) raises the limit. The result can carry a
  top-level `note` that names the lists that were cut.
- `quoteSummary` removes the five income statement fields that Yahoo now sends as 0
  for every company in the statement history modules, and adds a `note` giving the
  `fundamentalsTimeSeries` call that has the full statements. Real zeros elsewhere,
  such as `totalRevenue` for a company with no revenue, are kept.
- `quote` answers in the order asked, with an `{symbol, error}` row for each symbol
  Yahoo leaves out or answers with a placeholder (unknown, delisted, or a share class
  written with a dot such as `BRK.B`). Before, such symbols were missing from the
  list, and one placeholder failed the whole call. A comma-separated string such as
  `"AAPL,MSFT"` is split into symbols, and the 50-symbol limit counts symbols after
  splitting.
- `recommendationsBySymbol` answers in the order asked, with an error row for each
  symbol Yahoo has nothing for, instead of returning fewer rows.
- `fundamentalsTimeSeries` returns an object with a `note` when Yahoo has no figures
  for the symbol and period, instead of a bare empty list.
- The HTTP health check (`?check=`) answers a symbol without a quote with an error
  row and status 200, instead of a 502 for the whole check. An empty or overlong
  `?check=` is a 400.
- `fundamentalsTimeSeries` returns one table, `{symbol, statement, type, currency,
  periods, lines}`, with periods newest first and each line named once, instead of a
  list of objects with over a hundred keys each. Only key lines come back unless
  `fields` names others or is `"all"`. A value Yahoo reports as 0 stays 0, and `null`
  means Yahoo has no value. `statement` and `period1` are optional, and
  `maxPeriods` defaults to 8.
- Quote rows and `quoteSummary` can carry a `note` about units (London prices in
  pence, market cap in pounds; likewise Johannesburg and Tel Aviv). Open, high, low
  and 52-week low that Yahoo sends as 0 next to a price above 0, as for Treasury
  yield indices, are removed with a `note`.
- `quote` rejects unknown names in `fields`, with close matches.
- `search` drops rows without a symbol, such as private companies.
- `chart` and `historical` fold Yahoo's extra row for "now" into the week, month or
  quarter bar it belongs to, instead of repeating the last period. `historical` gains
  an `adjclose` column, and `maxRows` defaults to 300, so a year of daily bars keeps
  its first day.
- A network failure is reported as `NetworkError: Could not reach Yahoo (...)` rather
  than `TypeError: fetch failed`, and a call that would have hung ends with
  `TimeoutError` after 20 seconds.

### Added

- `showChart`: an interactive price chart shown in the conversation through the MCP
  Apps extension, with ranges, volume, dividends and splits, drag to measure, and a
  phone layout. The assistant gets a summary of about 350 characters; the price rows
  go to the chart only. Over stdio, it is hidden from clients that cannot show it.
- `priceStats`: total and price return, annualised return and volatility, maximum
  drawdown, best and worst day, moving averages, and beta and correlation against a
  benchmark, for 1 to 10 symbols, computed on the server.
- `fundamentalsTimeSeries` reads trailing twelve months (`type: "trailing"`), which
  failed for every symbol before, and suggests close matches for unknown line names.
- Coping with Yahoo: a session Yahoo rejects is replaced and the call retried once;
  10-second timeouts per request with retries for network errors and 5xx; one
  20-second deadline per tool call (`YF_MCP_DEADLINE_MS`); at most 4 requests to
  Yahoo at once (`YF_MCP_CONCURRENCY`).
- A live canary (`npm run canary`) that checks the README's promises against real
  Yahoo, run nightly by a workflow, and a test that holds each tool's output under a
  size ceiling published in the README.
- The server instructions list the symbol forms Yahoo uses (`BRK-B`, `7203.T`,
  `^GSPC`, `EURJPY=X`, `BTC-USD`, `CL=F`).
- Ready to publish as the npm package `yf-mcp`, so that `npx -y yf-mcp` installs the
  released code without Git. Until it is on npm, `npx -y github:ryya04/yf-mcp` runs
  the same code from GitHub.
- A multi-arch (amd64, arm64) Docker image on `ghcr.io/ryya04/yf-mcp`, and a Claude
  Desktop bundle (`.mcpb`) attached to each GitHub release.
- An MCP Registry entry (`server.json`) as `io.github.ryya04/yf-mcp`, published along
  with the npm package.
- A release workflow that tests on Node 22, 24 and 26, checks that every published
  version number agrees, and publishes to npm with provenance through npm trusted
  publishing once the repository variable `NPM_PUBLISH` is `true`.
- `CONTRIBUTING.md`, `SECURITY.md`, `RELEASING.md`, issue and pull request templates.
- Notes and errors for missing data now name the next call: unknown-symbol errors
  point to `search`, a share class written with a dot (`BRK.B`) points to the hyphen
  spelling Yahoo uses (`BRK-B`) in every tool, `insights` and `quoteSummary` say when
  Yahoo has nothing or only a placeholder for a symbol, and an empty trending list
  says so.

### Changed

- Tool descriptions say which fields are percentages and which are fractions (for
  example `dividendYield`).
- `engines` accepts Node 22, 24 and 26 (it was 22 only). On Vercel this selects the
  newest of them.
- The server reads its version from `package.json`.

### Fixed

- One row the library's schema doesn't know no longer fails a whole `quote`,
  `screener` or `trendingSymbols` response; those rows go through the server's own
  shaping instead.
- Errors no longer blame the symbol for Yahoo's own failures, such as a failed
  session (crumb) fetch or an HTML error page. A web page from Yahoo is reported as
  one line with its status, never passed on whole.
- Rate-limit errors are recognised with or without a status code, and a rejected
  session gets its own hint.
- One field the library doesn't expect no longer fails a whole `quoteSummary`,
  `screener` or `insights` response. `insights` works again after Yahoo stopped
  sending the technical outlook.
- The session crumb no longer appears in logs, library log lines go to stderr instead
  of stdout, and the library no longer calls the npm registry on its own.
- `options` says when a date is not an expiry or a symbol has no options, instead of
  returning an empty chain; a search in a non-Latin script gets an error that asks
  for the English name.
- `showChart`'s summary no longer lets the assistant claim the chart was shown in
  apps that cannot show it.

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

[0.4.0]: https://github.com/ryya04/yf-mcp/compare/163bc06...v0.4.0
[0.2.0]: https://github.com/ryya04/yf-mcp/commits/163bc06
