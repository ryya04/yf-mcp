# yf-mcp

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
| `historical` | Daily, weekly or monthly prices, dividends or splits | `symbol`, `period1`, `period2`, `interval`, `events`, `maxRows` |
| `options` | Option chain for one expiry | `symbol`, `date`, `type`, `strikeWindowPct`, `fields` |
| `trendingSymbols` | Trending symbols in a region, with name and price | `region`, `count`, `lang` |
| `screener` | One of Yahoo's ready-made screens | `screen`, `count`, `lang`, `region` |
| `recommendationsBySymbol` | Similar symbols | `symbols` |
| `insights` | Outlook, valuation, reports, developments | `symbol`, `reportsCount` |
| `fundamentalsTimeSeries` | Statement figures over time | `symbol`, `statement`, `type`, `period1`, `period2` |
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
  most recent 250 rows by default (`maxRows` up to 2,000). When rows are cut, a `note`
  says so.
- `search`, `options`, `insights` and `quoteSummary` drop Yahoo's page furniture, such
  as HTML snippets, image links, upsells and cache hints, and `insights` keeps five
  items per list.
- `quoteSummary` keeps the first 20 items of every list, such as insider transactions
  (`maxItems` up to 500), in Yahoo's order. A `note` names the lists that were cut and
  how long they were.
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
- `fundamentalsTimeSeries` adds a `note` when Yahoo has no figures for the symbol and
  period, which is also how it answers an unknown symbol.
- The six statement history modules of `quoteSummary` are mostly empty at Yahoo, which
  sends 0 for five income statement fields it no longer fills. Those zeros are removed,
  and a `note` gives the `fundamentalsTimeSeries` call that has the full statements.
- `quoteSummary` adds a `note` naming any module asked for that Yahoo left out, and
  one when Yahoo has only a placeholder for the symbol.
- `screener` adds a `note` when a screen has no rows.
- `insights` adds a `note` when Yahoo has nothing on a symbol.
- Errors for an unknown symbol, a rate limit, a rejected session or an answer the
  library can't read end with what to do next. A web page from Yahoo is reported as
  one line, not passed on.

The shaping is in [`lib/lean.js`](lib/lean.js), and the error text in
[`lib/errors.js`](lib/errors.js).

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

## Run locally

Needs Node.js 22. Your MCP client starts the server itself, so there is nothing to
deploy and nothing to keep running.

**Claude Code:**

```
claude mcp add yahoo-finance -- npx -y github:ryya04/yf-mcp
```

**Claude Desktop** and other clients that read an `mcpServers` config:

```json
{
  "mcpServers": {
    "yahoo-finance": {
      "command": "npx",
      "args": ["-y", "github:ryya04/yf-mcp"]
    }
  }
}
```

Requests to Yahoo go out from your own connection, which Yahoo rate-limits less than
cloud servers. `npx` needs Git installed to fetch from GitHub, and it resolves the
dependencies itself rather than from `package-lock.json`. For the exact pinned versions,
clone the repo, run `npm ci`, and point your client at `node /path/to/yf-mcp/bin/yf-mcp.js`.

## How access works

The hosted versions (Vercel, Docker, Node) have no login. The endpoint lives at a
secret path:

```
https://<your-project>.vercel.app/api/mcp/<MCP_SECRET>
```

On Docker or Node the path is `/mcp/<MCP_SECRET>` instead. Any other path, or a wrong
secret, returns 404. Treat the full URL like a password: anyone who has it can use your server.

## Deploy to Vercel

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

**Docker:**

```
docker build -t yf-mcp .
docker run -p 3000:3000 -e MCP_SECRET=<MCP_SECRET> yf-mcp
```

**Node 22**, from a clone:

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

In Claude, add a custom connector with the full URL of your hosted server. Other MCP clients that
support Streamable HTTP work the same way.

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
  run `npx -y github:ryya04/yf-mcp --help` in a terminal to see any install error.

## Security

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

Requires Node.js 22. The three dependencies (yahoo-finance2, the MCP SDK and zod) are
pinned to exact versions and `package-lock.json` is committed, so a redeploy always
builds the same code. CI runs the tests on pushes to `main` and on every pull request.

Dependabot opens one pull request each week when dependencies have new versions, and
each month for GitHub Actions. The Docker image uses `node:22-alpine`, which picks up
the latest Node 22 release on every build; moving to a new Node major is a deliberate
change to the Dockerfile, `package.json` and CI together. Merge it once CI passes; with Vercel connected, that
merge deploys. To upgrade by hand, run `npm install <package>@<version>` and the tests.

The `quoteSummary` module and `fundamentalsTimeSeries` lists in `lib/tools.js` are
copied from yahoo-finance2. If an upgrade changes them, a test fails until the lists
are updated to match.

Most tests use a fake client. `test/real-client.test.js` runs the real yahoo-finance2
over a fake network instead, because the error hints in `lib/errors.js` depend on the
library's own wording. An upgrade that rewords its errors fails those tests.

## Notes

- This project is not affiliated with Yahoo. Data comes from Yahoo Finance's public
  endpoints through yahoo-finance2, may be delayed or missing, and is subject to
  Yahoo's terms. Use it for your own research, not as a data feed for others.
- Nothing here is investment advice.

## License

MIT
