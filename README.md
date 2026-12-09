# yf-mcp

A small remote [MCP](https://modelcontextprotocol.io) server that gives AI assistants
(Claude and others) read-only access to Yahoo Finance market data. It runs as one
Vercel Function and uses [yahoo-finance2](https://github.com/gadicc/yahoo-finance2) to
fetch the data.

## Tools

Every tool takes plain, named arguments, checked before anything is sent to Yahoo.
Dates are `YYYY-MM-DD`.

| Tool | What it returns | Arguments |
| --- | --- | --- |
| `quote` | Latest price and market data | `symbols`, `fields` |
| `search` | Symbols matching a name or ticker, with news | `query`, `quotesCount`, `newsCount`, `lang`, `region` |
| `quoteSummary` | Profile, statistics, statements, holders, analyst trends | `symbol`, `modules` |
| `chart` | Price history at any interval, with dividends and splits | `symbol`, `period1`, `period2`, `interval`, `includePrePost`, `events`, `maxRows` |
| `historical` | Daily, weekly or monthly prices, dividends or splits | `symbol`, `period1`, `period2`, `interval`, `events`, `maxRows` |
| `options` | Option chain for one expiry | `symbol`, `date` |
| `trendingSymbols` | Trending symbols in a region | `region`, `count`, `lang` |
| `screener` | One of Yahoo's ready-made screens | `screen`, `count`, `lang`, `region` |
| `recommendationsBySymbol` | Similar symbols | `symbols` |
| `insights` | Outlook, valuation, reports, developments | `symbol`, `reportsCount` |
| `fundamentalsTimeSeries` | Statement figures over time | `symbol`, `statement`, `type`, `period1`, `period2` |

`symbols` takes one symbol or a list of up to 50. The tool definitions are in
[`lib/tools.js`](lib/tools.js).

Results are kept small, because every byte lands in the assistant's context:

- Each result is sent once, as compact JSON, with empty values left out, prices
  rounded to drop float noise (at least seven significant digits, never touching the
  digits before the decimal point) and dates as short ISO strings.
- `quote` and `screener` return key fields (price, change, volume, market cap,
  52-week range, P/E, dividend yield). Pass `fields` to `quote` for others.
- `chart` and `historical` return prices as a table of `columns` and `rows`, the
  most recent 250 rows by default (`maxRows` up to 2,000).
- `search`, `options` and `insights` drop Yahoo's page furniture, such as HTML
  snippets, image links and upsells, and `insights` keeps five items per list.

The shaping is in [`lib/lean.js`](lib/lean.js).

## How access works

There is no login. The endpoint lives at a secret path:

```
https://<your-project>.vercel.app/api/mcp/<MCP_SECRET>
```

Any other path returns 404. Treat the full URL like a password: anyone who has it can
use your server.

## Deploy

1. Fork or clone this repo and import it as a new project on [Vercel](https://vercel.com).
2. Generate a long random secret:

   ```
   openssl rand -hex 32
   ```

3. Add it as the environment variable `MCP_SECRET` (Production), then deploy.
4. Check it works. This should return a JSON quote:

   ```
   curl "https://<your-project>.vercel.app/api/mcp/<MCP_SECRET>?check=AAPL"
   ```

## Connect it

In Claude, add a custom connector with the full URL above. Other MCP clients that
support Streamable HTTP work the same way.

## Develop

```
npm ci
npm test
```

Requires Node.js 22. The dependency is pinned and `package-lock.json` is committed, so
a redeploy always builds the same code. Upgrade on purpose with `npm install
yahoo-finance2@<version>` and run the tests.

## Notes

- This project is not affiliated with Yahoo. Data comes from Yahoo Finance's public
  endpoints through yahoo-finance2, may be delayed or missing, and is subject to
  Yahoo's terms. Use it for your own research, not as a data feed for others.
- Nothing here is investment advice.

## License

MIT
