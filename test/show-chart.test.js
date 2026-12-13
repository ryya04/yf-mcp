import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createMcpHandler, UI_EXTENSION, UI_MIME_TYPE } from "../lib/server.js";
import CHART_HTML from "../lib/ui/chart-html.js";
import { PAYLOAD_VERSION as PAGE_PAYLOAD_VERSION } from "../ui/chart/data.js";
import { CHART_META_KEY, CHART_RESOURCE_URI, MAX_BARS, PAYLOAD_VERSION, RANGE_NAMES, fetchFacts, fetchShowChart, resolveRange, shapeShowChart } from "../lib/show-chart.js";

const NOW = new Date("2026-12-13T15:00:00Z");
const sec = (iso) => Date.parse(iso) / 1000;
const bar = (iso, close, extra = {}) => ({ date: new Date(iso), open: close - 1, high: close + 2, low: close - 2, close, volume: 1000, ...extra });

test("showChart: each range asks Yahoo for the right start and bar size", () => {
  const ask = (range, interval) => {
    const r = resolveRange(range, interval, NOW);
    return [r.period1.toISOString(), r.interval];
  };
  assert.deepEqual(ask("1d"), ["2026-12-08T15:00:00.000Z", "5m"]);
  assert.deepEqual(ask("5d"), ["2026-12-03T15:00:00.000Z", "15m"]);
  assert.deepEqual(ask("1mo"), ["2026-11-13T15:00:00.000Z", "1h"]);
  assert.deepEqual(ask("6mo"), ["2026-06-13T15:00:00.000Z", "1d"]);
  assert.deepEqual(ask("ytd"), ["2026-01-01T00:00:00.000Z", "1d"]);
  assert.deepEqual(ask("1y"), ["2025-12-13T15:00:00.000Z", "1d"]);
  assert.deepEqual(ask("5y"), ["2021-12-13T15:00:00.000Z", "1wk"]);
  // Yahoo's monthly bars start in 1985; its weekly ones at the first trade.
  assert.deepEqual(ask("max"), ["1900-01-01T00:00:00.000Z", "1wk"]);
  assert.deepEqual(ask("1y", "1wk"), ["2025-12-13T15:00:00.000Z", "1wk"]);
  // Only the one-day chart shows trading outside regular hours.
  assert.equal(resolveRange("1d", undefined, NOW).includePrePost, true);
  assert.equal(resolveRange("5d", undefined, NOW).includePrePost, false);
  for (const range of RANGE_NAMES) assert.ok(resolveRange(range, undefined, NOW).period1 < NOW, range);
});

test("showChart: a month back from the 31st is the month's last day, not the next month", () => {
  assert.equal(resolveRange("1mo", undefined, new Date("2026-03-31T12:00:00Z")).period1.toISOString(), "2026-02-28T12:00:00.000Z");
  assert.equal(resolveRange("6mo", undefined, new Date("2026-08-31T12:00:00Z")).period1.toISOString(), "2026-02-28T12:00:00.000Z");
});

