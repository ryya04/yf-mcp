// showChart: the one tool with a widget. The assistant gets a short summary;
// the chart widget gets the price rows, which never enter the assistant's
// context.
import { createHash } from "node:crypto";
import { foldLatest, roundNumber } from "./lean.js";
import CHART_HTML from "./ui/chart-html.js";

// A host may keep a widget's page for as long as its address stays the same.
// So the address carries a digest of the page: a changed page is a new
// address, and no host pairs an old page with what a newer server sends.
const digest = createHash("sha256").update(CHART_HTML).digest("hex").slice(0, 10);
export const CHART_RESOURCE_URI = `ui://yf-mcp/chart-${digest}.html`;
// A host that still holds an older tool list asks for an older address. Any
// address under here gets the current page.
// Matches the chart page's earlier addresses, chart.html and chart-<digest>.html.
export const CHART_RESOURCE_PATTERN = "ui://yf-mcp/chart{version}";
export const CHART_META_KEY = "yf-mcp/chart";
// The shape of what the widget is sent. Raise it when a page built for the
// old shape could not draw the new one; that page then says it is out of date.
export const PAYLOAD_VERSION = 2;

const DAY = 86_400_000;

// Each range's bar size, and how far back to ask Yahoo. The two intraday
// ranges ask for more days than they show, so that a weekend or a holiday
// still leaves whole sessions to keep (see `sessions`).
export const RANGES = {
  "1d": { interval: "5m", back: 5 * DAY, sessions: 1 },
  "5d": { interval: "15m", back: 10 * DAY, sessions: 5 },
  "1mo": { interval: "1h", months: 1 },
  // By the hour, as one month is: by the day, three months are some sixty
  // points, half as many as any other range, and the line shows its corners.
  "3mo": { interval: "1h", months: 3 },
  "6mo": { interval: "1d", months: 6 },
  ytd: { interval: "1d", ytd: true },
  "1y": { interval: "1d", months: 12 },
  "5y": { interval: "1wk", months: 60 },
  // Yahoo's monthly bars start in 1985 whatever is asked for; its weekly bars
  // go back to the first trade. So the whole history is fetched by the week
  // and, when it is long, shown by the month.
  max: { interval: "1wk", resample: "1mo", max: true },
};
// A market can be shut for longer than `back` (a week of holidays). Then the
// intraday ranges are asked for again, this far back.
const LONG_BACK = 15 * DAY;
// Weekly bars are shown by the month once there are more than ten years of them.
const RESAMPLE_ABOVE = 520;
export const RANGE_NAMES = Object.keys(RANGES);
export const SHOW_INTERVALS = ["5m", "15m", "30m", "1h", "1d", "1wk", "1mo"];
export const MAX_BARS = 2000;
// More intraday bars than this, on a range of weeks or months, are joined:
// a line has no use for more points than the widest plot has pixels.
export const THIN_ABOVE = 500;

const INTRADAY = new Set(["5m", "15m", "30m", "1h"]);
// Markets with no daily close: a "day" is the last 24 hours.
const ROUND_THE_CLOCK = new Set(["CRYPTOCURRENCY", "CURRENCY", "FUTURE"]);
// Of those, the ones with no official close to measure a day from.
const NO_CLOSE = new Set(["CRYPTOCURRENCY", "CURRENCY"]);

