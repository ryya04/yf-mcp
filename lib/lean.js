// Shapes tool results so they cost an agent fewer tokens: key fields by
// default, price rows as a compact table, and no empty values.
import { shareClassHint } from "./errors.js";

// Fields returned by quote (and per row by screener) unless the caller
// asks for specific fields.
export const QUOTE_FIELDS = [
  "symbol",
  "shortName",
  "longName",
  "quoteType",
  "currency",
  "exchange",
  "marketState",
  "regularMarketPrice",
  "regularMarketChange",
  "regularMarketChangePercent",
  "regularMarketTime",
  "regularMarketPreviousClose",
  "regularMarketOpen",
  "regularMarketDayHigh",
  "regularMarketDayLow",
  "regularMarketVolume",
  "averageDailyVolume3Month",
  "marketCap",
  "fiftyTwoWeekHigh",
  "fiftyTwoWeekLow",
  "trailingPE",
  "forwardPE",
  "dividendYield",
];

const CHART_META_FIELDS = [
  "symbol",
  "currency",
  "exchangeName",
  "instrumentType",
  "timezone",
  "dataGranularity",
  "regularMarketPrice",
  "regularMarketTime",
];

export const CONTRACT_FIELDS = [
  "contractSymbol",
  "strike",
  "lastPrice",
  "bid",
  "ask",
  "change",
  "percentChange",
  "volume",
  "openInterest",
  "impliedVolatility",
  "inTheMoney",
  "lastTradeDate",
];

const ROW_COLUMNS = ["date", "open", "high", "low", "close", "volume", "adjclose"];
const MAX_LIST = 5;

export function pick(object, keys) {
  const out = {};
  if (!object || typeof object !== "object") return out;
  for (const key of keys) if (object[key] !== undefined) out[key] = object[key];
  return out;
}

// 2026-11-20T14:30:00.000Z -> 2026-11-20T14:30:00Z, and a bare
// 2026-11-20 when the time is midnight UTC.
export function formatDate(date) {
  const iso = date.toISOString().replace(".000Z", "Z");
  return iso.endsWith("T00:00:00Z") ? iso.slice(0, 10) : iso;
}

// Drops float noise like 354.3399963378906 -> 354.34. Keeps at least seven
// significant digits, and always every digit before the decimal point plus
// two after it, so 15234567.89 stays as it is. Whole numbers are untouched.
export function roundNumber(n) {
  if (!Number.isFinite(n) || Number.isInteger(n)) return n;
  const intDigits = Math.floor(Math.log10(Math.abs(n))) + 1;
  return Number(n.toPrecision(Math.min(17, Math.max(7, intDigits + 2))));
}

// Recursively: Dates to short ISO strings, floats rounded, Maps to objects,
// BigInts to strings, and null, undefined and empty strings dropped.
export function clean(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : formatDate(value);
  if (typeof value === "number") return roundNumber(value);
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Map) return clean(Object.fromEntries(value));
  if (value instanceof Set) return clean([...value]);
  if (Array.isArray(value)) return value.map((v) => clean(v) ?? null);
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, v] of Object.entries(value)) {
      const c = clean(v);
      if (c !== undefined && c !== null && c !== "") out[key] = c;
    }
    return out;
  }
  return value === null || value === "" ? undefined : value;
}

// Price rows as { columns, rows }, most recent `maxRows` only. A table
// repeats no keys, which roughly halves the size of a long history.
export function priceTable(quotes, maxRows) {
  const all = Array.isArray(quotes) ? quotes : [];
  const kept = all.length > maxRows ? all.slice(-maxRows) : all;
  const columns = ROW_COLUMNS.filter((c) => kept.some((q) => q[c] !== undefined && q[c] !== null));
  const table = { columns, rows: kept.map((q) => columns.map((c) => q[c] ?? null)) };
  if (kept.length < all.length) {
    table.note = `Showing the last ${kept.length} of ${all.length} rows. Use a larger interval or a shorter range, or raise maxRows.`;
  }
  return table;
}

export const NO_SIMILAR = "No similar symbols: Yahoo has none for this symbol. That is usual for futures, options and funds. If the symbol may be wrong, check it with search.";
export const NO_QUOTE = "No quote: unknown or delisted symbol. Check it with search.";