test("showChart: the summary has the numbers and no rows; the rows go to the widget", () => {
  const result = {
    meta: {
      symbol: "AAPL",
      longName: "Apple Inc.",
      currency: "USD",
      fullExchangeName: "NasdaqGS",
      instrumentType: "EQUITY",
      exchangeTimezoneName: "America/New_York",
      gmtoffset: -18000,
      priceHint: 2,
      chartPreviousClose: 100,
      regularMarketTime: new Date("2026-12-11T21:00:01Z"),
    },
    quotes: [bar("2026-12-09T14:30:00Z", 110), bar("2026-12-10T14:30:00Z", 104.123456789), bar("2026-12-11T14:30:00Z", 120, { high: 125 })],
    events: {
      dividends: [{ date: new Date("2026-12-10T14:30:00Z"), amount: 0.27 }, { date: new Date("2026-01-10T14:30:00Z"), amount: 0.26 }],
      splits: [{ date: new Date("2026-12-11T14:30:00Z"), splitRatio: "4:1" }],
    },
  };
  const { value, meta } = shapeShowChart(result, { symbol: "aapl", range: "6mo", interval: "1d" });
  assert.deepEqual(
    { ...value, note: undefined },
    {
      symbol: "AAPL",
      name: "Apple Inc.",
      currency: "USD",
      range: "6mo",
      interval: "1d",
      bars: 3,
      from: "2026-12-09",
      to: "2026-12-11",
      start: 100,
      last: 120,
      changePct: 20,
      high: 125,
      low: 102.123456789,
      note: undefined,
    },
  );
  assert.match(value.note, /chart/);
  assert.equal(meta.v, PAYLOAD_VERSION);
  assert.deepEqual(meta.columns, ["t", "c", "v"]);
  assert.deepEqual(meta.rows[1], [sec("2026-12-10T14:30:00Z"), 104.1235, 1000]);
  assert.equal(meta.regular, undefined);
  assert.equal(meta.baseline, 100);
  assert.equal(meta.timezone, "America/New_York");
  assert.equal(meta.asOf, sec("2026-12-11T21:00:01Z"));
  // Only events inside the range shown.
  assert.deepEqual(meta.dividends, [{ t: sec("2026-12-10T14:30:00Z"), amount: 0.27 }]);
  assert.deepEqual(meta.splits, [{ t: sec("2026-12-11T14:30:00Z"), ratio: "4:1" }]);
  assert.deepEqual(meta.summary, value);
});

test("showChart: 1d keeps the exchange's last trading day, measured from the close before it", () => {
  // Tokyo: 00:00Z is 09:00 local. Two sessions; the second is the day shown.
  const meta = { symbol: "7203.T", instrumentType: "EQUITY", gmtoffset: 32400, chartPreviousClose: 1 };
  const quotes = [
    bar("2026-12-10T00:00:00Z", 3300),
    bar("2026-12-10T06:20:00Z", 3381),
    bar("2026-12-11T00:00:00Z", 3390),
    bar("2026-12-11T06:25:00Z", 3364),
  ];
  const args = { symbol: "7203.T", range: "1d", interval: "5m" };
  const { value, meta: payload } = shapeShowChart({ meta, quotes }, args);
  assert.equal(value.bars, 2);
  assert.equal(value.start, 3381);
  assert.equal(value.changePct, -0.5);
  assert.ok(value.from instanceof Date, "intraday bars are stamped with their time");
  assert.equal(payload.rows[0][0], Date.parse("2026-12-11T00:00:00Z") / 1000);

  // Yahoo names the official close before the latest session, and that
  // session's latest price. Both come from the closing auction, which the
  // five-minute bars stop short of.
  const official = { ...meta, previousClose: 3373, regularMarketPrice: 3365, regularMarketTime: new Date("2026-12-11T06:30:00Z") };
  const latest = shapeShowChart({ meta: official, quotes }, args);
  assert.equal(latest.value.start, 3373);
  assert.equal(latest.value.last, 3365);
  assert.equal(latest.value.changePct, -0.24);
  assert.equal(latest.meta.baseline, 3373);
  // They are about the latest session only: an older day keeps its own bars.
  const older = shapeShowChart({ meta: { ...official, regularMarketTime: new Date("2026-12-14T06:30:00Z") }, quotes }, args);
  assert.equal(older.value.start, 3381);
  assert.equal(older.value.last, 3364);
});

