import { test } from "node:test";
import YahooFinance from "yahoo-finance2";
import assert from "node:assert/strict";
import { quoteSummary_modules } from "yahoo-finance2/modules/quoteSummary";
import {
  FundamentalsTimeSeries_Modules,
  FundamentalsTimeSeries_Types,
} from "yahoo-finance2/modules/fundamentalsTimeSeries";
import { createMcpHandler, errorHint, okResult } from "../lib/server.js";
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
      "historical",
      "options",
      "trendingSymbols",
      "screener",
      "recommendationsBySymbol",
      "insights",
      "fundamentalsTimeSeries",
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
  assert.deepEqual(calls[0], { method: "quote", args: [["AAPL"], { return: "array" }] });
  ({ calls } = await call("quote", { symbols: ["AAPL", "7203.T"], fields: ["regularMarketPrice"] }));
  assert.deepEqual(calls[0].args, [["AAPL", "7203.T"], { fields: ["regularMarketPrice"], return: "array" }]);
});

test("quote follows the requested order and marks symbols with no quote", async () => {
  const error = "No quote: unknown or delisted symbol. Use search.";
  const quotes = [{ symbol: "7203.T", bookValue: 2 }, { symbol: "AAPL", bookValue: 1 }];
  let { result } = await call("quote", { symbols: ["aapl", "nope", "7203.T", "NOPE"] }, quotes);
  assert.deepEqual(JSON.parse(result.content[0].text), [
    { symbol: "AAPL" },
    { symbol: "nope", error },
    { symbol: "7203.T" },
  ]);
  ({ result } = await call("quote", { symbols: ["NOPE", "AAPL"], fields: ["bookValue"] }, quotes.slice(1)));
  assert.deepEqual(JSON.parse(result.content[0].text), [{ symbol: "NOPE", error }, { symbol: "AAPL", bookValue: 1 }]);
  // Yahoo spelling a symbol in lower case is still a match.
  ({ result } = await call("quote", { symbols: "AAPL" }, [{ symbol: "aapl" }]));
  assert.deepEqual(JSON.parse(result.content[0].text), [{ symbol: "aapl" }]);
  // A quote under a symbol nobody asked for is kept, after the rest.
  ({ result } = await call("quote", { symbols: "BRK.B" }, [{ symbol: "BRK-B" }]));
  assert.deepEqual(JSON.parse(result.content[0].text), [{ symbol: "BRK.B", error }, { symbol: "BRK-B" }]);
});

test("quote splits a comma-separated string into symbols", async () => {
  const { result, calls } = await call("quote", { symbols: "AAPL, MSFT," }, [{ symbol: "AAPL" }, { symbol: "MSFT" }]);
  assert.deepEqual(calls[0].args, [["AAPL", "MSFT"], { return: "array" }]);
  assert.deepEqual(JSON.parse(result.content[0].text), [{ symbol: "AAPL" }, { symbol: "MSFT" }]);
});