// Quote fields Yahoo sends as a time in seconds, and the one it sends in
// milliseconds. The library turns them into Dates in every row it
// recognises; the rows it doesn't recognise still carry numbers.
export const QUOTE_DATE_FIELDS = [
  "dividendDate",
  "earningsCallTimestampEnd",
  "earningsCallTimestampStart",
  "earningsTimestamp",
  "earningsTimestampEnd",
  "earningsTimestampStart",
  "expireDate",
  "extendedMarketTime",
  "ipoExpectedDate",
  "nameChangeDate",
  "newListingDate",
  "postMarketTime",
  "preMarketTime",
  "regularMarketTime",
  "startDate",
];
const QUOTE_MS_DATE_FIELDS = ["firstTradeDateMilliseconds"];

function withDates(quote) {
  if (!quote || typeof quote !== "object") return quote;
  const out = { ...quote };
  for (const key of QUOTE_DATE_FIELDS) if (typeof out[key] === "number") out[key] = new Date(out[key] * 1000);
  for (const key of QUOTE_MS_DATE_FIELDS) if (typeof out[key] === "number") out[key] = new Date(out[key]);
  return out;
}

// For some symbols it can't place, such as BRK.B, Yahoo doesn't leave the row
// out: it sends a placeholder with the symbol and a type but no exchange,
// market state or price. Every real quote has the first two, whichever
// fields were asked for.
const isPlaceholder = (quote) => !quote?.exchange && !quote?.marketState;

function noQuote(symbol) {
  return { symbol, error: [NO_QUOTE, shareClassHint(symbol)].filter(Boolean).join(" ") };
}

// `requested` is the list of symbols asked for. Yahoo leaves out the ones it
// doesn't know, or sends a placeholder, without saying so. So the result
// follows the requested order and each symbol without a quote gets a row
// that says so, spelled as asked. A quote Yahoo filed under some other symbol
// goes at the end.
export function shapeQuotes(quotes, fields, requested) {
  const keys = fields?.length ? ["symbol", ...fields.filter((f) => f !== "symbol")] : QUOTE_FIELDS;
  const list = (Array.isArray(quotes) ? quotes : quotes ? [quotes] : []).map(withDates);
  if (!requested) return list.map((q) => pick(q, keys));
  const id = (symbol) => String(symbol ?? "").toUpperCase();
  const real = list.filter((q) => !isPlaceholder(q));
  const bySymbol = new Map(real.map((q) => [id(q.symbol), q]));
  // First spelling wins when a symbol is asked for twice.
  const asked = new Map();
  for (const symbol of requested) if (!asked.has(id(symbol))) asked.set(id(symbol), symbol);
  const rows = [...asked].map(([key, symbol]) =>
    bySymbol.has(key) ? pick(bySymbol.get(key), keys) : noQuote(symbol),
  );
  return [...rows, ...real.filter((q) => !asked.has(id(q.symbol))).map((q) => pick(q, keys))];
}

export function shapeSearch(result) {
  return {
    quotes: (result?.quotes ?? []).map((q) =>
      pick(q, ["symbol", "shortname", "longname", "quoteType", "exchange", "exchDisp", "sector", "industry"]),
    ),
    news: (result?.news ?? []).map((n) => pick(n, ["title", "publisher", "link", "providerPublishTime"])),
  };
}

export function shapeChart(result, maxRows) {
  const out = { meta: pick(result?.meta, CHART_META_FIELDS), ...priceTable(result?.quotes, maxRows) };
  const dividends = result?.events?.dividends;
  const splits = result?.events?.splits;
  if (dividends?.length) out.dividends = dividends.map((d) => pick(d, ["date", "amount"]));
  if (splits?.length) out.splits = splits.map((s) => pick(s, ["date", "splitRatio"]));
  return out;
}

// historical returns price rows, or dividend or split records.
export function shapeHistorical(rows, events, maxRows) {
  if (events && events !== "history") return rows;
  return priceTable(rows, maxRows);
}

