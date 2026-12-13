import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import YahooFinance from "yahoo-finance2";
import { ExtendedCookieJar } from "yahoo-finance2/lib/cookieJar";
// The library's own list of statement lines, which its package does not export.
import LIBRARY_LINES from "../node_modules/yahoo-finance2/esm/src/lib/timeseries.js";
import {
  DEFAULT_LINES,
  STATEMENTS,
  YAHOO_LINES,
  closeFields,
  fieldName,
  resolveRequest,
  seriesFromRows,
  seriesFromYahoo,
  shapeFundamentals,
} from "../lib/fundamentals.js";
import { roundNumber } from "../lib/lean.js";
import { createMcpHandler } from "../lib/server.js";

// Fixtures are Yahoo's answers as saved on 2026-12-13, trimmed to the series
// that have values, with Yahoo's display strings ("fmt") and ids left out:
// AAPL annual income statement, Toyota (7203.T) trailing, all statements,
// and Rivian annual cash flow, a loss-making company with many reported 0s.
const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
const FIXTURES = {
  aapl: fixture("AAPL.annual.financials"),
  toyota: fixture("7203.T.trailing.all"),
  rivian: fixture("RIVN.annual.cash-flow"),
};

// Every reported point in a Yahoo answer, worked out independently of the
// code under test: [field, date, value, currency].
function points(body) {
  const out = [];
  for (const result of body.timeseries.result) {
    const type = result.meta.type[0];
    const key = type.replace(/^(annual|quarterly|trailing)/, "");
    const field = key === key.toUpperCase() ? key : key[0].toLowerCase() + key.slice(1);
    for (const point of result[type] ?? []) {
      if (point) out.push([field, point.asOfDate, point.reportedValue.raw, point.currencyCode]);
    }
  }
  return out;
}

// Checks a table against the answer it came from, cell by cell, both ways:
// every reported value is in its cell, and every other cell is null.
function assertTableMatches(table, body, expectValue = (v) => v) {
  const reported = points(body);
  const seen = new Set();
  for (const [field, date, value] of reported) {
    const column = table.periods.indexOf(date);
    assert.notEqual(column, -1, `${date} missing from periods`);
    assert.ok(table.lines[field], `${field} missing from lines`);
    assert.equal(table.lines[field][column], expectValue(value), `${field} on ${date}`);
    seen.add(`${field}|${date}`);
  }
  for (const [field, values] of Object.entries(table.lines)) {
    assert.equal(values.length, table.periods.length, field);
    values.forEach((value, i) => {
      if (!seen.has(`${field}|${table.periods[i]}`)) assert.equal(value, null, `${field} on ${table.periods[i]} should be null`);
    });
  }
  assert.equal(Object.keys(table.lines).length, new Set(reported.map(([field]) => field)).size);
}

test("the line list matches the library's", () => {
  assert.deepEqual(Object.keys(YAHOO_LINES), Object.keys(LIBRARY_LINES));
  for (const statement of STATEMENTS) assert.deepEqual(YAHOO_LINES[statement], LIBRARY_LINES[statement], statement);
});

test("every default line is a real line of its own statement", () => {
  for (const [statement, fields] of Object.entries(DEFAULT_LINES)) {
    assert.equal(new Set(fields).size, fields.length, statement);
    for (const field of fields) assert.equal(resolveRequest({ fields: [field] }).statement, statement, field);
  }
});

test("names follow the library: lower first letter, all-capital names kept", () => {
  assert.equal(fieldName("TotalRevenue"), "totalRevenue");
  assert.equal(fieldName("EBITDA"), "EBITDA");
  assert.equal(fieldName("NetPPE"), "netPPE");
});

test("the table holds every value Yahoo reported, 0s included, and nothing else", () => {
  for (const [name, body] of Object.entries(FIXTURES)) {
    const table = shapeFundamentals(seriesFromYahoo(body), { symbol: name, statement: "all", type: "annual", fields: "all", maxPeriods: 40 });
    assertTableMatches(table, body);
    assert.equal(table.otherFields, undefined, name);
    assert.equal(table.noValues, undefined, name);
  }
  const zeros = points(FIXTURES.rivian).filter(([, , value]) => value === 0);
  assert.ok(zeros.length > 20);
  const table = shapeFundamentals(seriesFromYahoo(FIXTURES.rivian), { statement: "cash-flow", type: "annual", fields: "all" });
  for (const [field, date] of zeros) assert.equal(table.lines[field][table.periods.indexOf(date)], 0, field);
});

