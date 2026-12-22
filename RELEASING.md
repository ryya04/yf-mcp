# Releasing yf-mcp

Releases are automated with [release-please](https://github.com/googleapis/release-please).
Nobody edits a version number or the changelog by hand.

1. Every pull request is squash-merged with a [Conventional Commits](https://www.conventionalcommits.org/)
   title (`fix(quote): ...`, `feat: ...`, `feat!: ...`). The
   [PR title check](.github/workflows/pr-title.yml) enforces it.
2. On each push to `main`, [`.github/workflows/release.yml`](.github/workflows/release.yml)
   runs release-please, which keeps one pull request open, titled
   `chore(main): release X.Y.Z`. It works out the next version from the commits since
   the last release, writes it into `package.json`, `package-lock.json`,
   `server.json` (twice) and `mcpb/manifest.json`, and adds the `CHANGELOG.md`
   section. While the version is 0.x, a `!` (breaking) commit bumps the minor
   version (0.4 → 0.5), and `feat:` and `fix:` bump the patch version. `docs:`,
   `test:`, `ci:`, `build:` and `chore:` commits don't cause a release.
3. **To release, merge that pull request.** release-please tags the merge commit
   `vX.Y.Z` and creates the GitHub release with the changelog section. The same
   workflow run then:
   1. runs the tests on Node 22, 24 and 26, and
      [`.github/scripts/check-release.mjs`](.github/scripts/check-release.mjs), which
      refuses the release unless the tag, `package.json`, `server.json` and
      `mcpb/manifest.json` name the same version and `CHANGELOG.md` has a dated
      section for it;
   2. publishes the npm package with npm trusted publishing (no npm token is stored
      anywhere) and a provenance attestation, skipping this step if that version is
      already on npm. Only when the repository variable `NPM_PUBLISH` is `true`; see
      [Publishing to npm](#publishing-to-npm);
   3. builds the Docker image for linux/amd64 and linux/arm64, pushes it to
      `ghcr.io/ryya04/yf-mcp` as `X.Y.Z`, `X.Y` and `latest` (a prerelease gets only
      its own tag), with build provenance and an SBOM, then starts the pushed image
      and lists its tools;
   4. packs the Claude Desktop bundle `yf-mcp-X.Y.Z.mcpb` and its SHA-256, and
      attaches both to the GitHub release;
   5. publishes `server.json` to the MCP Registry, logging in with the workflow's
      GitHub OIDC identity. Only after an npm publish, and never for a prerelease.

Until you merge the release pull request, nothing is published; it just keeps
growing as more changes land on `main`. A push of a `vX.Y.Z` tag by hand runs the
same publishing jobs, for a release made outside release-please.

Each job has only the permissions it needs: `contents: write` and
`pull-requests: write` for release-please, `id-token: write` for the npm and
registry jobs, `packages: write` for the Docker job, and `contents: write` for the job
that attaches the bundle. Third-party actions are pinned to commit SHAs, and
Dependabot keeps them current.

## One-time setup

1. **Let Actions open pull requests.** Settings → Actions → General → Workflow
   permissions → tick *Allow GitHub Actions to create and approve pull requests*.
   Without it release-please cannot open its pull request.
2. **Squash merging with the title.** Settings → General → Pull Requests: allow
   *squash merging* only, with the default commit message *Pull request title* (or
   *title and description*). Then the title the check enforces is the commit
   release-please reads.
3. **Container visibility.** After the first release, open the `yf-mcp` package under
   your GitHub profile's Packages tab. If it is private, Package settings → Change
   visibility → Public, so `docker pull` works without logging in.

The release pull request is opened with the workflow's own token, so GitHub doesn't
run CI on it. That is expected: it only changes version numbers and the changelog,
and the release run tests the tagged commit on three Node versions before publishing.

## Publishing to npm

npm publishing is off until the repository variable `NPM_PUBLISH` is `true`
(Settings → Secrets and variables → Actions → Variables). While it is unset, a
release publishes the Docker image, the Claude Desktop bundle and the GitHub
release, and the npm and MCP Registry jobs show as skipped. To switch npm on, once:

1. **npm account.** Create one at npmjs.com and turn on two-factor authentication (an
   authenticator app or security key). Check the name is still free: `npm view yf-mcp`
   should answer 404.
2. **Publish the latest release by hand.** npm only lets you set up trusted
   publishing for a package that already exists. With Node 22 or later and npm 10 or
   later, replacing `X.Y.Z` with the latest release:

   ```
   git clone --branch vX.Y.Z https://github.com/ryya04/yf-mcp && cd yf-mcp
   npm ci
   npm test
   node .github/scripts/check-release.mjs vX.Y.Z
   npm pack --dry-run          # expect 18 files, about 85 kB
   npm login
   npm publish                 # asks for your 2FA code
   ```

   This version has no provenance attestation, because it was not built in CI. Every
   later version does.
3. **GitHub environment `npm`.** Settings → Environments → New environment → `npm`.
   Under *Deployment branches and tags*, choose *Selected branches and tags* and add
   the branch `main` (release-please releases run there) and the tag rule `v*`.
   Optionally add yourself as a required reviewer, so every npm publish waits for
   your click in the Actions tab.
4. **Trusted publisher on npm.** On npmjs.com: the package → Settings → Trusted
   publishing → GitHub Actions, and enter exactly:

   | Field | Value |
   | --- | --- |
   | Organization or user | `ryya04` |
   | Repository | `yf-mcp` |
   | Workflow filename | `release.yml` |
   | Environment name | `npm` |
   | Allowed actions | `npm publish` |

   Or from a terminal with npm 11.15 or later:
   `npm trust github yf-mcp --repo ryya04/yf-mcp --file release.yml --env npm --allow-publish`.
   npm does not check these values when you save them; a typo shows up as an
   authentication error (ENEEDAUTH) in the workflow. Do this shortly before the next
   release: a new configuration that is never used may expire.
5. **Set `NPM_PUBLISH` to `true`.** The next release publishes to npm and the MCP
   Registry from the workflow.
6. **Stop token publishing.** Once the workflow has published once: the package →
   Settings → Publishing access → *Require two-factor authentication and disallow
   tokens*. Trusted publishing keeps working; leaked tokens no longer can.
7. In `README.md`, uncomment the npm badge, and remove the note that says the package
   is not on npm yet.

The MCP Registry needs no setup: the namespace `io.github.ryya04` is granted to
workflows in repositories owned by `ryya04` through GitHub OIDC.

## Prereleases and choosing a version

A prerelease (`v0.5.0-rc.1`) publishes to npm under the `next` dist-tag, gets only
its own Docker tag, is marked as a prerelease on GitHub, and is not published to the
MCP Registry, which would otherwise list it as the latest version. To make one, or
to release a version other than the one release-please proposes, put
`Release-As: 0.5.0-rc.1` in the body of a commit on `main`; the release pull request
then proposes that version.

## After a release

- `npm view yf-mcp@X.Y.Z` shows the version; from the second release on, the npm
  page shows a provenance badge, and `npm audit signatures` in a project that
  installs it reports a verified attestation.
- `docker run --rm -e MCP_SECRET=test -p 3000:3000 ghcr.io/ryya04/yf-mcp:X.Y.Z`
  starts, and `curl "http://127.0.0.1:3000/mcp/test?check=AAPL"` returns a quote.
- `curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.ryya04/yf-mcp"`
  lists the version.
- The GitHub release has `yf-mcp-X.Y.Z.mcpb` attached; opening it in Claude Desktop
  offers to install it.

## If something fails

The workflow is safe to re-run from the Actions tab: the npm step skips a version
that is already published, and the other jobs only push what the tag describes.

- **No release pull request appears.** Check setup step 1 (Actions may open pull
  requests), and that the commits since the last release include a `feat:` or
  `fix:`; other types don't cause a release.

- **npm: ENEEDAUTH or 404 on publish.** The trusted publisher settings don't match
  the workflow: check the user, repository, `release.yml` and the `npm` environment,
  all case-sensitive, and that `repository.url` in `package.json` still points at
  this repository. A configuration older than two days that never published has
  expired; delete it and create it again.
- **MCP Registry: package validation failed.** The npm version must be published
  before the registry job runs, and `mcpName` in the published `package.json` must
  equal `name` in `server.json`.
- **MCP Registry: invalid audience.** `MCP_PUBLISHER_VERSION` in the workflow is too
  old; set it to a newer release of `modelcontextprotocol/registry`.
- **A bad version reached npm.** Publish a fixed patch version. Use
  `npm deprecate yf-mcp@X.Y.Z "reason"` rather than `npm unpublish`, which npm
  restricts after the first 72 hours and which breaks anyone who already installed
  it.

## Changing the package name

The npm name `yf-mcp` was free when this was written. If you prefer another, such
as the scoped `@ryya04/yf-mcp` (guaranteed yours) or `yf-mcp-server` (also free),
change it before the first publish in:

- `package.json`: `name` (then run `npm install --package-lock-only`);
- `server.json`: `packages[0].identifier`;
- `README.md` and this file: the `npx` commands, badge and links.

A scoped name also needs `"publishConfig": { "access": "public" }` in
`package.json`, or npm publishes it as private. The check script fails if
`package.json` and `server.json` disagree. The MCP Registry name
(`io.github.ryya04/yf-mcp`, in `mcpName` and `server.json`) and the Docker image
name (the repository name) don't depend on the npm name.