// Narrowing: `type` keeps calls, puts or both; `strikeWindowPct` keeps
// strikes within that percent of the current price; `fields` keeps only those
// contract columns (strike is always kept so rows stay identifiable).
export function shapeOptions(result, { type = "both", strikeWindowPct, fields } = {}) {
  const price = result?.quote?.regularMarketPrice;
  const windowed = strikeWindowPct !== undefined && Number.isFinite(price) && price > 0;
  // (100 ± pct) / 100 and a tiny tolerance keep a strike right on the edge,
  // e.g. 57.5 for a price of 50 and a 15% window.
  const slack = windowed ? price * 1e-9 : 0;
  const low = windowed ? (price * (100 - strikeWindowPct)) / 100 - slack : -Infinity;
  const high = windowed ? (price * (100 + strikeWindowPct)) / 100 + slack : Infinity;
  const inWindow = (c) => !windowed || (Number.isFinite(c?.strike) && c.strike >= low && c.strike <= high);
  const columns = fields ? CONTRACT_FIELDS.filter((f) => f === "strike" || fields.includes(f)) : CONTRACT_FIELDS;
  const shape = (list) => (list ?? []).filter(inWindow).map((c) => pick(c, columns));
  const out = {
    underlyingSymbol: result?.underlyingSymbol,
    quote: pick(result?.quote, ["regularMarketPrice", "currency", "regularMarketTime"]),
    expirationDates: result?.expirationDates,
    options: (result?.options ?? []).map((o) => ({
      expirationDate: o.expirationDate,
      ...(type !== "puts" && { calls: shape(o.calls) }),
      ...(type !== "calls" && { puts: shape(o.puts) }),
    })),
  };
  if (strikeWindowPct !== undefined && !windowed) {
    out.note = "No current price, so strikeWindowPct was ignored and every strike is shown.";
  } else if (windowed) {
    const lists = (o) => [type !== "puts" && o.calls, type !== "calls" && o.puts].filter(Boolean);
    const had = (result?.options ?? []).some((o) => lists(o).some((l) => l?.length));
    const kept = out.options.some((o) => lists(o).some((l) => l.length));
    if (had && !kept) {
      out.note = `No strikes within ${strikeWindowPct}% of the current price; widen strikeWindowPct to see some.`;
    }
  }
  return out;
}

// Nothing an agent would see: null, "", or lists and objects of only those.
function isBlank(value) {
  if (value == null || value === "") return true;
  if (value instanceof Date || typeof value !== "object") return false;
  return Object.values(value).every(isBlank);
}

export function shapeInsights(result) {
  if (!result || typeof result !== "object") return result;
  const { upsell, upsellSearchDD, ...rest } = result;
  // For a symbol it doesn't know, or doesn't cover, Yahoo answers with the
  // symbol and empty lists.
  if (Object.entries(rest).every(([key, v]) => key === "symbol" || isBlank(v))) {
    return {
      symbol: rest.symbol,
      note: [
        "Yahoo has no insights for this symbol. If the symbol may be wrong, check it with search.",
        shareClassHint(rest.symbol),
        'Otherwise use quoteSummary with modules ["financialData", "recommendationTrend"] for analyst views.',
      ]
        .filter(Boolean)
        .join(" "),
    };
  }
  return {
    ...rest,
    reports: rest.reports?.slice(0, MAX_LIST).map(({ headHtml, ...r }) => r),
    events: rest.events?.slice(0, MAX_LIST).map(({ imageUrl, ...e }) => e),
    sigDevs: rest.sigDevs?.slice(0, MAX_LIST),
    secReports: rest.secReports
      ?.slice(0, MAX_LIST)
      .map((s) => pick(s, ["type", "title", "description", "filingDate", "formType", "edgarUrl"])),
  };
}

const TRENDING_FIELDS = [
  "symbol",
  "shortName",
  "quoteType",
  "currency",
  "regularMarketPrice",
  "regularMarketChangePercent",
];

// Trending symbols in Yahoo's order, each with its name and price when
// `quotes` (a quote response for the same symbols) has them. `failed` says
// why that lookup threw, "rate-limit" or "error", so bare symbols come with a
// reason and the right next step.
export function shapeTrending(result, quotes, failed) {
  const bySymbol = new Map((Array.isArray(quotes) ? quotes : []).map((q) => [q?.symbol, q]));
  const out = {
    quotes: (result?.quotes ?? [])
      .filter((t) => t?.symbol)
      .map((t) => ({ symbol: t.symbol, ...pick(bySymbol.get(t.symbol), TRENDING_FIELDS) })),
  };
  if (!out.quotes.length) {
    out.note = "Yahoo has no trending symbols for this region right now.";
  } else if (failed === "rate-limit") {
    out.note = "Yahoo is rate-limiting this server, so names and prices were skipped. Don't call quote for them right away.";
  } else if (failed) {
    out.note = "Yahoo did not return names and prices this time. Call quote with these symbols to get them.";
  }
  return out;
}

