# yf-mcp

[![CI](https://github.com/ryya04/yf-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/ryya04/yf-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
<!-- After the first npm release, uncomment:
[![npm](https://img.shields.io/npm/v/yf-mcp)](https://www.npmjs.com/package/yf-mcp)
-->

A small [MCP](https://modelcontextprotocol.io) server that gives AI assistants
(Claude and others) read-only access to Yahoo Finance market data. It uses
[yahoo-finance2](https://github.com/gadicc/yahoo-finance2) to fetch the data and the
official MCP TypeScript SDK to serve it.

Run it three ways:

- **On your own computer**, over stdio, with no server and no secret. See [Run locally](#run-locally).
- **On Vercel**, as one Vercel Function. See [Deploy to Vercel](#deploy-to-vercel).
- **Anywhere that runs Docker or Node**, such as Render, Fly.io, Railway, Cloud Run or a
  VPS. See [Self-host with Docker or Node](#self-host-with-docker-or-node).

## Tools

Every tool takes plain, named arguments, checked before anything is sent to Yahoo. A
bad argument comes back as a tool error that says what is wrong. Dates are
`YYYY-MM-DD` (read as midnight UTC) or a full ISO 8601 date-time, and `period2`
defaults to now.

| Tool | What it returns | Arguments |
| --- | --- | --- |
| `quote` | Latest price and market data | `symbols`, `fields` |
| `search` | Symbols matching a name or ticker, with news | `query`, `quotesCount`, `newsCount`, `lang`, `region` |
| `quoteSummary` | Profile, statistics, earnings, holders, analyst trends | `symbol`, `modules`, `maxItems` |
| `chart` | Price history at any interval, with dividends and splits | `symbol`, `period1`, `period2`, `interval`, `includePrePost`, `events`, `maxRows` |
| `showChart` | Shows the user an interactive price chart; returns only a short summary | `symbol`, `range`, `interval` |
| `historical` | Daily, weekly or monthly prices, dividends or splits | `symbol`, `period1`, `period2`, `interval`, `events`, `maxRows` |
| `options` | Option chain for one expiry | `symbol`, `date`, `type`, `strikeWindowPct`, `fields` |
| `trendingSymbols` | Trending symbols in a region, with name and price | `region`, `count`, `lang` |
| `screener` | One of Yahoo's ready-made screens | `screen`, `count`, `lang`, `region` |
| `recommendationsBySymbol` | Similar symbols | `symbols` |
| `insights` | Outlook, valuation, reports, developments | `symbol`, `reportsCount` |
| `fundamentalsTimeSeries` | Income statement, balance sheet and cash flow over time, as a table | `symbol`, `statement`, `type`, `fields`, `maxPeriods`, `period1`, `period2` |
| `priceStats` | Return, risk, moving averages, beta and correlation, computed from daily prices | `symbols`, `benchmark`, `period1`, `period2`, `sma` |

`symbols` takes one symbol or a list of up to 50. The tool definitions are in
[`lib/tools.js`](lib/tools.js).

Results are kept small, because every byte lands in the assistant's context:

- Each result is sent once, as compact JSON text, with empty values left out, numbers
  rounded to drop float noise (at least seven significant digits, and never the digits
  before the decimal point) and dates as short ISO strings.
- `quote` and `screener` return key fields (price, change, volume, market cap,
  52-week range, P/E, dividend yield). Pass `fields` to `quote` for others.
- `chart` and `historical` return prices as a table of `columns` and `rows`, the
  most recent 300 rows by default (`maxRows` up to 2,000). When rows are cut, a `note`
  says so.
- `search`, `options`, `insights` and `quoteSummary` drop Yahoo's page furniture, such
  as HTML snippets, image links, upsells and cache hints, and `insights` keeps five
  items per list.
- `quoteSummary` keeps the first 20 items of every list, such as insider transactions
  (`maxItems` up to 500), in Yahoo's order. A `note` names the lists that were cut and
  how long they were.
- `fundamentalsTimeSeries` returns a table: the period end dates once (`periods`,
  newest first, up to 8 by default, `maxPeriods` up to 40) and each line once, with one
  value per period (`lines`). The currency is stated once; `units` names the lines that
  are share counts, per-share figures or fractions. By default it shows the key lines of
  the statement (revenue, gross profit, operating and net income, EPS, assets, debt, cash,
  operating cash flow, capital expenditure, free cash flow and so on); `otherFields` names
  every other line Yahoo has, and `fields` picks lines by name, or `"all"`. Leave
  `statement` out and it is picked from `fields`. For the four companies measured, all
  three annual statements came to 6 to 7 thousand characters, down from 19 to 29
  thousand.
- `trendingSymbols` returns each symbol with its name, price and percent change. This
  costs a second request to Yahoo; if that one fails, the symbols come back alone with
  a `note`.

Results also say when something is missing rather than leave it out quietly:

- `quote` answers in the order asked, with an error row for each symbol that has no
  quote, whether unknown or delisted. A quote Yahoo files under a different symbol
  comes last. Yahoo writes share classes with a hyphen, so `BRK.B` gets an error row
  that says to try `BRK-B`.
- `recommendationsBySymbol` answers in the order asked, with an error row for each
  symbol Yahoo has nothing for.
- `fundamentalsTimeSeries` reads Yahoo's own answer rather than the library's rows,
  which drop the currency and every value Yahoo reported as 0. So `null` means Yahoo
  has no value for that period and `0` means it reported 0; nothing is filled in or
  worked out. Default lines Yahoo has nothing for are listed in `noValues`; Yahoo
  currently sends no total revenue or EPS in these series, and a `note` then points to
  `quoteSummary`'s `earnings` module. A misspelled line name is an error that lists close
  matches, before Yahoo is asked. An empty answer (an unknown symbol, a fund, a period
  with no reports, or a trailing balance sheet, which Yahoo does not have) gets a `note`.
  Trailing figures now work: the library rejects every trailing answer, so its result
  check is skipped for this tool.
- The six statement history modules of `quoteSummary` are mostly empty at Yahoo, which
  sends 0 for five income statement fields it no longer fills. Those zeros are removed,
  and a `note` gives the `fundamentalsTimeSeries` call that has the full statements.
- `quoteSummary` adds a `note` naming any module asked for that Yahoo left out, and
  one when Yahoo has only a placeholder for the symbol.
- `screener` adds a `note` when a screen has no rows.
- A quote in a hundredth of a currency (London's pence, Johannesburg's cents, Tel
  Aviv's agorot) carries a `note` saying so, since Yahoo gives its market cap in the
  full unit.
- Yahoo sends 0 for the day's open, high and low and the 52-week low of Treasury
  yield indices and some others. With a price above zero those are removed, with a
  `note`.
- `quote` rejects an unknown name in `fields` and lists close matches.
- `search` leaves out the private companies Yahoo lists without a symbol, and names
  them when nothing else matched.
- `options` adds a `note` for a symbol with no options and for a date that is not an
  expiry, naming the nearest ones.
- Weekly, monthly and quarterly price tables fold the extra row Yahoo appends for "now"
  into the last period's row, so that row's close is the latest price.
- `insights` adds a `note` when Yahoo has nothing on a symbol.
- Errors for an unknown symbol, a rate limit, a rejected session, a timeout, a network
  failure or an answer the library can't read end with what to do next. A web page from Yahoo is reported as
  one line, not passed on.

The shaping is in [`lib/lean.js`](lib/lean.js) and, for statements,
[`lib/fundamentals.js`](lib/fundamentals.js), and the error text in
[`lib/errors.js`](lib/errors.js).

## Interactive chart

`showChart` is the one tool that shows something. In a client that supports
[MCP Apps](https://github.com/modelcontextprotocol/ext-apps), such as Claude, it
puts a price chart in the conversation:

![The price chart: AAPL over six months, with a stretch measured by dragging](docs/chart.png)

- **Ranges** 1D, 5D, 1M, 3M, 6M, YTD, 1Y, 5Y and Max, each with a bar size that suits it
  (5 minutes for a day, an hour for one to three months, a day for six months, a week or
  a month for the whole history,
  which goes back to the first trade). A switch is fetched by the chart itself and does
  not go through the assistant.
- **A smooth line** in the colour of the change it shows, with volume underneath,
  dividends and splits marked on the time axis, and a readout under the pointer. The
  curve passes through every price and never rises above or dips below the prices it
  joins.
- **Measure a stretch** by dragging across the chart: it shows the change and the
  percentage between the two points. On a touch screen, drag with one finger (a tap reads a single
  point, and a double tap clears it), or put down two. With the
  keyboard, move with the arrow keys, press Space at one end and move to the other.
- **Today's figures** under the chart: open, high, low, volume, the 52-week high and
  low, P/E and dividend yield, with a dash where Yahoo has none. They come from one
  quote request made with the chart, and never reach the assistant.
- **One day** is the latest trading day, so it still has a chart at the weekend. Its
  change is measured from the official previous close to the official close. Pre-market
  and after-hours trading are drawn in grey on either side, and the after-hours price is
  named under the change. For the other ranges the change is from the close before the
  first bar shown.
- **The heading** names the company, its symbol, exchange, market value and currency.
- **Fits the client**: its light or dark theme, fonts and colours, the reader's number
  and date formats, and the exchange's time zone. Up is green and down is red, except
  where the reader's language is Japanese, Chinese or Korean, where it is the other way
  round, as on local market sites. The labels are in English or Japanese.

The assistant asks for it when you ask to see a chart ("show me Toyota over five
years"). The other tools never show anything, so fetching numbers for an answer does
not fill the conversation with charts.

What the assistant gets back is a summary of about 350 characters: the range, the
close before its first bar, which the change is measured from, the last price, the
change, and the highest and lowest close.
The price rows go to the chart only, in the result's `_meta`, so they cost the assistant
nothing. When you switch range, the chart tells the client what it now shows, so a
follow-up question is about the right view.

The chart loads another range with `showChartData`, a tool marked for the chart alone:
a client that shows MCP Apps keeps it out of the assistant's tool list. Over HTTP a
client without MCP Apps lists it all the same, so it answers as `showChart` does, with
the summary as text and the rows in `_meta`.

The chart is one self-contained page of about 40 kB, served by this server as the
resource `ui://yf-mcp/chart-<digest>.html`. The digest is of the page itself, so a
client that keeps pages never shows an old one against a newer server. It loads nothing
from the network and needs no exception to the client's content security policy. In a client without MCP Apps,
`showChart` still returns its summary; over stdio both tools and the page are hidden
from clients that do not announce the extension.

## Price statistics

`priceStats` does the arithmetic on the server, so an assistant asked "how did NVDA do
against AMD and the S&P 500 this year, and how risky was it?" makes one call and gets
exact figures back, instead of reading hundreds of chart rows and adding them up itself.
For up to 10 symbols over the same period (default: the last year) it returns:

- the dates and number of closes used (`from`, `to`, `bars`), the `start` and `end`
  closes, and the period's `high` and `low` with their dates;
- `returnPct` (total return, with dividends), `priceReturnPct` (without dividends; a
  single symbol leaves it out when it equals `returnPct`) and `annualReturnPct`;
- `volatilityPct`, `maxDrawdownPct` with `drawdownPeak` and `drawdownTrough`, and the
  best and worst day;
- moving averages (`sma50`, `sma200` by default; `sma` picks others) and how far the last
  close is above or below each (`vsSma50Pct`);
- with `benchmark` (for example `^GSPC`): `beta` and `correlation` against it, and a row
  for the benchmark itself;
- the number of `dividends` and any `splits` in the period.

One symbol comes back as one object; several come back as a table of `columns` and
`rows`, with a `correlations` matrix between the symbols. A symbol Yahoo doesn't know gets
a `{symbol, error}` row in `errors`, and the others still come back. A figure that would
not mean anything, such as a volatility from five days, is left out, and the `note` says
which and why. A comparison of five stocks and a benchmark over a year is about 2,200
characters; one symbol is about 550. The same year as `chart` rows is about 18,000
characters per symbol.

How each figure is worked out (the code is in [`lib/analytics.js`](lib/analytics.js)):

- **Units.** Every field ending in `Pct` is in percent: `12.5` means 12.5%, with two
  decimals. Beta and correlation have two decimals. Prices keep the decimals Yahoo
  quotes them in. Each symbol is in its own currency (`currency`); nothing is converted,
  and a `note` says so when the currencies differ.
- **Bars.** Daily bars, each dated with its trading date in the exchange's own time
  zone. A bar with no price is skipped, never filled in, and the `note` counts them; the
  next return then runs from the close before it. When Yahoo sends a second bar for the
  same date (it does for the current session), the later one is kept. When the last bar's
  session is still open, the `note` says the end is the latest price, not a close.
- **Period.** `period1` and `period2` are inclusive dates. Returns are measured from the
  last close before `period1`, which is `from`, so a period starting 1 January counts the
  first trading day's move. A symbol with no earlier close (a new listing) starts from its
  first close in the period, with a `note`.
- **Adjusted closes.** Total return, annualised return, volatility, drawdown and best and
  worst day use Yahoo's adjusted closes, which take out splits and add back dividends.
  `start`, `end`, `priceReturnPct`, `high`, `low` and the moving averages use closes,
  which Yahoo adjusts for splits only, as charts and `quote`'s `fiftyDayAverage` do. If the
  two ever jump apart the way an unadjusted split would make them, the figures from closes
  are left out and the `note` says on which date.
- **Total return** = end / start − 1, on adjusted closes. **Annualised return** =
  (end / start)^(365.25 / D) − 1, where D is the calendar days from `from` to `to`; only
  when D is at least 357 (51 weeks), so a few months are never scaled up to a year.
- **Volatility** = sample standard deviation (divisor n − 1) of daily log returns
  ln(Pᵢ / Pᵢ₋₁), times √252, or √365 for crypto, which trades every day. Needs at least 20
  daily returns.
- **Maximum drawdown** = the lowest value of Pₜ / (highest P up to t) − 1, from `from` on.
  **Best and worst day** are the largest and smallest simple daily returns Pᵢ / Pᵢ₋₁ − 1,
  dated by the day they end on.
- **Moving average** SMAₙ = mean of the last n closes up to `to`, reaching back before
  `period1` as needed. Left out, with a `note`, when the symbol has fewer than n closes.
- **Beta and correlation** use daily log returns on the dates both series have a close:
  each return runs between two consecutive common dates, so a holiday in one market, or a
  crypto weekend, folds into the next common day. Correlation is Pearson's; beta is
  cov(symbol, benchmark) / var(benchmark). Each pair is aligned on its own, and needs at
  least 20 common returns. Markets that close at different times of day (Tokyo and New
  York) show lower same-day correlation than they really have, and the `note` says so.

## Checked promises

**Output size.** Each tool's result for a typical call, in characters of JSON,
next to what Yahoo sent for it. The answers were recorded from Yahoo on
2026-12-13 and are replayed through the real library and server by
[`test/budget.test.js`](test/budget.test.js), which fails when a result grows past
its ceiling. Raising a ceiling is a deliberate change to this table.

<!-- budget:start -->
| Call | What is asked | Yahoo sends | Server returns | Ceiling |
| --- | --- | ---: | ---: | ---: |
| `quote` | 5 symbols, default fields | 11,601 | 2,995 | 3,300 |
| `search` | "Toyota", defaults | 5,753 | 2,211 | 2,500 |
| `quoteSummary` | AAPL, default modules | 2,248 | 2,020 | 2,300 |
| `quoteSummary-broad` | AAPL, 5 modules incl. insiderTransactions | 34,778 | 9,979 | 11,000 |
| `chart` | AAPL, 6 months daily | 14,934 | 9,234 | 10,200 |
| `showChart` | AAPL, 6 months (summary; the rows go to the widget) | 15,658 | 343 | 400 |
| `historical` | AAPL, 1 year weekly | 7,132 | 3,836 | 4,300 |
| `options` | AAPL, nearest expiry, every strike | 30,599 | 22,154 | 24,400 |
| `options-narrow` | AAPL, calls within 10% | 30,599 | 7,331 | 8,100 |
| `trendingSymbols` | US, 5 symbols (2 requests) | 12,083 | 804 | 900 |
| `screener` | day_gainers, 5 rows | 16,092 | 3,085 | 3,400 |
| `recommendationsBySymbol` | AAPL | 252 | 216 | 300 |
| `insights` | AAPL, defaults | 46,163 | 4,941 | 5,500 |
| `fundamentalsTimeSeries` | AAPL income statement, 2 years quarterly | 32,898 | 1,941 | 2,200 |
| `priceStats` | 2 symbols against ^GSPC, 6 months | 48,969 | 1,031 | 1,200 |
<!-- budget:end -->

**Live canary.** The tests never touch Yahoo, so on their own they can't notice
when Yahoo changes what it sends. [`canary/run.js`](canary/run.js) runs every tool
through the real server against real Yahoo and checks that this README's promises
still hold: a real quote for each asset class, the error rows and notes for
unknown symbols and `BRK.B`, ISO dates, compact output, statement notes whose
`fundamentalsTimeSeries` calls return figures, and that Yahoo still sends the
false zeros the server removes. It checks shapes and rules, not prices. The
[Canary workflow](.github/workflows/canary.yml) runs it every night and on demand;
a broken promise turns the run red, with a report in its summary. A check that
fails is tried once more, so one odd answer from Yahoo is noted, not called broken. Run it yourself
with `npm run canary`. It makes about 30 requests, two seconds apart, and exits 0
when everything held, 1 when a promise broke, and 2 when Yahoo couldn't be reached
or blocked the runner, which proves nothing either way. GitHub's runners share
addresses that Yahoo often blocks, so a run from your own connection is the surer
check.

## Run locally

Needs Node.js 22 or later. Your MCP client starts the server itself, so there is
nothing to deploy and nothing to keep running. Requests to Yahoo go out from your own
connection, which Yahoo rate-limits less than cloud servers.

> **Not on npm yet.** The Docker image and the Claude Desktop bundle are published
> with each release, but the npm package `yf-mcp` is not yet. Until it is, replace
> `yf-mcp` with `github:ryya04/yf-mcp` in the commands below (`npx -y
> github:ryya04/yf-mcp`). That form needs Git, and it resolves dependencies itself
> rather than from `package-lock.json`.

**Claude Code:**

```
claude mcp add --scope user yahoo-finance -- npx -y yf-mcp
```

**Claude Desktop:** download `yf-mcp-<version>.mcpb` from the
[latest release](https://github.com/ryya04/yf-mcp/releases/latest) and open it with
Claude Desktop, which shows an install dialog. The bundle carries its dependencies and
runs on the Node.js that ships with Claude Desktop. Or add the server to
`claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/`,
Windows: `%APPDATA%\Claude\`) and restart Claude Desktop:

```json
{
  "mcpServers": {
    "yahoo-finance": {
      "command": "npx",
      "args": ["-y", "yf-mcp"]
    }
  }
}
```

The same `mcpServers` entry works in other clients that read one, such as Cursor
(`~/.cursor/mcp.json`) and Gemini CLI (`~/.gemini/settings.json`).

**VS Code:** add to `.vscode/mcp.json` in a workspace to share it with your team, or
run **MCP: Open User Configuration** from the Command Palette for all workspaces:

```json
{
  "servers": {
    "yahoo-finance": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "yf-mcp"]
    }
  }
}
```

**GitHub Copilot CLI:** add to `~/.copilot/mcp-config.json` for all workspaces,
or to `.mcp.json` at a workspace root to share it with your team:

```json
{
  "mcpServers": {
    "yahoo-finance": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "yf-mcp"],
      "tools": ["*"]
    }
  }
}
```

**Codex CLI:**

```
codex mcp add yahoo-finance -- npx -y yf-mcp
```

`npx -y yf-mcp` runs the newest release. To stay on one version, write
`yf-mcp@0.4.0` instead. Releases are published from GitHub Actions with npm
provenance (all but the first npm version), and their changes are listed in
[CHANGELOG.md](CHANGELOG.md). The package pins its three direct dependencies exactly,
but npm resolves their own dependencies at install time. For the exact versions in
`package-lock.json`, clone the repo, run `npm ci`, and point your client at
`node /path/to/yf-mcp/bin/yf-mcp.js`.

## How access works

The hosted versions (Vercel, Docker, Node) have no login. The endpoint lives at a
secret path:

```
https://<your-project>.vercel.app/api/mcp/<MCP_SECRET>
```

On Docker or Node the path is `/mcp/<MCP_SECRET>` instead. Any other path, or a wrong
secret, returns 404. Treat the full URL like a password: anyone who has it can use your server.

## Deploy to Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fryya04%2Fyf-mcp&project-name=yf-mcp&repository-name=yf-mcp&env=MCP_SECRET&envDescription=A%20long%20random%20string%2C%20for%20example%20from%20openssl%20rand%20-hex%2032.%20It%20becomes%20part%20of%20your%20server%27s%20URL.)

The button copies this repo to your GitHub account, asks for `MCP_SECRET` and
deploys. Your copy doesn't follow this repo's updates; pull them in yourself. To set
it up by hand instead:

1. Fork or clone this repo and import it as a new project on [Vercel](https://vercel.com).
2. Generate a long random secret:

   ```
   openssl rand -hex 32
   ```

3. Add it as the environment variable `MCP_SECRET` (Production), then deploy.
4. Check it works. This should return a JSON quote, or an error row for a symbol Yahoo
   has no quote for:

   ```
   curl "https://<your-project>.vercel.app/api/mcp/<MCP_SECRET>?check=AAPL"
   ```

Once the repo is connected to Vercel, every push to `main` deploys to production.

## Self-host with Docker or Node

**Docker**, with the published image (linux/amd64 and linux/arm64, from the first
release on):

```
docker run -p 3000:3000 -e MCP_SECRET=<MCP_SECRET> ghcr.io/ryya04/yf-mcp:0.4
```

`:0.4` follows patch releases of 0.4; `:0.4.0` pins one release and `:latest` follows
every release. Or build it from a clone:

```
docker build -t yf-mcp .
docker run -p 3000:3000 -e MCP_SECRET=<MCP_SECRET> yf-mcp
```

**Node 22 or later**, from a clone:

```
npm ci
MCP_SECRET=<MCP_SECRET> npm start
```

Either way the endpoint is `http://<host>:3000/mcp/<MCP_SECRET>`, and
`?check=AAPL,MSFT` on it returns a JSON quote for each, or an error row for a symbol
Yahoo has no quote for. `PORT` and `HOST` change where it listens.
Plain Node listens on `127.0.0.1` (this machine only) unless you set `HOST=0.0.0.0`;
the Docker image sets that for you.
Most hosts that take a Dockerfile (Render, Fly.io, Railway, Cloud Run) only need
`MCP_SECRET` set. Put it behind HTTPS before you use it from another machine, since
the secret is in the URL.

## Connect it

Use the full URL of your hosted server, `https://<host>/api/mcp/<MCP_SECRET>` on
Vercel or `https://<host>/mcp/<MCP_SECRET>` on Docker and Node.

- **Claude:** add a custom connector with the URL.
- **Claude Code:** `claude mcp add --transport http yahoo-finance <URL>`
- **Codex CLI:** `codex mcp add yahoo-finance --url <URL>`
- **VS Code:** a `servers` entry with `"type": "http"` and `"url": "<URL>"`, in the
  files named under [Run locally](#run-locally).
- **GitHub Copilot CLI:** an `mcpServers` entry with `"type": "http"` and
  `"url": "<URL>"`, in the files named under [Run locally](#run-locally).

Other clients that support Streamable HTTP work the same way. The URL contains the
secret, so it ends up in the client's configuration file; see
[SECURITY.md](SECURITY.md) for what the secret does and doesn't protect.

## When Yahoo misbehaves

Yahoo's endpoints are unofficial and sometimes slow, failing or strict. The server
copes on its own, the same way in every setup:

- **Sessions renew themselves.** Yahoo's data needs a cookie and a matching "crumb".
  When Yahoo rejects them, the call starts a new session and runs once more, so a
  stale session no longer needs a restart.
- **Requests time out and are retried.** Each request to Yahoo gets 10 seconds. A
  network error, a timeout or an HTTP 500, 502, 503 or 504 is tried up to three times
  in all, with a wait of up to a second between tries.
- **Rate limits are not hammered.** An HTTP 429 comes back at once, without retries,
  since Yahoo's limit lasts minutes and each retry counts against it. If Yahoo says how
  long to wait (`Retry-After`), the server waits up to 5 seconds, or else passes the
  wait on in the error.
- **Every call has a deadline**, 20 seconds by default, retries included. Past it, the
  call stops and the error says so.
- **At most 4 requests are in flight at once**, so an assistant that fires many calls
  together queues here rather than tripping Yahoo's rate limit.
- **Nothing is cached** except the session: every call asks Yahoo, so data is as fresh
  as Yahoo serves it. The session lives in memory, for the life of the process (on
  Vercel, of each warm instance).
- **Logs stay clean.** The server writes logs to stderr only (stdout carries the
  protocol under stdio), never logs the crumb, and contacts no host but Yahoo.

When retries run out or the deadline passes, the error says what was tried and what to
do next. Two environment variables tune this, for every way of running the server:

| Variable | Default | What it sets |
| --- | --- | --- |
| `YF_MCP_DEADLINE_MS` | `20000` | The longest one call may take, 1,000 to 300,000 ms. Keep it below your host's time limit for a request. |
| `YF_MCP_CONCURRENCY` | `4` | Requests to Yahoo in flight at once, 1 to 32. |

The code is in [`lib/resilience.js`](lib/resilience.js) and [`lib/client.js`](lib/client.js).

## Troubleshooting

- **Every request returns 404.** The path doesn't match `MCP_SECRET`. Check for a
  trailing slash (`.../<MCP_SECRET>/` doesn't match) and that the variable is set for
  the environment you're calling. Vercel only applies a changed variable after a
  redeploy.
- **`?check` returns 502.** Yahoo refused or failed the request. The body says why.
  Yahoo sometimes rate-limits cloud servers, so try again a little later.
- **The client can't connect.** Use the full URL including `/api/mcp/` (Vercel) or
  `/mcp/` (Docker and Node), and make sure the client supports Streamable HTTP.
- **A local client shows no tools.** Check that `node --version` is 22 or later, then
  run `npx -y yf-mcp --help` (before the first release, `npx -y
  github:ryya04/yf-mcp --help`) in a terminal to see any install error. GUI apps
  may not see the `npx` on your shell's `PATH`; if so, use the full path from
  `which npx` as the `command`.

## Security

[SECURITY.md](SECURITY.md) says how to report a vulnerability privately and what the
secret path does and doesn't protect. In short:

- Vercel's request logs, and most hosts' and proxies' logs, record the path, so anyone who can see the project's logs can
  see the secret. Keep the project to people you trust.
- To rotate the secret, set a new `MCP_SECRET`, redeploy, and update the URL in your
  MCP client. The old URL stops working with the redeploy.
- Every tool is read-only, but anyone with the URL can make requests that count
  against Yahoo's rate limits from your server's addresses.

## Develop

```
npm ci
npm test
```

Requires Node.js 22 or later; CI tests on 22, and the release workflow on 22, 24 and
26. [CONTRIBUTING.md](CONTRIBUTING.md) explains how the tests are written. The three
dependencies (yahoo-finance2, the MCP SDK and zod) are pinned to exact versions and `package-lock.json` is committed, so a redeploy always
builds the same code. The two development dependencies (esbuild and the MCP Apps SDK)
build and preview the chart, and a test rebuilds it; the server does not load them. CI
runs the tests on pushes to `main` and on every pull request.

The chart's sources are in `ui/`. `npm run build:ui` writes them into
`lib/ui/chart-html.js`, which is committed so that nothing is built at install time, and
`npm run ui:preview` shows the chart in a browser against live data. A test fails when
the committed file is not what the sources build to, so run `npm run build:ui` after
changing `ui/`, and on a pull request that updates esbuild.

Dependabot opens a pull request each week when dependencies have new versions (one for
the three the server runs on, one for the development ones), and each month for GitHub
Actions. The Docker image uses `node:22-alpine`, which picks up
the latest Node 22 release on every build; moving to a new Node major is a deliberate
change to the Dockerfile, `engines` in `package.json` and CI together (Vercel runs the
newest major that `engines` allows). Merge a Dependabot pull request once CI passes;
with Vercel connected, that merge deploys. To upgrade by hand, run
`npm install <package>@<version>` and the tests.

The `quoteSummary` module and `fundamentalsTimeSeries` lists in `lib/tools.js`, and
the statement line names in `lib/fundamentals.js`, are copied from yahoo-finance2. If
an upgrade changes them, a test fails until the lists are updated to match.

Most tests use a fake client. `test/real-client.test.js` runs the real yahoo-finance2
over a fake network instead, because the error hints in `lib/errors.js` depend on the
library's own wording. An upgrade that rewords its errors fails those tests.

The chart's look is written down in [`ui/DESIGN.md`](ui/DESIGN.md). `npm run ui:preview`
opens it in a small MCP Apps host at http://127.0.0.1:4173/, with live data (add
`-- --fixture` for recorded data), to try themes, locales and widths.

### Trying a change in Claude before it merges

The branch `preview` is there to be overwritten. Vercel serves whatever was pushed to it
last at one address that does not change, so a single connector in Claude can follow any
pull request:

```
https://<project>-git-preview-<team>.vercel.app/api/mcp/<MCP_SECRET>
```

Add that once as a custom connector with no sign-in, using the `MCP_SECRET` set for
Vercel's Preview environment. To try a pull request, force-push its branch onto
`preview` (`git push --force origin <branch>:preview`), wait for Vercel to build, and
open a new chat. Reconnect the connector only when the change adds or renames a tool;
a change to the chart page is picked up by itself.

It is one slot, shared by everyone who can push: `preview` shows the last pull request
pushed, so check that nobody is in the middle of trying theirs before you overwrite it.
Leave the branch out of any branch protection rule, or the force-push is refused.

## Notes

- This project is not affiliated with Yahoo. Data comes from Yahoo Finance's public
  endpoints through yahoo-finance2, may be delayed or missing, and is subject to
  Yahoo's terms. Use it for your own research, not as a data feed for others.
- Nothing here is investment advice.

## License

MIT
