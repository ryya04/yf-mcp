import { test } from "node:test";
import assert from "node:assert/strict";
import {
  QUOTE_DATE_FIELDS,
  QUOTE_FIELDS,
  STATEMENT_MODULES,
  clean,
  dropMaxAge,
  foldLatest,
  formatDate,
  priceTable,
  roundNumber,
  shapeChart,
  shapeHistorical,
  shapeInsights,
  shapeOptions,
  shapeQuoteSummary,
  shapeQuotes,
  shapeScreener,
  shapeSearch,
  shapeTrending,
} from "../lib/lean.js";
import { createMcpHandler } from "../lib/server.js";

const day = (d) => new Date(`2026-11-${String(d).padStart(2, "0")}T14:30:00Z`);
const row = (d) => ({ date: day(d), open: 1.5, high: 2, low: 1, close: 1.75, volume: 100, adjclose: 1.75 });

test("roundNumber drops float noise but keeps whole numbers and small values", () => {
  assert.equal(roundNumber(354.3399963378906), 354.34);
  assert.equal(roundNumber(0.006712345678), 0.006712346);
  assert.equal(roundNumber(80692500), 80692500);
  assert.equal(roundNumber(4_123_456_789_012), 4_123_456_789_012);
  assert.equal(roundNumber(NaN), NaN);
});

test("roundNumber keeps every whole digit of large values", () => {
  assert.equal(roundNumber(15234567.89), 15234567.89);
  assert.equal(roundNumber(140123456.7), 140123456.7);
  assert.equal(roundNumber(-2345678.91), -2345678.91);
  assert.equal(roundNumber(98765.4321), 98765.43);
});

test("formatDate shortens ISO strings and drops midnight", () => {
  assert.equal(formatDate(new Date("2026-11-20T14:30:00Z")), "2026-11-20T14:30:00Z");
  assert.equal(formatDate(new Date("2026-11-20T00:00:00Z")), "2026-11-20");
  assert.equal(formatDate(new Date("2026-11-20T14:30:00.250Z")), "2026-11-20T14:30:00.250Z");
});

test("clean drops empty values but keeps zero, false and array positions", () => {
  assert.deepEqual(clean({ a: null, b: undefined, c: "", d: 0, e: false, f: [1, null, 2], g: { h: null } }), {
    d: 0,
    e: false,
    f: [1, null, 2],
    g: {},
  });
});

test("shapeQuotes keeps the key fields by default", () => {
  const q = Object.fromEntries([...QUOTE_FIELDS, "triggerable", "esgPopulated", "messageBoardId"].map((k) => [k, 1]));
  assert.deepEqual(Object.keys(shapeQuotes([q])[0]), QUOTE_FIELDS);
});

test("shapeQuotes returns just the asked-for fields plus symbol", () => {
  const q = { symbol: "AAPL", bookValue: 4, regularMarketPrice: 300, language: "en-US" };
  assert.deepEqual(shapeQuotes([q], ["bookValue"]), [{ symbol: "AAPL", bookValue: 4 }]);
});

test("shapeQuotes copes with no result at all", () => {
  assert.deepEqual(shapeQuotes(undefined), []);
  assert.deepEqual(shapeQuotes(null, undefined, ["X"]), [{ symbol: "X", error: "No quote: unknown or delisted symbol. Check it with search." }]);
  assert.deepEqual(shapeQuotes({ symbol: "X", bookValue: 1 }, ["bookValue"]), [{ symbol: "X", bookValue: 1 }]);
});

test("priceTable makes columns and rows and keeps the most recent rows", () => {
  const t = priceTable([row(1), row(2), row(3)], 2);
  assert.deepEqual(t.columns, ["date", "open", "high", "low", "close", "volume", "adjclose"]);
  assert.equal(t.rows.length, 2);
  assert.deepEqual(t.rows[0][0], day(2));
  assert.match(t.note, /last 2 of 3 rows/);
  assert.equal(priceTable([row(1)], 2).note, undefined);
});

test("priceTable leaves out a column with no values", () => {
  const { adjclose, ...noAdj } = row(1);
  assert.deepEqual(priceTable([noAdj], 5).columns, ["date", "open", "high", "low", "close", "volume"]);
});

// Yahoo's rows: each period's bar starts at midnight on the exchange's
// clock, and one more row for "now" follows the last of them.
const bar = (iso, close, more = {}) => ({ date: new Date(iso), open: close, high: close + 1, low: close - 1, close, volume: 1000, adjclose: close - 0.5, ...more });
const cell = (table, r, column) => table.rows.at(r)[table.columns.indexOf(column)];