test("showChart: 1d draws pre-market and after-hours apart from the regular session", () => {
  const hours = (d) => [{ start: new Date(`2026-12-${d}T14:30:00Z`), end: new Date(`2026-12-${d}T21:00:00Z`) }];
  const meta = {
    instrumentType: "EQUITY",
    gmtoffset: -18000,
    previousClose: 100,
    regularMarketPrice: 111,
    regularMarketTime: new Date("2026-12-11T21:00:01Z"),
    tradingPeriods: { pre: [], post: [], regular: [hours(10), hours(11), hours(14)] },
  };
  const quotes = [
    bar("2026-12-10T20:55:00Z", 99),
    bar("2026-12-10T23:00:00Z", 98), // the day before's after-hours
    bar("2026-12-11T10:00:00Z", 101), // pre-market
    bar("2026-12-11T14:30:00Z", 105, { high: 120 }),
    bar("2026-12-11T20:55:00Z", 110),
    bar("2026-12-12T00:30:00Z", 112, { high: 130 }), // after hours, past midnight UTC
  ];
  const args = { symbol: "X", range: "1d", interval: "5m" };
  const { value, meta: payload } = shapeShowChart({ meta, quotes }, args);
  // The summary is the regular session; the widget gets the whole day.
  assert.equal(value.bars, 2);
  assert.equal(value.start, 100);
  assert.equal(value.last, 111);
  assert.equal(value.high, 120);
  assert.equal(value.afterHours, 112);
  assert.equal(payload.rows.length, 4);
  assert.deepEqual(payload.regular, [sec("2026-12-11T14:30:00Z"), sec("2026-12-11T21:00:00Z")]);

  // A morning with only pre-market trades is not yet the day to show, and
  // the day before is measured from a regular close, not an after-hours one.
  const monday = [...quotes, bar("2026-12-14T10:00:00Z", 113)];
  const early = shapeShowChart({ meta: { ...meta, previousClose: undefined }, quotes: monday }, args);
  assert.equal(early.meta.rows.length, 4);
  assert.equal(early.meta.rows.at(-1)[0], sec("2026-12-12T00:30:00Z"));
  assert.equal(early.value.start, 99);

  // A market with no trading outside regular hours has nothing to mark.
  const plain = shapeShowChart({ meta, quotes: quotes.slice(3, 5) }, args);
  assert.equal(plain.meta.regular, undefined);
  assert.equal(plain.value.afterHours, undefined);
});

test("showChart: a session that crosses midnight UTC is still one day", () => {
  // New York on a day when the session runs 14:30Z to 21:00Z, and a late bar.
  const meta = { instrumentType: "EQUITY", gmtoffset: -18000 };
  const quotes = [bar("2026-12-10T20:55:00Z", 10), bar("2026-12-11T14:30:00Z", 11), bar("2026-12-12T00:55:00Z", 12)];
  const { value } = shapeShowChart({ meta, quotes }, { symbol: "X", range: "1d", interval: "5m" });
  assert.equal(value.bars, 2);
  assert.equal(value.start, 10);
});

test("showChart: for a market that never closes, 1d is the last 24 hours", () => {
  const meta = { instrumentType: "CRYPTOCURRENCY", gmtoffset: 0 };
  const quotes = [bar("2026-12-12T10:00:00Z", 1), bar("2026-12-12T15:00:00Z", 2), bar("2026-12-12T20:00:00Z", 3), bar("2026-12-13T15:00:00Z", 4)];
  const { value } = shapeShowChart({ meta, quotes }, { symbol: "BTC-USD", range: "1d", interval: "5m" });
  assert.equal(value.bars, 2);
  assert.equal(value.start, 2);
});

test("showChart: 5d keeps five trading days", () => {
  const meta = { instrumentType: "EQUITY", gmtoffset: 0 };
  const quotes = [3, 4, 7, 8, 9, 10, 11].flatMap((d) => [bar(`2026-12-${String(d).padStart(2, "0")}T10:00:00Z`, d), bar(`2026-12-${String(d).padStart(2, "0")}T11:00:00Z`, d)]);
  const { value } = shapeShowChart({ meta, quotes }, { symbol: "X", range: "5d", interval: "15m" });
  assert.equal(value.bars, 10);
  assert.equal(value.start, 4);
});

