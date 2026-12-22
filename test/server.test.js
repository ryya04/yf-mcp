import { test } from "node:test";
import YahooFinance from "yahoo-finance2";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { quoteSummary_modules } from "yahoo-finance2/modules/quoteSummary";
import {
  FundamentalsTimeSeries_Modules,
  FundamentalsTimeSeries_Types,
} from "yahoo-finance2/modules/fundamentalsTimeSeries";
import { errorHint, errorMessage } from "../lib/errors.js";
import { DEFAULT_LINES } from "../lib/fundamentals.js";
import { createMcpHandler, okResult } from "../lib/server.js";
import { QUOTE_FIELD_NAMES } from "../lib/quote-fields.js";
import quoteSchema from "../node_modules/yahoo-finance2/esm/src/modules/quote.schema.js";
import { FUNDAMENTALS_MODULES, FUNDAMENTALS_TYPES, QUOTE_SUMMARY_MODULES, getToolNames } from "../lib/tools.js";

async function rpc(handler, method, params = {}) {
  const res = await handler(
    new Request("https://x.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  assert.equal(res.status, 200);
  return (await res.json()).result;
}

// A fake yahoo-finance2 client that records each call and returns `value`.
function recorder(value = { ok: true }) {
  const calls = [];
  const client = new Proxy(
    {},
    {
      get: (_target, method) => async (...args) => {
        calls.push({ method, args });
        return typeof value === "function" ? value(method, args) : value;
      },
    },
  );
  return { client, calls };
}

async function call(name, args, value) {
  const { client, calls } = recorder(value);
  const result = await rpc(createMcpHandler({ client }), "tools/call", { name, arguments: args });
  return { result, calls };
}

test("lists the expected tools, all read-only", async () => {
  const { tools } = await rpc(createMcpHandler({ client: {} }), "tools/list");
  assert.deepEqual(
    tools.map((t) => t.name),
    [
      "quote",
      "search",
      "quoteSummary",
      "chart",
      "showChart",
      "showChartData",
      "historical",
      "options",
      "trendingSymbols",
      "screener",
      "recommendationsBySymbol",
      "insights",
      "fundamentalsTimeSeries",
      "priceStats",
    ],
  );
  assert.deepEqual(tools.map((t) => t.name), getToolNames());
  for (const t of tools) {
    assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.equal(t.inputSchema.properties.moduleOptions, undefined, t.name);
    assert.equal(t.inputSchema.properties.queryOptions, undefined, t.name);
  }
});

test("enum lists match yahoo-finance2", () => {
  assert.deepEqual([...QUOTE_SUMMARY_MODULES].sort(), [...quoteSummary_modules].sort());
  assert.deepEqual(FUNDAMENTALS_MODULES, FundamentalsTimeSeries_Modules);
  assert.deepEqual(FUNDAMENTALS_TYPES, FundamentalsTimeSeries_Types);
});

test("quote takes one symbol or a list and always asks for an array", async () => {
  let { calls } = await call("quote", { symbols: "AAPL" });
  assert.deepEqual(calls[0], { method: "quote", args: [["AAPL"], { return: "array" }, { validateResult: false }] });
  ({ calls } = await call("quote", { symbols: ["AAPL", "7203.T"], fields: ["regularMarketPrice"] }));
  assert.deepEqual(calls[0].args, [["AAPL", "7203.T"], { fields: ["regularMarketPrice"], return: "array" }, { validateResult: false }]);
});

// A real quote always has an exchange and a market state; `live` adds them.
const live = (quote) => ({ exchange: "NMS", marketState: "CLOSED", ...quote });
const NO_QUOTE = "No quote: unknown or delisted symbol. Check it with search.";

test("quote follows the requested order and marks symbols with no quote", async () => {
  const error = NO_QUOTE;
  const quotes = [live({ symbol: "7203.T", bookValue: 2 }), live({ symbol: "AAPL", bookValue: 1 })];
  const fields = ["bookValue"];
  let { result } = await call("quote", { symbols: ["aapl", "nope", "7203.T", "NOPE"], fields }, quotes);
  assert.deepEqual(JSON.parse(result.content[0].text), [
    { symbol: "AAPL", bookValue: 1 },
    { symbol: "nope", error },
    { symbol: "7203.T", bookValue: 2 },
  ]);
  // Yahoo spelling a symbol in lower case is still a match.
  ({ result } = await call("quote", { symbols: "AAPL", fields }, [live({ symbol: "aapl" })]));
  assert.deepEqual(JSON.parse(result.content[0].text), [{ symbol: "aapl" }]);
  // A quote under a symbol nobody asked for is kept, after the rest.
  ({ result } = await call("quote", { symbols: "XYZ1", fields }, [live({ symbol: "XYZ2" })]));
  assert.deepEqual(JSON.parse(result.content[0].text), [{ symbol: "XYZ1", error }, { symbol: "XYZ2" }]);
});

test("quote treats Yahoo's placeholder rows as no quote, and keeps the rest", async () => {
  // What Yahoo really sends for BRK.B: a symbol and a type, and nothing to trade on.
  const placeholder = (symbol) => ({
    language: "en-US",
    region: "US",
    quoteType: "EQUITY",
    typeDisp: "Equity",
    triggerable: false,
    customPriceAlertConfidence: "LOW",
    tradeable: false,
    cryptoTradeable: false,
    esgPopulated: false,
    hasPrePostMarketData: false,
    priceHint: 2,
    isCMEFuture: false,
    symbol,
  });
  const quotes = [live({ symbol: "AAPL", regularMarketPrice: 5 }), placeholder("BRK.B"), placeholder("7203.X")];
  const { result } = await call("quote", { symbols: ["AAPL", "BRK.B", "7203.X"], fields: ["regularMarketPrice", "quoteType"] }, quotes);
  assert.equal(result.isError, undefined, result.content[0].text);
  assert.deepEqual(JSON.parse(result.content[0].text), [
    { symbol: "AAPL", regularMarketPrice: 5 },
    { symbol: "BRK.B", error: `${NO_QUOTE} If this is a share class, Yahoo writes it with a hyphen: try BRK-B.` },
    { symbol: "7203.X", error: NO_QUOTE },
  ]);
});

test("quote turns the times of an unchecked row into dates", async () => {
  const row = live({ symbol: "ODD", regularMarketTime: 1796968800, firstTradeDateMilliseconds: 345479400000, dividendDate: new Date("2026-11-13T00:00:00Z") });
  const { result } = await call("quote", { symbols: "ODD", fields: ["regularMarketTime", "firstTradeDateMilliseconds", "dividendDate"] }, [row]);
  assert.deepEqual(JSON.parse(result.content[0].text), [
    { symbol: "ODD", regularMarketTime: "2026-12-11T06:00:00Z", firstTradeDateMilliseconds: "1980-12-12T14:30:00Z", dividendDate: "2026-11-13" },
  ]);
});

test("an unknown share class is pointed to the hyphen spelling, in errors too", async () => {
  const notFound = () => {
    throw new Error("Quote not found for symbol: BRK.B");
  };
  let { result } = await call("quoteSummary", { symbol: "BRK.B" }, notFound);
  assert.equal(
    result.content[0].text,
    "Error: Quote not found for symbol: BRK.B. Check the symbol with search. If this is a share class, Yahoo writes it with a hyphen: try BRK-B.",
  );
  ({ result } = await call("quoteSummary", { symbol: "7203.T" }, notFound));
  assert.doesNotMatch(result.content[0].text, /hyphen/);
  // quoteSummary and options answer BRK.B with something the library rejects.
  const invalid = Object.assign(new Error("Failed Yahoo Schema validation"), { name: "FailedYahooValidationError" });
  ({ result } = await call("options", { symbol: "BRK.B" }, () => {
    throw invalid;
  }));
  assert.match(result.content[0].text, /check it with search\. If this is a share class, .* try BRK-B\. Otherwise Yahoo/);
  ({ result } = await call("quoteSummary", { symbol: "BRK.B", modules: ["assetProfile"] }, () => {
    throw new Error("No fundamentals data found for symbol: BRK.B");
  }));
  assert.match(result.content[0].text, /Check the symbol with search\. .* try BRK-B\.$/);
  ({ result } = await call("insights", { symbol: "BRK.B" }, { symbol: "BRK.B", sigDevs: [] }));
  assert.match(JSON.parse(result.content[0].text).note, /check it with search\. If this is a share class, .* try BRK-B\. Otherwise use quoteSummary/);
});

test("quoteSummary says so when the price module is a placeholder", async () => {
  const placeholder = { price: { maxAge: 1, priceHint: 2, quoteType: "EQUITY", symbol: "BRK.B" } };
  let { result } = await call("quoteSummary", { symbol: "BRK.B", modules: ["price", "financialData"] }, placeholder);
  assert.deepEqual(JSON.parse(result.content[0].text), {
    price: { priceHint: 2, quoteType: "EQUITY", symbol: "BRK.B" },
    note: "Yahoo has no data for this symbol, only a placeholder. Check it with search. If this is a share class, Yahoo writes it with a hyphen: try BRK-B.",
  });
  const real = { price: { symbol: "AAPL", exchange: "NMS", marketState: "CLOSED", regularMarketPrice: 5 } };
  ({ result } = await call("quoteSummary", { symbol: "AAPL", modules: ["price"] }, real));
  assert.equal(JSON.parse(result.content[0].text).note, undefined);
  // A real symbol between sessions: an exchange but no price is not a placeholder.
  const noPrice = { price: { symbol: "AAPL", exchange: "NMS", marketState: "CLOSED" } };
  ({ result } = await call("quoteSummary", { symbol: "AAPL", modules: ["price"] }, noPrice));
  assert.equal(JSON.parse(result.content[0].text).note, undefined);
  // With a placeholder, the statement note would point at the same wrong symbol.
  const both = { ...placeholder, incomeStatementHistory: { incomeStatementHistory: [] } };
  ({ result } = await call("quoteSummary", { symbol: "BRK.B", modules: ["price", "incomeStatementHistory"] }, both));
  const note = JSON.parse(result.content[0].text).note;
  assert.match(note, /^Yahoo has no data for this symbol/);
  assert.doesNotMatch(note, /fundamentalsTimeSeries|sent nothing/);
});

test("quoteSummary names the modules Yahoo left out", async () => {
  const answer = { calendarEvents: { maxAge: 1, earnings: { earningsDate: [] } } };
  let { result } = await call("quoteSummary", { symbol: "BRK.B", modules: ["calendarEvents", "recommendationTrend", "calendarEvents"] }, answer);
  assert.equal(
    JSON.parse(result.content[0].text).note,
    "Yahoo sent nothing for: recommendationTrend. A module can be missing for this kind of symbol; if the symbol may be wrong, check it with search. If this is a share class, Yahoo writes it with a hyphen: try BRK-B.",
  );
  ({ result } = await call("quoteSummary", { symbol: "VOO", modules: ["calendarEvents", "financialData"] }, answer));
  assert.equal(
    JSON.parse(result.content[0].text).note,
    "Yahoo sent nothing for: financialData. A module can be missing for this kind of symbol; if the symbol may be wrong, check it with search.",
  );
  ({ result } = await call("quoteSummary", { symbol: "VOO", modules: ["calendarEvents"] }, answer));
  assert.equal(JSON.parse(result.content[0].text).note, undefined);
});

test("fundamentalsTimeSeries says so when Yahoo has nothing", async () => {
  const args = { statement: "financials", type: "annual", period1: "2024-01-01" };
  let { result } = await call("fundamentalsTimeSeries", { symbol: "BRK.B", ...args }, []);
  assert.deepEqual(JSON.parse(result.content[0].text), {
    symbol: "BRK.B",
    statement: "financials",
    type: "annual",
    periods: [],
    lines: {},
    note:
      "Yahoo has no statement figures for this symbol and period. Funds, ETFs and indexes have none. " +
      "If the symbol may be wrong, check it with search, or use an earlier period1 or leave it out. " +
      "If this is a share class, Yahoo writes it with a hyphen: try BRK-B.",
  });
  // The fake client never fetches, so the table comes from the library's
  // rows, which carry no currency.
  ({ result } = await call("fundamentalsTimeSeries", { symbol: "AAPL", ...args }, [{ date: "2025-09-30", netIncome: 1 }]));
  assert.deepEqual(JSON.parse(result.content[0].text), {
    symbol: "AAPL",
    statement: "financials",
    type: "annual",
    periods: ["2025-09-30"],
    lines: { netIncome: [1] },
    noValues: DEFAULT_LINES.financials.filter((field) => field !== "netIncome"),
    note:
      'Yahoo sent no totalRevenue, basicEPS, dilutedEPS, dilutedAverageShares here. For revenue and EPS history, call quoteSummary with modules ["earnings"]: ' +
      "4 years and 4 quarters of revenue and earnings, and EPS for the last 4 quarters. " +
      "Yahoo's currency was not available this time, and a value Yahoo reported as 0 shows as null.",
  });
});

test("a comma-separated string is split into symbols, for every tool that takes symbols", async () => {
  const fields = ["bookValue"];
  const both = [live({ symbol: "AAPL" }), live({ symbol: "MSFT" })];
  let { result, calls } = await call("quote", { symbols: "AAPL, MSFT,", fields }, both);
  assert.deepEqual(calls[0].args[0], ["AAPL", "MSFT"]);
  assert.deepEqual(JSON.parse(result.content[0].text), [{ symbol: "AAPL" }, { symbol: "MSFT" }]);
  ({ calls } = await call("recommendationsBySymbol", { symbols: "AAPL, MSFT" }));
  assert.deepEqual(calls[0].args, [["AAPL", "MSFT"]]);
  ({ calls } = await call("recommendationsBySymbol", { symbols: "AAPL" }));
  assert.deepEqual(calls[0].args, [["AAPL"]]);
  ({ calls } = await call("quote", { symbols: "AAPL,MSFT,GOOGL,AMZN,NVDA,META,TSLA,BRK-B" }));
  assert.equal(calls[0].args[0].length, 8);
});

test("the symbol limits apply after splitting, before Yahoo is called", async () => {
  const sixteen = "A,B,C,D,E,F,G,H,I,J,K,L,M,N,O,P";
  for (const symbols of [",", " , ", [","], [], Array(4).fill(sixteen), "X".repeat(33), ["AAPL", "X".repeat(33)]]) {
    for (const tool of ["quote", "recommendationsBySymbol"]) {
      const { result, calls } = await call(tool, { symbols });
      assert.equal(result.isError, true, JSON.stringify(symbols));
      assert.equal(calls.length, 0, JSON.stringify(symbols));
    }
  }
  const { calls } = await call("quote", { symbols: Array(3).fill(sixteen) });
  assert.equal(calls[0].args[0].length, 48);
});

test("quoteSummary puts the symbol in the statement note", async () => {
  const value = { incomeStatementHistory: { incomeStatementHistory: [{ ebit: 0 }] } };
  const { result } = await call("quoteSummary", { symbol: "AAPL", modules: ["incomeStatementHistory"] }, value);
  assert.match(JSON.parse(result.content[0].text).note, /fundamentalsTimeSeries with symbol "AAPL", statement "financials"/);
});

test("quoteSummary defaults to price and summaryDetail and drops repeats", async () => {
  let { calls } = await call("quoteSummary", { symbol: "AAPL" });
  assert.deepEqual(calls[0].args, ["AAPL", { modules: ["price", "summaryDetail"] }, { validateResult: false }]);
  ({ calls } = await call("quoteSummary", { symbol: "AAPL", modules: ["assetProfile", "assetProfile"] }));
  assert.deepEqual(calls[0].args, ["AAPL", { modules: ["assetProfile"] }, { validateResult: false }]);
});

test("quoteSummary cuts lists to maxItems, 20 by default", async () => {
  const value = { upgradeDowngradeHistory: { history: Array.from({ length: 50 }, (_, i) => ({ i })) } };
  const args = { symbol: "AAPL", modules: ["upgradeDowngradeHistory"] };
  let { result } = await call("quoteSummary", args, value);
  assert.equal(JSON.parse(result.content[0].text).upgradeDowngradeHistory.history.length, 20);
  ({ result } = await call("quoteSummary", { ...args, maxItems: 50 }, value));
  const all = JSON.parse(result.content[0].text);
  assert.equal(all.upgradeDowngradeHistory.history.length, 50);
  assert.equal(all.note, undefined);
});

test("quoteSummary rejects an unknown module before calling Yahoo", async () => {
  const { result, calls } = await call("quoteSummary", { symbol: "AAPL", modules: ["prices"] });
  assert.equal(result.isError, true);
  assert.equal(calls.length, 0);
});

test("chart passes dates and interval, joins events, asks for an array", async () => {
  const { calls } = await call("chart", {
    symbol: "^N225",
    period1: "2026-01-01",
    period2: "2026-06-30",
    interval: "1wk",
    events: ["div", "split"],
    maxRows: 10,
  });
  assert.deepEqual(calls[0].args, [
    "^N225",
    { period1: "2026-01-01", period2: "2026-06-30", interval: "1wk", events: "div|split", return: "array" },
  ]);
});

test("chart needs period1 and a real date", async () => {
  for (const args of [
    { symbol: "AAPL" },
    { symbol: "AAPL", period1: "last week" },
    { symbol: "AAPL", period1: "2026-02-31" },
    { symbol: "AAPL", period1: "2026-02-31T10:00:00Z" },
    { symbol: "AAPL", period1: "2026-01-01T99:00:00Z" },
  ]) {
    const { result, calls } = await call("chart", args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.equal(calls.length, 0);
  }
});

test("chart accepts date-times with a zone", async () => {
  for (const period1 of ["2026-01-01T10:00:00Z", "2026-01-01T10:00:00+09:00", "2024-02-29T00:00:00.000Z"]) {
    const { result, calls } = await call("chart", { symbol: "AAPL", period1 });
    assert.equal(result.isError, undefined, period1);
    assert.equal(calls[0].args[1].period1, period1);
  }
});

test("chart rejects an interval Yahoo doesn't have", async () => {
  const { result } = await call("chart", { symbol: "AAPL", period1: "2026-01-01", interval: "2h" });
  assert.equal(result.isError, true);
});

test("historical fills in its defaults, period2 included", async () => {
  const before = Date.now();
  const { calls } = await call("historical", { symbol: "AAPL", period1: "2026-01-01" });
  const [symbol, { period2, ...rest }] = calls[0].args;
  assert.equal(symbol, "AAPL");
  assert.deepEqual(rest, { period1: "2026-01-01", interval: "1d", events: "history" });
  assert.ok(Date.parse(period2) >= before - 1000);
});

test("historical without period2 passes yahoo-finance2's own option check", async () => {
  // The library checks options before it fetches anything, so a client whose
  // chart() records the call is enough to show validation passed.
  const yf = new YahooFinance({ suppressNotices: ["yahooSurvey", "ripHistorical"] });
  let reached = false;
  yf.chart = async () => {
    reached = true;
    return { meta: {}, quotes: [], events: {} };
  };
  const result = await rpc(createMcpHandler({ client: yf }), "tools/call", {
    name: "historical",
    arguments: { symbol: "AAPL", period1: "2026-11-01" },
  });
  assert.equal(result.isError, undefined, result.content[0].text);
  assert.equal(reached, true);
});

test("recommendationsBySymbol gives a row to each symbol Yahoo left out", async () => {
  const aapl = { symbol: "AAPL", recommendedSymbols: [{ symbol: "MSFT", score: 0.1 }] };
  let { result } = await call("recommendationsBySymbol", { symbols: ["nope", "aapl", "BRK.B", "AAPL"] }, [aapl]);
  assert.deepEqual(JSON.parse(result.content[0].text), [
    { symbol: "nope", error: "No similar symbols: Yahoo has none for this symbol. That is usual for futures, options and funds. If the symbol may be wrong, check it with search." },
    aapl,
    {
      symbol: "BRK.B",
      error:
        "No similar symbols: Yahoo has none for this symbol. That is usual for futures, options and funds. If the symbol may be wrong, check it with search. If this is a share class, Yahoo writes it with a hyphen: try BRK-B.",
    },
  ]);
  ({ result } = await call("recommendationsBySymbol", { symbols: "AAPL" }, [aapl]));
  assert.deepEqual(JSON.parse(result.content[0].text), [aapl]);
  // A single result that is not a list, the first spelling of a repeated
  // symbol, and a row Yahoo files under a symbol nobody asked for.
  ({ result } = await call("recommendationsBySymbol", { symbols: "AAPL" }, aapl));
  assert.deepEqual(JSON.parse(result.content[0].text), [aapl]);
  const other = { symbol: "GOOG", recommendedSymbols: [] };
  ({ result } = await call("recommendationsBySymbol", { symbols: ["nope", "NOPE", "aapl"] }, [other, aapl]));
  assert.deepEqual(
    JSON.parse(result.content[0].text).map((row) => row.symbol),
    ["nope", "AAPL", "GOOG"],
  );
});

test("screener refuses an answer with no list of quotes, and says when a screen is empty", async () => {
  const base = { title: "Day Gainers", description: "d", total: 3 };
  for (const answer of [undefined, {}, base, { ...base, quotes: { a: 1 } }]) {
    const { result } = await call("screener", { screen: "day_gainers" }, answer);
    assert.equal(result.isError, true, JSON.stringify(answer));
    assert.match(result.content[0].text, /no list of quotes/);
    assert.doesNotMatch(result.content[0].text, /symbol/);
  }
  let { result } = await call("screener", { screen: "day_gainers" }, { ...base, quotes: [] });
  assert.deepEqual(JSON.parse(result.content[0].text), {
    ...base,
    quotes: [],
    note: "Yahoo returned no rows for this screen. Try a smaller offset or another screen.",
  });
  ({ result } = await call("screener", { screen: "day_gainers" }, { ...base, quotes: [null, live({ symbol: "AAPL", regularMarketPrice: 5 })] }));
  const out = JSON.parse(result.content[0].text);
  assert.equal(out.total, 3);
  assert.equal(out.note, undefined);
  assert.deepEqual(
    out.quotes.map((q) => q.symbol),
    ["AAPL"],
  );
});

test("the server reports its version", async () => {
  const init = await rpc(createMcpHandler({ client: {} }), "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "t", version: "0" },
  });
  // Read, not written out: release-please changes it in every release.
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(init.serverInfo.version, version);
});

test("screener maps screen to scrIds", async () => {
  const { calls } = await call("screener", { screen: "most_actives", count: 10 });
  assert.deepEqual(calls[0].args, [{ count: 10, scrIds: "most_actives" }, undefined, { validateResult: false }]);
  const bad = await call("screener", { screen: "best_stocks" });
  assert.equal(bad.result.isError, true);
});

test("trendingSymbols defaults to US and upper-cases the region", async () => {
  let { calls } = await call("trendingSymbols", {});
  assert.deepEqual(calls[0].args, ["US", {}]);
  ({ calls } = await call("trendingSymbols", { region: "jp", count: 3 }));
  assert.deepEqual(calls[0].args, ["JP", { count: 3 }]);
});

test("trendingSymbols adds names and prices and drops Yahoo's bookkeeping", async () => {
  const trending = {
    count: 3,
    quotes: [{ symbol: "META" }, {}, { symbol: "^DJI" }],
    jobTimestamp: 1,
    keyVersion: "v3",
  };
  const dow = { symbol: "^DJI", shortName: "Dow", currency: "USD", regularMarketPrice: 5, regularMarketChangePercent: 1.5 };
  const quotes = [{ ...dow, quoteType: "INDEX", messageBoardId: "x" }];
  let { result, calls } = await call("trendingSymbols", {}, (method) => (method === "quote" ? quotes : trending));
  assert.deepEqual(calls[1], {
    method: "quote",
    args: [["META", "^DJI"], { return: "array" }, { validateResult: false }],
  });
  assert.deepEqual(JSON.parse(result.content[0].text), {
    quotes: [{ symbol: "META" }, { ...dow, quoteType: "INDEX" }],
  });
  for (const [message, note] of [
    ["fetch failed", "Yahoo did not return names and prices this time. Call quote with these symbols to get them."],
    [
      "Too Many Requests",
      "Yahoo is rate-limiting this server, so names and prices were skipped. Don't call quote for them right away.",
    ],
  ]) {
    ({ result } = await call("trendingSymbols", {}, (method) => {
      if (method === "quote") throw new Error(message);
      return trending;
    }));
    assert.deepEqual(JSON.parse(result.content[0].text), { quotes: [{ symbol: "META" }, { symbol: "^DJI" }], note });
  }
  // A lookup that works but knows nothing, or returns an odd row, is not a failure.
  ({ result } = await call("trendingSymbols", {}, (method) => (method === "quote" ? [null] : trending)));
  assert.deepEqual(JSON.parse(result.content[0].text), { quotes: [{ symbol: "META" }, { symbol: "^DJI" }] });
});

test("trendingSymbols with nothing trending makes no second request", async () => {
  const { result, calls } = await call("trendingSymbols", {}, { count: 0, quotes: [] });
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(result.content[0].text), {
    quotes: [],
    note: "Yahoo has no trending symbols for this region right now.",
  });
});

test("fundamentalsTimeSeries maps statement to module", async () => {
  const { calls } = await call("fundamentalsTimeSeries", {
    symbol: "AAPL",
    statement: "cash-flow",
    type: "annual",
    period1: "2022-01-01",
  });
  assert.deepEqual(calls[0].args.slice(0, 2), ["AAPL", { type: "annual", period1: "2022-01-01", module: "cash-flow" }]);
  // Yahoo's own answer is read through a fetch handed to the library, and
  // the library's result check, which rejects every trailing answer, is off.
  assert.equal(calls[0].args[2].validateResult, false);
  assert.equal(typeof calls[0].args[2].fetch, "function");
});

test("search, options, recommendations and insights pass their arguments", async () => {
  let { calls } = await call("search", { query: "Toyota", quotesCount: 3, newsCount: 0 });
  assert.deepEqual(calls[0].args, ["Toyota", { quotesCount: 3, newsCount: 0 }]);
  ({ calls } = await call("options", { symbol: "AAPL", date: "2026-12-18" }));
  assert.deepEqual(calls[0].args, ["AAPL", { date: "2026-12-18" }]);
  ({ calls } = await call("recommendationsBySymbol", { symbols: ["AAPL", "MSFT"] }));
  assert.deepEqual(calls[0].args, [["AAPL", "MSFT"]]);
  ({ calls } = await call("insights", { symbol: "AAPL" }));
  assert.deepEqual(calls[0].args, ["AAPL", {}, { validateResult: false }]);
});

test("options narrows its result and rejects unknown columns", async () => {
  const chain = {
    quote: { regularMarketPrice: 100 },
    options: [{ calls: [{ strike: 50, bid: 1 }, { strike: 100, bid: 2 }], puts: [{ strike: 100, bid: 3 }] }],
  };
  let { result, calls } = await call(
    "options",
    { symbol: "AAPL", type: "puts", strikeWindowPct: 20, fields: ["bid"] },
    chain,
  );
  assert.equal(result.isError, undefined, result.content[0].text);
  assert.deepEqual(calls[0].args, ["AAPL", {}]);
  assert.deepEqual(JSON.parse(result.content[0].text).options, [{ puts: [{ strike: 100, bid: 3 }] }]);
  for (const args of [{ fields: ["last price"] }, { type: "call" }, { strikeWindowPct: 0 }, { strikeWindowPct: 150 }]) {
    ({ result } = await call("options", { symbol: "AAPL", ...args }, chain));
    assert.equal(result.isError, true, JSON.stringify(args));
  }
});

test("unknown arguments are ignored, not passed to Yahoo", async () => {
  const { calls } = await call("quote", { symbols: "AAPL", moduleOptions: { fetchOptions: { headers: {} } } });
  assert.deepEqual(calls[0].args, [["AAPL"], { return: "array" }, { validateResult: false }]);
});

test("too many symbols is an error", async () => {
  const symbols = Array.from({ length: 51 }, (_, i) => `S${i}`);
  const { result, calls } = await call("quote", { symbols });
  assert.equal(result.isError, true);
  assert.equal(calls.length, 0);
});

test("results come back once, as compact JSON with short dates", async () => {
  const when = new Date("2026-12-04T06:00:00Z");
  const { result } = await call("quote", { symbols: "AAPL", fields: ["regularMarketTime"] }, [
    live({ symbol: "AAPL", regularMarketTime: when }),
  ]);
  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent, undefined);
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].text, '[{"symbol":"AAPL","regularMarketTime":"2026-12-04T06:00:00Z"}]');
});