test("periods are plain dates, newest first, and the currency is stated once", () => {
  const aapl = shapeFundamentals(seriesFromYahoo(FIXTURES.aapl), { symbol: "AAPL", statement: "financials", type: "annual" });
  assert.deepEqual(aapl.periods, ["2026-09-30", "2025-09-30", "2024-09-30", "2023-09-30", "2022-09-30"]);
  assert.equal(aapl.currency, "USD");
  const toyota = shapeFundamentals(seriesFromYahoo(FIXTURES.toyota), { symbol: "7203.T", statement: "all", type: "trailing" });
  assert.deepEqual(toyota.periods, ["2026-09-30", "2025-06-30"]);
  assert.equal(toyota.currency, "JPY");
});

test("the default is the key lines in reading order, with the rest named in otherFields", () => {
  const out = shapeFundamentals(seriesFromYahoo(FIXTURES.aapl), { symbol: "AAPL", statement: "financials", type: "annual" });
  assert.deepEqual(Object.keys(out), ["symbol", "statement", "type", "currency", "periods", "lines", "noValues", "otherFields", "note"]);
  assert.deepEqual(
    Object.keys(out.lines),
    DEFAULT_LINES.financials.filter((field) => !["totalRevenue", "EBITDA", "basicEPS", "dilutedEPS", "dilutedAverageShares"].includes(field)),
  );
  assert.deepEqual(out.lines.netIncome, [132175000000, 112010000000, 93736000000, 96995000000, null]);
  assert.deepEqual(out.noValues, ["totalRevenue", "EBITDA", "basicEPS", "dilutedEPS", "dilutedAverageShares"]);
  // Every line Yahoo has is either shown or named, exactly once.
  const all = new Set(points(FIXTURES.aapl).map(([field]) => field));
  assert.deepEqual(new Set([...Object.keys(out.lines), ...out.otherFields]), all);
  assert.equal(Object.keys(out.lines).length + out.otherFields.length, all.size);
  assert.equal(
    out.note,
    'Yahoo sent no totalRevenue, basicEPS, dilutedEPS, dilutedAverageShares here. For revenue and EPS history, call quoteSummary with modules ["earnings"]: ' +
      "4 years and 4 quarters of revenue and earnings, and EPS for the last 4 quarters.",
  );
});

test("named lines come in the order asked, with a count of the others", () => {
  const out = shapeFundamentals(seriesFromYahoo(FIXTURES.toyota), {
    symbol: "7203.T",
    statement: "all",
    type: "trailing",
    fields: ["freeCashFlow", "operatingRevenue", "taxRateForCalcs", "ordinarySharesNumber"],
  });
  assert.deepEqual(out, {
    symbol: "7203.T",
    statement: "all",
    type: "trailing",
    currency: "JPY",
    periods: ["2026-09-30", "2025-06-30"],
    lines: {
      freeCashFlow: [-1181270000000, -113429000000],
      operatingRevenue: [53016662000000, 48452150000000],
      taxRateForCalcs: [0.210178, 0.258239],
    },
    units: { taxRateForCalcs: "fraction" },
    noValues: ["ordinarySharesNumber"],
    note:
      `Yahoo has ${new Set(points(FIXTURES.toyota).map(([f]) => f)).size - 3} other lines here; leave fields out for the key lines and the names of the rest. ` +
      'Balance sheets are a position on one date, so Yahoo has no trailing balance sheet: use type "quarterly" for the latest.',
  });
});