test("priceTable folds the row for now into its month, even on the 30th", () => {
  const rows = [
    bar("2026-11-01T00:00:00Z", 59535),
    bar("2026-12-01T00:00:00Z", 47602, { open: 59535, high: 61417, low: 40863, volume: 598 }),
    bar("2026-12-30T15:00:00Z", 47954, { open: 47601, high: 48631, low: 47534, volume: 15, adjclose: 47954 }),
  ];
  const t = priceTable(rows, 250, "1mo");
  assert.deepEqual(t.rows.map((r) => r[0]), [new Date("2026-11-01T00:00:00Z"), new Date("2026-12-01T00:00:00Z")]);
  assert.deepEqual(t.rows.at(-1).slice(1), [59535, 61417, 40863, 47954, 598, 47954]);
  assert.equal(t.note, undefined);
  // A new high or low made today widens the month's.
  const wide = priceTable([...rows.slice(0, 2), { ...rows[2], high: 70000, low: 30000 }], 250, "1mo");
  assert.equal(cell(wide, -1, "high"), 70000);
  assert.equal(cell(wide, -1, "low"), 30000);
  assert.equal(rows.length, 3, "the rows passed in are left alone");
  assert.equal(rows[1].close, 47602);
});

test("priceTable finds the month on the exchange's clock", () => {
  // Tokyo: 1 December starts at 15:00 UTC on 30 November.
  const tokyo = [bar("2026-10-31T15:00:00Z", 1), bar("2026-11-30T15:00:00Z", 2), bar("2026-12-30T06:30:00Z", 3)];
  assert.equal(priceTable(tokyo, 250, "1mo").rows.length, 2);
  assert.equal(cell(priceTable(tokyo, 250, "1mo"), -1, "close"), 3);
  // Auckland in summer is 13 hours ahead.
  const auckland = [bar("2026-10-31T11:00:00Z", 1), bar("2026-11-30T11:00:00Z", 2), bar("2026-12-31T03:59:51Z", 3)];
  assert.equal(priceTable(auckland, 250, "1mo").rows.length, 2);
  // New York: November's bar is from before the clocks went back, so it is
  // at 04:00 UTC while the rest of the month is five hours behind.
  const newYork = [bar("2026-10-01T04:00:00Z", 1), bar("2026-11-01T04:00:00Z", 2), bar("2026-11-30T21:00:01Z", 3)];
  assert.equal(priceTable(newYork, 250, "1mo").rows.length, 2);
  assert.equal(cell(priceTable(newYork, 250, "1mo"), -1, "close"), 3);
  // Sao Paulo, three hours behind, late on the last evening of the month.
  const saoPaulo = [bar("2026-11-01T03:00:00Z", 1), bar("2026-12-01T03:00:00Z", 2), bar("2027-01-01T01:00:00Z", 3)];
  assert.equal(priceTable(saoPaulo, 250, "1mo").rows.length, 2);
});

test("priceTable keeps a period's own bar, and daily rows", () => {
  const months = [bar("2026-11-01T04:00:00Z", 1), bar("2026-12-01T05:00:00Z", 2), bar("2027-01-01T05:00:00Z", 3)];
  assert.equal(priceTable(months, 250, "1mo").rows.length, 3);
  assert.equal(priceTable([bar("2026-11-30T15:00:00Z", 1), bar("2026-12-31T15:00:00Z", 2)], 250, "1mo").rows.length, 2);
  const weeks = [bar("2026-11-30T05:00:00Z", 1), bar("2026-12-07T05:00:00Z", 2)];
  assert.equal(priceTable(weeks, 250, "1wk").rows.length, 2);
  assert.equal(priceTable([...weeks, bar("2026-12-11T21:00:01Z", 3)], 250, "1wk").rows.length, 2);
  assert.equal(priceTable([...weeks, bar("2026-12-11T21:00:01Z", 3)], 250, "1d").rows.length, 3);
  assert.equal(priceTable([...weeks, bar("2026-12-11T21:00:01Z", 3)], 250).rows.length, 3);
});

test("priceTable folds the row for now into its quarter", () => {
  const quarters = [bar("2026-06-01T04:00:00Z", 1), bar("2026-09-01T04:00:00Z", 2), bar("2026-11-30T21:00:01Z", 3)];
  const t = priceTable(quarters, 250, "3mo");
  assert.equal(t.rows.length, 2);
  assert.equal(cell(t, -1, "close"), 3);
  assert.equal(priceTable([...quarters.slice(0, 2), bar("2026-12-01T05:00:00Z", 3)], 250, "3mo").rows.length, 3);
});

