# Contributing to yf-mcp

Thanks for helping. yf-mcp is small on purpose: thirteen read-only tools, three runtime
dependencies, and a test for every behaviour an agent relies on. The bar for a
change is that an agent using the server never gets a wrong number, a silent gap,
or an error it can't act on, and never pays tokens for data it didn't need.

Found a security problem? Don't open an issue; see [SECURITY.md](SECURITY.md).

## Set up

You need Node.js 22 or later and Git.

```
git clone https://github.com/ryya04/yf-mcp && cd yf-mcp
npm ci
npm test
```

`npm test` runs `node --test`. It never calls Yahoo, so it is fast, works offline and
gives the same answer every time. CI runs it on every pull request.

To try your change in a real client, point the client at your checkout instead of
the published package, for example in Claude Code:

```
claude mcp add yf-dev -- node /absolute/path/to/yf-mcp/bin/yf-mcp.js
```

or open the MCP Inspector, which lists the tools and lets you call them by hand:

```
npx @modelcontextprotocol/inspector node bin/yf-mcp.js
```

Those calls do reach Yahoo. Keep them few: Yahoo rate-limits by IP address.

## Where things are

| File | What it does |
| --- | --- |
| `lib/tools.js` | The tools: names, descriptions, zod input schemas, and the call each makes |
| `lib/lean.js` | Shapes results: drops empty values, rounds, cuts lists, adds `note`s and error rows |
| `lib/errors.js` | Turns library and Yahoo errors into text that says what to do next |
| `lib/server.js` | Registers the tools with the MCP SDK; the Streamable HTTP handler |
| `lib/handler.js` | The secret-path gate and the `?check=` health check |
| `lib/node-http.js` | Runs the same handler on plain `node:http` |
| `lib/client.js` | Creates the yahoo-finance2 client, the same way for every entry point |
| `bin/yf-mcp.js` | Command line: stdio by default, `--http` for HTTP |
| `api/mcp/[secret].js` | The Vercel function |

## Tests

There are two kinds, and most changes need both.

- **Fake client** (`test/server.test.js`, `test/lean.test.js`). The tool receives a
  stand-in for yahoo-finance2 that returns exactly what the test gives it. Use these
  for shaping, argument checks and notes.
- **Real client over a fake network** (`test/real-client.test.js`). The real
  yahoo-finance2 runs, but its `fetch` is replaced, so its own result validation,
  dropped rows and error wording are part of the test. Anything that depends on how
  the library behaves, rather than on what we do with its answer, belongs here. Copy
  the `callTool(name, args, routes)` helper: `routes` maps URL patterns to the
  `Response` Yahoo would send. Each call gets its own cookie jar, because the library
  otherwise shares one session between clients.

Base fake responses on what Yahoo really sends. If you captured a live response to
write a test, trim it to the fields that matter and say in the test what it stands
for. Never call Yahoo from `npm test`.

Read the library's source in `node_modules/yahoo-finance2/esm/src` before assuming
how it behaves. Its validation, logging and cookie handling have surprised us
before; the README and `test/real-client.test.js` record what we found.

Don't skip, weaken or delete an existing test to make a change pass. If a test is
wrong, fix it in its own commit and say why.

## How results should look

These are promises the README makes to every agent. A change that breaks one needs
a very good reason, written in the pull request.

- **One compact JSON text per result.** Empty values are left out, numbers are
  rounded to drop float noise, dates are short ISO strings.
- **Say when something is missing or cut.** An object gets a `note` string; a list
  gets an `{symbol, error}` row in the place of each symbol that has no answer, in
  the order asked. Never return fewer rows than were asked for without saying why.
- **Tell the agent the next call.** A note or error names what to do: the tool and
  arguments to try, the spelling Yahoo uses, or what to tell the user. "Try again
  later" on its own is not enough.
- **Write for a model.** Tool descriptions, notes and errors are read by a model:
  plain, exact and short. Name the argument and the value.
- **Small by default.** Every byte lands in the agent's context. New fields and
  longer lists go behind an argument unless almost every caller needs them.

## Dependencies

No new runtime dependency unless there is no reasonable alternative. If one is
needed, pin it to an exact version (no `^` or `~`), commit the updated
`package-lock.json`, and explain in the pull request why the standard library or an
existing dependency won't do. The same goes for development dependencies. Dependabot
proposes updates weekly.

## Commits and pull requests

- The pull request title uses [Conventional Commits](https://www.conventionalcommits.org/):
  `fix(quote): ...`, `feat: ...`, `docs:`, `test:`, `ci:`, `build:`, `chore:`. A
  change that gives existing callers different output is `feat!:` or `fix!:`, and
  the description says exactly what they will see. A check fails the pull request
  until the title follows this.
- Pull requests are squash-merged, so the title becomes the one commit on `main`, and
  release-please turns it into the changelog line and the next version number:
  `fix:` is a patch release, `feat:` too while the version is 0.x, and `!` a minor
  one. Write the title for a reader of the changelog. `docs:`, `test:`, `ci:`,
  `build:` and `chore:` don't appear in the changelog and don't cause a release.
- Don't edit `CHANGELOG.md` or a version number by hand; release-please does both in
  its release pull request (see [RELEASING.md](RELEASING.md)).
- One logical change per commit. The body says why, in plain sentences.
- Update `README.md` in the same pull request whenever behaviour changes.
- Match the code as it is: two-space indent, double quotes, small pure functions,
  and comments that say why rather than what.

The pull request template has a short checklist covering the above.

## Releases

Maintainers release by pushing a version tag; see [RELEASING.md](RELEASING.md).

## License

By contributing you agree that your contribution is licensed under the
[MIT License](LICENSE), like the rest of the project.