const SEARCH_HINT = "Check the symbol with search.";
const named = (name, message, extra = {}) => Object.assign(new Error(message), { name, ...extra });

async function errorText(thrown, tool = "quote", args = { symbols: "NOPE" }) {
  const { result } = await call(tool, args, () => {
    throw thrown;
  });
  assert.equal(result.isError, true);
  return result.content[0].text;
}

test("a Yahoo error becomes a tool error, not a failed request", async () => {
  assert.equal(
    await errorText(new Error("Quote not found for symbol: NOPE")),
    `Error: Quote not found for symbol: NOPE. ${SEARCH_HINT}`,
  );
});

test("an error with no hint is passed on as it is", async () => {
  assert.equal(await errorText(new Error("fetch failed")), "Error: fetch failed");
  assert.equal(await errorText("boom"), "Error: boom");
  assert.equal(await errorText({ message: "odd" }), "Error: odd");
  assert.equal(await errorText(new TypeError("Did you mean AAPL?\n")), "TypeError: Did you mean AAPL?");
  assert.equal(await errorText(new Error("")), "Error: No error message.");
});

test("error text is tidied before the hint is added", async () => {
  assert.equal(await errorText(new Error("No data found!\r\n")), `Error: No data found! ${SEARCH_HINT}`);
  assert.equal(
    await errorText(new Error("No set-cookie header present in Yahoo's response.  Something must have changed, please report.")),
    "Error: No set-cookie header present in Yahoo's response. Yahoo refused to start a session, which is often a rate limit. Tell the user and try again later.",
  );
  assert.equal(errorMessage(new Error("x".repeat(1000))).length, 301);
  assert.equal(errorMessage(new Error("x".repeat(300))).length, 300);
});