test("priceTable still drops the row for now after 5d bars, which are not periods", () => {
  const rows = [bar("2026-12-02T14:30:00Z", 1), bar("2026-12-07T14:30:00Z", 2), bar("2026-12-11T21:00:01Z", 3)];
  const t = priceTable(rows, 250, "5d");
  assert.equal(t.rows.length, 2);
  assert.equal(cell(t, -1, "close"), 2);
});

test("foldLatest takes the adjusted close under either name, and copes with gaps", () => {
  // historical's rows say adjClose.
  const named = ({ adjclose, ...b }) => ({ ...b, adjClose: adjclose });
  const rows = [bar("2026-11-01T00:00:00Z", 1), bar("2026-12-01T00:00:00Z", 2), bar("2026-12-30T15:00:00Z", 3, { adjclose: 3 })].map(named);
  const t = shapeHistorical(rows, "history", 250, "1mo");
  assert.equal(t.rows.length, 2);
  assert.equal(cell(t, -1, "adjclose"), 3);
  // A row for now with no price changes nothing but is still not a month.
  const empty = foldLatest([...rows.slice(0, 2), { date: new Date("2026-12-30T15:00:00Z"), close: null }], "1mo");
  assert.deepEqual(empty, rows.slice(0, 2));
  // Rows with no high or low use the close.
  const bare = foldLatest([{ date: new Date("2026-12-01T00:00:00Z"), close: 2 }, { date: new Date("2026-12-30T15:00:00Z"), close: 3 }], "1mo");
  assert.deepEqual(bare, [{ date: new Date("2026-12-01T00:00:00Z"), close: 3, high: 3, low: 2 }]);
  assert.deepEqual(foldLatest([], "1mo"), []);
  assert.equal(foldLatest(rows.slice(0, 1), "1mo").length, 1);
});

test("shapeChart keeps a small meta, the table and events", () => {
  const out = shapeChart(
    {
      meta: { symbol: "^N225", currency: "JPY", validRanges: ["1d"], tradingPeriods: [[{}]], currentTradingPeriod: {} },
      quotes: [row(1)],
      events: { dividends: [{ date: day(1), amount: 0.26 }], splits: [] },
    },
    250,
  );
  assert.deepEqual(out.meta, { symbol: "^N225", currency: "JPY" });
  assert.equal(out.rows.length, 1);
  assert.deepEqual(out.dividends, [{ date: day(1), amount: 0.26 }]);
  assert.equal(out.splits, undefined);
});

test("shapeHistorical makes a table for prices and leaves records alone", () => {
  assert.equal(shapeHistorical([row(1)], "history", 10).rows.length, 1);
  const divs = [{ date: day(1), dividends: 0.26 }];
  assert.equal(shapeHistorical(divs, "dividends", 10), divs);
});

test("shapeSearch keeps symbols and headlines only", () => {
  const out = shapeSearch({
    explains: [],
    nav: [{}],
    quotes: [{ symbol: "TM", shortname: "Toyota", quoteType: "EQUITY", exchange: "NYQ", score: 2, isYahooFinance: true }],
    news: [{ title: "t", publisher: "p", link: "l", uuid: "u", thumbnail: { resolutions: [] } }],
  });
  assert.deepEqual(out, {
    quotes: [{ symbol: "TM", shortname: "Toyota", quoteType: "EQUITY", exchange: "NYQ" }],
    news: [{ title: "t", publisher: "p", link: "l" }],
  });
});

test("shapeOptions trims contracts and the underlying quote", () => {
  const contract = { contractSymbol: "AAPL1", strike: 300, lastPrice: 1, contractSize: "REGULAR", currency: "USD" };
  const out = shapeOptions({
    underlyingSymbol: "AAPL",
    expirationDates: [day(5)],
    strikes: [300],
    quote: { regularMarketPrice: 301, currency: "USD", language: "en-US" },
    options: [{ expirationDate: day(5), hasMiniOptions: false, calls: [contract], puts: [] }],
  });
  assert.deepEqual(out.quote, { regularMarketPrice: 301, currency: "USD" });
  assert.deepEqual(out.options[0].calls, [{ contractSymbol: "AAPL1", strike: 300, lastPrice: 1 }]);
  assert.equal(out.strikes, undefined);
});