test("showChart: Yahoo's extra row for now becomes the last bar's close", () => {
  // The week's own bar lags: the row after it has the latest price.
  const weekly = [bar("2026-11-30T05:00:00Z", 1), bar("2026-12-07T05:00:00Z", 2), bar("2026-12-11T21:00:00Z", 3, { high: 9, low: 0.5 })];
  const week = shapeShowChart({ meta: {}, quotes: weekly }, { symbol: "X", range: "5y", interval: "1wk" });
  assert.equal(week.value.bars, 2);
  assert.equal(week.value.last, 3);
  assert.equal(week.value.high, 9);
  assert.equal(week.value.low, -1, "the lows of the earlier bars still count");
  assert.equal(week.meta.rows.at(-1)[0], sec("2026-12-07T05:00:00Z"));
  // Late in a month the row is four weeks after the month's bar, and is
  // still the same month.
  const monthly = [bar("2026-11-01T00:00:00Z", 1), bar("2026-12-01T00:00:00Z", 2), bar("2026-12-30T15:00:00Z", 3)];
  const month = shapeShowChart({ meta: { gmtoffset: 0 }, quotes: monthly }, { symbol: "X", range: "max", interval: "1mo" });
  assert.equal(month.value.bars, 2);
  assert.equal(month.value.last, 3);
  // November's bar in New York is from before the clocks went back; Yahoo's
  // offset is the one in force now.
  const autumn = [bar("2026-10-01T04:00:00Z", 1), bar("2026-11-01T04:00:00Z", 2), bar("2026-11-30T21:00:01Z", 3)];
  const november = shapeShowChart({ meta: { gmtoffset: -18000 }, quotes: autumn }, { symbol: "X", range: "max", interval: "1mo" });
  assert.equal(november.value.bars, 2);
  assert.equal(november.value.last, 3);
  // A new period's own bar is kept.
  const next = [bar("2026-11-01T00:00:00Z", 1), bar("2026-12-01T00:00:00Z", 2)];
  assert.equal(shapeShowChart({ meta: { gmtoffset: 0 }, quotes: next }, { symbol: "X", range: "max", interval: "1mo" }).value.bars, 2);
});

test("showChart: drops bars with no close, and bars past the cap", () => {
  const holes = [bar("2026-12-09T14:30:00Z", 1), { date: new Date("2026-12-10T14:30:00Z"), close: null }, bar("2026-12-11T14:30:00Z", 3)];
  assert.equal(shapeShowChart({ meta: {}, quotes: holes }, { symbol: "X", range: "6mo", interval: "1d" }).value.bars, 2);
  const many = Array.from({ length: MAX_BARS + 5 }, (_, i) => bar(new Date(Date.UTC(2000, 0, 1) + i * 86400000).toISOString(), i + 1));
  const capped = shapeShowChart({ meta: { chartPreviousClose: 999 }, quotes: many }, { symbol: "X", range: "1y", interval: "1d" });
  assert.equal(capped.value.bars, MAX_BARS);
  assert.equal(capped.value.start, 5, "measured from the last bar cut off, not from Yahoo's earlier close");
});

test("showChart: a long history fetched by the week is shown by the month", () => {
  // 600 weeks from Monday 2010-01-04.
  const weeks = Array.from({ length: 600 }, (_, i) => bar(new Date(Date.UTC(2010, 0, 4) + i * 7 * 86400000).toISOString(), i + 1, { volume: 10 }));
  const long = shapeShowChart({ meta: { gmtoffset: 0 }, quotes: weeks }, { symbol: "X", range: "max", interval: "1wk", resample: "1mo" });
  assert.equal(long.value.interval, "1mo");
  assert.equal(long.meta.interval, "1mo");
  assert.equal(long.value.from, "2010-01-04");
  assert.equal(long.value.start, 4, "the first month's close");
  assert.equal(long.value.last, 600);
  // January 2010 has four Mondays: its close is the fourth week's, its volume all four.
  assert.deepEqual(long.meta.rows[0], [sec("2010-01-04T00:00:00Z"), 4, 40]);
  assert.ok(long.value.bars > 130 && long.value.bars < 140);
  // A short history stays weekly, and so does a bar size the caller chose.
  const short = shapeShowChart({ meta: {}, quotes: weeks.slice(0, 100) }, { symbol: "X", range: "max", interval: "1wk", resample: "1mo" });
  assert.equal(short.value.interval, "1wk");
  assert.equal(shapeShowChart({ meta: {}, quotes: weeks }, { symbol: "X", range: "max", interval: "1wk" }).value.bars, 600);
});

test("showChart: a market shut for longer than the usual look-back is asked for again, further back", async () => {
  const calls = [];
  const client = {
    chart: async (symbol, options) => {
      calls.push(options.period1);
      // Nothing in the last five days; a session eight days ago.
      const quotes = NOW - options.period1 > 6 * 86400000 ? [bar("2026-12-05T02:00:00Z", 5), bar("2026-12-05T03:00:00Z", 6)] : [];
      return { meta: { instrumentType: "EQUITY", gmtoffset: 28800 }, quotes };
    },
  };
  const { value } = await fetchShowChart(client, { symbol: "600519.SS", range: "1d" }, NOW);
  assert.equal(calls.length, 2);
  assert.equal(value.bars, 2);
  // A daily range that is empty is not asked for twice.
  calls.length = 0;
  await fetchShowChart(client, { symbol: "600519.SS", range: "6mo" }, NOW);
  assert.equal(calls.length, 1);
});