test("a web page from Yahoo is reported as one line, never passed on", async () => {
  const later = "Yahoo is not serving data right now. Tell the user and try again later.";
  const pages = [
    [named("HTTPError", "\n<!DOCTYPE html><title>404 Not Found</title>", { code: 404 }), " (HTTP 404)"],
    [new Error('Response.ok where we expect JSON, but the response was not parsable.  Response: "<html>consent</html>"'), ""],
  ];
  for (const [error, status] of pages) {
    const text = await errorText(error);
    assert.equal(text, `${error.name}: Yahoo answered with a web page instead of data${status}. ${later}`);
  }
  assert.equal(
    await errorText(named("HTTPError", "", { code: 503 })),
    `HTTPError: Yahoo answered with an error and no message (HTTP 503). ${later}`,
  );
});

test("unknown symbols get the search hint, one case per wording", () => {
  for (const message of ["Quote not found for symbol: X", "No data found", "Symbol may be DELISTED"]) {
    assert.equal(errorHint(new Error(message)), SEARCH_HINT, message);
  }
});

test("tools that take no symbol are never told to check one", async () => {
  const invalid = named("FailedYahooValidationError", "Failed Yahoo Schema validation");
  assert.match(await errorText(invalid), /shape this server expects\. If the symbol may be wrong, check it with search\. Otherwise/);
  for (const error of [invalid, new Error("No data found")]) {
    const text = await errorText(error, "screener", { screen: "day_gainers" });
    assert.doesNotMatch(text, /symbol/, text);
  }
  assert.match(await errorText(invalid, "trendingSymbols", {}), /expects\. Otherwise Yahoo has changed something/);
});