test("shapeOptions narrows by side, strike window and fields", () => {
  const c = (strike) => ({ contractSymbol: `C${strike}`, strike, bid: 1, ask: 2, volume: 3 });
  const result = {
    underlyingSymbol: "AAPL",
    quote: { regularMarketPrice: 100 },
    options: [{ expirationDate: day(5), calls: [c(80), c(90), c(100), c(110), c(120)], puts: [c(95)] }],
  };
  const out = shapeOptions(result, { type: "calls", strikeWindowPct: 10, fields: ["bid"] });
  assert.equal(out.options[0].puts, undefined);
  assert.deepEqual(out.options[0].calls, [
    { strike: 90, bid: 1 },
    { strike: 100, bid: 1 },
    { strike: 110, bid: 1 },
  ]);
  assert.equal(out.note, undefined);
  const both = shapeOptions(result);
  assert.equal(both.options[0].calls.length, 5);
  assert.equal(both.options[0].puts.length, 1);
});

test("shapeOptions keeps every strike and says so when there is no price", () => {
  const out = shapeOptions(
    { quote: {}, options: [{ calls: [{ strike: 1 }, { strike: 999 }], puts: [] }] },
    { strikeWindowPct: 5 },
  );
  assert.equal(out.options[0].calls.length, 2);
  assert.match(out.note, /strikeWindowPct was ignored/);
});

test("shapeOptions keeps strikes right on the window edge", () => {
  const out = shapeOptions(
    { quote: { regularMarketPrice: 50 }, options: [{ calls: [{ strike: 42.5 }, { strike: 57.5 }, { strike: 57.6 }], puts: [] }] },
    { strikeWindowPct: 15 },
  );
  assert.deepEqual(out.options[0].calls.map((c) => c.strike), [42.5, 57.5]);
});

test("shapeOptions treats a zero price as no price", () => {
  const out = shapeOptions({ quote: { regularMarketPrice: 0 }, options: [{ calls: [{ strike: 5 }], puts: [] }] }, { strikeWindowPct: 10 });
  assert.equal(out.options[0].calls.length, 1);
  assert.match(out.note, /strikeWindowPct was ignored/);
});

test("shapeOptions says so when the window holds no strikes", () => {
  const result = { quote: { regularMarketPrice: 100 }, options: [{ calls: [{ strike: 200 }], puts: [{ strike: 10 }] }] };
  const out = shapeOptions(result, { strikeWindowPct: 5 });
  assert.deepEqual(out.options[0].calls, []);
  assert.deepEqual(out.options[0].puts, []);
  assert.match(out.note, /No strikes within 5%/);
  // A side that was empty to begin with is not called out.
  const none = shapeOptions(
    { quote: { regularMarketPrice: 100 }, expirationDates: [new Date("2026-12-18")], options: [{ calls: [], puts: [] }] },
    { strikeWindowPct: 5 },
  );
  assert.equal(none.note, undefined);
});

test("shapeOptions with a 100% window keeps every positive strike and drops strikeless rows", () => {
  const result = { quote: { regularMarketPrice: 100 }, options: [{ calls: [{ strike: 0.5 }, { strike: 200 }, { strike: 201 }, {}], puts: [] }] };
  const out = shapeOptions(result, { strikeWindowPct: 100 });
  assert.deepEqual(out.options[0].calls.map((c) => c.strike), [0.5, 200]);
  assert.equal(out.note, undefined);
});

test("shapeInsights drops HTML, images and upsells and caps lists", () => {
  const many = (f) => Array.from({ length: 8 }, (_, i) => f(i));
  const out = shapeInsights({
    symbol: "AAPL",
    upsell: { x: 1 },
    upsellSearchDD: { y: 1 },
    reports: many((i) => ({ id: `r${i}`, headHtml: "<p>long</p>", reportTitle: "t" })),
    events: many((i) => ({ eventType: "e", imageUrl: "u" })),
    sigDevs: many((i) => ({ headline: "h" })),
    secReports: many((i) => ({ type: "10-K", title: "t", exhibits: [{}], snapshotUrl: "s" })),
  });
  assert.equal(out.upsell, undefined);
  assert.equal(out.upsellSearchDD, undefined);
  assert.equal(out.reports.length, 5);
  assert.equal(out.reports[0].headHtml, undefined);
  assert.equal(out.events[0].imageUrl, undefined);
  assert.equal(out.sigDevs.length, 5);
  assert.deepEqual(out.secReports[0], { type: "10-K", title: "t" });
});