test("showChart: today's figures keep what Yahoo has, and a failed request gives none", async () => {
  const asked = [];
  const quote = { marketCap: 3.1e12, regularMarketOpen: 125.33, regularMarketDayHigh: 128.92, regularMarketDayLow: 123.88, regularMarketVolume: 271591579, fiftyTwoWeekHigh: 243.37, fiftyTwoWeekLow: 123.88, trailingPE: 13.6981735, trailingAnnualDividendYield: 0.0041411165 };
  const facts = await fetchFacts({ quote: async (...args) => (asked.push(args), [quote]) }, "NVDA");
  assert.deepEqual(facts, { marketCap: 3.1e12, open: 125.33, high: 128.92, low: 123.88, volume: 271591579, high52: 243.37, low52: 123.88, pe: 13.69817, yield: 0.004141116 });
  // One request, for these fields only.
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0][0], ["NVDA"]);
  assert.ok(asked[0][1].fields.includes("fiftyTwoWeekHigh"));
  // An index has no market value, earnings or dividend; a currency trades no volume.
  assert.deepEqual(await fetchFacts({ quote: async () => [{ regularMarketOpen: 7035.73, regularMarketVolume: 0, trailingPE: null, marketCap: "n/a" }] }, "^GSPC"), { open: 7035.73 });
  assert.equal(await fetchFacts({ quote: async () => [{}] }, "X"), undefined);
  assert.equal(await fetchFacts({ quote: async () => [] }, "X"), undefined);
  assert.equal(await fetchFacts({ quote: async () => { throw new Error("down"); } }, "X"), undefined);
});

test("showChart: the whole history is measured from its first bar", () => {
  const quotes = [bar("1985-01-01T05:00:00Z", 50), bar("1985-02-01T05:00:00Z", 100)];
  const { value } = shapeShowChart({ meta: { chartPreviousClose: 17.66 }, quotes }, { symbol: "X", range: "max", interval: "1mo" });
  assert.equal(value.start, 50);
  assert.equal(value.changePct, 100);
});

test("showChart: no prices is a summary that says so, not an error", () => {
  const { value, meta } = shapeShowChart({ meta: { symbol: "X" }, quotes: [] }, { symbol: "X", range: "1d", interval: "5m" });
  assert.equal(value.bars, 0);
  assert.equal(value.last, undefined);
  assert.match(value.note, /no prices/);
  assert.deepEqual(meta.rows, []);
});

test("showChart: the most the widget can be sent stays a modest size", () => {
  // A full chart of five-minute bars at realistic prices and volumes.
  const quotes = Array.from({ length: MAX_BARS }, (_, i) => bar(new Date(Date.UTC(2026, 0, 1) + i * 300000).toISOString(), 47123.4567 + i, { volume: 123456789 + i }));
  const { meta } = shapeShowChart({ meta: { instrumentType: "CRYPTOCURRENCY" }, quotes }, { symbol: "X", range: "1y", interval: "5m" });
  assert.equal(meta.rows.length, MAX_BARS);
  assert.ok(JSON.stringify(meta).length < 70_000, `${JSON.stringify(meta).length} characters`);
});

// ---- Through the server ----------------------------------------------------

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

function chartClient(result) {
  const calls = [];
  return {
    calls,
    client: {
      chart: async (...args) => {
        calls.push(args);
        if (result instanceof Error) throw result;
        return result;
      },
      quote: async () => (calls.quotes = (calls.quotes ?? 0) + 1, [{ marketCap: 5e12, regularMarketOpen: 119, fiftyTwoWeekHigh: 130 }]),
    },
  };
}

const DAILY = {
  meta: { symbol: "AAPL", currency: "USD", chartPreviousClose: 100 },
  quotes: [bar("2026-12-10T14:30:00Z", 110), bar("2026-12-11T14:30:00Z", 120)],
};

