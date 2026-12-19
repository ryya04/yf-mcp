#!/usr/bin/env node
// Checks that everything a release publishes agrees before anything is
// published: the tag, package.json, server.json (MCP Registry), the bundle
// manifest (mcpb/manifest.json) and CHANGELOG.md.
//
//   node .github/scripts/check-release.mjs v0.4.0
//
// With no tag it checks that the files agree with each other, using the
// version in package.json, and skips the changelog.
import { readFileSync } from "node:fs";
import { TOOLS } from "../../lib/tools.js";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const json = (path) => JSON.parse(read(path));

const pkg = json("package.json");
const server = json("server.json");
const manifest = json("mcpb/manifest.json");
const changelog = read("CHANGELOG.md");

const tag = process.argv[2];
const version = tag ? tag.replace(/^v/, "") : pkg.version;
const problems = [];
const expect = (actual, wanted, what) => {
  if (actual !== wanted) problems.push(`${what} is ${JSON.stringify(actual)}, expected ${JSON.stringify(wanted)}`);
};

if (tag && !/^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(tag)) {
  problems.push(`tag ${tag} is not vMAJOR.MINOR.PATCH`);
}
expect(pkg.version, version, "package.json version");
expect(server.version, version, "server.json version");
expect(manifest.version, version, "mcpb/manifest.json version");
expect(server.name, pkg.mcpName, "server.json name (must equal package.json mcpName)");

const npmPackages = (server.packages ?? []).filter((p) => p.registryType === "npm");
if (npmPackages.length === 0) problems.push("server.json lists no npm package");
for (const p of npmPackages) {
  expect(p.identifier, pkg.name, "server.json npm package identifier");
  expect(p.version, version, "server.json npm package version");
}

// The bundle manifest lists the tools for stores to show; it must name the
// tools the server really registers for the assistant. A tool only the chart
// widget calls (visibility ["app"]) is left out.
const forAssistant = (t) => !t.ui?.visibility || t.ui.visibility.includes("model");
const served = TOOLS.filter(forAssistant).map((t) => t.name).sort();
const listed = (manifest.tools ?? []).map((t) => t.name).sort();
expect(listed.join(","), served.join(","), "mcpb/manifest.json tool names");

// release-please writes the section when it prepares a release, so only a
// release (a tag) needs one. Its heading is "## [X.Y.Z](compare link) (date)";
// a hand-written "## [X.Y.Z] - date" is accepted too.
if (tag) {
  const heading = changelog.match(new RegExp(`^## \\[${version.replace(/\./g, "\\.")}\\](.*)$`, "m"));
  if (!heading) {
    problems.push(`CHANGELOG.md has no "## [${version}]" section`);
  } else if (!/^(\([^)]*\))? (- \d{4}-\d{2}-\d{2}|\(\d{4}-\d{2}-\d{2}\))$/.test(heading[1])) {
    problems.push(`CHANGELOG.md heading for ${version} has no date: "${heading[0]}"`);
  }
}

if (problems.length > 0) {
  console.error(`Release ${version} is not ready:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`Release ${version}: package.json, server.json and mcpb/manifest.json agree${tag ? ", and CHANGELOG.md has the section" : ""}.`);
