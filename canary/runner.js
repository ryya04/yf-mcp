// Runs the checks one at a time, spaced out, and sorts each into held,
// broken, or inconclusive (Yahoo turned this runner away). Formats the result
// for a person (text, Markdown) and for a machine (JSON).
import { readFileSync } from "node:fs";
import { createClient } from "../lib/client.js";
import { createHandler } from "../lib/handler.js";
import { buildChecks, checkLean } from "./checks.js";
import { createRunner, isBlockingStatus, quietConsole, tapFetch } from "./harness.js";

export const EXIT = { pass: 0, fail: 1, inconclusive: 2, error: 3 };

// Words lib/errors.js uses when Yahoo refused the request rather than
// answered it. A tool error with one of these is a block, not a broken promise.
const HARD_BLOCK_WORDS = /rate-limiting this server|refused to start a session|rejected this server's session/;
const SOFT_BLOCK_WORDS = /not serving data right now|answered with a web page/;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function libraryVersion() {
  try {
    return JSON.parse(readFileSync(new URL("../node_modules/yahoo-finance2/package.json", import.meta.url))).version;
  } catch {
    return "unknown";
  }
}

// What, in one attempt's requests, says Yahoo turned us away. A "hard" block
// (rate limit, refusal, no network) is about this runner. A "soft" one (a web
// page or a 5xx from a data endpoint) may be an outage, or an endpoint Yahoo
// moved: it only counts as a block when no other check got through.
export function blockedBy(requests) {
  const hit = requests.find((r) => r.error || isBlockingStatus(r.status) || r.html);
  if (!hit) return undefined;
  const where = hit.url.replace(/\?.*$/, "");
  if (hit.error) return { kind: "hard", reason: `${hit.error} (${where})` };
  const soft = hit.html || hit.status >= 500;
  return { kind: soft && hit.status !== 999 ? "soft" : "hard", reason: `HTTP ${hit.status}${hit.html ? " web page" : ""} from ${where}` };
}

function blockedByToolError(texts) {
  const hard = texts.find((text) => HARD_BLOCK_WORDS.test(text));
  if (hard) return { kind: "hard", reason: hard };
  const soft = texts.find((text) => SOFT_BLOCK_WORDS.test(text));
  return soft ? { kind: "soft", reason: soft } : undefined;
}

function collector() {
  const problems = [];
  const observations = [];
  const t = {
    ok(condition, message) {
      if (!condition) problems.push(message);
      return Boolean(condition);
    },
    fail(message) {
      problems.push(message);
    },
    equal(actual, expected, label) {
      const a = JSON.stringify(actual);
      const e = JSON.stringify(expected);
      return t.ok(a === e, `${label}: expected ${e}, got ${a}`);
    },
    observe(message) {
      observations.push(message);
    },
  };
  return { t, problems, observations };
}

/**
 * Runs every check. Options:
 * - delayMs: pause before each request after the first (default 2000)
 * - retryDelayMs: pause before the one retry of a blocked or failed check (default 20000)
 * - only: check ids to run, or all when empty
 * - inject: (url, init) => Response, answers instead of the network (tests)
 * - now: the time checks treat as now
 */
export async function runCanary({ delayMs = 2000, retryDelayMs = 20000, only = [], inject, now = Date.now(), log = () => {} } = {}) {
  const tap = tapFetch({ inject });
  const quiet = quietConsole();
  const client = createClient();
  const callTool = createRunner({ client });
  const started = Date.now();
  let calls = 0;
  const pace = async () => {
    if (calls++ > 0 && delayMs) await sleep(delayMs);
  };
  const checks = buildChecks({ now, client, createHandler }).filter((c) => !only.length || only.includes(c.id));
  const results = [];
  let blockedInARow = 0;
  try {
    for (const check of checks) {
      const result = { id: check.id, promise: check.promise, status: "skipped", attempts: 0, problems: [], observations: [], requests: [] };
      results.push(result);
      // Two checks in a row turned away, each after a retry: Yahoo is
      // blocking this runner, and more requests would only prolong it.
      if (blockedInARow >= 2) {
        result.blockedBy = "not run: Yahoo blocked the two checks before it";
        continue;
      }
      // What the first attempt found wrong, when the retry is for a failure
      // rather than a block.
      let firstProblems;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        if (attempt === 2) {
          const why = firstProblems ? `failed (${firstProblems[0]})` : `blocked (${result.blockedBy})`;
          log(`  ${check.id}: ${why}; one retry in ${Math.round(retryDelayMs / 1000)} s`);
          await sleep(retryDelayMs);
        }
        result.attempts = attempt;
        const mark = tap.log.length;
        const { t, problems, observations } = collector();
        const toolErrors = [];
        const ctx = {
          t,
          async call(name, args) {
            await pace();
            const res = await callTool(name, args);
            if (res.isError) toolErrors.push(res.text);
            else checkLean(t, name, res.text, now);
            return res;
          },
          async callRaw(fn) {
            await pace();
            return fn();
          },
          // The last body Yahoo sent in this attempt from a URL matching `pattern`.
          raw: (pattern) => tap.since(mark).filter((r) => pattern.test(r.url) && r.body !== undefined).at(-1)?.body,
        };
        try {
          await check.run(ctx);
        } catch (error) {
          problems.push(`check threw ${error?.name ?? "Error"}: ${error?.message ?? error}`);
        }
        const requests = tap.since(mark);
        result.requests = requests.map(({ url, status, error }) => ({ url, status, ...(error && { error }) }));
        const blocked = blockedBy(requests) ?? blockedByToolError(toolErrors);
        result.problems = problems;
        result.observations = observations;
        if (blocked) {
          result.status = "inconclusive";
          result.blockKind = blocked.kind;
          result.blockedBy = blocked.reason.slice(0, 300);
          continue;
        }
        result.status = problems.length ? "fail" : "pass";
        delete result.blockedBy;
        delete result.blockKind;
        // Yahoo now and then sends one odd answer, an empty search say. A
        // promise is broken only when it fails twice; one that held on the
        // retry passes, and the report says what the first attempt saw.
        if (result.status === "fail" && attempt === 1) {
          firstProblems = problems;
          continue;
        }
        if (result.status === "pass" && firstProblems) {
          observations.push(`failed once, then held on the retry. The first attempt: ${firstProblems.join("; ")}`);
        }
        break;
      }
      blockedInARow = result.status === "inconclusive" ? blockedInARow + 1 : 0;
      log(`  ${result.status.padEnd(12)} ${check.id}`);
    }
  } finally {
    quiet.restore();
    tap.restore();
  }
  // Yahoo answered other checks, so a web page or 5xx that survived the
  // retry is about this endpoint, not this runner.
  if (results.some((r) => r.status === "pass")) {
    for (const r of results.filter((x) => x.status === "inconclusive" && x.blockKind === "soft")) {
      r.status = "fail";
      r.problems = [
        `${r.blockedBy}, twice, while other endpoints answered. Yahoo may have moved or removed this endpoint.`,
        ...r.problems,
      ];
    }
  }
  const count = (status) => results.filter((r) => r.status === status).length;
  const failed = count("fail");
  const unsure = count("inconclusive") + count("skipped");
  const verdict = failed ? "fail" : unsure ? "inconclusive" : "pass";
  return {
    verdict,
    exitCode: EXIT[verdict],
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    requests: tap.log.length,
    yahooFinance2: libraryVersion(),
    node: process.version,
    counts: { pass: count("pass"), fail: failed, inconclusive: count("inconclusive"), skipped: count("skipped") },
    checks: results,
    libraryLog: quiet.lines.slice(0, 50),
  };
}

