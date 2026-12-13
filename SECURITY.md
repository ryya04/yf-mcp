# Security policy

## Reporting a vulnerability

Please report security problems privately through GitHub: open the repository's
**Security** tab and choose **Report a vulnerability**
([direct link](https://github.com/ryya04/yf-mcp/security/advisories/new)). Only the
maintainers see the report. Please don't open a public issue, pull request or
discussion for a vulnerability.

Include what you found, how to reproduce it, and what an attacker could do with it.
The maintainer aims to answer within a week. Once a fix is released, the advisory
is published with credit to you, unless you'd rather stay anonymous.

## Supported versions

Fixes go into the latest release only. yf-mcp is 0.x, and there are no maintained
older lines.

## What the server protects, and what it doesn't

yf-mcp only reads public market data from Yahoo Finance. Every tool is read-only: no
tool writes files, runs commands, or sends anything to Yahoo but a data request. What
there is to protect is your hosted endpoint, your server's standing with Yahoo, and
whatever your MCP client does with the results.

### Local use (stdio)

Run by an MCP client on your own computer, the server opens no network port. It
speaks only to the client that started it, and makes outbound HTTPS requests to
Yahoo Finance. Your queries (the symbols and searches the assistant sends) go to
Yahoo from your own connection. yf-mcp itself sends no telemetry. The
yahoo-finance2 library it uses can also contact the npm registry to check for a
newer version of itself when it reports a response it could not validate.

### Hosted use (Vercel, Docker, Node): the secret in the URL

The HTTP endpoint has no login. Access is controlled by a secret path,
`/mcp/<MCP_SECRET>` (`/api/mcp/<MCP_SECRET>` on Vercel). This model:

**does**

- answer a wrong secret with 404. On Docker and Node every other path gets the
  same 404, so a scan can't tell a wrong secret from a missing server. On Vercel
  the function's plain 404 differs from Vercel's own 404 page, so a scan can learn
  that `/api/mcp/` exists, but not the secret;
- compare the secret in constant time (SHA-256 of both values, then
  `crypto.timingSafeEqual`), so response timing doesn't reveal how much of a guess
  was right or how long the secret is;
- read `MCP_SECRET` on every request, so a changed secret applies as soon as the
  host picks up the new value (on Vercel, after a redeploy);
- listen only on `127.0.0.1` when run with plain Node, unless you set `HOST`;
- refuse request bodies over 1 MB on the Docker and Node server.

**does not**

- keep the secret out of logs. The secret is part of the URL, and URLs are recorded
  by Vercel's request logs, most hosting platforms, reverse proxies, and some MCP
  clients' own logs and configuration files. Anyone who can read those can use your
  server.
- encrypt anything. The Docker image and the Node server speak plain HTTP. Put them
  behind HTTPS before you use them from another machine; over plain HTTP anyone on
  the network path can read the secret.
- tell users apart. Everyone with the URL has the same access, and there is no way
  to revoke one person's access except changing the secret for everyone.
- limit request rates. Anyone with the URL can make requests that count against
  Yahoo's rate limits for your server's IP addresses, and on Vercel against your
  function usage.
- authenticate with OAuth or any MCP client authorization flow.

If you need per-user access, revocation or audit logs, put the server behind a
gateway or proxy that provides them, and keep the secret path as a second layer.

Use a long random secret (`openssl rand -hex 32`). To rotate it, set a new
`MCP_SECRET`, redeploy, and update the URL in each client; the old URL stops working
with the redeploy.

### Results are untrusted text

Tool results contain text from Yahoo Finance, such as company descriptions and news
headlines, which neither Yahoo nor this server vouches for. Treat them like any web
content an assistant reads: they could contain instructions aimed at the model.
yf-mcp has no tools that act on the world, but other tools in the same client might.

## Supply chain

- The three runtime dependencies are pinned to exact versions, and
  `package-lock.json` is committed. Dependabot proposes updates; CI tests each one.
- npm releases after the first are published from GitHub Actions through npm trusted
  publishing, with a provenance attestation that ties the package to the commit and
  workflow that built it. Check it with `npm audit signatures` in a project that
  installs yf-mcp. The release process is in [RELEASING.md](RELEASING.md).
- Docker images on `ghcr.io/ryya04/yf-mcp` are built by the same workflow, with
  build provenance and an SBOM attached.
