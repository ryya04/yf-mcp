import * as z from "zod";
import { isRateLimit } from "./errors.js";
import { QUOTE_FIELD_NAMES } from "./quote-fields.js";
import {
  CONTRACT_FIELDS,
  MAX_ITEMS_LIMIT,
  shapeChart,
  shapeFundamentals,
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
      "Analyst view of one symbol: technical outlook, valuation, research reports, significant developments and recent SEC filings.",
    inputSchema: {
      symbol,
      reportsCount: z.number().int().min(0).max(20).optional().describe("How many research reports to include. Default 2."),
    },
    call: async (client, { symbol, ...opts }) => shapeInsights(await client.insights(symbol, compact(opts))),
  },
  {
    name: "fundamentalsTimeSeries",
    title: "Fundamentals Time Series",
    description:
      "Financial statement figures over time for one symbol: income statement, balance sheet or cash flow, quarterly, annual or trailing twelve months. Use this, not quoteSummary, for statements.",
    inputSchema: {
      symbol,
      statement: z
        .enum(FUNDAMENTALS_MODULES)
        .describe('"financials" (income statement), "balance-sheet", "cash-flow", or "all".'),
      type: z.enum(FUNDAMENTALS_TYPES).default("quarterly").describe("Reporting period. Default quarterly."),
      period1,
      period2,
    },
    call: async (client, { symbol, statement, ...opts }) =>
      shapeFundamentals(await client.fundamentalsTimeSeries(symbol, compact({ ...opts, module: statement })), symbol),
  },
];

export function getToolNames() {
  return TOOLS.map((tool) => tool.name);
}