test("shapeScreener keeps the title and key quote fields", () => {
  const out = shapeScreener({ id: "x", title: "Most Actives", canonicalName: "MOST_ACTIVES", quotes: [{ symbol: "NVDA", esgPopulated: false }] });
  assert.deepEqual(out, { title: "Most Actives", quotes: [{ symbol: "NVDA" }] });
});

test("dropMaxAge removes cache hints at every level", () => {
  assert.deepEqual(dropMaxAge({ price: { maxAge: 1, regularMarketPrice: 2, nested: [{ maxAge: 3 }] } }), {
    price: { regularMarketPrice: 2, nested: [{}] },
  });
});

test("chart through the server returns a compact table", async () => {
  const client = {
    chart: async () => ({
      meta: { symbol: "AAPL", currency: "USD" },
      quotes: [row(1), { ...row(2), volume: null }],
      events: {},
    }),
  };
  const res = await createMcpHandler({ client })(
    new Request("https://x.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "chart", arguments: { symbol: "AAPL", period1: "2026-11-01" } },
      }),
    }),
  );
  const { result } = await res.json();
  assert.deepEqual(JSON.parse(result.content[0].text), {
    meta: { symbol: "AAPL", currency: "USD" },
    columns: ["date", "open", "high", "low", "close", "volume", "adjclose"],
    rows: [
      ["2026-11-01T14:30:00Z", 1.5, 2, 1, 1.75, 100, 1.75],
      ["2026-11-02T14:30:00Z", 1.5, 2, 1, 1.75, null, 1.75],
    ],
  });
});

const thisYear = new Date().getUTCFullYear();

test("shapeQuoteSummary removes only the zeros Yahoo no longer fills, and gives the next call", () => {
  const out = shapeQuoteSummary(
    {
      incomeStatementHistory: {
        maxAge: 86400,
        incomeStatementHistory: [
          {
            maxAge: 1,
            endDate: day(1),
            totalRevenue: 0,
            netIncome: 0,
            costOfRevenue: 0,
            totalOperatingExpenses: 0,
            ebit: 0,
            incomeTaxExpense: 0,
            grossProfit: 7,
          },
        ],
      },
      financialData: { maxAge: 86400, totalDebt: 0, ebit: 0, currentPrice: 5 },
    },
    { symbol: 'A"B' },
  );
  assert.deepEqual(out.incomeStatementHistory, {
    incomeStatementHistory: [{ endDate: day(1), totalRevenue: 0, netIncome: 0, grossProfit: 7 }],
  });
  assert.deepEqual(out.financialData, { totalDebt: 0, ebit: 0, currentPrice: 5 });
  assert.equal(
    out.note,
    "incomeStatementHistory: mostly empty at Yahoo. Fields it no longer fills came back as 0 and were removed. " +
      `For full statements call fundamentalsTimeSeries with symbol "A\\"B", statement "financials", type "annual" and a period1 such as "${thisYear - 4}-01-01".`,
  );
  assert.equal(shapeQuoteSummary({ price: { maxAge: 1, regularMarketPrice: 0 } }).note, undefined);
});

test("shapeQuoteSummary notes every statement module, and mentions zeros only when it removed some", () => {
  for (const [module, [statement, type]] of Object.entries(STATEMENT_MODULES)) {
    const out = shapeQuoteSummary({ [module]: { rows: [{ ebit: 0, a: null, b: false, c: "" }] } });
    assert.deepEqual(out[module], { rows: [{ a: null, b: false, c: "" }] }, module);
    assert.match(out.note, new RegExp(`^${module}: .* were removed.* with statement "${statement}", type "${type}" and `), module);
    assert.doesNotMatch(out.note, /symbol/);
  }
});

test("shapeQuoteSummary pairs each statement with its type when several are asked for", () => {
  const { note } = shapeQuoteSummary(
    {
      cashflowStatementHistoryQuarterly: { cashflowStatements: [{ netIncome: 0 }] },
      balanceSheetHistoryQuarterly: { balanceSheetStatements: [{ endDate: day(1) }] },
      insiderHolders: { holders: [1, 2, 3] },
    },
    { symbol: "AAPL", maxItems: 2 },
  );
  assert.equal(
    note,
    "balanceSheetHistoryQuarterly, cashflowStatementHistoryQuarterly: mostly empty at Yahoo. " +
      `For full statements call fundamentalsTimeSeries once for each, with symbol "AAPL", a period1 such as "${thisYear - 2}-01-01" and: ` +
      'statement "balance-sheet", type "quarterly"; statement "cash-flow", type "quarterly". ' +
      "Lists cut to maxItems (2); full lengths: insiderHolders.holders (3). Raise maxItems (up to 500) for more.",
  );
  const mixed = shapeQuoteSummary({ incomeStatementHistory: {}, balanceSheetHistoryQuarterly: {} }).note;
  assert.match(mixed, new RegExp(`"${thisYear - 4}-01-01" and: statement "balance-sheet", type "quarterly"; statement "financials", type "annual"\\.$`));
});