test("showChart is the one tool that shows a widget; showChartData is for the widget alone", async () => {
  const { tools } = await rpc(createMcpHandler({ client: {} }), "tools/list");
  assert.deepEqual(tools.filter((t) => t._meta?.ui).map((t) => t.name), ["showChart", "showChartData"]);
  const tool = tools.find((t) => t.name === "showChart");
  // The second key is the address as hosts from before the extension settled read it.
  assert.deepEqual(tool._meta, { ui: { resourceUri: CHART_RESOURCE_URI }, "ui/resourceUri": CHART_RESOURCE_URI });
  assert.deepEqual(tool.inputSchema.required, ["symbol"]);
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ["symbol", "range", "interval"]);
  assert.equal(tool.annotations.readOnlyHint, true);
  // Hosts keep a tool that is visible to the app only out of the assistant's list.
  const data = tools.find((t) => t.name === "showChartData");
  assert.deepEqual(data._meta, { ui: { resourceUri: CHART_RESOURCE_URI, visibility: ["app"] } });
});

test("showChart sends the assistant a summary and the widget its rows", async () => {
  const { client, calls } = chartClient(DAILY);
  const result = await rpc(createMcpHandler({ client }), "tools/call", { name: "showChart", arguments: { symbol: "AAPL" } });
  assert.equal(result.isError, undefined);
  assert.equal(result.content.length, 1);
  const summary = JSON.parse(result.content[0].text);
  assert.equal(summary.range, "6mo");
  assert.equal(summary.last, 120);
  assert.equal(summary.rows, undefined);
  assert.equal(summary.marketCap, undefined);
  assert.equal(result.structuredContent, undefined, "structured content would reach the assistant in some clients");
  const payload = result._meta[CHART_META_KEY];
  assert.equal(payload.rows.length, 2);
  assert.equal(payload.marketCap, 5e12);
  assert.deepEqual(payload.facts, { open: 119, high52: 130 });
  assert.equal(summary.facts, undefined);
  assert.deepEqual(payload.summary, summary);
  // What Yahoo was asked.
  assert.equal(calls[0][0], "AAPL");
  assert.equal(calls[0][1].interval, "1d");
  assert.equal(calls[0][1].events, "div|split");
  assert.equal(calls[0][1].return, "array");
  assert.equal(calls[0][1].includePrePost, false);
  assert.ok(calls[0][1].period1 instanceof Date);
});

test("showChartData returns the rows as the result itself", async () => {
  const { client, calls } = chartClient(DAILY);
  const result = await rpc(createMcpHandler({ client }), "tools/call", { name: "showChartData", arguments: { symbol: "AAPL", range: "1y" } });
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.v, PAYLOAD_VERSION);
  assert.equal(payload.range, "1y");
  assert.equal(payload.rows.length, 2);
  assert.equal(result._meta, undefined);
  // Another range asks Yahoo for no figures; a widget that has none asks.
  assert.equal(payload.facts, undefined);
  assert.equal(calls.quotes, undefined);
  const again = await rpc(createMcpHandler({ client }), "tools/call", { name: "showChartData", arguments: { symbol: "AAPL", range: "1y", facts: true } });
  const withFigures = JSON.parse(again.content[0].text);
  assert.deepEqual(withFigures.facts, { open: 119, high52: 130 });
  assert.equal(withFigures.marketCap, 5e12);
  assert.equal(calls.quotes, 1);
});

test("showChart rejects a range or interval it does not have, before calling Yahoo", async () => {
  const { client, calls } = chartClient(DAILY);
  for (const args of [{ symbol: "AAPL", range: "2y" }, { symbol: "AAPL", interval: "1m" }, {}]) {
    const result = await rpc(createMcpHandler({ client }), "tools/call", { name: "showChart", arguments: args });
    assert.equal(result.isError, true, JSON.stringify(args));
  }
  assert.equal(calls.length, 0);
});

test("showChart turns a Yahoo error into a tool error with no widget data", async () => {
  const { client } = chartClient(new Error("No data found, symbol may be delisted"));
  const result = await rpc(createMcpHandler({ client }), "tools/call", { name: "showChart", arguments: { symbol: "NOPE" } });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /search/);
  assert.equal(result._meta, undefined);
});