test("rate limits get the rate-limit hint, with or without a status code", () => {
  const limited = [
    Object.assign(new Error(""), { code: 429 }),
    new Error("Edge: Too Many Requests"),
    new Error("RATE LIMIT exceeded"),
    new Error("Failed to get crumb, status 429, statusText: "),
    new Error(`${"x".repeat(310)} Too Many Requests`),
  ];
  for (const error of limited) assert.match(errorHint(error), /rate-limiting .* try again later/, error.message);
});

test("session failures get a try-later hint", () => {
  for (const message of ["No set-cookie header present in Yahoo's response.", "No set-cookie header on copyConsentResponse, please report."]) {
    assert.match(errorHint(new Error(message)), /often a rate limit/, message);
  }
  for (const message of ["Invalid Crumb", "Invalid Cookie", "User is unable to access this feature"]) {
    assert.match(errorHint(new Error(message)), /rejected this server's session/, message);
  }
});

test("errors about Yahoo's own endpoints don't blame the symbol", () => {
  for (const message of [
    "Failed to get crumb, status 404, statusText: Not Found",
    "HTTP 404 Not Found",
    "Field not found in schema",
    "fetch failed",
  ]) {
    assert.equal(errorHint(new Error(message)), undefined, message);
  }
  assert.equal(errorHint(undefined), undefined);
  assert.equal(errorHint(null), undefined);
});

test("insights says so when Yahoo has nothing, and only then", async () => {
  for (const value of [
    { symbol: "NOPE", sigDevs: [] },
    { symbol: "NOPE", sigDevs: [], reports: null, instrumentInfo: {} },
    { symbol: "NOPE" },
    { symbol: "NOPE", name: "", instrumentInfo: { technicalEvents: {}, keyTechnicals: { provider: "" } } },
  ]) {
    const { result } = await call("insights", { symbol: "NOPE" }, value);
    const out = JSON.parse(result.content[0].text);
    assert.deepEqual(Object.keys(out), ["symbol", "note"]);
    assert.match(out.note, /no insights .* search\. .* quoteSummary/);
  }
  const { result } = await call("insights", { symbol: "AAPL" }, { symbol: "AAPL", sigDevs: [], reports: [{ id: "r" }] });
  assert.equal(JSON.parse(result.content[0].text).note, undefined);
});

test("okResult handles Maps and BigInts", () => {
  assert.equal(okResult({ m: new Map([["a", 1n]]) }).content[0].text, '{"m":{"a":"1"}}');
});

test("the quote field names match the library's", () => {
  assert.deepEqual([...QUOTE_FIELD_NAMES].sort(), [...quoteSchema.definitions.QuoteField.enum].sort());
});

test("quote names an unknown field and close matches, without calling Yahoo", async () => {
  const { result, calls } = await call("quote", { symbols: "AAPL", fields: ["regularMarketPrice", "exDividendDate", "pegRatio"] });
  assert.equal(result.isError, true);
  assert.equal(calls.length, 0);
  const text = result.content[0].text;
  assert.match(text, /Not quote fields: "exDividendDate" \(close: [^)]*dividendDate[^)]*\); "pegRatio"/);
  assert.match(text, /quoteSummary, modules defaultKeyStatistics and summaryDetail/);
  assert.doesNotMatch(text, /"regularMarketPrice"/);
});