test("shapeQuoteSummary cuts long lists and names each once", () => {
  const transactions = Array.from({ length: 30 }, (_, i) => ({ shares: i }));
  const filings = [24, 22, 23].map((n) => ({ exhibits: Array.from({ length: n }, () => ({})) }));
  const out = shapeQuoteSummary(
    { insiderTransactions: { transactions }, secFilings: { filings }, earningsTrend: { trend: [{ period: "0q" }] } },
    { maxItems: 20 },
  );
  assert.equal(out.insiderTransactions.transactions.length, 20);
  assert.equal(out.insiderTransactions.transactions[0].shares, 0);
  assert.deepEqual(out.secFilings.filings.map((f) => f.exhibits.length), [20, 20, 20]);
  assert.equal(out.earningsTrend.trend.length, 1);
  assert.equal(
    out.note,
    "Lists cut to maxItems (20); full lengths: insiderTransactions.transactions (30), secFilings.filings[].exhibits (up to 24). Raise maxItems (up to 500) for more.",
  );
  const most = shapeQuoteSummary({ m: { list: Array.from({ length: 501 }, () => 1) } }, { maxItems: 500 });
  assert.match(most.note, /m\.list \(501\)\. 500 is the most\.$/);
  assert.equal(shapeQuoteSummary({ m: { list: Array.from({ length: 21 }, () => 1) } }).note, undefined);
  assert.equal(transactions.length, 30);
});

test("the shaping functions cope with a null row", () => {
  assert.deepEqual(shapeQuotes([null, { symbol: "A", exchange: "NMS" }], ["bookValue"], ["A"]), [{ symbol: "A" }]);
  assert.deepEqual(shapeTrending({ quotes: [{ symbol: "A" }] }, [null]), { quotes: [{ symbol: "A" }] });
  assert.equal(shapeTrending({ quotes: [{ symbol: "A" }] }, "nonsense").note, undefined);
});

test("the quote date fields match yahoo-finance2", async () => {
  const { default: schema } = await import("../node_modules/yahoo-finance2/esm/src/modules/quote.schema.js");
  const dated = new Set();
  for (const definition of Object.values(schema.definitions)) {
    for (const [key, value] of Object.entries(definition.properties ?? {})) {
      if (value.format === "date-time") dated.add(key);
    }
  }
  // expireIsoDate is a date written out as text, which needs no conversion.
  dated.delete("expireIsoDate");
  assert.deepEqual([...dated].sort(), QUOTE_DATE_FIELDS);
});

test("foldLatest keeps a real bar that follows the spring clock change", () => {
  const row = (iso, close) => ({ date: new Date(iso), open: close, high: close, low: close, close, volume: 1 });
  // New York, 2026: clocks go forward on 8 March. 1 April starts at 04:00Z,
  // an hour short of where March's offset puts it.
  const months = [row("2026-02-01T05:00:00Z", 1), row("2026-03-01T05:00:00Z", 2), row("2026-04-01T04:00:00Z", 3)];
  assert.equal(foldLatest(months, "1mo").length, 3);
  // The week of 9 March starts 167 hours after the week of 2 March.
  const weeks = [row("2026-03-02T05:00:00Z", 1), row("2026-03-09T04:00:00Z", 2)];
  assert.equal(foldLatest(weeks, "1wk").length, 2);
  // A quarter: 1 January to 1 April.
  const quarters = [row("2026-01-01T05:00:00Z", 1), row("2026-04-01T04:00:00Z", 2)];
  assert.equal(foldLatest(quarters, "3mo").length, 2);
  // The row for now, late in the period, is still folded in.
  assert.equal(foldLatest([...months.slice(0, 2), row("2026-03-31T20:00:00Z", 9)], "1mo").at(-1).close, 9);
  assert.equal(foldLatest([weeks[0], row("2026-03-06T21:00:00Z", 9)], "1wk").at(-1).close, 9);
});
