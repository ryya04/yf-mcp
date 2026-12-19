#!/usr/bin/env node
// Records Yahoo's real answers for the calls in test/budget.test.js, so the
// budget test can replay them offline. Run it by hand, rarely: it makes about
// fifteen requests, one every two seconds.
//
//   node canary/record.js [outDir] [name,name]   (default test/fixtures/budget, every call)
//
// Only response bodies from Yahoo's data endpoints are kept: no headers, no
// cookies, and the crumb is never written. Review the diff before committing.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRunner, quietConsole, tapFetch } from "./harness.js";

// One representative call per tool, with fixed dates so a replay is the same
// call. Keep in step with CALLS in test/budget.test.js.
export const RECORDINGS = [
  ["quote", "quote", { symbols: ["AAPL", "MSFT", "7203.T", "BTC-USD", "^GSPC"] }],
  ["search", "search", { query: "Toyota" }],
  ["quoteSummary", "quoteSummary", { symbol: "AAPL" }],
  [
    "quoteSummary-broad",
    "quoteSummary",
    { symbol: "AAPL", modules: ["assetProfile", "financialData", "defaultKeyStatistics", "insiderTransactions", "recommendationTrend"] },
  ],
  ["chart", "chart", { symbol: "AAPL", period1: "2026-06-12", period2: "2026-12-12" }],
  ["showChart", "showChart", { symbol: "AAPL", range: "6mo" }],
  ["historical", "historical", { symbol: "AAPL", period1: "2025-12-12", period2: "2026-12-12", interval: "1wk" }],
  ["options", "options", { symbol: "AAPL" }],
  ["trendingSymbols", "trendingSymbols", {}],
  ["screener", "screener", { screen: "day_gainers" }],
  ["recommendationsBySymbol", "recommendationsBySymbol", { symbols: "AAPL" }],
  ["insights", "insights", { symbol: "AAPL" }],
  ["fundamentalsTimeSeries", "fundamentalsTimeSeries", { symbol: "AAPL", statement: "financials", period1: "2024-12-01", period2: "2026-12-12" }],
  ["priceStats", "priceStats", { symbols: ["AAPL", "NVDA"], benchmark: "^GSPC", period1: "2026-06-12", period2: "2026-12-11", sma: [] }],
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const outDir = process.argv[2] ?? "test/fixtures/budget";
  await mkdir(outDir, { recursive: true });
  const tap = tapFetch();
  const quiet = quietConsole();
  const callTool = createRunner();
  const recorded = new Date().toISOString().slice(0, 10);
  try {
    const only = process.argv[3]?.split(",");
    for (const [name, tool, args] of RECORDINGS.filter(([name]) => !only || only.includes(name))) {
      const mark = tap.log.length;
      const result = await callTool(tool, args);
      const responses = tap
        .since(mark)
        .filter((e) => e.body !== undefined)
        .map((e) => ({ path: new URL(e.url).pathname, status: e.status, body: e.body }));
      const blocked = tap.since(mark).find((e) => e.status === 429 || e.status === 999 || e.error);
      if (blocked || result.isError) {
        quiet.print(`${name}: not recorded (${blocked ? `HTTP ${blocked.status || blocked.error}` : result.text})`);
      } else {
        const rawChars = responses.reduce((n, r) => n + JSON.stringify(r.body).length, 0);
        await writeFile(join(outDir, `${name}.json`), `${JSON.stringify({ recorded, tool, args, responses })}\n`);
        quiet.print(`${name}: Yahoo ${rawChars} chars, shaped ${result.text.length} chars`);
      }
      await sleep(2000);
    }
  } finally {
    quiet.restore();
    tap.restore();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
