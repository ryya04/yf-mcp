// The promises the canary checks against live Yahoo. Each check asserts
// invariants (shapes, required fields, types, order, notes), never values, so
// it holds on any trading day and fails only when a promise breaks.
import { shareClassHint } from "../lib/errors.js";
import { NO_QUOTE, NO_SIMILAR, QUOTE_FIELDS, UNFILLED_FIELDS, roundNumber } from "../lib/lean.js";

// A symbol no exchange lists. Yahoo answers it with nothing, or an error.
export const UNKNOWN = "ZZZZNOTREAL1";

// One known-good symbol per asset class, with the type and currency Yahoo
// gives it.
export const ASSETS = [
  ["AAPL", "EQUITY", "USD"],
  ["7203.T", "EQUITY", "JPY"],
  ["BTC-USD", "CRYPTOCURRENCY", "USD"],
  ["^GSPC", "INDEX", "USD"],
  ["EURUSD=X", "CURRENCY", "USD"],
  ["GC=F", "FUTURE", "USD"],
  ["SPY", "ETF", "USD"],
  ["VFIAX", "MUTUALFUND", "USD"],
];

const DAY = 86_400_000;
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const daysAgo = (now, n) => isoDay(now - n * DAY);
const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?Z)?$/;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const show = (v) => {
  const s = JSON.stringify(v);
  return s === undefined ? String(v) : s.length > 160 ? `${s.slice(0, 160)}…` : s;
};

// Keys whose values are dates. The server promises these as ISO strings,
// never as Yahoo's epoch numbers.
const DATE_KEY = /^(date|.*Date|.*Dates|.*Time|.*Timestamp|.*TimestampStart|.*TimestampEnd)$/;
const HTML = /<\/?(p|div|span|br|a|img|html|body|script|table)\b/i;

// Promises every successful result keeps, whatever the tool: one compact JSON
// text, no empty values, no cache hints, no float noise, dates as ISO strings
// that make sense, no HTML.
export function checkLean(t, label, text, now) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    t.fail(`${label}: result is not JSON: ${show(text)}`);
    return;
  }
  t.ok(JSON.stringify(json) === text, `${label}: result is not compact JSON`);
  const latest = now + 6 * 365 * DAY; // option expiries reach a few years out
  const issues = new Set();
  const walk = (value, path, key, inArray) => {
    if (value === null) {
      if (!inArray) issues.add(`null value at ${path}`);
    } else if (value === "") {
      issues.add(`empty string at ${path}`);
    } else if (typeof value === "number") {
      if (roundNumber(value) !== value) issues.add(`float noise at ${path}: ${value}`);
      if (DATE_KEY.test(key ?? "")) issues.add(`date as a number at ${path}: ${value}`);
    } else if (typeof value === "string") {
      if (DATE_KEY.test(key ?? "") || ISO.test(value)) {
        const ms = Date.parse(value);
        if (!ISO.test(value) || Number.isNaN(ms)) issues.add(`date not a short ISO string at ${path}: ${show(value)}`);
        else if (ms < Date.UTC(1980, 0, 1) || ms > latest) issues.add(`implausible date at ${path}: ${value}`);
      }
      if (HTML.test(value)) issues.add(`HTML at ${path}`);
    } else if (Array.isArray(value)) {
      value.forEach((v, i) => walk(v, `${path}[${i}]`, key, true));
    } else if (typeof value === "object") {
      // A statement table with no periods keeps its empty `lines`, so the
      // shape is the same whether or not Yahoo has figures.
      if (!Object.keys(value).length && path !== "$.lines") issues.add(`empty object at ${path}`);
      for (const [k, v] of Object.entries(value)) {
        if (k === "maxAge") issues.add(`cache hint maxAge at ${path}`);
        walk(v, `${path}.${k}`, k, false);
      }
    }
  };
  walk(json, "$", undefined, false);
  for (const issue of [...issues].slice(0, 8)) t.fail(`${label}: ${issue}`);
  if (issues.size > 8) t.fail(`${label}: and ${issues.size - 8} more like these`);
}