test("quoteSummary defaults to price and summaryDetail and drops repeats", async () => {
  let { calls } = await call("quoteSummary", { symbol: "AAPL" });
  assert.deepEqual(calls[0].args, ["AAPL", { modules: ["price", "summaryDetail"] }]);
  ({ calls } = await call("quoteSummary", { symbol: "AAPL", modules: ["assetProfile", "assetProfile"] }));
  assert.deepEqual(calls[0].args, ["AAPL", { modules: ["assetProfile"] }]);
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

test("screener maps screen to scrIds", async () => {
  const { calls } = await call("screener", { screen: "most_actives", count: 10 });
  assert.deepEqual(calls[0].args, [{ count: 10, scrIds: "most_actives" }]);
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
  ({ result } = await call("trendingSymbols", {}, (method) => {
    if (method === "quote") throw new Error("Too Many Requests");
    return trending;
  }));
  assert.deepEqual(JSON.parse(result.content[0].text), {
    quotes: [{ symbol: "META" }, { symbol: "^DJI" }],
    note: "Yahoo did not return names and prices this time. Call quote with these symbols to get them.",
  });
});

test("trendingSymbols with nothing trending makes no second request", async () => {
  const { result, calls } = await call("trendingSymbols", {}, { count: 0, quotes: [] });
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(result.content[0].text), { quotes: [] });
});

test("fundamentalsTimeSeries maps statement to module", async () => {
  const { calls } = await call("fundamentalsTimeSeries", {
    symbol: "AAPL",
    statement: "cash-flow",
    type: "annual",
    period1: "2022-01-01",
  });
  assert.deepEqual(calls[0].args, ["AAPL", { type: "annual", period1: "2022-01-01", module: "cash-flow" }]);
});

test("search, options, recommendations and insights pass their arguments", async () => {
  let { calls } = await call("search", { query: "Toyota", quotesCount: 3, newsCount: 0 });
  assert.deepEqual(calls[0].args, ["Toyota", { quotesCount: 3, newsCount: 0 }]);
  ({ calls } = await call("options", { symbol: "AAPL", date: "2026-12-18" }));
  assert.deepEqual(calls[0].args, ["AAPL", { date: "2026-12-18" }]);
  ({ calls } = await call("recommendationsBySymbol", { symbols: ["AAPL", "MSFT"] }));
  assert.deepEqual(calls[0].args, [["AAPL", "MSFT"]]);
  ({ calls } = await call("insights", { symbol: "AAPL" }));
  assert.deepEqual(calls[0].args, ["AAPL", {}]);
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
  assert.deepEqual(calls[0].args, [["AAPL"], { return: "array" }]);
});

test("too many symbols is an error", async () => {
  const symbols = Array.from({ length: 51 }, (_, i) => `S${i}`);
  const { result, calls } = await call("quote", { symbols });
  assert.equal(result.isError, true);
  assert.equal(calls.length, 0);
});

test("results come back once, as compact JSON with short dates", async () => {
  const when = new Date("2026-12-04T06:00:00Z");
  const { result } = await call("quote", { symbols: "AAPL" }, [{ symbol: "AAPL", regularMarketTime: when }]);
  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent, undefined);
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].text, '[{"symbol":"AAPL","regularMarketTime":"2026-12-04T06:00:00Z"}]');
});

const SEARCH_HINT = "Check the symbol with the search tool.";

async function errorText(thrown) {
  const { result } = await call("quote", { symbols: "NOPE" }, () => {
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
  assert.equal(await errorText(new TypeError("Bad thing.\n")), "TypeError: Bad thing");
});

test("error text is tidied before the hint is added", async () => {
  assert.equal(await errorText(new Error("No data found!\r\n")), `Error: No data found. ${SEARCH_HINT}`);
  const page = Object.assign(new Error("<!DOCTYPE html><title>404 Not Found</title>"), { code: 404 });
  assert.equal(await errorText(page), "Error: Yahoo answered with an error page (HTTP 404)");
  assert.equal((await errorText(new Error("x".repeat(1000)))).length, "Error: ".length + 301);
});

test("unknown symbols get the search hint, one case per wording", () => {
  for (const message of ["Quote not found for symbol: X", "No data found", "Symbol may be DELISTED"]) {
    assert.equal(errorHint(new Error(message)), SEARCH_HINT, message);
  }
  const invalid = Object.assign(new Error("Failed Yahoo Schema validation"), { name: "FailedYahooValidationError" });
  assert.match(errorHint(invalid), /unknown symbol or region/);
});

test("rate limits get the rate-limit hint, with or without a status code", () => {
  const limited = [
    Object.assign(new Error(""), { code: 429 }),
    new Error("Edge: Too Many Requests"),
    new Error("RATE LIMIT exceeded"),
    new Error("Failed to get crumb, status 429, statusText: "),
  ];
  for (const error of limited) assert.match(errorHint(error), /rate-limiting .* try again later/, error.message);
  assert.match(errorHint(new Error("No set-cookie header present in Yahoo's response.")), /often a rate limit/);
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