const LABEL = { pass: "ok", fail: "FAIL", inconclusive: "BLOCKED", skipped: "SKIPPED" };
const MEANING = {
  pass: "Every promise checked held.",
  fail: "A promise broke. Each failed check says what Yahoo or the server now does.",
  inconclusive:
    "Yahoo could not be reached, or rate-limited or blocked this runner, so some promises went unchecked. Nothing is known to be broken; run it again later or from another network.",
};

export function formatText(report) {
  const { counts } = report;
  const lines = [
    `yf-mcp canary: ${report.verdict.toUpperCase()}  ` +
      `(${counts.pass} held, ${counts.fail} broken, ${counts.inconclusive + counts.skipped} unchecked)  ` +
      `${report.requests} requests in ${Math.round(report.durationMs / 1000)} s, yahoo-finance2 ${report.yahooFinance2}, Node ${report.node}`,
  ];
  // Held promises get a word each; the others get the promise and why.
  for (const c of report.checks.filter((x) => x.status !== "skipped")) {
    lines.push(`  ${LABEL[c.status].padEnd(8)} ${c.id}${c.status === "pass" ? "" : `: ${c.promise}`}`);
    if (c.status === "fail") for (const p of c.problems) lines.push(`             - ${p}`);
    if (c.status === "inconclusive") lines.push(`             - ${c.blockedBy}`);
  }
  const skipped = report.checks.filter((x) => x.status === "skipped").map((x) => x.id);
  if (skipped.length) lines.push(`  ${LABEL.skipped.padEnd(8)} ${skipped.join(", ")} (not run, to stop adding to the block)`);
  const observations = report.checks.flatMap((c) => c.observations.map((o) => `${c.id}: ${o}`));
  if (observations.length) lines.push("Observations:", ...observations.map((o) => `  - ${o}`));
  lines.push(`Exit ${report.exitCode}: ${MEANING[report.verdict]}`);
  return lines.join("\n");
}

const cell = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\|/g, "\\|").replace(/\n/g, " ");

export function formatMarkdown(report) {
  const icon = { pass: "✅", fail: "❌", inconclusive: "⚠️", skipped: "⏭️" };
  const lines = [
    `## yf-mcp canary: ${icon[report.verdict]} ${report.verdict}`,
    "",
    MEANING[report.verdict],
    "",
    `${report.requests} requests to Yahoo in ${Math.round(report.durationMs / 1000)} s · yahoo-finance2 ${report.yahooFinance2} · Node ${report.node}`,
    "",
    "| | Check | Promise | Detail |",
    "| --- | --- | --- | --- |",
  ];
  for (const c of report.checks) {
    const detail = c.status === "fail" ? c.problems.map(cell).join("<br>") : c.status === "pass" ? "" : cell(c.blockedBy ?? "");
    lines.push(`| ${icon[c.status]} | \`${c.id}\` | ${cell(c.promise)} | ${detail} |`);
  }
  const observations = report.checks.flatMap((c) => c.observations.map((o) => `- \`${c.id}\`: ${o}`));
  if (observations.length) lines.push("", "### Observations", "", ...observations);
  return `${lines.join("\n")}\n`;
}
