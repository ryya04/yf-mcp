// Numbers, dates and words, in the reader's locale and the exchange's time
// zone. Pure functions.
import { isIntraday, safeTimeZone } from "./time.js";

const STRINGS = {
  en: {
    line: "Line",
    candles: "Candles",
    chartType: "Chart type",
    range: "Range",
    open: "Open",
    high: "High",
    low: "Low",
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
    asOf: "As of",
    source: "Yahoo Finance",
    delayed: "Prices may be delayed",
    expand: "Full screen",
    collapse: "Exit full screen",
    chartOf: "Price chart of",
    keys: "Use the left and right arrow keys to read prices.",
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
      max: "all time",
    },
  },
  ja: {
    line: "ライン",
    candles: "ローソク足",
    chartType: "チャートの種類",
    range: "期間",
    open: "始値",
    high: "高値",
    low: "安値",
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
    asOf: "更新",
    source: "Yahoo Finance",
    delayed: "価格は遅延している場合があります",
    expand: "全画面表示",
    collapse: "全画面表示を終了",
    chartOf: "価格チャート：",
    keys: "左右の矢印キーで価格を確認できます。",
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
      max: "全期間",
    },
  },
};

export function strings(locale) {
  return /^ja\b/i.test(String(locale ?? "")) ? STRINGS.ja : STRINGS.en;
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
  if (Number.isFinite(price) && price !== 0 && Math.abs(price) < 1) return Math.max(hint, 4);
  return hint;
}

export function makeFormat({ locale, timeZone, interval, priceHint }) {
  const loc = safeLocale(locale);
  const tz = safeTimeZone(timeZone);
  const cache = new Map();
  const number = (options) => {
    const key = JSON.stringify(options);
    if (!cache.has(key)) cache.set(key, new Intl.NumberFormat(loc, options));
    return cache.get(key);
  };
  const date = (options) => {
    const key = `d${JSON.stringify(options)}`;
    if (!cache.has(key)) cache.set(key, new Intl.DateTimeFormat(loc, { timeZone: tz, ...options }));
    return cache.get(key);
  };
  const fixed = (v, d, sign) =>
    number({ minimumFractionDigits: d, maximumFractionDigits: d, ...(sign && { signDisplay: "exceptZero" }) }).format(v);
  const intraday = isIntraday(interval);

  return {
    price: (v) => (Number.isFinite(v) ? fixed(v, priceDecimals(priceHint, v)) : "–"),
    axisPrice: (v, decimals) => fixed(v, decimals),
    change: (v, ref) => (Number.isFinite(v) ? fixed(v, priceDecimals(priceHint, ref), true) : ""),
    percent: (v) =>
      Number.isFinite(v)
        ? number({ style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" }).format(v)
        : "",
    volume: (v) => number({ notation: "compact", maximumFractionDigits: 2 }).format(v),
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
    asOf: (seconds) =>
      date({ month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(seconds * 1000),
  };
}