test("quote says when prices are in pence and removes impossible zeros", async () => {
  const shel = live({ symbol: "SHEL.L", currency: "GBp", regularMarketPrice: 3591.5, marketCap: 201601531904 });
  const tnx = live({ symbol: "^TNX", currency: "USD", regularMarketPrice: 4.883, regularMarketOpen: 0, regularMarketDayHigh: 0, regularMarketDayLow: 0, fiftyTwoWeekLow: 0, fiftyTwoWeekHigh: 5.364, regularMarketVolume: 0 });
  const flat = live({ symbol: "ZERO", currency: "USD", regularMarketPrice: 0, regularMarketDayLow: 0 });
  const { result } = await call("quote", { symbols: ["SHEL.L", "^TNX", "ZERO"] }, [shel, tnx, flat]);
  const [a, b, c] = JSON.parse(result.content[0].text);
  assert.equal(
    a.note,
    "Prices are in pence (GBp): divide by 100 for GBP. marketCap is in GBP, and per-share figures such as EPS may not be in pence.",
  );
  assert.equal(a.regularMarketPrice, 3591.5);
  assert.equal(b.note, "Yahoo has no day range or 52-week low for this symbol (it sent 0, removed here). Use chart for open, high and low.");
  for (const key of ["regularMarketOpen", "regularMarketDayHigh", "regularMarketDayLow", "fiftyTwoWeekLow"]) assert.equal(key in b, false, key);
  assert.equal(b.fiftyTwoWeekHigh, 5.364);
  assert.equal(b.regularMarketVolume, 0);
  // With no price above zero, a zero low may be true.
  assert.equal(c.regularMarketDayLow, 0);
  assert.equal(c.note, undefined);
  // The note comes even when the fields asked for leave the currency out.
  const only = await call("quote", { symbols: "SHEL.L", fields: ["regularMarketPrice"] }, [shel]);
  assert.match(JSON.parse(only.result.content[0].text)[0].note, /pence/);
});