test("the chart page is served as an MCP Apps resource", async () => {
  const handler = createMcpHandler({ client: {} });
  const { resources } = await rpc(handler, "resources/list");
  assert.deepEqual(resources.map((r) => [r.uri, r.mimeType]), [[CHART_RESOURCE_URI, UI_MIME_TYPE]]);
  const { contents } = await rpc(handler, "resources/read", { uri: CHART_RESOURCE_URI });
  assert.equal(contents.length, 1);
  assert.equal(contents[0].uri, CHART_RESOURCE_URI);
  assert.equal(contents[0].mimeType, "text/html;profile=mcp-app");
  assert.match(contents[0].text, /^<!doctype html>/);
  // No exceptions to the host's content security policy are asked for.
  assert.deepEqual(contents[0]._meta, { ui: { prefersBorder: false } });
});

test("the chart page's address changes with the page, and older addresses still get the current page", async () => {
  // A host may keep a page for as long as its address is the same.
  const digest = createHash("sha256").update(CHART_HTML).digest("hex").slice(0, 10);
  assert.equal(CHART_RESOURCE_URI, `ui://yf-mcp/chart-${digest}.html`);
  // A host holding an older tool list asks for an older address.
  const handler = createMcpHandler({ client: {} });
  for (const uri of ["ui://yf-mcp/chart.html", "ui://yf-mcp/chart-0000000000.html"]) {
    const { contents } = await rpc(handler, "resources/read", { uri });
    assert.equal(contents[0].text, CHART_HTML, uri);
    assert.equal(contents[0].mimeType, UI_MIME_TYPE);
  }
  // The page and the server agree on the shape of the rows.
  assert.equal(PAYLOAD_VERSION, PAGE_PAYLOAD_VERSION);
});

// ---- Over stdio, where the client says what it supports ------------------------

const BIN = fileURLToPath(new URL("../bin/yf-mcp.js", import.meta.url));

async function stdioSession(capabilities) {
  const child = spawn(process.execPath, [BIN], { stdio: ["pipe", "pipe", "pipe"] });
  let buffer = "";
  const waiters = new Map();
  child.stdout.on("data", (d) => {
    buffer += d;
    let i;
    while ((i = buffer.indexOf("\n")) >= 0) {
      const msg = JSON.parse(buffer.slice(0, i));
      buffer = buffer.slice(i + 1);
      waiters.get(msg.id)?.(msg);
    }
  });
  const send = (msg) =>
    new Promise((resolve) => {
      if (msg.id !== undefined) waiters.set(msg.id, resolve);
      child.stdin.write(JSON.stringify(msg) + "\n");
      if (msg.id === undefined) resolve();
    });
  try {
    const hello = await send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities, clientInfo: { name: "test", version: "0" } } });
    await send({ jsonrpc: "2.0", method: "notifications/initialized" });
    const list = await send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const pages = await send({ jsonrpc: "2.0", id: 3, method: "resources/list" });
    return {
      tools: list.result.tools.map((t) => t.name),
      resources: pages.result.resources.map((r) => r.uri),
      instructions: hello.result.instructions,
    };
  } finally {
    child.kill();
  }
}

test("over stdio, the chart tools and page are listed only for a client that shows MCP Apps", { timeout: 20000 }, async () => {
  const without = await stdioSession({});
  assert.ok(without.tools.includes("chart"));
  assert.ok(!without.tools.includes("showChart"));
  assert.ok(!without.tools.includes("showChartData"));
  assert.deepEqual(without.resources, []);
  // The instructions go to every client, so they name no tool that may be hidden.
  assert.doesNotMatch(without.instructions, /showChart/);
  const other = await stdioSession({ extensions: { [UI_EXTENSION]: { mimeTypes: ["text/other"] } } });
  assert.ok(!other.tools.includes("showChart"));
  const withUi = await stdioSession({ extensions: { [UI_EXTENSION]: { mimeTypes: [UI_MIME_TYPE] } } });
  assert.ok(withUi.tools.includes("showChart"));
  assert.ok(withUi.tools.includes("showChartData"));
  assert.deepEqual(withUi.resources, [CHART_RESOURCE_URI]);
});
