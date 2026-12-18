import { test } from "node:test";
import assert from "node:assert/strict";
import YahooFinance from "yahoo-finance2";
import { ExtendedCookieJar } from "yahoo-finance2/lib/cookieJar";
import { createMcpHandler } from "../lib/server.js";

// The other tests use a fake client. These run the real yahoo-finance2 over a
// fake network, so its own result checks and error messages are in play.

const json = (body, init) => Response.json(body, init);
const quoteRow = (symbol, extra = {}) => ({
  symbol,
  language: "en-US",
  region: "US",
  quoteType: "EQUITY",
  triggerable: true,
  marketState: "CLOSED",
  tradeable: false,
  exchange: "NMS",
  fullExchangeName: "NasdaqGS",
  market: "us_market",
  sourceInterval: 15,
  exchangeDataDelayedBy: 0,
  exchangeTimezoneName: "America/New_York",
  exchangeTimezoneShortName: "EST",
  gmtOffSetMilliseconds: -18000000,
  esgPopulated: false,
  priceHint: 2,
  regularMarketPrice: 5,
  ...extra,
});
const quotes = (rows) => json({ quoteResponse: { result: rows, error: null } });

// `routes` maps a URL pattern to a response. Cookie and crumb requests
// succeed unless a route says otherwise. Each call gets its own cookie jar,
// because the library keeps its session in the jar and shares one by default.
async function callTool(name, args, routes) {
  const fetch = async (url) => {
    for (const [pattern, respond] of routes) if (pattern.test(String(url))) return respond();
    if (/getcrumb/.test(String(url))) return new Response("crumb");
    return new Response("{}", { headers: { "set-cookie": "A3=d; Domain=.yahoo.com; Path=/" } });
  };
  const logger = { info() {}, warn() {}, error() {}, debug() {}, dir() {} };
  const client = new YahooFinance({ fetch, logger, cookieJar: new ExtendedCookieJar(), suppressNotices: ["yahooSurvey"] });
  const res = await createMcpHandler({ client })(
    new Request("https://x.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
  );
  const { result } = await res.json();
  return { isError: result.isError === true, text: result.content[0].text };
}

test("real client: quote marks the symbol Yahoo left out", async () => {
  const { isError, text } = await callTool("quote", { symbols: "nope,AAPL" }, [
    [/v7\/finance\/quote/, () => quotes([quoteRow("AAPL")])],
  ]);
  assert.equal(isError, false, text);
  const rows = JSON.parse(text);
  assert.deepEqual(rows[0], { symbol: "nope", error: "No quote: unknown or delisted symbol. Check it with search." });
  assert.equal(rows[1].symbol, "AAPL");
  assert.equal(rows[1].regularMarketPrice, 5);
  assert.equal(rows.length, 2);
});

test("real client: a delisted symbol gets the same row", async () => {
  const { text } = await callTool("quote", { symbols: "GONE" }, [
    [/v7\/finance\/quote/, () => quotes([{ symbol: "GONE", quoteType: "NONE" }])],
  ]);
  assert.deepEqual(JSON.parse(text), [{ symbol: "GONE", error: "No quote: unknown or delisted symbol. Check it with search." }]);
});

test("real client: Yahoo's placeholder row for BRK.B does not fail the other quotes", async () => {
  // The row Yahoo sent for BRK.B on 2026-12-12, which the library's schema rejects.
  const placeholder = {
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
    symbol: "BRK.B",
    isCMEFuture: false,
  };
  const { isError, text } = await callTool("quote", { symbols: ["BRK.B", "AAPL"] }, [
    [/v7\/finance\/quote/, () => quotes([placeholder, quoteRow("AAPL", { regularMarketTime: 1797022801 })])],
  ]);
  assert.equal(isError, false, text);
  const rows = JSON.parse(text);
  assert.deepEqual(rows[0], {
    symbol: "BRK.B",
    error: "No quote: unknown or delisted symbol. Check it with search. If this is a share class, Yahoo writes it with a hyphen: try BRK-B.",
  });
  assert.equal(rows[1].symbol, "AAPL");
  assert.equal(rows[1].regularMarketPrice, 5);
  assert.equal(rows[1].regularMarketTime, "2026-12-11T21:00:01Z");
  assert.equal(rows.length, 2);
});

test("real client: a 429 from Yahoo gets the rate-limit hint", async () => {
  const limited = () => new Response("Too Many Requests\r\n", { status: 429, statusText: "Too Many Requests" });
  let { isError, text } = await callTool("quote", { symbols: "AAPL" }, [[/v7\/finance\/quote/, limited]]);
  assert.equal(isError, true);
  assert.match(text, /^HTTPError: Too Many Requests\. Yahoo is rate-limiting this server\./);
  // The crumb request fails first when the limit is already on.
  ({ isError, text } = await callTool("quote", { symbols: "AAPL" }, [[/getcrumb/, limited]]));
  assert.equal(isError, true);
  assert.match(text, /Yahoo is rate-limiting this server\./);
});

test("real client: an unknown symbol in quoteSummary points to search", async () => {
  const body = { quoteSummary: { result: null, error: { code: "Not Found", description: "Quote not found for symbol: NOPE" } } };
  const { isError, text } = await callTool("quoteSummary", { symbol: "NOPE" }, [
    [/quoteSummary/, () => json(body, { status: 404 })],
  ]);
  assert.equal(isError, true);
  assert.equal(text, "Error: Quote not found for symbol: NOPE. Check the symbol with search.");
});

test("real client: a missing endpoint does not blame the symbol", async () => {
  const { isError, text } = await callTool("quoteSummary", { symbol: "AAPL" }, [
    [/quoteSummary/, () => new Response("<html><body>404 Not Found</body></html>", { status: 404 })],
  ]);
  assert.equal(isError, true);
  assert.match(text, /^HTTPError: Yahoo answered with a web page instead of data \(HTTP 404\)\. Yahoo is not serving data/);
  assert.doesNotMatch(text, /symbol|</);
});

test("real client: a web page sent with status 200 is not passed on", async () => {
  const { isError, text } = await callTool("quoteSummary", { symbol: "AAPL" }, [
    [/quoteSummary/, () => new Response("<!DOCTYPE html><html><body>We'll be right back</body></html>")],
  ]);
  assert.equal(isError, true);
  assert.match(text, /^Error: Yahoo answered with a web page instead of data\. Yahoo is not serving data/);
  assert.doesNotMatch(text, /</);
});

test("real client: a rejected session says so", async () => {
  const body = { quoteSummary: { result: null, error: { code: "Unauthorized", description: "Invalid Crumb" } } };
  const { isError, text } = await callTool("quoteSummary", { symbol: "AAPL" }, [
    [/quoteSummary/, () => json(body, { status: 401 })],
  ]);
  assert.equal(isError, true);
  assert.match(text, /^Error: Invalid Crumb\. Yahoo rejected this server's session\./);
});

test("real client: a rate limit on the trending lookup does not invite a retry", async () => {
  const trending = { finance: { result: [{ count: 1, quotes: [{ symbol: "AAPL" }], jobTimestamp: 1, startInterval: 1 }], error: null } };
  const { isError, text } = await callTool("trendingSymbols", {}, [
    [/trending/, () => json(trending)],
    [/v7\/finance\/quote/, () => new Response("Too Many Requests", { status: 429 })],
  ]);
  assert.equal(isError, false, text);
  assert.deepEqual(JSON.parse(text), {
    quotes: [{ symbol: "AAPL" }],
    note: "Yahoo is rate-limiting this server, so names and prices were skipped. Don't call quote for them right away.",
  });
});

test("real client: insights for an unknown symbol gets the note", async () => {
  const { isError, text } = await callTool("insights", { symbol: "NOPE" }, [
    [/insights/, () => json({ finance: { result: { symbol: "NOPE", sigDevs: [] }, error: null } })],
  ]);
  assert.equal(isError, false, text);
  assert.match(JSON.parse(text).note, /no insights/);
});

test("real client: insights answers when Yahoo leaves out the technical outlook", async () => {
  const result = {
    symbol: "AAPL",
    instrumentInfo: { valuation: { color: 0, description: "Overvalued", provider: "Trading Central" } },
    reports: [{ id: "r1", provider: "Argus Research", reportDate: "2026-12-01T11:26:24Z", reportTitle: "t", reportType: "Stock Picks", title: "t", headHtml: "<p>t</p>" }],
    sigDevs: [{ headline: "h", date: "2026-11-13" }],
    secReports: [{ id: "s1", type: "Periodic Financial Reports", title: "10-K", description: "Annual report", filingDate: 1794182400000, snapshotUrl: "https://example.com/s.png", formType: "10-K", exhibits: [] }],
  };
  const { isError, text } = await callTool("insights", { symbol: "AAPL" }, [[/insights/, () => json({ finance: { result, error: null } })]]);
  assert.equal(isError, false, text);
  const out = JSON.parse(text);
  assert.equal(out.instrumentInfo.valuation.description, "Overvalued");
  // The library still turns Yahoo's dates into dates.
  assert.deepEqual([out.reports[0].reportDate, out.sigDevs[0].date, out.secReports[0].filingDate], ["2026-12-01T11:26:24Z", "2026-11-13", "2026-11-09"]);
  assert.equal("headHtml" in out.reports[0], false);
});

test("real client: trendingSymbols keeps names when one row is of an unknown kind", async () => {
  const trending = { finance: { result: [{ count: 2, quotes: [{ symbol: "AAPL" }, { symbol: "ODD" }], jobTimestamp: 1, startInterval: 1 }], error: null } };
  const { isError, text } = await callTool("trendingSymbols", {}, [
    [/trending/, () => json(trending)],
    [/v7\/finance\/quote/, () => quotes([quoteRow("AAPL", { shortName: "Apple" }), { symbol: "ODD", quoteType: "NEWKIND", shortName: "Odd" }])],
  ]);
  assert.equal(isError, false, text);
  assert.deepEqual(JSON.parse(text), {
    quotes: [
      { symbol: "AAPL", shortName: "Apple", quoteType: "EQUITY", regularMarketPrice: 5 },
      { symbol: "ODD", shortName: "Odd", quoteType: "NEWKIND" },
    ],
  });
});

test("real client: screener keeps its rows when one is of an unknown kind", async () => {
  const body = {
    finance: {
      result: [
        {
          id: "x",
          title: "Day Gainers",
          description: "d",
          canonicalName: "DAY_GAINERS",
          start: 0,
          count: 2,
          total: 2,
          quotes: [quoteRow("AAPL", { regularMarketTime: 1765486800 }), { symbol: "ODD", quoteType: "SOMETHING_NEW", exchange: "NMS", regularMarketPrice: 3 }],
        },
      ],
      error: null,
    },
  };
  const { isError, text } = await callTool("screener", { screen: "day_gainers" }, [[/finance\/screener/, () => json(body)]]);
  assert.equal(isError, false, text);
  const out = JSON.parse(text);
  assert.equal(out.title, "Day Gainers");
  assert.deepEqual(
    out.quotes.map((q) => [q.symbol, q.regularMarketPrice]),
    [
      ["AAPL", 5],
      ["ODD", 3],
    ],
  );
  assert.equal(out.quotes[0].regularMarketTime, "2025-12-11T21:00:00Z");
});

test("real client: similar symbols marks the one Yahoo left out", async () => {
  const body = { finance: { result: [{ symbol: "AAPL", recommendedSymbols: [{ symbol: "MSFT", score: 0.1 }] }], error: null } };
  const { isError, text } = await callTool("recommendationsBySymbol", { symbols: ["AAPL", "NOPE"] }, [
    [/recommendationsbysymbol/, () => json(body)],
  ]);
  assert.equal(isError, false, text);
  const rows = JSON.parse(text);
  assert.equal(rows[0].recommendedSymbols[0].symbol, "MSFT");
  assert.match(rows[1].error, /^No similar symbols/);
});