test("maxPeriods keeps the newest and says what was cut", () => {
  const out = shapeFundamentals(seriesFromYahoo(FIXTURES.rivian), { statement: "cash-flow", type: "annual", maxPeriods: 2 });
  assert.deepEqual(out.periods, ["2025-12-31", "2024-12-31"]);
  assert.equal(out.lines.freeCashFlow.length, 2);
  assert.match(out.note, /^Showing the newest 2 of 4 periods\. Raise maxPeriods \(up to 40\) for more\./);
  const all = shapeFundamentals(seriesFromYahoo(FIXTURES.rivian), { statement: "cash-flow", type: "annual", maxPeriods: 40 });
  assert.equal(all.note, undefined);
});

test("units name the lines that are not money", () => {
  const body = {
    timeseries: {
      result: ["DilutedEPS", "DilutedAverageShares", "OrdinarySharesNumber", "TaxRateForCalcs", "NetIncome"].map((key, i) => ({
        meta: { symbol: ["X"], type: [`annual${key}`] },
        timestamp: [1767139200],
        [`annual${key}`]: [{ asOfDate: "2025-12-31", periodType: "12M", currencyCode: "EUR", reportedValue: { raw: i + 0.5 } }],
      })),
    },
  };
  const out = shapeFundamentals(seriesFromYahoo(body), { statement: "all", type: "annual", fields: "all" });
  assert.equal(out.currency, "EUR");
  assert.deepEqual(out.units, {
    dilutedEPS: "EUR per share",
    dilutedAverageShares: "shares",
    taxRateForCalcs: "fraction",
    ordinarySharesNumber: "shares",
  });
});

test("periods in different currencies say so, and nothing is converted", () => {
  const series = (date, code, raw) => ({ asOfDate: date, periodType: "12M", currencyCode: code, reportedValue: { raw } });
  const body = {
    timeseries: {
      result: [
        { meta: { type: ["annualNetIncome"] }, timestamp: [1, 2], annualNetIncome: [series("2024-12-31", "USD", 5), series("2025-12-31", "TWD", 160)] },
      ],
    },
  };
  const out = shapeFundamentals(seriesFromYahoo(body), { statement: "financials", type: "annual" });
  assert.equal(out.currency, undefined);
  assert.deepEqual(out.currencies, ["TWD", "USD"]);
  assert.deepEqual(out.lines.netIncome, [160, 5]);
  assert.match(out.note, /different currencies .* values are not converted\./);
});

test("an empty answer gets a note, with the share-class hint and the trailing balance sheet case", () => {
  const empty = seriesFromYahoo({ timeseries: { result: [{ meta: { symbol: ["SPY"], type: ["annualNetIncome"] } }], error: null } });
  assert.deepEqual(shapeFundamentals(empty, { symbol: "SPY", statement: "financials", type: "annual" }), {
    symbol: "SPY",
    statement: "financials",
    type: "annual",
    periods: [],
    lines: {},
    note: "Yahoo has no statement figures for this symbol. Funds, ETFs and indexes have none. If the symbol may be wrong, check it with search.",
  });
  assert.equal(
    shapeFundamentals(empty, { symbol: "BRK.B", statement: "financials", type: "annual", period1Given: true }).note,
    "Yahoo has no statement figures for this symbol and period. Funds, ETFs and indexes have none. " +
      "If the symbol may be wrong, check it with search, or use an earlier period1 or leave it out. " +
      "If this is a share class, Yahoo writes it with a hyphen: try BRK-B.",
  );
  assert.equal(
    shapeFundamentals(empty, { symbol: "AAPL", statement: "balance-sheet", type: "trailing" }).note,
    'Balance sheets are a position on one date, so Yahoo has no trailing balance sheet: use type "quarterly" for the latest.',
  );
});

test("the library's rows still make a table when Yahoo's answer was not seen", () => {
  const rows = [
    { TYPE: "FINANCIALS", date: 1758844800, periodType: "12M", netIncome: 7 },
    { TYPE: "FINANCIALS", date: new Date("2024-09-28T00:00:00Z"), periodType: "12M", netIncome: 6, ebit: 1 },
  ];
  const out = shapeFundamentals(seriesFromRows(rows), { symbol: "X", statement: "financials", type: "annual" });
  assert.deepEqual(out.periods, ["2025-09-26", "2024-09-28"]);
  assert.deepEqual(out.lines, { netIncome: [7, 6] });
  assert.equal(out.currency, undefined);
  assert.match(out.note, /currency was not available this time, and a value Yahoo reported as 0 shows as null\.$/);
});

