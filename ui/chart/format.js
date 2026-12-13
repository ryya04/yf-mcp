// Numbers, dates and words, in the reader's locale and the exchange's time
// zone. Pure functions.
import { isIntraday, safeTimeZone } from "./time.js";

// The row under the chart, in reading order.
export const STAT_KEYS = ["open", "high", "low", "volume", "high52", "low52", "pe", "yield"];

const STRINGS = {
  en: {
    range: "Range",
    close: "Close",
    volume: "Volume",
    prevClose: "Prev close",
    dividend: "Dividend",
    split: "Split",
    loading: "Loading…",
    retry: "Retry",
    noData: "Yahoo has no prices for this range.",
    failed: "Couldn't load this range.",
    cancelled: "The request was cancelled.",
    onePrice: "Yahoo has only one price for this range.",
    stale: "This chart is out of date. Reconnect the connector to update it.",
    asOf: (when) => `As of ${when}`,
    source: "Yahoo Finance",
    delayed: "Prices may be delayed",
    expand: "Full screen",
    collapse: "Exit full screen",
    chart: "chart",
    chartOf: (name) => `Price chart of ${name}.`,
    keys: "Use the left and right arrow keys to read prices. Press Space to measure the change from a point.",
    measureFrom: (when) => `Measuring from ${when}. Move with the arrow keys.`,
    since: (when) => `since ${when}`,
    day24: "past 24 hours",
    afterHours: "After hours",
    preMarket: "Pre-market",
    marketCap: (value) => `${value} MC`,
    stats: { open: "Open", high: "High", low: "Low", volume: "Volume", high52: "52-wk high", low52: "52-wk low", pe: "P/E ratio", yield: "Div yield" },
    ranges: { "1d": "1D", "5d": "5D", "1mo": "1M", "3mo": "3M", "6mo": "6M", ytd: "YTD", "1y": "1Y", "5y": "5Y", max: "Max" },
    spans: {
      "1d": "today",
      "5d": "past 5 days",
      "1mo": "past month",
      "3mo": "past 3 months",
      "6mo": "past 6 months",
      ytd: "year to date",
      "1y": "past year",
      "5y": "past 5 years",
    },
  },
  ja: {
    range: "期間",
    close: "終値",
    volume: "出来高",
    prevClose: "前日終値",
    dividend: "配当",
    split: "株式分割",
    loading: "読み込み中…",
    retry: "再試行",
    noData: "この期間の価格データはありません。",
    failed: "この期間を読み込めませんでした。",
    cancelled: "リクエストはキャンセルされました。",
    onePrice: "この期間の価格は1件のみです。",
    stale: "このチャートは古いバージョンです。コネクタを再接続すると更新されます。",
    asOf: (when) => `${when}時点`,
    source: "Yahoo Finance",
    delayed: "価格は遅延している場合があります",
    expand: "全画面表示",
    collapse: "全画面表示を終了",
    chart: "チャート",
    chartOf: (name) => `${name}の価格チャート。`,
    keys: "左右の矢印キーで価格を確認できます。スペースキーで、その点からの変化を測れます。",
    measureFrom: (when) => `${when}から計測中。矢印キーで移動します。`,
    since: (when) => `${when}以降`,
    day24: "過去24時間",
    afterHours: "時間外",
    preMarket: "プレマーケット",
    marketCap: (value) => `時価総額 ${value}`,
    stats: { open: "始値", high: "高値", low: "安値", volume: "出来高", high52: "52週高値", low52: "52週安値", pe: "PER", yield: "配当利回り" },
    ranges: { "1d": "1日", "5d": "5日", "1mo": "1か月", "3mo": "3か月", "6mo": "6か月", ytd: "年初来", "1y": "1年", "5y": "5年", max: "最大" },
    spans: {
      "1d": "当日",
      "5d": "過去5日間",
      "1mo": "過去1か月",
      "3mo": "過去3か月",
      "6mo": "過去6か月",
      ytd: "年初来",
      "1y": "過去1年",
      "5y": "過去5年",
    },
  },
};

// The language the words are in: the reader's if there is a translation,
// else English. Numbers and dates follow the locale either way.
export function language(locale) {
  return /^ja\b/i.test(String(locale ?? "")) ? "ja" : "en";
}

export function strings(locale) {
  return STRINGS[language(locale)];
}

// East Asian markets show a rise in red and a fall in green.
export function redMeansUp(locale) {
  return /^(ja|zh|ko)\b/i.test(String(locale ?? ""));
}

export function safeLocale(locale) {
  try {
    return Intl.NumberFormat.supportedLocalesOf([locale]).length ? locale : "en-US";
  } catch {
    return "en-US";
  }
}