// Rows of { columns, rows } must be well formed, dated and in time order.
function checkTable(t, label, out, { minRows, intraday = false }) {
  if (!t.ok(Array.isArray(out?.columns) && Array.isArray(out?.rows), `${label}: no columns and rows: ${show(out)}`)) return;
  const { columns, rows } = out;
  for (const c of ["date", "open", "high", "low", "close", "volume"]) t.ok(columns.includes(c), `${label}: column ${c} missing from ${show(columns)}`);
  t.ok(columns[0] === "date", `${label}: first column is ${show(columns[0])}, not date`);
  t.ok(rows.length >= minRows, `${label}: ${rows.length} rows, expected at least ${minRows}`);
  const at = (row, c) => row[columns.indexOf(c)];
  let previous = -Infinity;
  const problems = new Set();
  for (const row of rows) {
    if (row.length !== columns.length) problems.add(`a row has ${row.length} cells for ${columns.length} columns`);
    const date = at(row, "date");
    const ms = Date.parse(date);
    if (typeof date !== "string" || !ISO.test(date)) problems.add(`date ${show(date)} is not an ISO string`);
    if (!(ms > previous)) problems.add(`dates out of order at ${date}`);
    previous = ms;
    const prices = ["open", "high", "low", "close"].map((c) => at(row, c));
    const [, high, low] = prices;
    if (prices.some((v) => v !== null && !isNum(v))) problems.add(`a price is not a number on ${date}`);
    else if (isNum(low) && isNum(high) && low > high) problems.add(`low above high on ${date}`);
  }
  // A bar at midnight UTC is written as a bare date, by design; the rest of
  // an intraday table must carry times.
  if (intraday) {
    const timed = rows.filter((row) => String(at(row, "date")).includes("T")).length;
    if (timed * 2 < rows.length) problems.add(`only ${timed} of ${rows.length} intraday rows carry a time`);
  }
  for (const p of problems) t.fail(`${label}: ${p}`);
  return rows;
}

const statementPairs = (note) => [...String(note).matchAll(/statement "([^"]+)", type "([^"]+)"/g)].map((m) => [m[1], m[2]]);

// Values of `field` anywhere in a raw quoteSummary statement module: plain
// numbers, or Yahoo's {raw, fmt} pairs.
function rawValues(module, field) {
  const values = [];
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (k === field) values.push(x && typeof x === "object" && "raw" in x ? x.raw : x);
        else walk(x);
      }
    }
  };
  walk(module);
  return values;
}