test("field names are checked, with close matches, and pick the statement", () => {
  assert.deepEqual(resolveRequest({ statement: "financials" }), { statement: "financials", fields: undefined });
  assert.deepEqual(resolveRequest({}), { statement: "all", fields: undefined });
  assert.deepEqual(resolveRequest({ fields: "all" }), { statement: "all", fields: "all" });
  assert.deepEqual(resolveRequest({ fields: ["FreeCashFlow", "annualCapitalExpenditure", "freecashflow"] }), {
    statement: "cash-flow",
    fields: ["freeCashFlow", "capitalExpenditure"],
  });
  assert.deepEqual(resolveRequest({ fields: ["netIncome", "totalAssets"] }).statement, "all");
  assert.deepEqual(resolveRequest({ statement: "all", fields: ["netIncome"] }).statement, "all");
  assert.throws(
    () => resolveRequest({ fields: ["revnue", "capex", "zzzz"] }),
    {
      message:
        'No such line: "revnue" (did you mean totalRevenue, costOfRevenue, operatingRevenue?); "capex" (did you mean capitalExpenditure?); "zzzz". ' +
        'Use Yahoo\'s line names, e.g. "operatingRevenue" or "freeCashFlow"; every result lists the other lines it has in otherFields.',
    },
  );
  assert.throws(() => resolveRequest({ statement: "financials", fields: ["netIncome", "totalAssets"] }), {
    message: 'totalAssets is in the balance sheet, not in "financials". Use statement "all", or leave statement out to have it picked from fields.',
  });
  assert.deepEqual(closeFields("grossMargin"), ["grossProfit", "operatingRevenue"]);
  assert.deepEqual(closeFields("eps").slice(0, 2), ["dilutedEPS", "basicEPS"]);
});

// The rest run the real yahoo-finance2 over a fake network, as
// test/real-client.test.js does, so the request the library builds and its
// handling of Yahoo's answer are in play. `answer` is Yahoo's body, or a
// function of the URL that returns a Response.
async function callTool(args, answer) {
  const urls = [];
  const fetch = async (url) => {
    urls.push(String(url));
    if (/getcrumb/.test(String(url))) return new Response("crumb");
    if (/timeseries/.test(String(url))) return typeof answer === "function" ? answer(String(url)) : Response.json(answer);
    return new Response("{}", { headers: { "set-cookie": "A3=d; Domain=.yahoo.com; Path=/" } });
  };
  const logger = { info() {}, warn() {}, error() {}, debug() {}, dir() {} };
  const client = new YahooFinance({ fetch, logger, cookieJar: new ExtendedCookieJar(), suppressNotices: ["yahooSurvey"], versionCheck: false });
  const res = await createMcpHandler({ client })(
    new Request("https://x.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fundamentalsTimeSeries", arguments: args } }),
    }),
  );
  const { result } = await res.json();
  return { isError: result.isError === true, text: result.content[0].text, urls };
}

const typesAsked = (url) => new URL(url).searchParams.get("type").split(",");

test("real client: the tool's table equals Yahoo's numbers, after the server's float rounding", async () => {
  const { isError, text, urls } = await callTool({ symbol: "AAPL", statement: "financials", type: "annual", fields: "all", maxPeriods: 40 }, FIXTURES.aapl);
  assert.equal(isError, false, text);
  assert.equal(urls.length, 1);
  // Whole numbers pass unchanged; the few lines Yahoo works out to fractions
  // of a dollar, such as taxEffectOfUnusualItems, are rounded to two places
  // by the server's general rule, as every tool's numbers are.
  assertTableMatches(JSON.parse(text), FIXTURES.aapl, roundNumber);
});

test("real client: trailing figures work, though the library rejects Yahoo's TTM period type", async () => {
  const { isError, text } = await callTool({ symbol: "7203.T", statement: "cash-flow", type: "trailing", fields: ["freeCashFlow"] }, FIXTURES.toyota);
  assert.equal(isError, false, text);
  const out = JSON.parse(text);
  assert.equal(out.currency, "JPY");
  assert.deepEqual(out.lines, { freeCashFlow: [-1181270000000, -113429000000] });
});