test("quoteSummary flags pence and removes impossible zeros", async () => {
  const value = {
    price: { symbol: "SHEL.L", exchange: "LSE", marketState: "CLOSED", currency: "GBp", regularMarketPrice: 3591.5 },
    summaryDetail: { previousClose: 3600, open: 0, dayHigh: 0, dayLow: 0, fiftyTwoWeekLow: 0, bid: 0 },
  };
  const { result } = await call("quoteSummary", { symbol: "SHEL.L" }, value);
  const out = JSON.parse(result.content[0].text);
  assert.deepEqual(out.summaryDetail, { previousClose: 3600, bid: 0 });
  assert.match(out.note, /^Yahoo has no day range or 52-week low/);
  assert.match(out.note, /Prices are in pence \(GBp\).*forwardPE and priceToBook in defaultKeyStatistics, can be 100 times too large/);
});

test("search leaves out companies with no symbol and names them", async () => {
  const priv = [{ name: "SVB Financial Group", isYahooFinance: false }, { name: "SVB Financial Services", isYahooFinance: false }];
  let { result } = await call("search", { query: "SVB Financial" }, { quotes: priv, news: [] });
  assert.deepEqual(JSON.parse(result.content[0].text), {
    quotes: [],
    news: [],
    note: "No listed symbol matches. Yahoo knows these only as private or unlisted companies: SVB Financial Group, SVB Financial Services. A delisted company has no symbol either.",
  });
  ({ result } = await call("search", { query: "Toyota" }, { quotes: [{ symbol: "TM", shortname: "Toyota" }, ...priv], news: [] }));
  assert.deepEqual(JSON.parse(result.content[0].text), { quotes: [{ symbol: "TM", shortname: "Toyota" }], news: [] });
  ({ result } = await call("search", { query: "zzzz" }, { quotes: [], news: [] }));
  assert.match(JSON.parse(result.content[0].text).note, /^No symbol matches/);
});