// The same calendar day `months` earlier, or that month's last day when it
// has no such day (31 March back one month is the end of February).
function monthsBefore(now, months) {
  const d = new Date(now);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

// What to ask Yahoo for: { period1, interval, includePrePost }. `back`
// overrides how far back an intraday range reaches.
export function resolveRange(range, interval, now = new Date(), back) {
  const spec = RANGES[range];
  let period1;
  if (spec.max) period1 = new Date("1900-01-01T00:00:00Z");
  else if (spec.ytd) period1 = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  else if (spec.months) period1 = monthsBefore(now, spec.months);
  else period1 = new Date(now.getTime() - (back ?? spec.back));
  // One day is shown with its pre-market and after-hours trading.
  return { period1, interval: interval ?? spec.interval, includePrePost: spec.sessions === 1 };
}

// A range that starts on a calendar day is asked for from this much earlier,
// so that the bar before its first one is there to measure the change from.
// Yahoo's own chartPreviousClose will not do: it is the close of the day the
// request starts in, whose bars come back as well.
const LEAD = 10 * DAY;

// Fetches and shapes one chart: { value, meta } as shapeShowChart returns.
export async function fetchShowChart(client, { symbol, range, interval }, now = new Date()) {
  const spec = RANGES[range];
  const get = async (back) => {
    const request = resolveRange(range, interval, now, back);
    // The day the range starts on, for the ranges that start on one.
    const since = spec.months || spec.ytd ? isoDay(request.period1.getTime()) : undefined;
    if (since) request.period1 = new Date(request.period1.getTime() - LEAD);
    const result = await client.chart(symbol, { ...request, events: "div|split", return: "array" });
    // Only the range's own bar size is resampled, not one the caller chose.
    return shapeShowChart(result, { symbol, range, interval: request.interval, resample: interval ? undefined : spec.resample, since });
  };
  const shaped = await get();
  return spec.back && !shaped.value.bars ? get(LONG_BACK) : shaped;
}

// Today's figures and the year's range, for the chart's heading and the row
// under it: what the widget calls each, and Yahoo's name for it.
const FACT_FIELDS = {
  marketCap: "marketCap",
  open: "regularMarketOpen",
  high: "regularMarketDayHigh",
  low: "regularMarketDayLow",
  volume: "regularMarketVolume",
  high52: "fiftyTwoWeekHigh",
  low52: "fiftyTwoWeekLow",
  pe: "trailingPE",
};
// The dividend yield comes two ways. dividendYield is in percent.
// trailingAnnualDividendYield is a fraction, but for shares quoted in pence
// Yahoo divides pounds by pence and it is a hundred times too small.
const YIELD_FIELDS = ["dividendYield", "trailingAnnualDividendYield"];
const PENCE = new Set(["GBp", "GBX", "ZAc", "ILA"]);

// One quote request. The chart does not depend on it: a figure Yahoo does
// not have is left out, and a failed request gives no facts at all.
export async function fetchFacts(client, symbol) {
  try {
    const fields = [...Object.values(FACT_FIELDS), ...YIELD_FIELDS, "currency"];
    const [quote] = await client.quote([symbol], { fields, return: "array" }, { validateResult: false });
    const facts = {};
    for (const [key, field] of Object.entries(FACT_FIELDS)) {
      const value = quote?.[field];
      if (isNum(value) && value > 0) facts[key] = roundNumber(value);
    }
    const positive = (v) => isNum(v) && v > 0;
    if (positive(quote?.dividendYield)) facts.yield = roundNumber(quote.dividendYield / 100);
    else if (positive(quote?.trailingAnnualDividendYield) && !PENCE.has(quote?.currency)) facts.yield = roundNumber(quote.trailingAnnualDividendYield);
    return Object.keys(facts).length ? facts : undefined;
  } catch {
    return undefined;
  }
}

// Puts the facts on what the widget gets: the market value for the heading,
// the rest for the row under the chart.
export function withFacts(payload, facts) {
  if (!facts) return payload;
  const { marketCap, ...rest } = facts;
  if (marketCap !== undefined) payload.marketCap = marketCap;
  if (Object.keys(rest).length) payload.facts = rest;
  return payload;
}

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// The exchange's calendar day at a moment, as "2026-12-11". The time zone's
// rules give the offset that held then; Yahoo's gmtoffset is today's, an
// hour off for half the year's bars in a market that changes its clocks.
const dayFormats = new Map();
function localDayOf(meta) {
  const offset = (isNum(meta?.gmtoffset) ? meta.gmtoffset : 0) * 1000;
  const zone = meta?.exchangeTimezoneName;
  let format = dayFormats.get(zone);
  if (zone && format === undefined) {
    try {
      format = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
    } catch {
      format = null;
    }
    dayFormats.set(zone, format);
  }
  return format ? (ms) => format.format(ms) : (ms) => isoDay(ms + offset);
}

const highOf = (b) => (isNum(b.high) ? b.high : b.close);
const lowOf = (b) => (isNum(b.low) ? b.low : b.close);

// Weekly bars as monthly ones. A week belongs to the month it starts in, so
// a month's close can be a few days into the next month.
function byMonth(bars, localDay) {
  const months = [];
  let key;
  for (const b of bars) {
    const month = localDay(b.date.getTime()).slice(0, 7);
    if (month !== key) {
      key = month;
      months.push({ date: b.date, open: b.open, high: highOf(b), low: lowOf(b), close: b.close, volume: isNum(b.volume) ? b.volume : 0 });
    } else {
      const m = months.at(-1);
      m.high = Math.max(m.high, highOf(b));
      m.low = Math.min(m.low, lowOf(b));
      m.close = b.close;
      if (isNum(b.volume)) m.volume += b.volume;
    }
  }
  return months;
}

// Each day's regular trading hours, by the exchange's calendar day:
// { "2026-12-11": { start, end } } in milliseconds. Yahoo lists them only
// for a market with pre-market or after-hours trading.
function regularHours(meta, localDay) {
  const hours = {};
  const days = meta?.tradingPeriods?.regular;
  if (!Array.isArray(days)) return hours;
  for (const period of days.flat()) {
    if (!(period?.start instanceof Date) || !(period?.end instanceof Date)) continue;
    hours[localDay(period.start.getTime())] = { start: period.start.getTime(), end: period.end.getTime() };
  }
  return hours;
}

// Keeps the bars the range shows and finds the price the change is measured
// from. Returns { bars, baseline, interval, regular }: `regular` is the
// shown day's regular hours, when some of its bars fall outside them.
function selectBars(quotes, { range, interval, resample, meta, since }) {
  const localDay = localDayOf(meta);
  let bars = (Array.isArray(quotes) ? quotes : []).filter((q) => q?.date instanceof Date && isNum(q.close));
  // Yahoo's extra row for "now" becomes the close of the bar it is part of.
  bars = foldLatest(bars, interval);
  if (resample === "1mo" && interval === "1wk" && bars.length > RESAMPLE_ABOVE) {
    bars = byMonth(bars, localDay);
    interval = "1mo";
  }

  const spec = RANGES[range];
  const day = (b) => localDay(b.date.getTime());
  let cut = 0;
  let end = bars.length;
  let regular;
  if (spec.sessions && bars.length) {
    if (spec.sessions === 1 && ROUND_THE_CLOCK.has(meta?.instrumentType)) {
      const from = bars.at(-1).date.getTime() - DAY;
      cut = bars.findIndex((b) => b.date.getTime() > from);
    } else {
      // Sessions are told apart by the exchange's own calendar day.
      const days = [...new Set(bars.map(day))];
      let first = days[Math.max(0, days.length - spec.sessions)];
      if (spec.sessions === 1) {
        // The latest day with regular trading: a morning that has only had
        // pre-market trades so far is not yet a trading day to show.
        const hours = regularHours(meta, localDay);
        const inHours = (b) => hours[day(b)] && b.date >= hours[day(b)].start && b.date < hours[day(b)].end;
        const traded = days.filter((d) => bars.some((b) => day(b) === d && inHours(b)));
        if (traded.length) {
          first = traded.at(-1);
          regular = hours[first];
        }
        end = bars.findLastIndex((b) => day(b) === first) + 1;
        cut = bars.findIndex((b) => day(b) === first);
        // The close before it: the last regular trade of the day before.
        const before = bars.slice(0, cut).findLast((b) => !hours[day(b)] || inHours(b));
        if (before) bars[cut - 1] = before;
      } else {
        cut = bars.findIndex((b) => day(b) === first);
      }
    }
  }
  // A range that starts on a day starts at the first bar on or after it.
  // The bars before it were asked for only to measure from.
  if (since && bars.length) {
    const at = bars.findIndex((b) => day(b) >= since);
    cut = at < 0 ? bars.length : at;
  }
  // Intraday bars over weeks or months are joined further down instead.
  const thins = !spec.sessions && INTRADAY.has(interval);
  if (!thins && end - cut > MAX_BARS) cut = end - MAX_BARS;

  // The close just before the first bar shown: the last bar cut off, or the
  // one Yahoo names. For the whole history there is none, so the first bar.
  let baseline;
  if (cut > 0) baseline = bars[cut - 1].close;
  else if (!spec.max && isNum(meta?.chartPreviousClose)) baseline = meta.chartPreviousClose;
  bars = bars.slice(cut, end);
  // A day's change is measured from the official previous close. The last
  // five-minute bar of the day before is not it: a closing auction comes
  // later. Yahoo names the close before the latest session only.
  // A future has such a close too, its settlement, though it trades round
  // the clock.
  const latest = meta?.regularMarketTime;
  const onLastDay = latest instanceof Date && bars.length > 0 && localDay(latest.getTime()) === day(bars.at(-1));
  if (spec.sessions === 1 && !NO_CLOSE.has(meta?.instrumentType) && isNum(meta?.previousClose) && onLastDay) {
    baseline = meta.previousClose;
    // Likewise the day's last regular price is Yahoo's own, which includes
    // the closing auction; the last five-minute bar stops short of it.
    const at = regular ? bars.findLastIndex((b) => b.date >= regular.start && b.date < regular.end) : bars.length - 1;
    if (at >= 0 && isNum(meta.regularMarketPrice) && latest >= bars[at].date) bars[at] = { ...bars[at], close: meta.regularMarketPrice };
  } else if (!spec.sessions && (interval === "1d" || INTRADAY.has(interval)) && onLastDay && isNum(meta.regularMarketPrice) && latest >= bars.at(-1).date) {
    // On the longer ranges the last bar of a day still trading lags behind
    // (a currency's daily bar by hours): it closes at the latest price.
    bars[bars.length - 1] = { ...bars.at(-1), close: meta.regularMarketPrice };
  }
  if (!isNum(baseline)) baseline = bars[0]?.close;
  // A market that never shuts has three times the hours of one that does:
  // three months of it by the hour are over two thousand bars. Past
  // THIN_ABOVE, neighbouring bars are joined, counted from the latest so
  // that the last close stays the latest price.
  if (thins && bars.length > THIN_ABOVE) {
    const each = Math.ceil(bars.length / THIN_ABOVE);
    const joined = [];
    for (let to = bars.length; to > 0; to -= each) {
      const group = bars.slice(Math.max(0, to - each), to);
      joined.unshift({ ...group[0], close: group.at(-1).close, volume: group.reduce((sum, b) => sum + (isNum(b.volume) ? b.volume : 0), 0) });
    }
    bars = joined;
  }
  if (regular && !bars.some((b) => b.date < regular.start || b.date >= regular.end)) regular = undefined;
  return { bars, baseline, interval, regular };
}

const round = (v) => (isNum(v) ? roundNumber(v) : null);
const seconds = (date) => Math.round(date.getTime() / 1000);

// Turns yahoo-finance2's chart() result into { value, meta }: `value` is the
// summary the assistant reads, `meta` what the widget draws.
export function shapeShowChart(result, { symbol, range, interval: fetched, resample, since }) {
  const meta = result?.meta ?? {};
  const { bars: shown, baseline, interval, regular } = selectBars(result?.quotes, { range, interval: fetched, resample, meta, since });
  // The summary's numbers are the regular session's; trading outside it is
  // drawn apart and named apart.
  const bars = regular ? shown.filter((b) => b.date >= regular.start && b.date < regular.end) : shown;
  const after = regular && shown.at(-1).date >= regular.end ? shown.at(-1).close : undefined;
  const localDay = localDayOf(meta);
  const first = bars[0];
  const last = bars.at(-1);

  const summary = {
    symbol: meta.symbol ?? symbol,
    name: meta.longName ?? meta.shortName,
    currency: meta.currency,
    range,
    interval,
    bars: bars.length,
  };
  if (bars.length) {
    // The highest and lowest of the closes drawn. Yahoo's own highs and lows
    // carry bad ticks (a currency pair at 50037) and are not on the chart.
    const closes = bars.map((b) => b.close);
    const intraday = INTRADAY.has(interval);
    const stamp = (b) => (intraday ? b.date : localDay(b.date.getTime()));
    Object.assign(summary, {
      from: stamp(first),
      to: stamp(last),
      start: baseline,
      last: last.close,
      changePct: baseline ? Math.round(((last.close - baseline) / baseline) * 10000) / 100 : undefined,
      high: Math.max(...closes),
      low: Math.min(...closes),
    });
    if (isNum(after)) summary.afterHours = round(after);
  }
  summary.note = bars.length
    ? "Some apps cannot display this chart: never say it is shown. If the user cannot see it, say so and give these numbers. start is the close before the first bar; high and low are closes."
    : "Yahoo has no prices for this range. Try a longer range, or check the symbol with search.";

  const inRange = (e) => shown.length && e?.date instanceof Date && e.date >= shown[0].date;
  const payload = {
    v: PAYLOAD_VERSION,
    symbol: summary.symbol,
    name: summary.name,
    currency: meta.currency,
    exchange: meta.fullExchangeName ?? meta.exchangeName,
    instrumentType: meta.instrumentType,
    timezone: meta.exchangeTimezoneName,
    priceHint: meta.priceHint,
    range,
    interval,
    baseline: round(baseline),
    asOf: meta.regularMarketTime instanceof Date ? seconds(meta.regularMarketTime) : undefined,
    columns: ["t", "c", "v"],
    // The regular session's start and end, when the rows go beyond it.
    regular: regular ? [Math.round(regular.start / 1000), Math.round(regular.end / 1000)] : undefined,
    rows: shown.map((b) => [seconds(b.date), round(b.close), isNum(b.volume) ? b.volume : null]),
    dividends: (result?.events?.dividends ?? []).filter(inRange).map((d) => ({ t: seconds(d.date), amount: round(d.amount) })),
    splits: (result?.events?.splits ?? []).filter(inRange).map((s) => ({ t: seconds(s.date), ratio: s.splitRatio })),
    summary,
  };
  return { value: summary, meta: payload };
}
