# yf-mcp

A small remote [MCP](https://modelcontextprotocol.io) server that gives AI assistants
(Claude and others) read-only access to Yahoo Finance market data. It runs as one
Vercel Function and wraps the MCP server that ships with
[yahoo-finance2](https://github.com/gadicc/yahoo-finance2).

Tools: `quote`, `quoteCombine`, `search`, `quoteSummary`, `chart`, `historical`,
`options`, `trendingSymbols`, `screener`, `recommendationsBySymbol`, `insights`,
`fundamentalsTimeSeries`.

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

## Japanese fund prices (optional)

Yahoo Finance has no prices for most Japanese mutual funds. Set the environment
variable `FUND_NAV_SOURCE=monex` to add a `fundNav` tool that returns a fund's latest
基準価額 by its 協会コード (the 8-character code from the Investment Trusts Association,
e.g. `0331418A`). It reads Monex Securities' public fund pages, so funds Monex doesn't
sell (SBI Asset Management's own funds, for example) are not available.

```json
{ "code": "0331418A", "name": "eMAXIS Slim 全世界株式(オール・カントリー)",
  "nav": 37156, "navPerUnit": 3.7156, "currency": "JPY", "date": "2026-12-04",
  "change": 32, "changePercent": 0.09, "source": "monex",
  "url": "https://fund.monex.co.jp/detail/0331418A" }
```

`nav` is yen per 10,000 units (口) and `date` is the 基準日. Up to 10 codes per call;
a code that fails gets an `error` field instead of stopping the others.

It is off by default because Monex's pages say their data is for the reader's own use
and may not be passed on to others. Turn it on only for a server you use yourself,
and don't republish the numbers.

Monex's CDN refuses some cloud servers (GitHub Actions runners get HTTP 403 even for
robots.txt). If yours is refused, `fundNav` returns that error for each code; it
doesn't try to get around the block.

## Develop

```
npm ci
npm test            # unit tests, no network
npm run test:live   # fetches real Monex pages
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
