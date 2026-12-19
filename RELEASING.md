# Releasing yf-mcp

A release is one pushed tag, `vX.Y.Z`. [`.github/workflows/release.yml`](.github/workflows/release.yml)
then:

1. runs the tests on Node 22, 24 and 26, and
   [`.github/scripts/check-release.mjs`](.github/scripts/check-release.mjs), which
   refuses the release unless the tag, `package.json`, `server.json`,
   `mcpb/manifest.json` and a dated `CHANGELOG.md` section all name the same version;
2. publishes the npm package with npm trusted publishing (no npm token is stored
   anywhere) and a provenance attestation, skipping this step if that version is
   already on npm;
3. builds the Docker image for linux/amd64 and linux/arm64, pushes it to
   `ghcr.io/ryya04/yf-mcp` as `X.Y.Z`, `X.Y` and `latest` (a prerelease gets only its
   own tag), with build provenance and an SBOM, then starts the pushed image and
   lists its tools;
4. packs the Claude Desktop bundle `yf-mcp-X.Y.Z.mcpb` and its SHA-256;
5. creates the GitHub release with that version's changelog section and the bundle
   attached;
6. publishes `server.json` to the MCP Registry (not for a prerelease), logging in with the workflow's GitHub
   OIDC identity.

Each job has only the permissions it needs: `id-token: write` for the npm and
registry jobs, `packages: write` for the Docker job, `contents: write` only for the
job that creates the release. Third-party actions are pinned to commit SHAs, and
Dependabot keeps them current.

## Releasing without npm

npm publishing is switched off until the repository variable `NPM_PUBLISH` is set to
`true` (Settings → Secrets and variables → Actions → Variables). While it is unset,
a tag runs the tests and checks, then publishes the Docker image, the Claude Desktop
bundle and the GitHub release. The npm job and the MCP Registry job, whose entry
points at the npm package, show as skipped.

For such a release, only step 4 of the setup below (protect release tags) is needed
first. Set the date in `CHANGELOG.md`, merge it, tag the merge commit on `main` and
push the tag, as in [Every later release](#every-later-release), then do setup step 7.

To start publishing to npm, do setup steps 1 to 3, publish the current version by
hand as in [The first release](#the-first-release) (from that version's tag rather
than `main`, and without tagging again), then set `NPM_PUBLISH` to `true`. The next
tag publishes to npm through the workflow, and the MCP Registry entry with it.

## One-time setup

Do these once, in this order. Steps 1 to 4 must be done before the first tag that
publishes to npm; see [Releasing without npm](#releasing-without-npm) for releases
before that.

1. **npm account.** Create one at npmjs.com if needed and turn on two-factor
   authentication (an authenticator app or security key). Check the name is still
   free: `npm view yf-mcp` should answer 404.
2. **First publish by hand.** npm only lets you set up trusted publishing for a
   package that already exists, so the first version is published from your own
   machine. See [The first release](#the-first-release) below.
3. **GitHub environment `npm`.** Repository Settings → Environments → New
   environment → `npm`. Under *Deployment branches and tags*, choose *Selected
   branches and tags* and add the tag rule `v*`. Optionally add yourself as a
   required reviewer, so every npm publish waits for your click.
4. **Protect release tags.** Settings → Rules → Rulesets → New tag ruleset, target
   `v*`, restrict creation, update and deletion to yourself (or to maintainers).
   Anyone who can push a `v*` tag can publish.
5. **Trusted publisher on npm**, when you are about to release the second version
   (see why under [The first release](#the-first-release)). On npmjs.com: the package
   → Settings → Trusted publishing → GitHub Actions, and enter exactly:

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
   authentication error (ENEEDAUTH) in the workflow.
6. **Stop token publishing.** Once the workflow has published once: the package →
   Settings → Publishing access → *Require two-factor authentication and disallow
   tokens*. Trusted publishing keeps working; leaked tokens no longer can.
7. **Container visibility.** After the first workflow run, open the `yf-mcp` package
   under your GitHub profile's Packages tab. If it is private, Package settings →
   Change visibility → Public, so `docker pull` works without logging in.

The MCP Registry needs no setup: the namespace `io.github.ryya04` is granted to
workflows in repositories owned by `ryya04` through GitHub OIDC.

## The first release

These steps are for the first version published to npm. Set `NPM_PUBLISH` to `true`
before pushing its tag.

Trusted publishing cannot be configured before the package exists, and a newly
created trusted publisher configuration expires if it is not used for a successful
publish within two days. So the first version goes to npm by hand, and the trusted
publisher is added just before the second release.

1. Set the release date in `CHANGELOG.md`: `## [0.4.0] - Unreleased` becomes
   `## [0.4.0] - YYYY-MM-DD`. Merge that to `main`.
2. From a fresh clone of `main`, with Node 22 or later and npm 10 or later:

   ```
   git clone https://github.com/ryya04/yf-mcp && cd yf-mcp
   npm ci
   npm test
   node .github/scripts/check-release.mjs v0.4.0
   npm pack --dry-run          # expect 18 files, about 85 kB
   npm login
   npm publish                 # asks for your 2FA code
   ```

   This version has no provenance attestation, because it was not built in CI. Every
   later version does.
3. Tag the same commit and push the tag:

   ```
   git tag -a v0.4.0 -m v0.4.0
   git push origin v0.4.0
   ```

   The workflow sees 0.4.0 is already on npm and skips that step, then publishes the
   Docker image, the bundle, the GitHub release and the MCP Registry entry.
4. Do one-time setup steps 7 (container visibility) now. Check the results as
   described under [After a release](#after-a-release).
5. In `README.md`, uncomment the npm badge, and remove the GitHub-install fallback
   lines that say they are only needed until the first release.

## Every later release

1. Pick the version. While the version is 0.x, bump the minor version (0.4 → 0.5)
   when an existing caller would see different output, and the patch version
   otherwise.
2. Write the version into all four places, and refresh the lockfile:

   ```
   npm version 0.4.1 --no-git-tag-version   # package.json and package-lock.json
   ```

   then edit `"version"` in `server.json` (twice: the server and its npm package) and
   in `mcpb/manifest.json`, and give the changelog section its heading
   `## [0.4.1] - YYYY-MM-DD`, with the link at the bottom of the file.
3. `node .github/scripts/check-release.mjs v0.4.1` must pass. Open a pull request,
   merge it once CI is green.
4. If this is the first release after 0.4.0, do one-time setup step 5 (trusted
   publisher) now, then step 6 after the workflow succeeds.
5. Tag the merge commit on `main` and push the tag:

   ```
   git checkout main && git pull
   git tag -a v0.4.1 -m v0.4.1
   git push origin v0.4.1
   ```

   If the `npm` environment has a required reviewer, approve the run in the Actions
   tab.

A prerelease (`v0.5.0-rc.1`) publishes to npm under the `next` dist-tag, gets only
its own Docker tag, is marked as a prerelease on GitHub, and is not published to the
MCP Registry, which would otherwise list it as the latest version.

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
