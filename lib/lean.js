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

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// How many calendar months a bar covers.
const BAR_MONTHS = { "1mo": 1, "3mo": 3 };

// Whether `last` falls inside the period that the bar starting at `prev`
// covers. A weekly bar covers seven days. A monthly bar starts at midnight
// on the exchange's clock, so its own time gives the exchange's offset then:
// 2026-11-30T15:00Z is 1 December in Tokyo. Yahoo's gmtoffset is not used,
// since it is today's offset, an hour off for a bar from before the clocks
// changed, and historical does not have it.
//
// When the clocks go forward between two bars, the next real bar starts an
// hour short of where the first one's offset puts it: a week is 167 hours,
// and 1 April reads as 23:00 on 31 March. A real bar starts at midnight, so
// it is exactly that hour short; the row for "now" carries a trade's time.
function inPeriodOf(prev, last, interval) {
  if (interval === "1wk") {
    const gap = last - prev;
    return gap < 7 * DAY && gap !== 7 * DAY - HOUR;
  }
  const months = BAR_MONTHS[interval];
  if (!months) return false;
  // Midnight somewhere between UTC-10 and UTC+13 is that date in UTC once
  // 13 hours are added.
  const local = new Date(prev.getTime() + 13 * HOUR);
  const start = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const next = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + months, 1);
  const shifted = last.getTime() + (start - prev.getTime());
  return shifted < next && shifted !== next - HOUR;
}

// On weekly and longer bars Yahoo appends one more row for "now": the latest
// day's bar, stamped with the last trade time, after the bar of the period
// that already contains it. That period's own close lags behind. The row is
// folded into its bar: the close and the adjusted close are the row's, the
// high and low the wider of the two. The volume stays the period's, which
// the row's day is already part of.
export function foldLatest(bars, interval) {
  if (bars.length < 2) return bars;
  const last = bars.at(-1);
  const prev = bars.at(-2);
  if (!(last?.date instanceof Date) || !(prev?.date instanceof Date) || !inPeriodOf(prev.date, last.date, interval)) return bars;
  if (!isNum(last.close)) return bars.slice(0, -1);
  const high = (b) => (isNum(b.high) ? b.high : b.close);
  const low = (b) => (isNum(b.low) ? b.low : b.close);
  const folded = { ...prev, close: last.close };
  if (isNum(prev.close)) Object.assign(folded, { high: Math.max(high(prev), high(last)), low: Math.min(low(prev), low(last)) });
  else Object.assign(folded, { high: high(last), low: low(last) });
  // chart names the dividend-adjusted close adjclose, historical adjClose.
  for (const key of ["adjclose", "adjClose"]) if (isNum(last[key])) folded[key] = last[key];
  return [...bars.slice(0, -2), folded];
}

// Price rows as { columns, rows }, most recent `maxRows` only. A table
// repeats no keys, which roughly halves the size of a long history.
export function priceTable(quotes, maxRows, interval) {
  let all = foldLatest(Array.isArray(quotes) ? quotes : [], interval);
  // A 5d bar is one day in five, not a period, so there is nothing to fold
  // the row for "now" into. It is dropped, as it always was.
  const [prev, last] = all.slice(-2);
  if (interval === "5d" && last?.date instanceof Date && prev?.date instanceof Date && last.date - prev.date < 5 * DAY) {
    all = all.slice(0, -1);
  }
  const kept = all.length > maxRows ? all.slice(-maxRows) : all;
  const value = (q, c) => q[c] ?? (c === "adjclose" ? q.adjClose : undefined);
  const columns = ROW_COLUMNS.filter((c) => kept.some((q) => value(q, c) !== undefined && value(q, c) !== null));
  const table = { columns, rows: kept.map((q) => columns.map((c) => value(q, c) ?? null)) };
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

// Yahoo quotes some markets in a hundredth of the currency: London in pence,
// Johannesburg in cents, Tel Aviv in agorot. marketCap is in the full unit
// all the same, so a row that mixes them needs to say so.
const MINOR_UNITS = { GBp: ["pence", "GBP"], GBX: ["pence", "GBP"], ZAc: ["cents", "ZAR"], ILA: ["agorot", "ILS"] };

export function minorUnitNote(currency) {
  const unit = MINOR_UNITS[currency];
  if (!unit) return undefined;
  return `Prices are in ${unit[0]} (${currency}): divide by 100 for ${unit[1]}. marketCap is in ${unit[1]}, and per-share figures such as EPS may not be in ${unit[0]}.`;
}

// For Treasury yield indices and some others Yahoo sends 0 for the day's
// open, high and low and for the 52-week low. With a price above zero those
// cannot be true, so they are removed. Returns the names removed.
const RANGE_FIELDS = ["regularMarketOpen", "regularMarketDayHigh", "regularMarketDayLow", "fiftyTwoWeekLow", "open", "dayHigh", "dayLow"];
const NO_RANGE = "Yahoo has no day range or 52-week low for this symbol (it sent 0, removed here). Use chart for open, high and low.";

function dropImpossibleZeros(row, source = row) {
  const price = source?.regularMarketPrice ?? source?.regularMarketPreviousClose ?? source?.previousClose;
  if (!(price > 0)) return [];
  const dropped = RANGE_FIELDS.filter((key) => row[key] === 0);
  for (const key of dropped) delete row[key];
  return dropped;
}

function quoteRow(quote, keys) {
  const row = pick(quote, keys);
  const notes = [dropImpossibleZeros(row, quote).length ? NO_RANGE : undefined, minorUnitNote(quote?.currency)].filter(Boolean);
  if (notes.length) row.note = notes.join(" ");
  return row;
}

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
  if (!requested) return list.map((q) => quoteRow(q, keys));
  const id = (symbol) => String(symbol ?? "").toUpperCase();
  const real = list.filter((q) => !isPlaceholder(q));
  const bySymbol = new Map(real.map((q) => [id(q.symbol), q]));
  // First spelling wins when a symbol is asked for twice.
  const asked = new Map();
  for (const symbol of requested) if (!asked.has(id(symbol))) asked.set(id(symbol), symbol);
  const rows = [...asked].map(([key, symbol]) =>
    bySymbol.has(key) ? quoteRow(bySymbol.get(key), keys) : noQuote(symbol),
  );
  return [...rows, ...real.filter((q) => !asked.has(id(q.symbol))).map((q) => quoteRow(q, keys))];
}

