import * as z from "zod";
import { isRateLimit } from "./errors.js";
import { QUOTE_FIELD_NAMES } from "./quote-fields.js";
import {
  CONTRACT_FIELDS,
  MAX_ITEMS_LIMIT,
  shapeChart,
  shapeHistorical,
  shapeInsights,
  shapeOptions,
  shapeQuoteSummary,
  shapeQuotes,
  shapeRecommendations,
  shapeScreener,
  shapeSearch,
  shapeTrending,
} from "./lean.js";
import { resolvePeriod, shapePriceStats } from "./analytics.js";
import { errorText } from "./errors.js";
import { CHART_META_KEY, CHART_RESOURCE_URI, RANGE_NAMES, SHOW_INTERVALS, fetchFacts, fetchShowChart, withFacts } from "./show-chart.js";
import { DEFAULT_MAX_PERIODS, MAX_PERIODS, fetchFundamentals, resolveRequest, shapeFundamentals } from "./fundamentals.js";

// Typed tool inputs for the Yahoo Finance tools. Each tool takes plain,
// named arguments instead of free-form option objects, so an agent can see
// exactly what it may pass and gets a clear error when it passes something
// wrong.

// Lists copied from yahoo-finance2 4.0.6. test/server.test.js checks them
// against the library, so an upgrade that changes them fails the tests.
export const QUOTE_SUMMARY_MODULES = [
  "assetProfile",
  "balanceSheetHistory",
  "balanceSheetHistoryQuarterly",
  "calendarEvents",
  "cashflowStatementHistory",
  "cashflowStatementHistoryQuarterly",
  "defaultKeyStatistics",
  "earnings",
  "earningsHistory",
  "earningsTrend",
  "financialData",
  "fundOwnership",
  "fundPerformance",
  "fundProfile",
  "incomeStatementHistory",
  "incomeStatementHistoryQuarterly",
  "indexTrend",
  "industryTrend",
  "insiderHolders",
  "insiderTransactions",
  "institutionOwnership",
  "majorDirectHolders",
  "majorHoldersBreakdown",
  "netSharePurchaseActivity",
  "price",
  "quoteType",
  "recommendationTrend",
  "secFilings",
  "sectorTrend",
  "summaryDetail",
  "summaryProfile",
  "topHoldings",
  "upgradeDowngradeHistory",
];

export const SCREENERS = [
  "aggressive_small_caps",
  "conservative_foreign_funds",
  "day_gainers",
  "day_losers",
  "growth_technology_stocks",
  "high_yield_bond",
  "most_actives",
  "most_shorted_stocks",
  "portfolio_anchors",
  "small_cap_gainers",
  "solid_large_growth_funds",
  "solid_midcap_growth_funds",
  "top_mutual_funds",
  "undervalued_growth_stocks",
  "undervalued_large_caps",
];

export const FUNDAMENTALS_MODULES = ["financials", "balance-sheet", "cash-flow", "all"];
export const FUNDAMENTALS_TYPES = ["quarterly", "annual", "trailing"];

const CHART_INTERVALS = ["1m", "2m", "5m", "15m", "30m", "60m", "90m", "1h", "1d", "5d", "1wk", "1mo", "3mo"];
const MAX_SYMBOLS = 50;

const maxRows = z
  .number()
  .int()
  .min(1)
  .max(2000)
  .default(300)
  .describe("Most rows to return; the most recent are kept. Default 300, which holds a year of daily bars.");

const symbol = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .describe('Yahoo Finance symbol, e.g. "AAPL", "7203.T" or "^N225". Use search if unsure.');

// One symbol or a list. Yahoo reads "AAPL,MSFT" as two symbols, so a
// comma-separated string is split to match, and the limits are checked on
// the list that results. Tools always get a list.
const symbols = z
  .union([z.string().max(1000), z.array(z.string().max(1000)).max(MAX_SYMBOLS)])
  .transform((value) =>
    [value]
      .flat()
      .flatMap((s) => s.split(","))
      .map((s) => s.trim())
      .filter(Boolean),
  )
  .refine((list) => list.length >= 1 && list.length <= MAX_SYMBOLS, `Give 1 to ${MAX_SYMBOLS} symbols.`)
  .refine((list) => list.every((s) => s.length <= 32), "A symbol is at most 32 characters.")
  .describe(`One symbol or a list of up to ${MAX_SYMBOLS}, e.g. "AAPL" or ["AAPL", "MSFT"]. Pass several as a list.`);

