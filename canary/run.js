#!/usr/bin/env node
// Live canary: runs every tool through the real server against real Yahoo and
// checks the promises in README.md still hold. Not part of npm test.
//
//   npm run canary
//   node canary/run.js [--only id,id] [--json report.json | --json -]
//
// Exit codes:
//   0  every promise checked held
//   1  a promise broke (the report says which, and what Yahoo now does)
//   2  inconclusive: Yahoo rate-limited or blocked this runner, nothing broke
//   3  the canary itself failed to run
//
// About 30 requests, one at a time, two seconds apart (CANARY_DELAY_MS), and
// at most one retry per check that was blocked or failed, 20 seconds later
// (CANARY_RETRY_DELAY_MS).
// When GITHUB_STEP_SUMMARY is set, a Markdown report is appended to it.
import { appendFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { EXIT, formatMarkdown, formatText, runCanary } from "./runner.js";

async function main() {
  const { values } = parseArgs({ options: { only: { type: "string" }, json: { type: "string" } } });
  const number = (name, fallback) => (process.env[name] ? Number(process.env[name]) : fallback);
  const report = await runCanary({
    only: values.only ? values.only.split(",").map((s) => s.trim()).filter(Boolean) : [],
    delayMs: number("CANARY_DELAY_MS", 2000),
    retryDelayMs: number("CANARY_RETRY_DELAY_MS", 20000),
    log: (line) => process.stderr.write(`${line}\n`),
  });
  if (values.only && report.checks.length === 0) throw new Error(`No check matches --only ${values.only}`);
  process.stdout.write(`\n${formatText(report)}\n`);
  if (values.json === "-") process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else if (values.json) await writeFile(values.json, `${JSON.stringify(report, null, 2)}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, formatMarkdown(report));
  return report.exitCode;
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(`canary could not run: ${error?.stack ?? error}\n`);
  process.exitCode = EXIT.error;
}