// Yahoo mixes in private companies it knows only by name: rows with no
// symbol, which nothing here can look up. They are left out and named.
export function shapeSearch(result) {
  const all = result?.quotes ?? [];
  const listed = all.filter((q) => q?.symbol);
  const unlisted = all.filter((q) => !q?.symbol && q?.name).map((q) => q.name);
  const out = {
    quotes: listed.map((q) =>
      pick(q, ["symbol", "shortname", "longname", "quoteType", "exchange", "exchDisp", "sector", "industry"]),
    ),
    news: (result?.news ?? []).map((n) => pick(n, ["title", "publisher", "link", "providerPublishTime"])),
  };
  if (!listed.length && unlisted.length) {
    out.note = `No listed symbol matches. Yahoo knows these only as private or unlisted companies: ${unlisted.join(", ")}. A delisted company has no symbol either.`;
  } else if (!listed.length && all.length === 0 && result?.quotes) {
    out.note = "No symbol matches. Try the company's English name, a shorter name, or its ticker or ISIN.";
  }
  return out;
}

export function shapeChart(result, maxRows, interval) {
  const out = { meta: pick(result?.meta, CHART_META_FIELDS), ...priceTable(result?.quotes, maxRows, interval) };
  const dividends = result?.events?.dividends;
  const splits = result?.events?.splits;
  if (dividends?.length) out.dividends = dividends.map((d) => pick(d, ["date", "amount"]));
  if (splits?.length) out.splits = splits.map((s) => pick(s, ["date", "splitRatio"]));
  return out;
}

// historical returns price rows, or dividend or split records.
export function shapeHistorical(rows, events, maxRows, interval) {
  if (events && events !== "history") return rows;
  return priceTable(rows, maxRows, interval);
}

// Narrowing: `type` keeps calls, puts or both; `strikeWindowPct` keeps
// strikes within that percent of the current price; `fields` keeps only those
// contract columns (strike is always kept so rows stay identifiable).
export function shapeOptions(result, { type = "both", strikeWindowPct, fields, date } = {}) {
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
  // Yahoo answers a symbol with no listed options, and an expiry date it does
  // not list, with an empty chain and no error.
  const day = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
  const expiries = (result?.expirationDates ?? []).map(day);
  const empty = (result?.options ?? []).every((o) => !o.calls?.length && !o.puts?.length);
  if (empty && !expiries.length) {
    out.note = "Yahoo lists no options for this symbol.";
    return out;
  }
  if (empty && date && !expiries.includes(day(date))) {
    const at = Date.parse(day(date));
    const nearest = [...expiries].sort((a, b) => Math.abs(Date.parse(a) - at) - Math.abs(Date.parse(b) - at)).slice(0, 2).sort();
    out.note = `No contracts expire on ${day(date)}. The nearest expiry dates are ${nearest.join(" and ")}; pass one from expirationDates.`;
    return out;
  }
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
  let zeros = 0;
  for (const name of ["price", "summaryDetail"]) {
    if (out[name] && typeof out[name] === "object") zeros += dropImpossibleZeros(out[name]).length;
  }
  if (zeros) notes.push(NO_RANGE);
  const minor = minorUnitNote(out.price?.currency ?? out.summaryDetail?.currency);
  if (minor) notes.push(minor + " Ratios Yahoo built from both, such as forwardPE and priceToBook in defaultKeyStatistics, can be 100 times too large: prefer the ones in summaryDetail or quote.");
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
