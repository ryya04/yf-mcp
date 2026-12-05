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