test("search explains Yahoo's refusal of non-Latin text", async () => {
  const { result } = await call("search", { query: "トヨタ自動車" }, () => {
    throw Object.assign(new Error("Invalid Search Query"), { name: "BadRequestError" });
  });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Invalid Search Query\. Yahoo search takes Latin-script text only/);
});

test("options says when the symbol has none or the date is not an expiry", async () => {
  const quote = { regularMarketPrice: 100 };
  let { result } = await call("options", { symbol: "7203.T" }, { underlyingSymbol: "7203.T", quote, expirationDates: [], options: [] });
  assert.equal(JSON.parse(result.content[0].text).note, "Yahoo lists no options for this symbol.");
  const expirationDates = [new Date("2027-01-08"), new Date("2027-01-15"), new Date("2027-01-22"), new Date("2027-02-19")];
  const empty = { underlyingSymbol: "SPY", quote, expirationDates, options: [{ expirationDate: new Date("2027-01-16"), calls: [], puts: [] }] };
  ({ result } = await call("options", { symbol: "SPY", date: "2027-01-16", strikeWindowPct: 1 }, empty));
  assert.equal(
    JSON.parse(result.content[0].text).note,
    "No contracts expire on 2027-01-16. The nearest expiry dates are 2027-01-15 and 2027-01-22; pass one from expirationDates.",
  );
  const listed = { ...empty, options: [{ expirationDate: new Date("2027-01-15"), calls: [{ strike: 100 }], puts: [] }] };
  ({ result } = await call("options", { symbol: "SPY", date: "2027-01-15" }, listed));
  assert.equal(JSON.parse(result.content[0].text).note, undefined);
});

