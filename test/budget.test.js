import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import YahooFinance from "yahoo-finance2";
import { ExtendedCookieJar } from "yahoo-finance2/lib/cookieJar";
import { createMcpHandler } from "../lib/server.js";

// Lean output is this server's promise, so its size is tested. Each call
// replays answers recorded live from Yahoo (test/fixtures/budget, made by
// canary/record.js) through the real library and the real server, and its
// result must fit the ceiling in the README's "Output size" table. A change
// that makes a result bigger fails here until the table says so.
//
// PRINT_BUDGET=1 node --test test/budget.test.js prints fresh table rows.

const fixture = (name) => JSON.parse(readFileSync(new URL(`fixtures/budget/${name}.json`, import.meta.url), "utf8"));

// [README id, fixture, arguments if not the recorded ones, what is asked]
const CALLS = [
  ["quote", "quote", undefined, "5 symbols, default fields"],
  ["search", "search", undefined, '"Toyota", defaults'],
  ["quoteSummary", "quoteSummary", undefined, "AAPL, default modules"],
  ["quoteSummary-broad", "quoteSummary-broad", undefined, "AAPL, 5 modules incl. insiderTransactions"],
  ["chart", "chart", undefined, "AAPL, 6 months daily"],
  ["showChart", "showChart", undefined, "AAPL, 6 months (summary; the rows go to the widget)"],
  ["historical", "historical", undefined, "AAPL, 1 year weekly"],
  ["options", "options", undefined, "AAPL, nearest expiry, every strike"],
  ["options-narrow", "options", { symbol: "AAPL", type: "calls", strikeWindowPct: 10 }, "AAPL, calls within 10%"],
  ["trendingSymbols", "trendingSymbols", undefined, "US, 5 symbols (2 requests)"],
  ["screener", "screener", undefined, "day_gainers, 5 rows"],
  ["recommendationsBySymbol", "recommendationsBySymbol", undefined, "AAPL"],
  ["insights", "insights", undefined, "AAPL, defaults"],
  ["fundamentalsTimeSeries", "fundamentalsTimeSeries", undefined, "AAPL income statement, 2 years quarterly"],
  ["priceStats", "priceStats", undefined, "2 symbols against ^GSPC, 6 months"],
];

// The README table between the budget markers: id -> ceiling in characters.
function readmeCeilings() {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const section = /<!-- budget:start -->([\s\S]*?)<!-- budget:end -->/.exec(readme)?.[1] ?? "";
  const ceilings = new Map();
  for (const line of section.split("\n")) {
    const match = /^\| `([^`]+)` \|.*\| ([\d,]+) \|\s*$/.exec(line.trim());
    if (match) ceilings.set(match[1], Number(match[2].replace(/,/g, "")));
  }
  return ceilings;
}

// Replays the recorded answers by path. Cookie and crumb requests succeed.
async function replay(recording, args) {
  const fetch = async (url) => {
    const path = new URL(String(url)).pathname;
    const hit = recording.responses.find((r) => r.path === path);
    if (hit) return Response.json(hit.body, { status: hit.status });
    if (/getcrumb/.test(String(url))) return new Response("crumb");
    if (/finance\.yahoo\.com\/quote\//.test(String(url))) {
      return new Response("", { headers: { "set-cookie": "A3=d; Domain=.yahoo.com; Path=/" } });
    }
    throw new Error(`No recorded answer for ${path}`);
  };
  const logger = { info() {}, warn() {}, error() {}, debug() {}, dir() {} };
  const client = new YahooFinance({
    fetch,
    logger,
    cookieJar: new ExtendedCookieJar(),
    suppressNotices: ["yahooSurvey", "ripHistorical"],
  });
  const res = await createMcpHandler({ client })(
    new Request("https://x.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: recording.tool, arguments: args } }),
    }),
  );
  const { result } = await res.json();
  return { isError: result.isError === true, text: result.content[0].text };
}

const ceilings = readmeCeilings();
const fmt = (n) => n.toLocaleString("en-US");
const rows = [];

for (const [id, name, args, asked] of CALLS) {
  test(`output size: ${id} stays within its ceiling`, async () => {
    const recording = fixture(name);
    const { isError, text } = await replay(recording, args ?? recording.args);
    assert.equal(isError, false, text);
    const yahoo = recording.responses.reduce((n, r) => n + JSON.stringify(r.body).length, 0);
    const ceiling = ceilings.get(id);
    // A tenth over the measured size, rounded up to the next hundred.
    const suggested = Math.ceil((text.length * 1.1) / 100) * 100;
    rows.push(`| \`${id}\` | ${asked} | ${fmt(yahoo)} | ${fmt(text.length)} | ${fmt(suggested)} |`);
    assert.ok(ceiling, `README's output size table has no row for \`${id}\`. Add: | \`${id}\` | ${asked} | ${fmt(yahoo)} | ${fmt(text.length)} | ${fmt(suggested)} |`);
    assert.ok(
      text.length <= ceiling,
      `${id} returns ${fmt(text.length)} characters, over its ceiling of ${fmt(ceiling)}. ` +
        "If the extra output is worth its tokens, raise the ceiling in README.md's output size table and say why in the commit.",
    );
  });
}

test("output size: the README table lists every tested call and nothing else", () => {
  assert.ok(ceilings.size, "README.md has no output size table between <!-- budget:start --> and <!-- budget:end -->");
  const tested = new Set(CALLS.map(([id]) => id));
  assert.deepEqual([...ceilings.keys()].filter((id) => !tested.has(id)), []);
});

test("output size: every tool has a measured call", async () => {
  const { TOOLS } = await import("../lib/tools.js");
  const measured = new Set(CALLS.map(([, name]) => fixture(name).tool));
  // A tool only a widget calls is measured in test/show-chart.test.js: its
  // text is the same summary showChart gives.
  const forAssistant = TOOLS.filter((t) => !t.ui?.visibility || t.ui.visibility.includes("model"));
  assert.deepEqual(forAssistant.map((t) => t.name).filter((n) => !measured.has(n)), []);
});

test("output size: print the table rows when asked", { skip: !process.env.PRINT_BUDGET }, () => {
  console.log(rows.join("\n"));
});