// Yahoo answers an unknown symbol, and a period with no reports, with an
// empty list and no error.
export function shapeFundamentals(rows, symbol) {
  if (!Array.isArray(rows) || rows.length) return rows;
  return {
    rows: [],
    note: ["Yahoo has no statement figures for this symbol and period. Check the symbol with search, or use an earlier period1.", shareClassHint(symbol)]
      .filter(Boolean)
      .join(" "),
  };
}

// Yahoo leaves a symbol it has nothing for out of the answer, so each one
// asked for gets a row, in the order asked.
export function shapeRecommendations(rows, requested) {
  const id = (symbol) => String(symbol ?? "").toUpperCase();
  const list = Array.isArray(rows) ? rows : rows ? [rows] : [];
  const bySymbol = new Map(list.map((row) => [id(row.symbol), row]));
  const asked = new Map();
  for (const symbol of requested) if (!asked.has(id(symbol))) asked.set(id(symbol), symbol);
  return [
    ...[...asked].map(
      ([key, symbol]) =>
        bySymbol.get(key) ?? {
          symbol,
          error: [NO_SIMILAR, shareClassHint(symbol)].filter(Boolean).join(" "),
        },
    ),
    ...list.filter((row) => !asked.has(id(row.symbol))),
  ];
}

// The screener's rows are not checked by the library (one odd row would fail
// them all), so the outline is checked here: an answer with no list of quotes
// is an error, not an empty screen.
export function shapeScreener(result) {
  if (!result || typeof result !== "object" || !Array.isArray(result.quotes)) {
    throw new Error("Yahoo's screener answer has no list of quotes. Yahoo may have changed its format; retrying won't help.");
  }
  const quotes = shapeQuotes(result.quotes.filter((row) => row && typeof row === "object"));
  return {
    ...pick(result, ["title", "description", "total"]),
    quotes,
    ...(quotes.length ? {} : { note: "Yahoo returned no rows for this screen. Try a smaller offset or another screen." }),
  };
}

// Yahoo stopped filling most of these modules. Each maps to the
// fundamentalsTimeSeries arguments that return the full statement.
export const STATEMENT_MODULES = {
  balanceSheetHistory: ["balance-sheet", "annual"],
  balanceSheetHistoryQuarterly: ["balance-sheet", "quarterly"],
  cashflowStatementHistory: ["cash-flow", "annual"],
  cashflowStatementHistoryQuarterly: ["cash-flow", "quarterly"],
  incomeStatementHistory: ["financials", "annual"],
  incomeStatementHistoryQuarterly: ["financials", "quarterly"],
};

// Income statement fields Yahoo still sends but no longer fills: they are 0
// for every company (Apple's gross profit included), so a 0 there says
// nothing. totalRevenue and netIncome are still real, zeros included.
export const UNFILLED_FIELDS = ["costOfRevenue", "grossProfit", "totalOperatingExpenses", "ebit", "incomeTaxExpense"];
export const MAX_ITEMS_LIMIT = 500;

// Removes the 0s in UNFILLED_FIELDS at any depth; returns how many.
function dropUnfilledZeros(value) {
  if (Array.isArray(value)) return value.reduce((n, v) => n + dropUnfilledZeros(v), 0);
  if (!value || typeof value !== "object" || value instanceof Date) return 0;
  let removed = 0;
  for (const [key, v] of Object.entries(value)) {
    if (v === 0 && UNFILLED_FIELDS.includes(key)) {
      delete value[key];
      removed += 1;
    } else {
      removed += dropUnfilledZeros(v);
    }
  }
  return removed;
}

