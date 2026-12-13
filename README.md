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
| `historical` | Daily, weekly or monthly prices, dividends or splits | `symbol`, `period1`, `period2`, `interval`, `events`, `maxRows` |
| `options` | Option chain for one expiry | `symbol`, `date`, `type`, `strikeWindowPct`, `fields` |
| `trendingSymbols` | Trending symbols in a region, with name and price | `region`, `count`, `lang` |
| `screener` | One of Yahoo's ready-made screens | `screen`, `count`, `lang`, `region` |
| `recommendationsBySymbol` | Similar symbols | `symbols` |
| `insights` | Outlook, valuation, reports, developments | `symbol`, `reportsCount` |
| `fundamentalsTimeSeries` | Statement figures over time | `symbol`, `statement`, `type`, `period1`, `period2` |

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

## Run locally

Needs Node.js 22 or later. Your MCP client starts the server itself, so there is
nothing to deploy and nothing to keep running. Requests to Yahoo go out from your own
connection, which Yahoo rate-limits less than cloud servers.

> **Before the first release.** The npm package `yf-mcp`, the Docker image and the
> Claude Desktop bundle exist only once 0.3.0 is published. Until then, replace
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

**VS Code (GitHub Copilot):** add to `~/.copilot/mcp-config.json` for all workspaces,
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
`yf-mcp@0.3.0` instead. Releases are published from GitHub Actions with npm
provenance (from 0.3.1 on), and their changes are listed in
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
docker run -p 3000:3000 -e MCP_SECRET=<MCP_SECRET> ghcr.io/ryya04/yf-mcp:0.3
```

`:0.3` follows patch releases of 0.3; `:0.3.0` pins one release and `:latest` follows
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
- **VS Code (GitHub Copilot):** an `mcpServers` entry with `"type": "http"` and
  `"url": "<URL>"`, in the files named under [Run locally](#run-locally).

Other clients that support Streamable HTTP work the same way. The URL contains the
secret, so it ends up in the client's configuration file; see
[SECURITY.md](SECURITY.md) for what the secret does and doesn't protect.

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
builds the same code. CI runs the tests on pushes to `main` and on every pull request.

Dependabot opens one pull request each week when dependencies have new versions, and
each month for GitHub Actions. The Docker image uses `node:22-alpine`, which picks up
the latest Node 22 release on every build; moving to a new Node major is a deliberate
change to the Dockerfile, `engines` in `package.json` and CI together (Vercel runs the
newest major that `engines` allows). Merge a Dependabot pull request once CI passes;
with Vercel connected, that merge deploys. To upgrade by hand, run
`npm install <package>@<version>` and the tests.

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
