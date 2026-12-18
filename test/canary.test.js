import { test } from "node:test";
import assert from "node:assert/strict";
import { formatMarkdown, formatText, runCanary } from "../canary/runner.js";

// The canary itself runs against live Yahoo, never in npm test. These check,
// over a fake network, that it sorts what it sees correctly: a block is
// inconclusive (exit 2), a broken promise is a failure (exit 1), and the
// session crumb never reaches its report.

const CRUMB = "SECRETCRUMB";
const NOW = Date.UTC(2026, 11, 11, 22);

// A stand-in for Yahoo: the session requests work, `routes` answer the rest,
// anything else is a 404 JSON error.
function fakeYahoo(routes = []) {
  return async (url) => {
    for (const [pattern, respond] of routes) if (pattern.test(url)) return respond(url);
    if (/getcrumb/.test(url)) return new Response(CRUMB);
    if (/finance\.yahoo\.com\/quote\//.test(url)) return new Response("", { headers: { "set-cookie": "A3=d; Domain=.yahoo.com; Path=/" } });
    return Response.json({ finance: { result: null, error: { code: "Not Found", description: "No route" } } }, { status: 404 });
  };
}

const quoteRow = (symbol, extra = {}) => ({
  symbol,
  quoteType: "EQUITY",
  currency: "USD",
  exchange: "NMS",
  marketState: "CLOSED",
  shortName: symbol,
  regularMarketPrice: 5,
  regularMarketTime: NOW / 1000 - 3600,
  epsTrailingTwelveMonths: 1.5,
  bookValue: 4,
  sharesOutstanding: 1000,
  ...extra,
});
const quotes = (rows) => Response.json({ quoteResponse: { result: rows, error: null } });
const asked = (url) => new URL(url).searchParams.get("symbols").split(",");
const run = (inject, only) => runCanary({ inject, only, delayMs: 0, retryDelayMs: 0, now: NOW });

test("canary: a runner Yahoo blocks is inconclusive, and stops after two checks", async () => {
  const report = await run(async () => new Response("Too Many Requests", { status: 429 }));
  assert.equal(report.verdict, "inconclusive");
  assert.equal(report.exitCode, 2);
  assert.equal(report.counts.fail, 0);
  assert.deepEqual(
    report.checks.slice(0, 3).map((c) => [c.status, c.attempts]),
    [
      ["inconclusive", 2],
      ["inconclusive", 2],
      ["skipped", 0],
    ],
  );
  assert.ok(report.requests <= 4, `${report.requests} requests to a runner that is blocked`);
  assert.match(formatText(report), /^yf-mcp canary: INCONCLUSIVE/);
  assert.match(formatText(report), /HTTP 429 from https:\/\/finance\.yahoo\.com\/quote\/AAPL/);
});

test("canary: Yahoo answering BRK.B differently is a broken promise, and the report says how", async () => {
  // Yahoo starts sending a real-looking quote under BRK.B.
  const report = await run(
    fakeYahoo([[/v7\/finance\/quote/, (url) => quotes(asked(url).filter((s) => s !== "ZZZZNOTREAL1").map((s) => quoteRow(s)))]]),
    ["quote.missing"],
  );
  assert.equal(report.verdict, "fail");
  assert.equal(report.exitCode, 1);
  const [check] = report.checks;
  assert.equal(check.status, "fail");
  assert.equal(check.attempts, 2);
  assert.match(check.problems.join("\n"), /^BRK\.B row: expected .*try BRK-B.*, got \{"symbol":"BRK\.B","shortName"/m);
  assert.match(formatText(report), /FAIL {5}quote\.missing: /);
  assert.ok(!JSON.stringify(report).includes(CRUMB), "the crumb leaked into the report");
});

test("canary: promises that hold pass, and every result is checked for lean output", async () => {
  const report = await run(fakeYahoo([[/v7\/finance\/quote/, (url) => quotes(asked(url).map((s) => quoteRow(s)))]]), ["quote.fields"]);
  assert.equal(report.verdict, "pass", formatText(report));
  assert.equal(report.exitCode, 0);

  // Float noise is the server's to remove, so it still passes; an empty
  // object is not removed, and the lean check catches it.
  const noisy = await run(
    fakeYahoo([[/v7\/finance\/quote/, (url) => quotes(asked(url).map((s) => quoteRow(s, { epsTrailingTwelveMonths: 1.5000000000000002, bookValue: {} })))]]),
    ["quote.fields"],
  );
  assert.equal(noisy.verdict, "fail");
  const problems = noisy.checks[0].problems.join("\n");
  assert.match(problems, /quote: empty object at \$\[0\]\.bookValue/);
  assert.doesNotMatch(problems, /float noise/);
});

test("canary: a promise that fails once and holds on the retry passes, and the report says so", async () => {
  // Yahoo sends one odd answer, then goes back to normal.
  let odd = true;
  const report = await run(
    fakeYahoo([
      [
        /v7\/finance\/quote/,
        (url) => {
          const extra = odd ? { bookValue: {} } : {};
          odd = false;
          return quotes(asked(url).map((s) => quoteRow(s, extra)));
        },
      ],
    ]),
    ["quote.fields"],
  );
  assert.equal(report.verdict, "pass", formatText(report));
  const [check] = report.checks;
  assert.equal(check.attempts, 2);
  assert.deepEqual(check.problems, []);
  assert.match(check.observations.join("\n"), /failed once, then held on the retry\. The first attempt: .*empty object at \$\[0\]\.bookValue/);
  assert.match(formatText(report), /quote\.fields: failed once, then held on the retry/);
});

test("canary: a web page from one endpoint is a failure when others answer, and a block when none do", async () => {
  const page = () => new Response("<html><body>Not Found</body></html>", { status: 404 });
  const yahoo = fakeYahoo([
    [/v7\/finance\/quote/, (url) => quotes(asked(url).map((s) => quoteRow(s)))],
    [/v1\/finance\/search/, page],
  ]);
  const both = await run(yahoo, ["quote.fields", "search"]);
  assert.equal(both.verdict, "fail");
  const search = both.checks.find((c) => c.id === "search");
  assert.equal(search.attempts, 2);
  assert.match(search.problems[0], /^HTTP 404 web page from .*search, twice, while other endpoints answered/);
  assert.ok(!JSON.stringify(both).includes(CRUMB), "the crumb leaked into the report");

  const alone = await run(yahoo, ["search"]);
  assert.equal(alone.verdict, "inconclusive");
});

test("canary: the Markdown summary escapes what Yahoo sent", async () => {
  const report = await run(
    fakeYahoo([[/v7\/finance\/quote/, (url) => quotes(asked(url).map((s) => quoteRow(s, { bookValue: "<b>|</b>" })))]]),
    ["quote.fields"],
  );
  const md = formatMarkdown(report);
  assert.match(md, /^## yf-mcp canary: ❌ fail/);
  assert.doesNotMatch(md, /<b>/);
  assert.match(md, /&lt;b>\\\|&lt;\/b>/);
});