// Cuts every list longer than `maxItems` to its first items, in Yahoo's
// order, and records the longest original length per path in `cuts`. A list
// inside list items is recorded once, as e.g. secFilings.filings[].exhibits.
function capLists(value, maxItems, path, cuts) {
  if (Array.isArray(value)) {
    if (value.length > maxItems) cuts.set(path, Math.max(cuts.get(path) ?? 0, value.length));
    return value.slice(0, maxItems).map((v) => capLists(v, maxItems, `${path}[]`, cuts));
  }
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const out = {};
    for (const [key, v] of Object.entries(value)) out[key] = capLists(v, maxItems, `${path}.${key}`, cuts);
    return out;
  }
  return value;
}

// Long lists, such as insider transactions, are cut to `maxItems`. For the
// statement history modules, the fields Yahoo no longer fills are removed
// and a note gives the fundamentalsTimeSeries call that has the real figures.
export function shapeQuoteSummary(result, { symbol, maxItems = Infinity, modules = [] } = {}) {
  const cleaned = dropMaxAge(result);
  if (!cleaned || typeof cleaned !== "object") return cleaned;
  const cuts = new Map();
  const out = {};
  for (const [name, module] of Object.entries(cleaned)) out[name] = capLists(module, maxItems, name, cuts);
  const statements = Object.keys(STATEMENT_MODULES).filter((m) => out[m] !== undefined);
  const removed = statements.reduce((n, m) => n + dropUnfilledZeros(out[m]), 0);
  const notes = [];
  // For a symbol such as BRK.B the price module is a placeholder: a symbol
  // and a type, nothing else. Other modules asked with it are left out.
  const placeholder =
    out.price && typeof out.price === "object" && isPlaceholder(out.price) && out.price.regularMarketPrice === undefined;
  if (placeholder) {
    notes.push(["Yahoo has no data for this symbol, only a placeholder. Check it with search.", shareClassHint(symbol)].filter(Boolean).join(" "));
  }
  // Yahoo leaves out a module it has nothing for, without saying so.
  const missing = placeholder ? [] : [...new Set(modules)].filter((m) => out[m] === undefined);
  if (missing.length) {
    notes.push(
      [
        `Yahoo sent nothing for: ${missing.join(", ")}. A module can be missing for this kind of symbol; if the symbol may be wrong, check it with search.`,
        shareClassHint(symbol),
      ]
        .filter(Boolean)
        .join(" "),
    );
  }
  // A placeholder has no statements anywhere, so the pointer would mislead.
  if (statements.length && !placeholder) {
    // One statement and type per call, so each pair is spelled out. Quarterly
    // figures are asked for over a shorter span, since there are four a year.
    const pairs = statements.map((m) => STATEMENT_MODULES[m]);
    const years = pairs.some(([, type]) => type === "annual") ? 4 : 2;
    const period1 = `a period1 such as "${new Date().getUTCFullYear() - years}-01-01"`;
    const who = symbol ? ` symbol ${JSON.stringify(symbol)},` : "";
    const pair = ([statement, type]) => `statement "${statement}", type "${type}"`;
    notes.push(
      `${statements.join(", ")}: mostly empty at Yahoo.` +
        (removed ? " Fields it no longer fills came back as 0 and were removed." : "") +
        (pairs.length === 1
          ? ` For full statements call fundamentalsTimeSeries with${who} ${pair(pairs[0])} and ${period1}.`
          : ` For full statements call fundamentalsTimeSeries once for each, with${who} ${period1} and: ${pairs.map(pair).join("; ")}.`),
    );
  }
  if (cuts.size) {
    const lists = [...cuts].map(([path, length]) => `${path} (${path.includes("[]") ? "up to " : ""}${length})`);
    notes.push(
      `Lists cut to maxItems (${maxItems}); full lengths: ${lists.join(", ")}. ` +
        (maxItems < MAX_ITEMS_LIMIT ? `Raise maxItems (up to ${MAX_ITEMS_LIMIT}) for more.` : `${MAX_ITEMS_LIMIT} is the most.`),
    );
  }
  if (notes.length) out.note = notes.join(" ");
  return out;
}

// quoteSummary modules carry a maxAge cache hint on every object.
export function dropMaxAge(value) {
  if (Array.isArray(value)) return value.map(dropMaxAge);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const out = {};
    for (const [key, v] of Object.entries(value)) if (key !== "maxAge") out[key] = dropMaxAge(v);
    return out;
  }
  return value;
}
