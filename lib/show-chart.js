// showChart: the one tool with a widget. The assistant gets a short summary;
// the chart widget gets the price rows, which never enter the assistant's
// context.
import { roundNumber } from "./lean.js";

export const CHART_RESOURCE_URI = "ui://yf-mcp/chart.html";
export const CHART_META_KEY = "yf-mcp/chart";

const DAY = 86_400_000;

// Each range's bar size, and how far back to ask Yahoo. The two intraday
// ranges ask for more days than they show, so that a weekend or a holiday
// still leaves whole sessions to keep (see `sessions`).
export const RANGES = {
  "1d": { interval: "5m", back: 5 * DAY, sessions: 1 },
  "5d": { interval: "15m", back: 10 * DAY, sessions: 5 },
  "1mo": { interval: "1h", months: 1 },
  "3mo": { interval: "1d", months: 3 },
  "6mo": { interval: "1d", months: 6 },
  ytd: { interval: "1d", ytd: true },
  "1y": { interval: "1d", months: 12 },
  "5y": { interval: "1wk", months: 60 },
  max: { interval: "1mo", max: true },
};
export const RANGE_NAMES = Object.keys(RANGES);
export const SHOW_INTERVALS = ["5m", "15m", "30m", "1h", "1d", "1wk", "1mo"];
export const MAX_BARS = 2000;

const INTRADAY = new Set(["5m", "15m", "30m", "1h"]);
// Markets with no daily close: a "day" is the last 24 hours.
const ROUND_THE_CLOCK = new Set(["CRYPTOCURRENCY", "CURRENCY", "FUTURE"]);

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

// What to ask Yahoo for: { period1, interval, includePrePost }.
export function resolveRange(range, interval, now = new Date()) {
  const spec = RANGES[range];
  let period1;
  if (spec.max) period1 = new Date("1900-01-01T00:00:00Z");
  else if (spec.ytd) period1 = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  else if (spec.months) period1 = monthsBefore(now, spec.months);
  else period1 = new Date(now.getTime() - spec.back);
  return { period1, interval: interval ?? spec.interval, includePrePost: false };
}

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// Yahoo ends weekly and monthly bars with one more bar for "now", inside the
// period of the bar before it. Same rule as priceTable in lean.js.
const MIN_GAP = { "1wk": 7 * DAY, "1mo": 28 * DAY };

// Keeps the bars the range shows and finds the price the change is measured
// from. Returns { bars, baseline }.
function selectBars(quotes, { range, interval, meta }) {
  let bars = (Array.isArray(quotes) ? quotes : []).filter((q) => q?.date instanceof Date && isNum(q.close));
  const gap = MIN_GAP[interval];
  if (gap && bars.length >= 2 && bars.at(-1).date - bars.at(-2).date < gap) bars = bars.slice(0, -1);

  const spec = RANGES[range];
  let cut = 0;
  if (spec.sessions && bars.length) {
    if (spec.sessions === 1 && ROUND_THE_CLOCK.has(meta?.instrumentType)) {
      const from = bars.at(-1).date.getTime() - DAY;
      cut = bars.findIndex((b) => b.date.getTime() > from);
    } else {
      // Sessions are told apart by the exchange's own calendar day.
      const offset = (isNum(meta?.gmtoffset) ? meta.gmtoffset : 0) * 1000;
      const day = (b) => isoDay(b.date.getTime() + offset);
      const days = [...new Set(bars.map(day))];
      const first = days[Math.max(0, days.length - spec.sessions)];
      cut = bars.findIndex((b) => day(b) === first);
    }
  }
  if (bars.length - cut > MAX_BARS) cut = bars.length - MAX_BARS;

  // The close just before the first bar shown: the last bar cut off, or the
  // one Yahoo names. For the whole history there is none, so the first bar.
  let baseline;
  if (cut > 0) baseline = bars[cut - 1].close;
  else if (!spec.max && isNum(meta?.chartPreviousClose)) baseline = meta.chartPreviousClose;
  bars = bars.slice(cut);
  if (!isNum(baseline)) baseline = bars[0]?.close;
  return { bars, baseline };
}

const round = (v) => (isNum(v) ? roundNumber(v) : null);
const seconds = (date) => Math.round(date.getTime() / 1000);

// Turns yahoo-finance2's chart() result into { value, meta }: `value` is the
// summary the assistant reads, `meta` what the widget draws.
export function shapeShowChart(result, { symbol, range, interval }) {
  const meta = result?.meta ?? {};
  const { bars, baseline } = selectBars(result?.quotes, { range, interval, meta });
  const offset = (isNum(meta.gmtoffset) ? meta.gmtoffset : 0) * 1000;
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
    const highs = bars.map((b) => (isNum(b.high) ? b.high : b.close));
    const lows = bars.map((b) => (isNum(b.low) ? b.low : b.close));
    const intraday = INTRADAY.has(interval);
    const stamp = (b) => (intraday ? b.date : isoDay(b.date.getTime() + offset));
    Object.assign(summary, {
      from: stamp(first),
      to: stamp(last),
      start: baseline,
      last: last.close,
      changePct: baseline ? Math.round(((last.close - baseline) / baseline) * 10000) / 100 : undefined,
      high: Math.max(...highs),
      low: Math.min(...lows),
    });
  }
  summary.note = bars.length
    ? "Shown to the user as an interactive chart (in clients that display MCP Apps); they can switch range there. start is the close before the first bar. For more numbers use chart or priceStats."
    : "Yahoo has no prices for this range. Try a longer range, or check the symbol with search.";

  const inRange = (e) => first && e?.date instanceof Date && e.date >= first.date;
  const payload = {
    v: 1,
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
    columns: ["t", "o", "h", "l", "c", "v"],
    rows: bars.map((b) => [seconds(b.date), round(b.open), round(b.high), round(b.low), round(b.close), isNum(b.volume) ? b.volume : null]),
    dividends: (result?.events?.dividends ?? []).filter(inRange).map((d) => ({ t: seconds(d.date), amount: round(d.amount) })),
    splits: (result?.events?.splits ?? []).filter(inRange).map((s) => ({ t: seconds(s.date), ratio: s.splitRatio })),
    summary,
  };
  return { value: summary, meta: payload };
}