// Decimals for a price: Yahoo's hint, and more for prices under 1 so that a
// small price is not shown as 0.00.
export function priceDecimals(priceHint, price) {
  const hint = Number.isInteger(priceHint) && priceHint >= 0 && priceHint <= 8 ? priceHint : 2;
  if (!Number.isFinite(price) || price === 0 || Math.abs(price) >= 1) return hint;
  // Four significant digits: 0.000008123 needs nine decimals, not four.
  return Math.min(12, Math.max(hint, 4, 3 - Math.floor(Math.log10(Math.abs(price)))));
}

// Currencies whose prices are whole numbers more often than not: a share at
// 3,365 yen is not written 3,365.00.
const WHOLE = new Set(["JPY", "KRW"]);

export function makeFormat({ locale, timeZone, interval, priceHint, currency }) {
  const loc = safeLocale(locale);
  const tz = safeTimeZone(timeZone);
  const cache = new Map();
  const number = (options) => {
    const key = JSON.stringify(options);
    if (!cache.has(key)) cache.set(key, new Intl.NumberFormat(loc, { numberingSystem: "latn", ...options }));
    return cache.get(key);
  };
  const date = (options) => {
    const key = `d${JSON.stringify(options)}`;
    if (!cache.has(key)) cache.set(key, new Intl.DateTimeFormat(loc, { timeZone: tz, numberingSystem: "latn", ...options }));
    return cache.get(key);
  };
  const fixed = (v, d, sign) =>
    number({ minimumFractionDigits: d, maximumFractionDigits: d, ...(sign && { signDisplay: "exceptZero" }) }).format(v);
  // A price: Yahoo's decimals, without trailing zeros in a whole-number currency.
  const trim = WHOLE.has(currency) && (priceHint ?? 2) <= 2;
  const money = (v, ref, sign) => {
    const d = priceDecimals(priceHint, ref);
    if (!trim) return fixed(v, d, sign);
    return number({ minimumFractionDigits: 0, maximumFractionDigits: d, ...(sign && { signDisplay: "exceptZero" }) }).format(v);
  };
  const intraday = isIntraday(interval);

  return {
    price: (v) => (Number.isFinite(v) ? money(v, v) : "–"),
    axisPrice: (v, decimals) => fixed(v, decimals),
    change: (v, ref) => (Number.isFinite(v) ? money(v, ref, true) : ""),
    percent: (v) =>
      Number.isFinite(v)
        ? number({ style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" }).format(v)
        : "",
    volume: (v) => number({ notation: "compact", maximumSignificantDigits: 3 }).format(v),
    // One figure of the row under the chart; a dash for one Yahoo lacks.
    stat: (key, v) => {
      if (!Number.isFinite(v)) return "–";
      if (key === "volume") return number({ notation: "compact", maximumSignificantDigits: 3 }).format(v);
      if (key === "pe") return fixed(v, 2);
      if (key === "yield") return number({ style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
      return money(v, v);
    },
    // A market value, short: "$3.1T".
    cap: (v, currency) => {
      try {
        return number({ style: "currency", currency, notation: "compact", maximumSignificantDigits: 3 }).format(v);
      } catch {
        return number({ notation: "compact", maximumSignificantDigits: 3 }).format(v);
      }
    },
    amount: (v) => number({ maximumFractionDigits: 4 }).format(v),
    // The moment or day a bar stands for, in the tooltip.
    bar: (seconds) => {
      const ms = seconds * 1000;
      if (intraday) return date({ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(ms);
      if (interval === "1mo" || interval === "3mo") return date({ year: "numeric", month: "long" }).format(ms);
      return date({ weekday: "short", year: "numeric", month: "short", day: "numeric" }).format(ms);
    },
    // A time axis label, named by what turns over at that bar.
    tick: (seconds, level) => {
      const ms = seconds * 1000;
      if (level === "hour") return date({ hour: "numeric", minute: "2-digit" }).format(ms);
      if (level === "day") return date({ month: "short", day: "numeric" }).format(ms);
      if (level === "month") return date({ month: "short" }).format(ms);
      return date({ year: "numeric" }).format(ms);
    },
    // From one bar to another, for a measured stretch: "Dec 11, 11:50 – 13:50".
    between: (from, to) => {
      const options = intraday
        ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }
        : interval === "1mo" || interval === "3mo"
          ? { year: "numeric", month: "short" }
          : { year: "numeric", month: "short", day: "numeric" };
      return date(options).formatRange(from * 1000, to * 1000);
    },
    day: (seconds) => date({ weekday: "short", month: "short", day: "numeric" }).format(seconds * 1000),
    month: (seconds) => date({ year: "numeric", month: "short" }).format(seconds * 1000),
    // Whether two moments fall on the same day at the exchange.
    sameDay: (a, b) => {
      const key = date({ year: "numeric", month: "numeric", day: "numeric" });
      return key.format(a * 1000) === key.format(b * 1000);
    },
    asOf: (seconds) =>
      date({ month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(seconds * 1000),
  };
}