// A calendar date or an ISO 8601 date-time. Yahoo reads a bare date as
// midnight UTC.
const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/, "Use YYYY-MM-DD or an ISO 8601 date-time.")
  .refine((s) => {
    // Date.parse rolls 2026-02-31 over to March, with or without a time, so
    // check that the calendar day survives on its own.
    const day = s.slice(0, 10);
    const t = Date.parse(`${day}T00:00:00Z`);
    return !Number.isNaN(t) && new Date(t).toISOString().startsWith(day) && !Number.isNaN(Date.parse(s));
  }, "Not a real date.");

const period1 = isoDate.describe("Start date, YYYY-MM-DD (inclusive).");
const chartRange = z.enum(RANGE_NAMES).default("6mo").describe("How far back to show. Default 6mo. 1d is the latest trading day.");
const period2 = isoDate
  .optional()
  .describe("End date, YYYY-MM-DD, exclusive: a bar on that date is not included, so use the day after the last one you want. Defaults to now.");

const lang = z.string().trim().min(2).max(10).optional().describe('Language, e.g. "en-US" or "ja-JP".');
const region = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2}$/, "Use a two-letter region code.")
  .transform((s) => s.toUpperCase())
  .optional()
  .describe('Two-letter region code, e.g. "US" or "JP".');

// Drop keys whose value is undefined so the library's own defaults apply.
function compact(object) {
  return Object.fromEntries(Object.entries(object).filter(([, v]) => v !== undefined));
}

// yahoo-finance2 rejects a whole quote call over one field name it does not
// know, without saying which. The names are checked here so the error can.
const QUOTE_FIELD_SET = new Set(QUOTE_FIELD_NAMES);

function unknownFieldsMessage(unknown) {
  const close = (name) => {
    const words = name.split(/(?=[A-Z])/).map((w) => w.toLowerCase()).filter((w) => w.length > 2);
    return QUOTE_FIELD_NAMES.filter((f) => words.some((w) => f.toLowerCase().includes(w))).slice(0, 6);
  };
  const parts = unknown.map((name) => {
    const near = close(name);
    return `"${name}"${near.length ? ` (close: ${near.join(", ")})` : ""}`;
  });
  return `Not quote fields: ${parts.join("; ")}. Ratios such as pegRatio, enterpriseToEbitda and priceToSalesTrailing12Months are in quoteSummary, modules defaultKeyStatistics and summaryDetail.`;
}