export function buildChecks({ now = Date.now(), client, createHandler } = {}) {
  return [
    {
      id: "quote.assets",
      promise: "quote gives a real quote, in the order asked, for one symbol of each asset class",
      async run({ call, t }) {
        const symbols = ASSETS.map(([s]) => s);
        const { isError, json, text } = await call("quote", { symbols });
        if (!t.ok(!isError && Array.isArray(json), `quote failed: ${show(text)}`)) return;
        t.ok(json.length === symbols.length, `${json.length} rows for ${symbols.length} symbols`);
        ASSETS.forEach(([symbol, type, currency], i) => {
          const row = json[i] ?? {};
          if (!t.ok(row.symbol === symbol, `row ${i} is ${show(row.symbol)}, expected ${symbol}`)) return;
          if (!t.ok(!row.error, `${symbol}: error row ${show(row.error)}`)) return;
          t.ok(row.quoteType === type, `${symbol}: quoteType ${show(row.quoteType)}, expected ${type}`);
          t.ok(row.currency === currency, `${symbol}: currency ${show(row.currency)}, expected ${currency}`);
          t.ok(isNum(row.regularMarketPrice) && row.regularMarketPrice > 0, `${symbol}: no price (${show(row.regularMarketPrice)})`);
          t.ok(typeof row.exchange === "string" && typeof row.marketState === "string", `${symbol}: exchange or marketState missing`);
          t.ok(row.shortName || row.longName, `${symbol}: no name`);
          const age = now - Date.parse(row.regularMarketTime);
          t.ok(age >= -DAY && age < 10 * DAY, `${symbol}: regularMarketTime ${show(row.regularMarketTime)} is not within the last 10 days`);
          const extra = Object.keys(row).filter((k) => !QUOTE_FIELDS.includes(k));
          t.ok(!extra.length, `${symbol}: fields outside the default set: ${extra.join(", ")}`);
          if (isNum(row.fiftyTwoWeekLow) && isNum(row.fiftyTwoWeekHigh)) t.ok(row.fiftyTwoWeekLow <= row.fiftyTwoWeekHigh, `${symbol}: 52-week low above high`);
        });
      },
    },
    {
      id: "quote.missing",
      promise: "quote gives an error row to an unknown symbol and to BRK.B (with the BRK-B hint), and a real quote to BRK-B",
      async run({ call, t, raw }) {
        const { isError, json, text } = await call("quote", { symbols: [UNKNOWN, "BRK.B", "BRK-B"] });
        if (!t.ok(!isError && Array.isArray(json), `quote failed: ${show(text)}`)) return;
        t.equal(json[0], { symbol: UNKNOWN, error: NO_QUOTE }, "unknown symbol row");
        t.equal(json[1], { symbol: "BRK.B", error: `${NO_QUOTE} ${shareClassHint("BRK.B")}` }, "BRK.B row");
        const brk = json[2] ?? {};
        t.ok(brk.symbol === "BRK-B" && isNum(brk.regularMarketPrice), `BRK-B has no real quote: ${show(brk)}`);
        t.ok(json.length === 3, `${json.length} rows for 3 symbols`);
        const sent = (raw(/\/v7\/finance\/quote/)?.quoteResponse?.result ?? []).map((r) => r.symbol);
        t.observe(
          sent.includes("BRK.B")
            ? "Yahoo still sends a placeholder row for BRK.B (shapeQuotes turns it into the error row)."
            : `Yahoo sent no row for BRK.B this time (rows for: ${sent.join(", ")}).`,
        );
      },
    },
    {
      id: "quote.fields",
      promise: "quote with fields returns just those fields plus symbol, for a comma-separated list",
      async run({ call, t }) {
        const fields = ["epsTrailingTwelveMonths", "bookValue", "sharesOutstanding"];
        const { isError, json, text } = await call("quote", { symbols: "MSFT,NVDA", fields });
        if (!t.ok(!isError && Array.isArray(json), `quote failed: ${show(text)}`)) return;
        t.equal(json.map((r) => r.symbol), ["MSFT", "NVDA"], "symbols and order");
        for (const row of json) {
          const extra = Object.keys(row).filter((k) => k !== "symbol" && !fields.includes(k));
          t.ok(!extra.length, `${row.symbol}: fields not asked for: ${extra.join(", ")}`);
          for (const f of fields) t.ok(isNum(row[f]), `${row.symbol}: ${f} is ${show(row[f])}`);
        }
      },
    },
    {
      id: "search",
      promise: "search returns symbols and headlines only, with publish times as ISO strings",
      async run({ call, t, raw }) {
        const { isError, json, text } = await call("search", { query: "Toyota", quotesCount: 5, newsCount: 3 });
        if (!t.ok(!isError && json && typeof json === "object", `search failed: ${show(text)}`)) return;
        const quotes = json.quotes ?? [];
        t.ok(quotes.length >= 1 && quotes.length <= 5, `${quotes.length} symbols for quotesCount 5`);
        t.ok(quotes.some((q) => q.symbol === "7203.T" || q.symbol === "TM"), `no Toyota symbol among ${show(quotes.map((q) => q.symbol))}`);
        const allowed = ["symbol", "shortname", "longname", "quoteType", "exchange", "exchDisp", "sector", "industry"];
        const bare = quotes.filter((q) => typeof q.symbol !== "string");
        if (bare.length) {
          const sent = (raw(/\/v1\/finance\/search/)?.quotes ?? []).filter((q) => !q.symbol);
          t.fail(`${bare.length} rows without a symbol, e.g. ${show(bare[0])}; Yahoo sent rows like ${show(sent[0])}`);
        }
        for (const q of quotes) {
          const extra = Object.keys(q).filter((k) => !allowed.includes(k));
          t.ok(!extra.length, `${q.symbol}: unexpected fields ${extra.join(", ")}`);
        }
        const news = json.news ?? [];
        t.ok(news.length <= 3, `${news.length} news items for newsCount 3`);
        for (const n of news) {
          const extra = Object.keys(n).filter((k) => !["title", "publisher", "link", "providerPublishTime"].includes(k));
          t.ok(!extra.length, `news item has unexpected fields ${extra.join(", ")}`);
          t.ok(typeof n.title === "string" && /^https?:\/\//.test(n.link ?? ""), `news item without title or link: ${show(n)}`);
        }
        if (!news.length) t.observe("search returned no news for Toyota.");
      },
    },
    {
      id: "quoteSummary.modules",
      promise: "quoteSummary returns the modules asked for, without cache hints, with lists cut to 20 and a note naming each cut",
      async run({ call, t, raw }) {
        const modules = ["price", "summaryDetail", "assetProfile", "insiderTransactions"];
        const { isError, json, text } = await call("quoteSummary", { symbol: "AAPL", modules });
        if (!t.ok(!isError && json && typeof json === "object", `quoteSummary failed: ${show(text)}`)) return;
        for (const m of modules) t.ok(json[m] && typeof json[m] === "object", `module ${m} missing`);
        t.ok(isNum(json.price?.regularMarketPrice), `price.regularMarketPrice is ${show(json.price?.regularMarketPrice)}`);
        t.ok(typeof json.assetProfile?.sector === "string", "assetProfile.sector missing");
        const kept = json.insiderTransactions?.transactions ?? [];
        t.ok(kept.length <= 20, `${kept.length} insider transactions kept, more than maxItems 20`);
        const sent = raw(/quoteSummary/)?.quoteSummary?.result?.[0]?.insiderTransactions?.transactions?.length ?? 0;
        if (sent > 20) {
          t.ok(String(json.note).includes(`insiderTransactions.transactions (${sent})`), `Yahoo sent ${sent} transactions but the note does not say so: ${show(json.note)}`);
        } else {
          t.ok(json.note === undefined || !/Lists cut/.test(json.note), `note says lists were cut when none were: ${show(json.note)}`);
          t.observe(`Yahoo sent only ${sent} insider transactions for AAPL, so the cut note was not exercised.`);
        }
      },
    },
    {
      id: "quoteSummary.statements",
      promise:
        "the statement modules carry a note whose fundamentalsTimeSeries calls return data, and the five zeroed fields are still 0 at Yahoo",
      async run({ call, t, raw }) {
        const modules = ["incomeStatementHistory", "incomeStatementHistoryQuarterly"];
        const { isError, json, text } = await call("quoteSummary", { symbol: "AAPL", modules });
        if (!t.ok(!isError && json && typeof json === "object", `quoteSummary failed: ${show(text)}`)) return;
        const note = String(json.note ?? "");
        t.ok(note.includes("incomeStatementHistory, incomeStatementHistoryQuarterly: mostly empty at Yahoo."), `statement note missing or changed: ${show(json.note)}`);
        t.ok(note.includes('symbol "AAPL"'), "statement note does not name the symbol");

        // Yahoo's own answer, before shaping: are the five fields still zero?
        const sent = raw(/quoteSummary/)?.quoteSummary?.result?.[0] ?? {};
        let zeros = 0;
        for (const field of UNFILLED_FIELDS) {
          const values = modules.flatMap((m) => rawValues(sent[m], field));
          const filled = values.filter((v) => v !== 0 && v !== null && v !== undefined);
          zeros += values.length - filled.length;
          t.ok(
            !filled.length,
            `Yahoo fills ${field} again (${show(filled.slice(0, 3))}): README says it sends 0 there, so the stripping and the note need review`,
          );
          if (!values.length) t.observe(`Yahoo no longer sends ${field} in the statement modules at all.`);
          t.ok(rawValues(json, field).every((v) => v !== 0), `${field} 0 was not removed`);
        }
        t.ok(/came back as 0 and were removed/.test(note) === zeros > 0, `note's zero sentence does not match: ${zeros} zeros sent, note ${show(note)}`);
        t.observe(`Yahoo sent ${zeros} false zeros across the five fields; all were removed.`);

        // Follow the note: each call it gives must return statements.
        const pairs = statementPairs(note);
        const period1 = /period1 such as "(\d{4}-\d{2}-\d{2})"/.exec(note)?.[1];
        t.equal(pairs, [["financials", "annual"], ["financials", "quarterly"]], "statement and type pairs in the note");
        if (!t.ok(period1, `note gives no period1: ${show(note)}`)) return;
        for (const [statement, type] of pairs) {
          const label = `fundamentalsTimeSeries ${statement}/${type} from the note`;
          const res = await call("fundamentalsTimeSeries", { symbol: "AAPL", statement, type, period1 });
          const periods = res.json?.periods;
          if (!t.ok(!res.isError && Array.isArray(periods) && res.json.lines && typeof res.json.lines === "object", `${label} failed: ${show(res.text)}`)) continue;
          t.ok(periods.length >= 2, `${label}: ${periods.length} periods`);
          const dates = periods.map((d) => Date.parse(d));
          t.ok(dates.every((d, i) => !Number.isNaN(d) && (i === 0 || d < dates[i - 1])), `${label}: period dates missing or not newest first`);
          const gross = res.json.lines.grossProfit;
          t.ok(Array.isArray(gross) && gross.length === periods.length, `${label}: grossProfit does not have one value per period`);
          t.ok(Array.isArray(gross) && gross.some((v) => isNum(v) && v > 0), `${label}: no real grossProfit, so the note sends agents to empty statements`);
          t.ok(typeof res.json.currency === "string", `${label}: no currency`);
        }
      },
    },
    {
      id: "quoteSummary.placeholder",
      promise: "quoteSummary for BRK.B says Yahoo has only a placeholder and points to BRK-B",
      async run({ call, t }) {
        const { isError, json, text } = await call("quoteSummary", { symbol: "BRK.B", modules: ["price"] });
        t.ok(text.includes("try BRK-B"), `no hyphen hint for BRK.B: ${show(text)}`);
        if (isError) t.observe(`Yahoo now answers BRK.B in quoteSummary with an error instead of a placeholder: ${show(text)}`);
        else t.ok(/only a placeholder/.test(json?.note ?? ""), `no placeholder note: ${show(json)}`);
      },
    },
    {
      id: "quoteSummary.unknown",
      promise: "quoteSummary for an unknown symbol is a tool error that says to check the symbol with search",
      async run({ call, t }) {
        const { isError, text } = await call("quoteSummary", { symbol: UNKNOWN });
        t.ok(isError, `expected a tool error, got ${show(text)}`);
        t.ok(/Check the symbol with search\.$/.test(text), `error does not end with the search hint: ${show(text)}`);
      },
    },
    {
      id: "chart.daily",
      promise: "chart returns a dated table, keeps the most recent maxRows with a note, and lists dividends",
      async run({ call, t }) {
        const { isError, json, text } = await call("chart", { symbol: "AAPL", period1: daysAgo(now, 365), maxRows: 100 });
        if (!t.ok(!isError && json, `chart failed: ${show(text)}`)) return;
        t.ok(json.meta?.symbol === "AAPL" && json.meta?.currency === "USD", `meta wrong: ${show(json.meta)}`);
        const rows = checkTable(t, "chart", json, { minRows: 100 }) ?? [];
        t.ok(rows.length === 100, `${rows.length} rows for maxRows 100`);
        const total = Number(/^Showing the last 100 of (\d+) rows\./.exec(json.note ?? "")?.[1]);
        t.ok(total >= 240, `no truncation note, or too few rows in a year: ${show(json.note)}`);
        const last = Date.parse(rows.at(-1)?.[0]);
        t.ok(now - last < 7 * DAY, `last row ${show(rows.at(-1)?.[0])} is not the most recent week`);
        const divs = json.dividends ?? [];
        t.ok(divs.length >= 3, `${divs.length} dividends in a year for AAPL`);
        t.ok(divs.every((d) => ISO.test(d.date) && isNum(d.amount) && d.amount > 0 && Object.keys(d).length === 2), `dividend rows malformed: ${show(divs)}`);
      },
    },
    {
      id: "chart.intraday",
      promise: "chart at an hourly interval returns time-stamped rows for a crypto pair",
      async run({ call, t }) {
        const { isError, json, text } = await call("chart", { symbol: "BTC-USD", period1: daysAgo(now, 3), interval: "1h" });
        if (!t.ok(!isError && json, `chart failed: ${show(text)}`)) return;
        t.ok(json.meta?.symbol === "BTC-USD", `meta.symbol is ${show(json.meta?.symbol)}`);
        checkTable(t, "chart 1h", json, { minRows: 24, intraday: true });
      },
    },
    {
      id: "showChart",
      promise: "showChart returns a short summary to the assistant and the price rows to the widget only",
      async run({ call, t }) {
        const { isError, json, text, meta } = await call("showChart", { symbol: "AAPL", range: "1mo" });
        if (!t.ok(!isError && json, `showChart failed: ${show(text)}`)) return;
        t.ok(text.length < 400, `summary is ${text.length} characters`);
        t.ok(json.rows === undefined && json.columns === undefined, "the summary carries price rows");
        t.ok(json.symbol === "AAPL" && json.currency === "USD" && json.interval === "1h", `summary wrong: ${show(json)}`);
        for (const key of ["start", "last", "changePct", "high", "low"]) t.ok(isNum(json[key]), `summary.${key} is ${show(json[key])}`);
        t.ok(json.low <= json.last && json.last <= json.high, `last outside low..high: ${show(json)}`);
        const payload = meta?.["yf-mcp/chart"];
        if (!t.ok(payload?.v === 2 && Array.isArray(payload.rows), `no rows for the widget in _meta: ${show(meta)}`)) return;
        t.ok(payload.rows.length === json.bars && json.bars >= 60, `${payload.rows.length} rows, summary says ${json.bars}`);
        t.ok(
          payload.rows.every((r) => r.length === 3 && Number.isInteger(r[0]) && isNum(r[1])),
          `rows malformed: ${show(payload.rows.slice(0, 2))}`,
        );
        t.ok(payload.rows.every((r, i, all) => i === 0 || r[0] > all[i - 1][0]), "rows are not in time order");
        t.ok(now / 1000 - payload.rows.at(-1)[0] < 7 * 86400, "last row is not from the most recent week");
        t.ok(payload.timezone === "America/New_York" && isNum(payload.baseline), `payload meta wrong: ${show({ ...payload, rows: undefined })}`);
        t.ok(isNum(payload.marketCap) && payload.marketCap > 1e11, `marketCap is ${show(payload.marketCap)}`);
        const facts = payload.facts ?? {};
        t.ok(isNum(facts.open) && isNum(facts.low52) && facts.high52 > facts.low52 && isNum(facts.pe), `today's figures are ${show(facts)}`);
        // One trading day, however long ago the last one was: its regular
        // hours, with the pre-market before and the after-hours behind.
        const day = await call("showChartData", { symbol: "AAPL", range: "1d" });
        const dayRows = day.meta?.["yf-mcp/chart"];
        if (!t.ok(!day.isError && dayRows?.v === 2, `showChartData failed: ${show(day.text)}`)) return;
        // A client that shows no widgets lists this tool too: its text is a
        // summary, as showChart's is.
        t.ok(day.text.length < 400 && day.json?.rows === undefined, `showChartData's text is ${day.text.length} characters`);
        const span = dayRows.rows.at(-1)[0] - dayRows.rows[0][0];
        t.ok(dayRows.rows.length >= 30 && span <= 16 * 3600, `1d is ${dayRows.rows.length} rows over ${span} seconds`);
        const [open, close] = dayRows.regular ?? [];
        t.ok(close - open === 6.5 * 3600 || close - open === 3.5 * 3600, `regular hours are ${show(dayRows.regular)}`);
        t.ok(dayRows.rows.some((r) => r[0] >= open && r[0] < close), "no row inside regular hours");
        // The whole history starts at the first trade, not where Yahoo's
        // monthly bars start (1985).
        const all = await call("showChartData", { symbol: "AAPL", range: "max" });
        const allRows = all.meta?.["yf-mcp/chart"];
        if (!t.ok(!all.isError && allRows?.v === 2, `showChartData max failed: ${show(all.text)}`)) return;
        t.ok(allRows.interval === "1mo" && allRows.rows[0][0] < Date.UTC(1981, 0, 1) / 1000, `max starts ${new Date(allRows.rows[0][0] * 1000).toISOString()}, by ${allRows.interval}`);
        // A range is measured from the close before its first day, which is
        // not among its rows.
        t.ok(isNum(payload.baseline) && json.start === payload.baseline, `start ${show(json.start)} is not the baseline ${show(payload.baseline)}`);
      },
    },
    {
      id: "chart.monthly",
      promise: "chart by the month has one row a month, and the last one closes at the latest price",
      async run({ call, t }) {
        // Yahoo adds a row for now after the month's own bar, whose close lags.
        const { isError, json, text } = await call("chart", { symbol: "BTC-USD", period1: daysAgo(now, 182), interval: "1mo" });
        if (!t.ok(!isError && json, `chart failed: ${show(text)}`)) return;
        const rows = checkTable(t, "chart 1mo", json, { minRows: 5 }) ?? [];
        const months = rows.map((r) => String(r[0]).slice(0, 7));
        t.ok(new Set(months).size === months.length, `a month has two rows: ${show(months)}`);
        const close = rows.at(-1)?.[json.columns.indexOf("close")];
        const price = json.meta?.regularMarketPrice;
        t.ok(isNum(close) && isNum(price) && Math.abs(close - price) <= price * 0.02, `last close ${show(close)} is not the latest price ${show(price)}`);
      },
    },
    {
      id: "historical.weekly",
      promise: "historical returns weekly rows as a dated table",
      async run({ call, t }) {
        const { isError, json, text } = await call("historical", { symbol: "SPY", period1: daysAgo(now, 182), interval: "1wk" });
        if (!t.ok(!isError && json, `historical failed: ${show(text)}`)) return;
        const rows = checkTable(t, "historical", json, { minRows: 20 }) ?? [];
        t.ok(rows.length <= 30, `${rows.length} weekly rows in half a year`);
        t.ok(json.columns?.includes("adjclose"), `no adjclose column (columns ${show(json.columns)}): adjusted close is lost`);
      },
    },
    {
      id: "historical.dividends",
      promise: "historical with events dividends returns dated dividend records",
      async run({ call, t }) {
        const { isError, json, text } = await call("historical", { symbol: "SPY", period1: daysAgo(now, 365), events: "dividends" });
        if (!t.ok(!isError && Array.isArray(json), `historical dividends failed: ${show(text)}`)) return;
        t.ok(json.length >= 3, `${json.length} SPY dividends in a year`);
        t.ok(json.every((d) => ISO.test(d.date) && isNum(d.dividends) && d.dividends > 0), `dividend records malformed: ${show(json.slice(0, 2))}`);
      },
    },
    {
      id: "options",
      promise: "options narrows by side, strike window and fields, and date picks the expiry from expirationDates",
      async run({ call, t }) {
        const first = await call("options", { symbol: "AAPL", type: "calls", strikeWindowPct: 5, fields: ["lastPrice", "openInterest"] });
        const json = first.json;
        if (!t.ok(!first.isError && json, `options failed: ${show(first.text)}`)) return;
        const price = json.quote?.regularMarketPrice;
        t.ok(isNum(price) && price > 0, `quote.regularMarketPrice is ${show(price)}`);
        const expiries = json.expirationDates ?? [];
        t.ok(expiries.length >= 4, `${expiries.length} expiration dates`);
        t.ok(expiries.every((d, i) => ISO.test(d) && (i === 0 || d > expiries[i - 1])), "expiration dates not ISO or not ascending");
        const chain = json.options?.[0] ?? {};
        t.ok(!("puts" in chain), "type calls still returned puts");
        const calls = chain.calls ?? [];
        t.ok(calls.length >= 1, "no calls within 5% of the price");
        for (const c of calls) {
          const extra = Object.keys(c).filter((k) => !["strike", "lastPrice", "openInterest"].includes(k));
          if (extra.length) t.fail(`contract has columns not asked for: ${extra.join(", ")}`);
          if (!(c.strike >= price * 0.95 - 1e-6 && c.strike <= price * 1.05 + 1e-6)) t.fail(`strike ${c.strike} outside 5% of ${price}`);
        }
        const date = expiries[2];
        if (!date) return;
        const second = await call("options", { symbol: "AAPL", date, type: "puts", strikeWindowPct: 5 });
        if (!t.ok(!second.isError && second.json, `options for ${date} failed: ${show(second.text)}`)) return;
        const picked = second.json.options?.[0] ?? {};
        t.ok(picked.expirationDate === date, `asked for expiry ${date}, got ${show(picked.expirationDate)}`);
        t.ok(!("calls" in picked) && (picked.puts ?? []).length >= 1, `type puts gave ${show(Object.keys(picked))}`);
      },
    },
    {
      id: "trendingSymbols",
      promise: "trendingSymbols returns symbols with names and prices, with no note when both requests work",
      async run({ call, t }) {
        const { isError, json, text } = await call("trendingSymbols", { region: "US", count: 5 });
        if (!t.ok(!isError && json, `trendingSymbols failed: ${show(text)}`)) return;
        const quotes = json.quotes ?? [];
        t.ok(quotes.length >= 1 && quotes.length <= 5, `${quotes.length} symbols for count 5`);
        t.ok(new Set(quotes.map((q) => q.symbol)).size === quotes.length, "repeated symbols");
        t.ok(json.note === undefined, `unexpected note: ${show(json.note)}`);
        const named = quotes.filter((q) => q.shortName && isNum(q.regularMarketPrice)).length;
        t.ok(named * 2 >= quotes.length, `only ${named} of ${quotes.length} trending symbols have a name and price`);
      },
    },
    {
      id: "screener",
      promise: "screener returns the screen's title and key quote fields, and day gainers are up",
      async run({ call, t }) {
        const { isError, json, text } = await call("screener", { screen: "day_gainers", count: 5 });
        if (!t.ok(!isError && json, `screener failed: ${show(text)}`)) return;
        t.ok(typeof json.title === "string", "no title");
        const quotes = json.quotes ?? [];
        t.ok(quotes.length >= 1 && quotes.length <= 5, `${quotes.length} rows for count 5`);
        for (const q of quotes) {
          const extra = Object.keys(q).filter((k) => !QUOTE_FIELDS.includes(k));
          t.ok(!extra.length, `${q.symbol}: fields outside the default set: ${extra.join(", ")}`);
          t.ok(isNum(q.regularMarketPrice), `${q.symbol}: no price`);
          t.ok(isNum(q.regularMarketChangePercent) && q.regularMarketChangePercent > 0, `${q.symbol}: a day gainer with change ${show(q.regularMarketChangePercent)}`);
        }
      },
    },
    {
      id: "recommendationsBySymbol",
      promise: "recommendationsBySymbol answers in the order asked, with an error row for a symbol Yahoo has nothing for",
      async run({ call, t }) {
        const { isError, json, text } = await call("recommendationsBySymbol", { symbols: ["AAPL", UNKNOWN] });
        if (!t.ok(!isError && Array.isArray(json), `recommendationsBySymbol failed: ${show(text)}`)) return;
        t.ok(json.length === 2, `${json.length} rows for 2 symbols`);
        const recs = json[0]?.recommendedSymbols ?? [];
        t.ok(json[0]?.symbol === "AAPL" && recs.length >= 1, `no recommendations for AAPL: ${show(json[0])}`);
        t.ok(recs.every((r) => typeof r.symbol === "string" && isNum(r.score)), `recommendation rows malformed: ${show(recs)}`);
        t.equal(json[1], { symbol: UNKNOWN, error: NO_SIMILAR }, "unknown symbol row");
      },
    },
    {
      id: "insights.known",
      promise: "insights returns an analyst view without HTML or upsells, at most five items per list",
      async run({ call, t }) {
        const { isError, json, text } = await call("insights", { symbol: "AAPL", reportsCount: 2 });
        if (!t.ok(!isError && json, `insights failed: ${show(text)}`)) return;
        t.ok(json.symbol === "AAPL", `symbol is ${show(json.symbol)}`);
        t.ok(json.note === undefined, `unexpected note for AAPL: ${show(json.note)}`);
        t.ok(["instrumentInfo", "companySnapshot", "recommendation", "sigDevs", "reports"].some((k) => k in json), `no insight sections: ${show(Object.keys(json))}`);
        t.ok(!("upsell" in json) && !("upsellSearchDD" in json), "upsell sections left in");
        for (const k of ["reports", "events", "sigDevs", "secReports"]) t.ok((json[k] ?? []).length <= 5, `${k} has more than 5 items`);
        t.ok((json.reports ?? []).every((r) => !("headHtml" in r)), "reports still carry headHtml");
      },
    },
    {
      id: "insights.unknown",
      promise: "insights for an unknown symbol says Yahoo has nothing, and what to do",
      async run({ call, t }) {
        const { isError, json, text } = await call("insights", { symbol: UNKNOWN });
        if (isError) t.ok(/Check the symbol with search/.test(text), `error without the search hint: ${show(text)}`);
        else t.ok(/no insights for this symbol/.test(json?.note ?? ""), `no note: ${show(json)}`);
      },
    },
    {
      id: "fundamentalsTimeSeries.unknown",
      promise: "fundamentalsTimeSeries for an unknown symbol returns no periods and a note",
      async run({ call, t }) {
        const { isError, json, text } = await call("fundamentalsTimeSeries", { symbol: UNKNOWN, statement: "financials", type: "annual", period1: daysAgo(now, 3 * 365) });
        if (isError) {
          t.ok(/Check the symbol with search/.test(text), `error without the search hint: ${show(text)}`);
          t.observe(`Yahoo now answers an unknown symbol in fundamentalsTimeSeries with an error: ${show(text)}`);
          return;
        }
        t.ok(Array.isArray(json?.periods) && json.periods.length === 0, `expected periods: [], got ${show(json)}`);
        t.ok(/no statement figures/.test(json?.note ?? ""), `no note: ${show(json)}`);
      },
    },
    {
      id: "healthCheck",
      promise: "?check=AAPL,BRK.B returns a plain quote for AAPL and an error row for BRK.B",
      async run({ t, callRaw }) {
        if (!createHandler || !client) return t.observe("skipped: no handler given");
        const handle = createHandler({ getSecret: () => "canary", mcp: () => new Response("unused"), client });
        const res = await callRaw(() => handle(new Request("https://canary.test/mcp/canary?check=AAPL,BRK.B")));
        const text = await res.text();
        if (!t.ok(res.status === 200, `status ${res.status}: ${show(text)}`)) return;
        const rows = JSON.parse(text);
        const [aapl, brk] = rows;
        t.ok(aapl?.symbol === "AAPL" && isNum(aapl.price) && aapl.currency === "USD" && ISO.test(aapl.time ?? ""), `AAPL row: ${show(aapl)}`);
        t.equal(brk, { symbol: "BRK.B", error: `${NO_QUOTE} ${shareClassHint("BRK.B")}` }, "BRK.B row");
      },
    },
  ];
}