test("historical keeps the adjusted close, and weekly and monthly tables fold in Yahoo's extra row for now", async () => {
  const day = (iso, close, extra = {}) => ({ date: new Date(iso), open: close, high: close, low: close, close, volume: 1, ...extra });
  let { result } = await call("historical", { symbol: "KO", period1: "2025-11-25" }, [day("2025-11-25T14:30:00Z", 72.61, { adjClose: 70.339 })]);
  let out = JSON.parse(result.content[0].text);
  assert.deepEqual(out.columns, ["date", "open", "high", "low", "close", "volume", "adjclose"]);
  assert.equal(out.rows[0][6], 70.339);
  const months = [day("2026-11-01T04:00:00Z", 1), day("2026-12-01T05:00:00Z", 2), day("2026-12-30T21:39:52Z", 3)];
  ({ result } = await call("historical", { symbol: "^GSPC", period1: "2026-11-01", interval: "1mo" }, months));
  out = JSON.parse(result.content[0].text);
  assert.equal(out.rows.length, 2);
  // The month's row has the latest close; the rest of it is the month's.
  assert.deepEqual(out.rows[1], ["2026-12-01T05:00:00Z", 2, 3, 2, 3, 1]);
  ({ result } = await call("chart", { symbol: "^GSPC", period1: "2026-11-01", interval: "1mo" }, { meta: {}, quotes: months }));
  out = JSON.parse(result.content[0].text);
  assert.deepEqual(
    out.rows.map((r) => r[0]),
    ["2026-11-01T04:00:00Z", "2026-12-01T05:00:00Z"],
  );
  assert.equal(out.rows[1][4], 3);
  const weeks = [day("2026-11-29T15:00:00Z", 1), day("2026-12-06T15:00:00Z", 2), day("2026-12-11T06:45:03Z", 3)];
  ({ result } = await call("chart", { symbol: "^N225", period1: "2026-11-16", interval: "1wk" }, { meta: {}, quotes: weeks }));
  out = JSON.parse(result.content[0].text);
  assert.equal(out.rows.length, 2);
  assert.equal(out.rows[1][4], 3);
  // Daily bars are never dropped, and a full week apart is a real bar.
  ({ result } = await call("chart", { symbol: "X", period1: "2026-11-16" }, { meta: {}, quotes: weeks }));
  assert.equal(JSON.parse(result.content[0].text).rows.length, 3);
  const full = [day("2026-11-29T15:00:00Z", 1), day("2026-12-06T15:00:00Z", 2)];
  ({ result } = await call("chart", { symbol: "X", period1: "2026-11-16", interval: "1wk" }, { meta: {}, quotes: full }));
  assert.equal(JSON.parse(result.content[0].text).rows.length, 2);
});