export const TOOLS = [
  {
    name: "quote",
    title: "Quote",
    description:
      "Latest price and market data for one or more symbols: price, change, volume, market cap, 52-week range and more. Always returns a list in the order asked, with an error row for each symbol that has no quote. Units: fields ending in Percent, and dividendYield, ytdReturn and netExpenseRatio, are percents (2.25 means 2.25%); trailingAnnualDividendYield is a fraction. ytdReturn is as of the last month end.",
    inputSchema: {
      symbols,
      fields: z
        .array(z.string().trim().min(1).max(64))
        .min(1)
        .max(100)
        .superRefine((fields, ctx) => {
          const unknown = fields.filter((f) => !QUOTE_FIELD_SET.has(f));
          if (unknown.length) ctx.addIssue({ code: "custom", message: unknownFieldsMessage(unknown) });
        })
        .optional()
        .describe(
          'Return these quote fields instead of the default set, e.g. ["epsTrailingTwelveMonths", "bookValue", "preMarketPrice", "earningsTimestampStart"]. The default is price, change, volume, market cap, 52-week range, P/E and dividend yield. An unknown name is an error that lists close matches.',
        ),
    },
    // The library checks every row against its own schema and rejects the
    // whole answer if one fails, which Yahoo's placeholder rows for symbols
    // like BRK.B always do. The check is skipped so the other rows survive;
    // shapeQuotes then tells real quotes from placeholders.
    call: async (client, { symbols, fields }) =>
      shapeQuotes(
        await client.quote(symbols, compact({ fields, return: "array" }), { validateResult: false }),
        fields,
        symbols,
      ),
  },
  {
    name: "search",
    title: "Search",
    description:
      "Find symbols by company name, ticker or keyword, with related news. Use this first when you are not sure of a symbol.",
    inputSchema: {
      query: z.string().trim().min(1).max(100).describe('Company name, ticker, ISIN or keyword in Latin script, e.g. "Toyota" or "AAPL". Yahoo rejects other scripts: use the English name.'),
      quotesCount: z.number().int().min(0).max(25).optional().describe("How many matching symbols to return. Default 6."),
      newsCount: z.number().int().min(0).max(25).optional().describe("How many news stories to return. Default 4."),
      lang,
      region,
    },
    call: async (client, { query, ...opts }) => shapeSearch(await client.search(query, compact(opts))),
  },
  {
    name: "quoteSummary",
    title: "Quote Summary",
    description:
      "Detailed data for one symbol, grouped into modules: company profile, key statistics, earnings, holders, analyst trends and more. For financial statements use fundamentalsTimeSeries: the statement history modules here are mostly empty. Units: yields, margins, returns and percent changes here are fractions (0.0225 means 2.25%), except fiveYearAvgDividendYield and debtToEquity, which are percents. Where to look: price targets in financialData; next earnings and estimates in calendarEvents and earningsTrend; fund expense ratio in fundProfile; fund holdings in topHoldings; insiders in insiderTransactions.",
    inputSchema: {
      symbol,
      modules: z
        .array(z.enum(QUOTE_SUMMARY_MODULES))
        .min(1)
        .max(QUOTE_SUMMARY_MODULES.length)
        .default(["price", "summaryDetail"])
        .describe(
          'Which modules to fetch. Default ["price", "summaryDetail"]. Ask only for what you need. The six statement history modules are mostly empty; use fundamentalsTimeSeries instead.',
        ),
      maxItems: z
        .number()
        .int()
        .min(1)
        .max(MAX_ITEMS_LIMIT)
        .default(20)
        .describe(
          "Most items to return from any one list, such as insider transactions or rating changes. Keeps the first items in Yahoo's order (for insider transactions, the newest). Default 20.",
        ),
    },
    // One field the library does not expect (a null legalType in a mutual
    // fund's fundProfile, for one) fails its check for every module asked
    // for. The check is skipped; the library still converts dates.
    call: async (client, { symbol, modules, maxItems }) =>
      shapeQuoteSummary(await client.quoteSummary(symbol, { modules: [...new Set(modules)] }, { validateResult: false }), {
        symbol,
        maxItems,
        modules,
      }),
  },
  {
    name: "chart",
    title: "Chart",
    description:
      "Price history for one symbol at a chosen interval (from 1 minute to 3 months), as a table of date, open, high, low, close, volume and adjusted close, with dividends and splits. Intraday intervals only reach back a few weeks.",
    inputSchema: {
      symbol,
      period1,
      period2,
      interval: z.enum(CHART_INTERVALS).default("1d").describe("Bar size. Default 1d."),
      includePrePost: z.boolean().optional().describe("Include pre-market and after-hours bars on intraday intervals. Default true."),
      events: z
        .array(z.enum(["div", "split"]))
        .optional()
        .describe('Corporate events to include, e.g. ["div"]. Default is both. Pass [] for none.'),
      maxRows,
    },
    call: async (client, { symbol, events, maxRows, ...opts }) =>
      shapeChart(
        await client.chart(
          symbol,
          compact({ ...opts, events: events ? events.join("|") : undefined, return: "array" }),
        ),
        maxRows,
        opts.interval,
      ),
  },
  {
    name: "showChart",
    title: "Show Chart",
    description:
      "Show the user an interactive price chart of one symbol, when they ask to see, plot or chart a price. Returns only a short summary (start, last, change, high, low): the chart itself goes to the user's screen in apps that can display it, where they can switch range and read off prices. Some apps cannot, so never tell the user the chart is shown. To get prices to reason about, without showing anything, use chart, historical or priceStats.",
    // A tool with `ui` has a widget. With `metaKey` its call returns
    // { value, meta }: value is the text for the assistant, and meta goes to
    // the widget only, under that key of the result's _meta.
    ui: { resourceUri: CHART_RESOURCE_URI, metaKey: CHART_META_KEY },
    inputSchema: {
      symbol,
      range: chartRange,
      interval: z
        .enum(SHOW_INTERVALS)
        .optional()
        .describe("Bar size. Leave out for the one that suits the range (5m for 1d, 1d for 6mo, 1wk for 5y)."),
    },
    call: async (client, input) => {
      const [shaped, facts] = await Promise.all([fetchShowChart(client, input), fetchFacts(client, input.symbol)]);
      withFacts(shaped.meta, facts);
      return shaped;
    },
  },
  {
    // What the chart widget itself calls, for another range. `visibility`
    // keeps it out of the assistant's tool list in hosts that show widgets.
    // A client that shows none lists it all the same, so it answers as
    // showChart does: a summary as text, the rows in _meta.
    name: "showChartData",
    title: "Show Chart Data",
    description: "Used by the showChart widget to load another range. Not for the assistant: use chart or historical for prices.",
    ui: { resourceUri: CHART_RESOURCE_URI, visibility: ["app"], metaKey: CHART_META_KEY },
    inputSchema: {
      symbol,
      range: chartRange,
      interval: z.enum(SHOW_INTERVALS).optional().describe("Bar size, when the assistant chose one."),
      facts: z.boolean().optional().describe("Also return today's figures. The widget asks when it has none for the symbol."),
    },
    call: async (client, { facts, ...input }) => {
      const [shaped, found] = await Promise.all([fetchShowChart(client, input), facts ? fetchFacts(client, input.symbol) : undefined]);
      withFacts(shaped.meta, found);
      return shaped;
    },
  },
  {
    name: "historical",
    title: "Historical",
    description:
      "Daily, weekly or monthly prices for one symbol as a table of date, open, high, low, close, volume and adjusted close, or its dividend or split records. A simpler view of chart. close is adjusted for splits only; adjclose also for dividends, so use it for returns.",
    inputSchema: {
      symbol,
      period1,
      period2,
      interval: z.enum(["1d", "1wk", "1mo"]).default("1d").describe("Row size. Default 1d."),
      events: z
        .enum(["history", "dividends", "split"])
        .default("history")
        .describe('"history" for prices, "dividends" or "split" for those records. Default history.'),
      maxRows,
    },
    // yahoo-finance2 4.0.6 rejects historical() calls without period2, so
    // fill in "now" ourselves.
    call: async (client, { symbol, period2, maxRows, ...opts }) =>
      shapeHistorical(
        await client.historical(symbol, compact({ ...opts, period2: period2 ?? new Date().toISOString() })),
        opts.events,
        maxRows,
        opts.interval,
      ),
  },
  {
    name: "options",
    title: "Options Chain",
    description:
      "Option chain for one symbol: calls and puts with strikes, prices and open interest, plus the list of expiry dates. A full chain is large, so narrow it with type, strikeWindowPct and fields when you can.",
    inputSchema: {
      symbol,
      date: isoDate
        .optional()
        .describe("Expiry date, YYYY-MM-DD. It must be one from the expirationDates list; any other date has no contracts. Leave out for the nearest expiry."),
      type: z.enum(["calls", "puts", "both"]).optional().describe('Which side to return. Default "both".'),
      strikeWindowPct: z
        .number()
        .positive()
        .max(100)
        .optional()
        .describe("Keep only strikes within this percent of the current price, e.g. 10 keeps 90% to 110%. Leave out for every strike."),
      fields: z
        .array(z.enum(CONTRACT_FIELDS))
        .min(1)
        .optional()
        .describe("Only return these contract columns. strike is always included. Leave out for every column."),
    },
    call: async (client, { symbol, date, type, strikeWindowPct, fields }) =>
      shapeOptions(await client.options(symbol, compact({ date })), { type, strikeWindowPct, fields, date }),
  },
  {
    name: "trendingSymbols",
    title: "Trending Symbols",
    description: "Symbols trending on Yahoo Finance in one region right now, each with its name, price and percent change.",
    inputSchema: {
      region: z
        .string()
        .trim()
        .regex(/^[A-Za-z]{2}$/, "Use a two-letter region code.")
        .transform((s) => s.toUpperCase())
        .default("US")
        .describe('Two-letter region code, e.g. "US", "GB" or "DE". Default US.'),
      count: z.number().int().min(1).max(50).optional().describe("How many symbols to return. Default 5."),
      lang,
    },
    // Yahoo returns bare symbols, so look up their names and prices here
    // rather than cost the agent a second call. The lookup skips the
    // library's result validation, which rejects the whole list when one row
    // is of a kind it doesn't know. If the lookup still fails, the symbols
    // alone are worth returning, with a note that says why.
    call: async (client, { region, ...opts }) => {
      const trending = await client.trendingSymbols(region, compact(opts));
      const symbols = (trending?.quotes ?? []).map((t) => t?.symbol).filter(Boolean);
      let quotes;
      let failed;
      if (symbols.length) {
        try {
          quotes = await client.quote(symbols, { return: "array" }, { validateResult: false });
        } catch (error) {
          failed = isRateLimit(error) ? "rate-limit" : "error";
        }
      }
      return shapeTrending(trending, quotes, failed);
    },
  },
  {
    name: "screener",
    title: "Screener",
    description: "Run one of Yahoo's ready-made screens, such as today's biggest gainers or most active stocks.",
    inputSchema: {
      screen: z.enum(SCREENERS).describe("Which screen to run."),
      count: z.number().int().min(1).max(100).optional().describe("How many results to return. Default 5."),
      lang,
      region,
    },
    call: async (client, { screen, ...opts }) => shapeScreener(await client.screener(compact({ ...opts, scrIds: screen }), undefined, { validateResult: false })),
  },
  {
    name: "recommendationsBySymbol",
    title: "Similar Symbols",
    description: "Symbols that Yahoo recommends as similar to the ones given.",
    inputSchema: { symbols },
    call: async (client, { symbols }) => shapeRecommendations(await client.recommendationsBySymbol(symbols), symbols),
  },
  {
    name: "insights",
    title: "Insights",
    description:
      "Analyst view of one symbol: valuation, research reports, significant developments and recent SEC filings, and a technical outlook when Yahoo has one.",
    inputSchema: {
      symbol,
      reportsCount: z.number().int().min(0).max(20).optional().describe("How many research reports to include. Default 2."),
    },
    // Skips the library's result validation, which rejects the whole answer
    // when Yahoo leaves out a section it used to send, as it has the
    // technical outlook.
    call: async (client, { symbol, ...opts }) => shapeInsights(await client.insights(symbol, compact(opts), { validateResult: false })),
  },
  {
    name: "fundamentalsTimeSeries",
    title: "Fundamentals Time Series",
    description:
      'Financial statements for one symbol over time: income statement ("financials"), balance sheet, cash flow, or all three; quarterly, annual or trailing twelve months. Use this, not quoteSummary, for statements. ' +
      "Returns periods (end dates, newest first) and lines, each a list of values in the same order as periods: null means Yahoo has no value for that period, 0 means Yahoo reported 0. " +
      "Amounts are in the stated currency, the company's reporting currency, which can differ from the trading currency in quote; units names the lines that are shares, per-share or fractions. " +
      "Key lines by default; noValues lists default lines Yahoo has nothing for, and otherFields the other lines it has, to ask for by name with fields.",
    inputSchema: {
      symbol,
      statement: z
        .enum(FUNDAMENTALS_MODULES)
        .optional()
        .describe(
          '"financials" (income statement), "balance-sheet", "cash-flow", or "all". Leave out to use the statement that holds every line in fields, or "all".',
        ),
      type: z
        .enum(FUNDAMENTALS_TYPES)
        .default("quarterly")
        .describe('Reporting period. Default quarterly. "trailing" is the trailing twelve months; there is no trailing balance sheet.'),
      // A comma-separated string is read as a list, as symbols are.
      fields: z
        .union([z.string().max(5000), z.array(z.string().max(100)).max(200)])
        .transform((value) => {
          if (typeof value === "string" && value.trim().toLowerCase() === "all") return "all";
          return [value].flat().flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean);
        })
        .refine((value) => value === "all" || value.length >= 1, 'Give at least one line name, or "all".')
        .optional()
        .describe(
          'Lines to return by name, e.g. ["operatingRevenue", "netIncome", "freeCashFlow"], or "all" for every line Yahoo has. Default: the key lines of the statement. Names are as in otherFields; case does not matter.',
        ),
      maxPeriods: z
        .number()
        .int()
        .min(1)
        .max(MAX_PERIODS)
        .default(DEFAULT_MAX_PERIODS)
        .describe(`Most periods to return, newest kept. Default ${DEFAULT_MAX_PERIODS}. Yahoo has about 4 or 5 years, 7 quarters and 2 trailing periods.`),
      period1: isoDate.optional().describe("Start date, YYYY-MM-DD (inclusive). Leave out for everything Yahoo has."),
      period2,
    },
    // Field names are checked before Yahoo is asked. Without period1, ask for
    // ten years: Yahoo keeps less than that, so nothing it has is left out.
    call: async (client, { symbol, statement, type, fields, maxPeriods, period1, period2 }) => {
      const request = resolveRequest({ statement, fields });
      const start = period1 ?? `${new Date().getUTCFullYear() - 10}-01-01`;
      const series = await fetchFundamentals(client, symbol, compact({ type, period1: start, period2, module: request.statement }));
      return shapeFundamentals(series, { symbol, ...request, type, maxPeriods, period1Given: period1 !== undefined });
    },
  },
  {
    name: "priceStats",
    title: "Price Statistics",
    description:
      "Return and risk figures computed from daily prices, for one or more symbols over the same period, so you don't have to do arithmetic on chart rows: total return (and annualised, for spans of a year or more), volatility, maximum drawdown with its dates, best and worst day, high and low, moving averages, and with a benchmark, beta and correlation. Several symbols come back as a table with a correlation matrix. Every figure ending in Pct is in percent (12.5 means 12.5%). Returns include dividends (Yahoo's adjusted closes) and are in each symbol's own currency. Dates are each exchange's trading dates; from is the last close before period1, which returns are measured from.",
    inputSchema: {
      symbols: symbols
        .refine((list) => list.length <= 10, "Give 1 to 10 symbols.")
        .describe('One symbol or a list of up to 10, e.g. "NVDA" or ["NVDA", "AMD"].'),
      benchmark: symbol
        .optional()
        .describe('Symbol to measure beta and correlation against, e.g. "^GSPC" (S&P 500) or "^N225". It also gets its own row.'),
      period1: isoDate
        .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.")
        .optional()
        .describe("Start date, YYYY-MM-DD. Defaults to one year before period2. For this year so far, pass 1 January."),
      period2: isoDate
        .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.")
        .optional()
        .describe("End date, YYYY-MM-DD, inclusive. Defaults to today."),
      sma: z
        .array(z.number().int().min(2).max(300))
        .max(4)
        .default([50, 200])
        .describe("Simple moving average lengths in trading days, compared with the last close. Default [50, 200]. Pass [] for none."),
    },
    // One chart() request per symbol; the library sends them one at a time.
    // A symbol whose request fails gets an error row and the rest still come
    // back. If Yahoo rate-limits every request, that is the tool's error.
    call: async (client, { symbols, benchmark, period1, period2, sma }) => {
      const windows = [...new Set(sma)].sort((a, b) => a - b);
      const period = resolvePeriod({ period1, period2, sma: windows }, new Date().toISOString().slice(0, 10));
      const asked = new Map();
      for (const s of [...symbols, ...(benchmark ? [benchmark] : [])]) if (!asked.has(s.toUpperCase())) asked.set(s.toUpperCase(), s);
      const list = [...asked.values()];
      const settled = await Promise.allSettled(
        list.map((s) =>
          client.chart(s, { period1: period.fetchFrom, period2: period.fetchTo, interval: "1d", events: "div|split", return: "array" }),
        ),
      );
      if (settled.every((r) => r.status === "rejected" && isRateLimit(r.reason))) throw settled[0].reason;
      const fetched = settled.map((r, i) =>
        r.status === "fulfilled"
          ? { symbol: list[i], result: r.value }
          : { symbol: list[i], error: errorText(r.reason, { hasSymbol: true, symbol: list[i] }) },
      );
      return shapePriceStats(fetched, { period1: period.period1, period2: period.period2, sma: windows, benchmark });
    },
  },
];

export function getToolNames() {
  return TOOLS.map((tool) => tool.name);
}