test("real client: the request asks for one statement, from ten years back unless period1 is given", async () => {
  let { urls } = await callTool({ symbol: "AAPL", statement: "financials", type: "annual" }, FIXTURES.aapl);
  let types = typesAsked(urls[0]);
  assert.equal(types.length, YAHOO_LINES.financials.length);
  assert.ok(types.includes("annualTotalRevenue") && !types.includes("annualTotalAssets"));
  let params = new URL(urls[0]).searchParams;
  assert.equal(Number(params.get("period1")), Date.parse(`${new Date().getUTCFullYear() - 10}-01-01`) / 1000);
  assert.ok(Math.abs(Number(params.get("period2")) - Date.now() / 1000) < 60);

  ({ urls } = await callTool({ symbol: "AAPL", type: "quarterly", fields: ["freeCashFlow"], period1: "2024-01-01", period2: "2026-01-01" }, FIXTURES.rivian));
  types = typesAsked(urls[0]);
  assert.equal(types.length, YAHOO_LINES["cash-flow"].length);
  assert.ok(types.every((t) => t.startsWith("quarterly")));
  params = new URL(urls[0]).searchParams;
  assert.equal(params.get("period1"), String(Date.parse("2024-01-01") / 1000));
  assert.equal(params.get("period2"), String(Date.parse("2026-01-01") / 1000));

  ({ urls } = await callTool({ symbol: "AAPL", type: "annual" }, FIXTURES.aapl));
  assert.equal(typesAsked(urls[0]).length, Object.values(YAHOO_LINES).flat().length);
});

test("real client: an unknown line or a line from another statement fails before Yahoo is asked", async () => {
  let { isError, text, urls } = await callTool({ symbol: "AAPL", statement: "financials", fields: ["revenu"] }, FIXTURES.aapl);
  assert.equal(isError, true);
  assert.match(text, /^Error: No such line: "revenu" \(did you mean totalRevenue, /);
  assert.equal(urls.length, 0);
  ({ isError, text, urls } = await callTool({ symbol: "AAPL", statement: "cash-flow", fields: ["netIncome"] }, FIXTURES.aapl));
  assert.equal(isError, true);
  assert.match(text, /^Error: netIncome is in the income statement, not in "cash-flow"\./);
  assert.equal(urls.length, 0);
});

test("real client: an unknown symbol gets the note, and Yahoo's errors keep their hints", async () => {
  const empty = { timeseries: { result: [{ meta: { symbol: ["BRK.B"], type: ["annualNetIncome"] } }], error: null } };
  let { isError, text } = await callTool({ symbol: "BRK.B", statement: "financials", type: "annual" }, empty);
  assert.equal(isError, false, text);
  assert.match(JSON.parse(text).note, /^Yahoo has no statement figures for this symbol\. .* try BRK-B\.$/);
  ({ isError, text } = await callTool({ symbol: "AAPL", statement: "financials" }, () => new Response("Too Many Requests", { status: 429 })));
  assert.equal(isError, true);
  assert.match(text, /Yahoo is rate-limiting this server\./);
});

test("real client: fields may be one name or a comma-separated string", async () => {
  let { isError, text } = await callTool({ symbol: "RIVN", type: "annual", fields: "freeCashFlow, capitalExpenditure" }, FIXTURES.rivian);
  assert.equal(isError, false, text);
  assert.deepEqual(Object.keys(JSON.parse(text).lines), ["freeCashFlow", "capitalExpenditure"]);
  ({ isError, text } = await callTool({ symbol: "RIVN", type: "annual", fields: "ALL" }, FIXTURES.rivian));
  assert.equal(Object.keys(JSON.parse(text).lines).length, new Set(points(FIXTURES.rivian).map(([field]) => field)).size);
  ({ isError, text } = await callTool({ symbol: "RIVN", type: "annual", fields: [" , "] }, FIXTURES.rivian));
  assert.equal(isError, true);
});
