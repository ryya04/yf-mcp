import { test } from "node:test";
import assert from "node:assert/strict";
import YahooFinance from "yahoo-finance2";
import { ExtendedCookieJar } from "yahoo-finance2/lib/cookieJar";
import {
  addDays,
  alignedLogReturns,
  annualisedReturn,
  annualisedVolatility,
  beta,
  unadjustedJump,
  correlation,
  daysBetween,
  extremes,
  localDate,
  logReturns,
  lookbackDays,
  maxDrawdown,
  mean,
  oneYearBefore,
  resolvePeriod,
  round,
  sampleStdDev,
  shapePriceStats,
  simpleReturns,
  sma,
  summarize,
  toSeries,
  totalReturn,
} from "../lib/analytics.js";
import { createMcpHandler } from "../lib/server.js";

const close = (actual, expected, eps = 1e-12) =>
  assert.ok(Math.abs(actual - expected) <= eps * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);

// --- independent reference implementations ---------------------------------
// Written differently from lib/analytics.js on purpose (one-pass sums of
// squares rather than two-pass deviations), so a shared mistake is unlikely.

function refStd(xs) {
  const n = xs.length;
  let s = 0;
  let s2 = 0;
  for (const x of xs) {
    s += x;
    s2 += x * x;
  }
  return Math.sqrt((s2 - (s * s) / n) / (n - 1));
}

function refCov(xs, ys) {
  const n = xs.length;
  let sx = 0;
  let sy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i];
    sy += ys[i];
    sxy += xs[i] * ys[i];
  }
  return (sxy - (sx * sy) / n) / (n - 1);
}

function refDrawdown(ps) {
  let worst = 0;
  for (let j = 0; j < ps.length; j++) for (let i = 0; i <= j; i++) worst = Math.min(worst, ps[j] / ps[i] - 1);
  return worst;
}

// A deterministic pseudo-random walk, so the tests never change.
function walk(n, seed, start = 100) {
  let x = seed;
  const out = [start];
  for (let i = 1; i < n; i++) {
    x = (x * 1103515245 + 12345) % 2147483648;
    out.push(out[i - 1] * (1 + ((x / 2147483648) - 0.5) * 0.06));
  }
  return out;
}

// --- fixtures ----------------------------------------------------------------

// Weekdays from `start` (YYYY-MM-DD), `n` of them, skipping any in `skip`.
function weekdays(start, n, skip = []) {
  const out = [];
  for (let d = start; out.length < n; d = addDays(d, 1)) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6 && !skip.includes(d)) out.push(d);
  }
  return out;
}
const everyDay = (start, n) => Array.from({ length: n }, (_, i) => addDays(start, i));

// What yahoo-finance2's chart() returns with return: "array". `rows` are
// [date, close, adjclose?, high?, low?]; adjclose defaults to close, and
// `noAdj` leaves adjclose out as Yahoo does for some symbols. Bars are
// stamped at `time` UTC, as Yahoo stamps them with the session's opening.
function chart({
  symbol = "AAA",
  currency = "USD",
  tz = "America/New_York",
  type = "EQUITY",
  time = "14:30:00",
  priceHint = 2,
  rows,
  dividends = [],
  splits = [],
  noAdj = false,
  meta = {},
}) {
  const at = (d) => new Date(`${d}T${time}Z`);
  return {
    meta: { symbol, currency, exchangeTimezoneName: tz, instrumentType: type, priceHint, gmtoffset: 0, ...meta },
    quotes: rows.map(([d, c, a, h, l]) => ({
      date: at(d),
      open: c,
      high: h ?? c,
      low: l ?? c,
      close: c,
      volume: 1000,
      ...(!noAdj && { adjclose: a === undefined ? c : a }),
    })),
    events: {
      dividends: dividends.map((d) => ({ date: at(d), amount: 0.1 })),
      splits: splits.map(([d, ratio]) => ({ date: at(d), splitRatio: ratio })),
    },
  };
}
const rowsOf = (dates, prices) => dates.map((d, i) => [d, prices[i]]);
const stats = (result, period, sma = []) => summarize(toSeries(result), { ...period, sma });

// --- basic statistics --------------------------------------------------------

test("mean and sample standard deviation match hand values", () => {
  assert.equal(mean([]), undefined);
  assert.equal(mean([2, 4, 4, 4, 5, 5, 7, 9]), 5);
  // Squared deviations sum to 32; sample variance 32 / 7.
  close(sampleStdDev([2, 4, 4, 4, 5, 5, 7, 9]), Math.sqrt(32 / 7));
  assert.equal(sampleStdDev([5]), undefined);
  assert.equal(sampleStdDev([3, 3, 3]), 0);
});

test("returns: simple, log, total and annualised", () => {
  assert.deepEqual(simpleReturns([100, 110, 99]).map((r) => round(r, 10)), [0.1, -0.1]);
  close(logReturns([100, 110])[0], Math.log(1.1));
  close(totalReturn([100, 110, 99, 121]), 0.21);
  assert.equal(totalReturn([100]), undefined);
  // Doubling in exactly two years of 365.25 days is sqrt(2) - 1 a year.
  close(annualisedReturn(100, 200, 730.5), Math.SQRT2 - 1);
  close(annualisedReturn(100, 150, 365.25), 0.5);
  assert.equal(annualisedReturn(100, 150, 0), undefined);
});

test("annualised volatility is the sample deviation of log returns times sqrt(N)", () => {
  // Log returns ln 1.1, ln 0.9, ln 1.1: worked out by hand here.
  const l = [Math.log(1.1), Math.log(0.9), Math.log(1.1)];
  const m = (l[0] + l[1] + l[2]) / 3;
  const sd = Math.sqrt(((l[0] - m) ** 2 + (l[1] - m) ** 2 + (l[2] - m) ** 2) / 2);
  close(annualisedVolatility([100, 110, 99, 108.9], 252), sd * Math.sqrt(252));
  close(annualisedVolatility([100, 110, 99, 108.9], 365), sd * Math.sqrt(365));
  assert.equal(annualisedVolatility([100, 110], 252), undefined);
  assert.equal(annualisedVolatility([5, 5, 5, 5], 252), 0);
  // Against the reference on a longer series.
  const ps = walk(300, 7);
  close(annualisedVolatility(ps, 252), refStd(logReturns(ps)) * Math.sqrt(252), 1e-9);
});

test("maximum drawdown finds the deepest fall from a running peak", () => {
  // Peak 130 at index 3, trough 65 at index 4: -50%. The earlier 120 -> 90 is -25%.
  assert.deepEqual(maxDrawdown([100, 120, 90, 130, 65, 140]), { drawdown: -0.5, peak: 3, trough: 4 });
  assert.deepEqual(maxDrawdown([1, 2, 3]), { drawdown: 0 });
  assert.deepEqual(maxDrawdown([5, 5, 5]), { drawdown: 0 });
  assert.deepEqual(maxDrawdown([7]), { drawdown: 0 });
  // A fall from the very first price.
  const early = maxDrawdown([100, 80, 90]);
  close(early.drawdown, -0.2);
  assert.deepEqual([early.peak, early.trough], [0, 1]);
  for (const seed of [1, 2, 3, 4]) {
    const ps = walk(120, seed);
    close(maxDrawdown(ps).drawdown, refDrawdown(ps));
  }
});

test("extremes and moving averages", () => {
  assert.deepEqual(extremes([0.1, -0.2, 0.3, -0.2, 0.3]), { max: 2, min: 1 });
  assert.equal(extremes([]), undefined);
  assert.equal(sma([1, 2, 3, 4], 2), 3.5);
  assert.equal(sma([1, 2, 3, 4], 4), 2.5);
  assert.equal(sma([1, 2, 3], 4), undefined);
});

test("correlation and beta match hand values and the reference", () => {
  // x = [1, 2, 3], y = [1, 3, 2]: cov 0.5, both variances 1.
  close(correlation([1, 2, 3], [1, 3, 2]), 0.5);
  close(beta([1, 3, 2], [1, 2, 3]), 0.5);
  close(correlation([1, 2, 3, 4], [2, 4, 6, 8]), 1);
  close(correlation([1, 2, 3, 4], [4, 3, 2, 1]), -1);
  close(beta([2, 4, 6, 8], [1, 2, 3, 4]), 2);
  assert.equal(correlation([1, 1, 1], [1, 2, 3]), undefined);
  assert.equal(beta([1, 2, 3], [4, 4, 4]), undefined);
  const a = logReturns(walk(200, 11));
  const b = logReturns(walk(200, 12));
  close(correlation(a, b), refCov(a, b) / (refStd(a) * refStd(b)), 1e-9);
  close(beta(a, b), refCov(a, b) / refStd(b) ** 2, 1e-9);
});

test("aligned returns use only the dates both series have", () => {
  const a = [
    { date: "2026-01-02", value: 100 },
    { date: "2026-01-05", value: 110 },
    { date: "2026-01-06", value: 121 },
    { date: "2026-01-07", value: 133.1 },
  ];
  // b is missing 2026-01-05 and has a date a lacks.
  const b = [
    { date: "2026-01-02", value: 50 },
    { date: "2026-01-04", value: 70 },
    { date: "2026-01-06", value: 60 },
    { date: "2026-01-07", value: 66 },
  ];
  const r = alignedLogReturns(a, b);
  close(r.a[0], Math.log(1.21));
  close(r.a[1], Math.log(1.1));
  close(r.b[0], Math.log(1.2));
  close(r.b[1], Math.log(1.1));
  assert.equal(r.a.length, 2);
});

test("round is exact at the half and never gives -0", () => {
  assert.equal(round(1.005, 2), 1.01);
  assert.equal(round(2.675, 2), 2.68);
  assert.equal(round(-1.005, 2), -1.01);
  assert.ok(Object.is(round(-0.004, 2), 0));
  assert.equal(round(1e-7, 2), 0);
  assert.equal(round(0.000012345, 8), 0.00001235);
  assert.equal(round(NaN), undefined);
  assert.equal(round(12345678.125, 2), 12345678.13);
});

// --- dates -------------------------------------------------------------------

test("bars are dated in the exchange's own time zone", () => {
  // Yahoo stamps a Sydney session at 23:00 UTC the day before.
  assert.equal(localDate(new Date("2026-11-24T23:00:00Z"), "Australia/Sydney"), "2026-11-25");
  assert.equal(localDate(new Date("2026-12-11T21:00:01Z"), "America/New_York"), "2026-12-11");
  assert.equal(localDate(new Date("2026-12-11T00:00:00Z"), "Asia/Tokyo"), "2026-12-11");
  // No zone or an unknown one: Yahoo's fixed offset, then UTC.
  assert.equal(localDate(new Date("2026-11-24T23:00:00Z"), undefined, 39600), "2026-11-25");
  assert.equal(localDate(new Date("2026-11-24T23:00:00Z"), "Not/AZone", 39600), "2026-11-25");
  assert.equal(localDate(new Date("2026-11-24T23:00:00Z")), "2026-11-24");
});

test("date helpers and the period to fetch", () => {
  assert.equal(daysBetween("2025-12-31", "2026-12-31"), 365);
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(oneYearBefore("2026-12-13"), "2025-12-13");
  assert.equal(oneYearBefore("2024-02-29"), "2023-02-28");
  assert.equal(lookbackDays([]), 21);
  assert.equal(lookbackDays([50, 200]), 300);
  assert.deepEqual(resolvePeriod({ period1: "2026-01-01", period2: "2026-06-30", sma: [] }, "2026-12-13"), {
    period1: "2026-01-01",
    period2: "2026-06-30",
    fetchFrom: "2025-12-11",
    fetchTo: "2026-07-02",
  });
  // Defaults: a year back from today, and up to tomorrow so a market ahead of UTC keeps today's bar.
  const p = resolvePeriod({ sma: [200] }, "2026-12-13");
  assert.equal(p.period1, "2025-12-13");
  assert.equal(p.period2, "2026-12-14");
  assert.equal(p.fetchFrom, addDays("2025-12-13", -300));
  assert.throws(() => resolvePeriod({ period1: "2026-02-01", period2: "2026-01-01" }, "2026-12-13"), /period1 \(2026-02-01\) is after period2/);
});

// --- one series --------------------------------------------------------------

test("returns run from the last close before period1 to the last close by period2", () => {
  const dates = ["2025-12-30", "2025-12-31", "2026-01-02", "2026-01-05", "2026-01-06"];
  const s = stats(chart({ rows: rowsOf(dates, [90, 100, 110, 99, 121]) }), { period1: "2026-01-01", period2: "2026-01-05" });
  assert.equal(s.row.from, "2025-12-31");
  assert.equal(s.row.to, "2026-01-05");
  assert.equal(s.row.bars, 3);
  assert.equal(s.row.start, 100);
  assert.equal(s.row.end, 99);
  assert.equal(s.row.returnPct, -1);
  assert.equal(s.row.bestDayPct, 10);
  assert.equal(s.row.bestDay, "2026-01-02");
  assert.equal(s.row.worstDayPct, -10);
  assert.equal(s.row.worstDay, "2026-01-05");
  assert.equal(s.row.maxDrawdownPct, -10);
  assert.equal(s.row.drawdownPeak, "2026-01-02");
  assert.equal(s.row.drawdownTrough, "2026-01-05");
  // High and low come from bars in the period only, not the base.
  assert.equal(s.row.high, 110);
  assert.equal(s.row.low, 99);
  assert.ok(s.notes.includes("annualReturnPct left out: under a year"));
  assert.ok(s.notes.includes("volatilityPct left out: 2 daily returns, needs 20"));
  assert.deepEqual(s.points.map((p) => p.date), ["2025-12-31", "2026-01-02", "2026-01-05"]);
});

test("one bar: prices but no returns, and a note", () => {
  const s = stats(chart({ rows: [["2026-03-02", 50]] }), { period1: "2026-03-01", period2: "2026-03-31" });
  assert.deepEqual(s.row, {
    symbol: "AAA",
    currency: "USD",
    from: "2026-03-02",
    to: "2026-03-02",
    bars: 1,
    start: 50,
    end: 50,
    high: 50,
    highDate: "2026-03-02",
    low: 50,
    lowDate: "2026-03-02",
  });
  assert.deepEqual(s.notes, ["No close before 2026-03-01, so returns start from the first close in the period", "Only one close, so no returns"]);
});

test("two bars: one return, which is both the best and the worst day", () => {
  const s = stats(chart({ rows: [["2026-03-02", 50], ["2026-03-03", 55]] }), { period1: "2026-03-03", period2: "2026-03-03" });
  assert.equal(s.row.returnPct, 10);
  assert.equal(s.row.bestDayPct, 10);
  assert.equal(s.row.worstDayPct, 10);
  assert.equal(s.row.maxDrawdownPct, 0);
  assert.equal(s.row.drawdownPeak, undefined);
  assert.equal(s.row.volatilityPct, undefined);
  assert.equal(s.row.annualReturnPct, undefined);
});

test("flat prices: zero return, zero volatility, no drawdown dates", () => {
  const dates = weekdays("2026-01-05", 30);
  const s = stats(chart({ rows: dates.map((d) => [d, 20]) }), { period1: "2026-01-06", period2: "2026-03-31" });
  assert.equal(s.row.returnPct, 0);
  assert.equal(s.row.volatilityPct, 0);
  assert.equal(s.row.maxDrawdownPct, 0);
  assert.equal(s.row.drawdownPeak, undefined);
  assert.equal(s.row.bestDayPct, 0);
});

test("a gap in the dates: the return spans it, nothing is filled in", () => {
  // No bars from 2026-01-07 to 2026-01-12.
  const rows = [["2026-01-05", 100], ["2026-01-06", 100], ["2026-01-13", 130], ["2026-01-14", 117]];
  const s = stats(chart({ rows }), { period1: "2026-01-06", period2: "2026-01-31" });
  assert.equal(s.row.bars, 4);
  assert.equal(s.row.bestDayPct, 30);
  assert.equal(s.row.bestDay, "2026-01-13");
  assert.equal(s.row.worstDayPct, -10);
  assert.equal(s.row.returnPct, 17);
});

test("a null close in the middle is skipped and counted", () => {
  const rows = [["2026-01-05", 100], ["2026-01-06", 110], ["2026-01-07", null, null], ["2026-01-08", 121]];
  const s = stats(chart({ rows }), { period1: "2026-01-06", period2: "2026-01-08" });
  assert.equal(s.row.bars, 3);
  assert.equal(s.row.returnPct, 21);
  // 110 -> 121 is one 10% step, not two.
  assert.equal(s.row.bestDayPct, 10);
  assert.equal(s.row.worstDayPct, 10);
  assert.ok(s.notes.includes("1 bar without a price skipped"));
});

test("statistics on a longer series match the reference implementations", () => {
  const dates = weekdays("2025-01-02", 400);
  const ps = walk(400, 3);
  const adj = ps.map((p, i) => p * (0.97 + (0.03 * i) / 399)); // dividends: the factor rises to 1
  const result = chart({ rows: dates.map((d, i) => [d, ps[i], adj[i]]) });
  const period1 = dates[100];
  const period2 = dates[399];
  const s = stats(result, { period1, period2 }, [50, 200]);
  const used = adj.slice(99);
  assert.equal(s.row.from, dates[99]);
  assert.equal(s.row.bars, 301);
  assert.equal(s.row.returnPct, round((used.at(-1) / used[0] - 1) * 100, 2));
  assert.equal(s.row.priceReturnPct, round((ps[399] / ps[99] - 1) * 100, 2));
  assert.equal(s.row.volatilityPct, round(refStd(logReturns(used)) * Math.sqrt(252) * 100, 2));
  assert.equal(s.row.maxDrawdownPct, round(refDrawdown(used) * 100, 2));
  const days = daysBetween(dates[99], dates[399]);
  assert.ok(days >= 357);
  assert.equal(s.row.annualReturnPct, round(((used.at(-1) / used[0]) ** (365.25 / days) - 1) * 100, 2));
  // Moving averages use closes, reaching back before period1.
  const sma200 = ps.slice(200).reduce((a, b) => a + b, 0) / 200;
  assert.equal(s.row.sma200, round(sma200, 2));
  assert.equal(s.row.vsSma200Pct, round((ps[399] / sma200 - 1) * 100, 2));
  assert.equal(s.row.sma50, round(ps.slice(350).reduce((a, b) => a + b, 0) / 50, 2));
  assert.deepEqual(s.notes, []);
});

test("annualised return needs 51 weeks", () => {
  const year = everyDay("2025-01-01", 357);
  let s = stats(chart({ rows: year.map((d, i) => [d, 100 + i]) }), { period1: "2025-01-02", period2: "2025-12-31" });
  assert.equal(daysBetween(s.row.from, s.row.to), 356);
  assert.equal(s.row.annualReturnPct, undefined);
  const longer = everyDay("2025-01-01", 358);
  s = stats(chart({ rows: longer.map((d, i) => [d, 100 + i]) }), { period1: "2025-01-02", period2: "2025-12-31" });
  assert.equal(daysBetween(s.row.from, s.row.to), 357);
  assert.equal(s.row.annualReturnPct, round(((457 / 100) ** (365.25 / 357) - 1) * 100, 2));
});

test("moving averages need enough closes, and say how many there were", () => {
  const dates = weekdays("2026-01-05", 30);
  const s = stats(chart({ rows: dates.map((d, i) => [d, 10 + i]) }), { period1: "2026-01-06", period2: "2026-12-31" }, [5, 50]);
  // The last five closes are 35..39.
  assert.equal(s.row.sma5, 37);
  assert.equal(s.row.vsSma5Pct, round((39 / 37 - 1) * 100, 2));
  assert.equal(s.row.sma50, undefined);
  assert.ok(s.notes.includes(`sma50 left out: 30 closes up to ${dates[29]}, needs 50`));
});

test("a split inside the period, as Yahoo sends it: closes already adjusted", () => {
  // NVDA's 10:1 split on 2024-06-10. Yahoo divides earlier closes by ten,
  // and adjclose also takes the dividend out.
  const rows = [
    ["2024-06-05", 122.44, 122.39],
    ["2024-06-06", 120.998, 120.95],
    ["2024-06-07", 120.888, 120.84],
    ["2024-06-10", 121.79, 121.74],
    ["2024-06-11", 120.91, 120.91],
  ];
  const s = stats(chart({ rows, splits: [["2024-06-10", "10:1"]], dividends: ["2024-06-11"] }), {
    period1: "2024-06-06",
    period2: "2024-06-11",
  });
  assert.equal(s.row.splits, "2024-06-10 10:1");
  assert.equal(s.row.dividends, 1);
  assert.equal(s.row.returnPct, round((120.91 / 122.39 - 1) * 100, 2));
  assert.equal(s.row.priceReturnPct, round((120.91 / 122.44 - 1) * 100, 2));
  assert.equal(s.row.high, 121.79);
  assert.deepEqual(s.notes, ["annualReturnPct left out: under a year", "volatilityPct left out: 4 daily returns, needs 20"]);
});

test("a split inside the period with closes Yahoo did not adjust: prices are left out", () => {
  // Raw closes drop tenfold at the split; adjusted closes do not.
  const rows = [
    ["2024-06-06", 1209.98, 120.95],
    ["2024-06-07", 1208.88, 120.84],
    ["2024-06-10", 121.79, 121.74],
    ["2024-06-11", 120.91, 120.91],
  ];
  assert.equal(unadjustedJump(toSeries(chart({ rows })).bars), "2024-06-10");
  assert.equal(unadjustedJump(toSeries(chart({ rows: rows.map(([d, , a]) => [d, a]) })).bars), undefined);
  const s = stats(chart({ rows, splits: [["2024-06-10", "10:1"]] }), { period1: "2024-06-07", period2: "2024-06-11" }, [2]);
  assert.equal(s.row.returnPct, round((120.91 / 120.95 - 1) * 100, 2));
  assert.equal(s.row.worstDayPct, round((120.91 / 121.74 - 1) * 100, 2));
  for (const key of ["start", "end", "priceReturnPct", "high", "low", "sma2"]) assert.equal(s.row[key], undefined, key);
  assert.ok(s.notes.some((n) => n.startsWith("Closes and adjusted closes jump apart on 2024-06-10")));
});

test("without adjusted closes, closes are used and the note says dividends are left out", () => {
  const rows = [["2026-01-05", 100], ["2026-01-06", 105]];
  const s = stats(chart({ rows, noAdj: true }), { period1: "2026-01-06", period2: "2026-01-06" });
  assert.equal(s.row.returnPct, 5);
  assert.ok(s.notes.includes("No adjusted closes from Yahoo, so returns leave out dividends"));
});

test("no prices in the period is an error row", () => {
  const s = stats(chart({ rows: [["2026-01-02", 100]] }), { period1: "2026-01-03", period2: "2026-01-04" });
  assert.deepEqual(s, {
    error: "No prices from 2026-01-03 to 2026-01-04: no trading days then, or outside this symbol's history.",
  });
});

test("toSeries keeps one bar per local date, the later usable one", () => {
  // What Yahoo sent for BHP.AX on 2026-12-11: the session's bar at 23:00 UTC
  // the day before, then a second "latest price" bar for the same date.
  const result = {
    meta: { symbol: "BHP.AX", currency: "AUD", exchangeTimezoneName: "Australia/Sydney", instrumentType: "EQUITY", priceHint: 2 },
    quotes: [
      { date: new Date("2026-12-09T23:00:00Z"), close: 58.57, adjclose: 58.57, high: 58.6, low: 58.1 },
      { date: new Date("2026-12-10T23:00:00Z"), close: 56.1, adjclose: 56.1, high: 56.64, low: 56.1 },
      { date: new Date("2026-12-11T05:15:53Z"), close: 56.12, adjclose: 56.12, high: 56.64, low: 56.1 },
      { date: new Date("2026-12-11T23:00:00Z"), close: 57, adjclose: 57 },
      { date: new Date("2026-12-12T03:00:00Z"), close: null, adjclose: null },
    ],
  };
  const s = toSeries(result);
  assert.deepEqual(
    s.bars.map((b) => [b.date, b.close]),
    [["2026-12-10", 58.57], ["2026-12-11", 56.12], ["2026-12-12", 57]],
  );
  assert.equal(s.perYear, 252);
  assert.equal(s.adjusted, true);
});

test("a last bar whose session is still open is flagged", () => {
  const rows = rowsOf(everyDay("2026-12-01", 13), Array.from({ length: 13 }, (_, i) => 100 + i));
  const meta = {
    regularMarketTime: new Date("2026-12-13T04:30:42Z"),
    currentTradingPeriod: { regular: { start: new Date("2026-12-13T00:00:00Z"), end: new Date("2026-12-13T23:59:00Z") } },
  };
  const btc = chart({ symbol: "BTC-USD", tz: "UTC", type: "CRYPTOCURRENCY", time: "00:00:00", rows, meta });
  const s = stats(btc, { period1: "2026-12-02", period2: "2026-12-14" });
  assert.ok(s.notes.includes("2026-12-13 is still trading, so the end is the latest price, not a close"));
  assert.equal(toSeries(btc).perYear, 365);
  // Once the session has closed, Yahoo's time equals its end: no flag.
  const closed = { ...meta, regularMarketTime: new Date("2026-12-13T23:59:00Z") };
  assert.equal(toSeries(chart({ ...btc.meta, tz: "UTC", time: "00:00:00", rows, meta: closed })).live, undefined);
  // A period that ends before today is not flagged either.
  assert.ok(!stats(btc, { period1: "2026-12-02", period2: "2026-12-10" }).notes.some((n) => n.includes("still trading")));
});

test("crypto volatility uses 365 days a year", () => {
  const dates = everyDay("2026-01-01", 40);
  const ps = walk(40, 5);
  const btc = chart({ symbol: "BTC-USD", tz: "UTC", type: "CRYPTOCURRENCY", time: "00:00:00", rows: rowsOf(dates, ps) });
  const s = stats(btc, { period1: "2026-01-02", period2: "2026-02-28" });
  assert.equal(s.row.volatilityPct, round(refStd(logReturns(ps)) * Math.sqrt(365) * 100, 2));
});

// --- several series ----------------------------------------------------------

const P = { period1: "2026-01-05", period2: "2026-12-31", sma: [] };

test("one symbol comes back as one object", () => {
  const dates = weekdays("2026-01-02", 3);
  const out = shapePriceStats([{ symbol: "AAA", result: chart({ rows: rowsOf(dates, [10, 11, 12.65]) }) }], P);
  assert.deepEqual(out, {
    symbol: "AAA",
    currency: "USD",
    from: "2026-01-02",
    to: "2026-01-06",
    bars: 3,
    start: 10,
    end: 12.65,
    returnPct: 26.5,
    maxDrawdownPct: 0,
    bestDayPct: 15,
    bestDay: "2026-01-06",
    worstDayPct: 10,
    worstDay: "2026-01-05",
    high: 12.65,
    highDate: "2026-01-06",
    low: 11,
    lowDate: "2026-01-05",
    note: "annualReturnPct left out: under a year. volatilityPct left out: 2 daily returns, needs 20.",
  });
  assert.deepEqual(shapePriceStats([{ symbol: "NOPE", error: "Error: No data found." }], P), {
    symbol: "NOPE",
    error: "Error: No data found.",
  });
});

test("an unknown symbol gets an error row and the rest still come back", () => {
  const dates = weekdays("2026-01-02", 30);
  const out = shapePriceStats(
    [
      { symbol: "AAA", result: chart({ rows: rowsOf(dates, walk(30, 1)) }) },
      { symbol: "NOPE", error: "Error: No data found, symbol may be delisted. Check the symbol with search." },
      { symbol: "BBB", result: chart({ symbol: "BBB", rows: rowsOf(dates, walk(30, 2)) }) },
    ],
    P,
  );
  assert.deepEqual(out.rows.map((r) => r[0]), ["AAA", "BBB"]);
  assert.deepEqual(out.errors, [{ symbol: "NOPE", error: "Error: No data found, symbol may be delisted. Check the symbol with search." }]);
  assert.deepEqual(out.correlations.symbols, ["AAA", "BBB"]);
  assert.equal(out.correlations.rows[0][0], 1);
  assert.equal(out.correlations.rows[0][1], out.correlations.rows[1][0]);
  const expected = correlation(logReturns(walk(30, 1)), logReturns(walk(30, 2)));
  assert.equal(out.correlations.rows[0][1], round(expected, 2));
  // Columns nobody has are left out.
  assert.ok(!out.columns.includes("beta"));
  assert.ok(!out.columns.includes("priceReturnPct"));
});

test("different trading calendars are aligned on common dates for beta and correlation", () => {
  // A New York stock and a Tokyo index with different holidays.
  const us = weekdays("2026-01-02", 60, ["2026-01-19", "2026-02-16"]);
  const jp = weekdays("2026-01-02", 60, ["2026-01-12", "2026-02-11", "2026-02-23"]);
  const usP = walk(60, 21);
  const jpP = walk(60, 22, 30000);
  const out = shapePriceStats(
    [
      { symbol: "AAA", result: chart({ rows: rowsOf(us, usP) }) },
      { symbol: "^N225", result: chart({ symbol: "^N225", currency: "JPY", tz: "Asia/Tokyo", time: "00:00:00", rows: rowsOf(jp, jpP) }) },
    ],
    { ...P, period1: "2026-01-05", benchmark: "^N225" },
  );
  assert.equal(out.benchmark, "^N225");
  assert.deepEqual(out.rows.map((r) => r[0]), ["AAA", "^N225"]);
  // Expected: prices on the dates both have, then log returns, then the plain formulas.
  const jpBy = new Map(jp.map((d, i) => [d, jpP[i]]));
  const common = us.map((d, i) => [d, usP[i]]).filter(([d]) => jpBy.has(d));
  const ra = logReturns(common.map(([, p]) => p));
  const rb = logReturns(common.map(([d]) => jpBy.get(d)));
  const col = (name) => out.rows[0][out.columns.indexOf(name)];
  assert.equal(col("beta"), round(refCov(ra, rb) / refStd(rb) ** 2, 2));
  assert.equal(col("correlation"), round(refCov(ra, rb) / (refStd(ra) * refStd(rb)), 2));
  // The benchmark's own row has no beta or correlation.
  assert.equal(out.rows[1][out.columns.indexOf("beta")], null);
  assert.match(out.note, /different times of day \(America\/New_York, Asia\/Tokyo\)/);
  assert.match(out.note, /own currency \(USD, JPY\); nothing is converted/);
  assert.equal(out.correlations, undefined);
});

test("crypto against a stock benchmark: weekends fold into the next common day", () => {
  const days = everyDay("2026-01-01", 70);
  const stockDays = weekdays("2026-01-01", 50);
  const btcP = walk(70, 31, 50000);
  const spxP = walk(50, 32, 6000);
  const out = shapePriceStats(
    [
      { symbol: "BTC-USD", result: chart({ symbol: "BTC-USD", tz: "UTC", type: "CRYPTOCURRENCY", time: "00:00:00", rows: rowsOf(days, btcP) }) },
      { symbol: "^GSPC", result: chart({ symbol: "^GSPC", rows: rowsOf(stockDays, spxP) }) },
    ],
    { ...P, period1: "2026-01-02", benchmark: "^GSPC" },
  );
  const btcBy = new Map(days.map((d, i) => [d, btcP[i]]));
  const ra = logReturns(stockDays.filter((d) => btcBy.has(d)).map((d) => btcBy.get(d)));
  const rb = logReturns(spxP);
  const col = (name, row = 0) => out.rows[row][out.columns.indexOf(name)];
  assert.equal(col("beta"), round(refCov(ra, rb) / refStd(rb) ** 2, 2));
  // Each volatility is annualised with its own calendar.
  const btcUsed = btcP.slice(0); // base 2026-01-01 is the close before period1
  assert.equal(col("volatilityPct"), round(refStd(logReturns(btcUsed)) * Math.sqrt(365) * 100, 2));
  assert.equal(col("volatilityPct", 1), round(refStd(logReturns(spxP)) * Math.sqrt(252) * 100, 2));
});

test("too few common returns: beta and correlation left out with the count", () => {
  const a = weekdays("2026-01-02", 10);
  const out = shapePriceStats(
    [
      { symbol: "AAA", result: chart({ rows: rowsOf(a, walk(10, 1)) }) },
      { symbol: "BBB", result: chart({ symbol: "BBB", rows: rowsOf(a, walk(10, 2)) }) },
      { symbol: "^GSPC", result: chart({ symbol: "^GSPC", rows: rowsOf(a, walk(10, 3)) }) },
    ],
    { ...P, benchmark: "^GSPC" },
  );
  assert.ok(!out.columns.includes("beta"));
  assert.deepEqual(out.correlations.rows, [[1, null], [null, 1]]);
  assert.match(out.note, /Beta and correlation left out for AAA \(9 common daily returns, needs 20\), BBB \(9 common/);
  assert.match(out.note, /Correlation left out for AAA\/BBB \(9 common daily returns, needs 20\)\./);
});

test("an unknown benchmark: the rows still come back, with a note", () => {
  const dates = weekdays("2026-01-02", 30);
  const out = shapePriceStats(
    [
      { symbol: "AAA", result: chart({ rows: rowsOf(dates, walk(30, 1)) }) },
      { symbol: "^NOPE", error: "Error: No data found, symbol may be delisted. Check the symbol with search." },
    ],
    { ...P, benchmark: "^NOPE" },
  );
  assert.deepEqual(out.rows.map((r) => r[0]), ["AAA"]);
  assert.equal(out.errors[0].symbol, "^NOPE");
  assert.match(out.note, /^No beta or correlation: no prices for benchmark \^NOPE\./);
});

test("a benchmark that is also one of the symbols is listed once, last", () => {
  const dates = weekdays("2026-01-02", 30);
  const out = shapePriceStats(
    [
      { symbol: "^GSPC", result: chart({ symbol: "^GSPC", rows: rowsOf(dates, walk(30, 1)) }) },
      { symbol: "AAA", result: chart({ rows: rowsOf(dates, walk(30, 2)) }) },
    ],
    { ...P, benchmark: "^gspc" },
  );
  assert.equal(out.benchmark, "^GSPC");
  assert.deepEqual(out.rows.map((r) => r[0]), ["AAA", "^GSPC"]);
});

// --- the tool, through the server --------------------------------------------

async function rpc(client, args) {
  const res = await createMcpHandler({ client })(
    new Request("https://x.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "priceStats", arguments: args } }),
    }),
  );
  const { result } = await res.json();
  return { isError: result.isError === true, text: result.content[0].text };
}

test("priceStats asks chart() for daily bars over the widened range, once per symbol", async () => {
  const calls = [];
  const dates = weekdays("2025-12-01", 40);
  const client = {
    chart: async (symbol, opts) => {
      calls.push([symbol, opts]);
      if (symbol.toUpperCase() === "NOPE") throw new Error("No data found, symbol may be delisted");
      return chart({ symbol, rows: rowsOf(dates, walk(40, symbol.length)) });
    },
  };
  const { isError, text } = await rpc(client, {
    symbols: ["AAA", "nope", "aaa"],
    benchmark: "AAA",
    period1: "2026-01-01",
    period2: "2026-01-23",
    sma: [10, 5, 10],
  });
  assert.equal(isError, false, text);
  assert.deepEqual(calls, [
    ["AAA", { period1: "2025-11-28", period2: "2026-01-25", interval: "1d", events: "div|split", return: "array" }],
    ["nope", { period1: "2025-11-28", period2: "2026-01-25", interval: "1d", events: "div|split", return: "array" }],
  ]);
  const out = JSON.parse(text);
  assert.deepEqual(out.errors, [{ symbol: "nope", error: "Error: No data found, symbol may be delisted. Check the symbol with search." }]);
  assert.ok(out.columns.includes("sma5") && out.columns.indexOf("sma5") < out.columns.indexOf("sma10"));
});

test("priceStats: a share-class symbol Yahoo doesn't know gets the hyphen hint", async () => {
  const client = { chart: async () => { throw new Error("No data found, symbol may be delisted"); } };
  const { isError, text } = await rpc(client, { symbols: "BRK.B" });
  assert.equal(isError, false);
  assert.deepEqual(JSON.parse(text), {
    symbol: "BRK.B",
    error:
      "Error: No data found, symbol may be delisted. Check the symbol with search. If this is a share class, Yahoo writes it with a hyphen: try BRK-B.",
  });
});

test("priceStats: a rate limit on every request is the tool's error", async () => {
  const client = {
    chart: async () => {
      throw Object.assign(new Error("Too Many Requests"), { code: 429 });
    },
  };
  const { isError, text } = await rpc(client, { symbols: ["AAA", "BBB"] });
  assert.equal(isError, true);
  assert.match(text, /rate-limiting this server/);
});

test("priceStats checks its arguments", async () => {
  const client = { chart: async () => assert.fail("no request expected") };
  let r = await rpc(client, { symbols: ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K"] });
  assert.equal(r.isError, true);
  assert.match(r.text, /Give 1 to 10 symbols/);
  r = await rpc(client, { symbols: "AAA", period1: "2026-01-01T00:00:00Z" });
  assert.match(r.text, /Use YYYY-MM-DD/);
  r = await rpc(client, { symbols: "AAA", period1: "2026-02-01", period2: "2026-01-01" });
  assert.equal(r.isError, true);
  assert.match(r.text, /period1 \(2026-02-01\) is after period2 \(2026-01-01\)/);
  r = await rpc(client, { symbols: "AAA", sma: [1] });
  assert.equal(r.isError, true);
});

// The real yahoo-finance2 over a fake network, so the library's own parsing
// of Yahoo's chart answer (timestamps, adjclose, events) is in play.
test("real client: priceStats reads Yahoo's raw chart answer", async () => {
  const day = (d, time = "23:00:00") => Date.parse(`${d}T${time}Z`) / 1000;
  // Sydney sessions, stamped 23:00 UTC the day before, and a second
  // "latest price" bar for the last date, as Yahoo sends for BHP.AX.
  const stamps = [
    day("2026-11-30"),
    day("2026-12-01"),
    day("2026-12-02"),
    day("2026-12-03"),
    Date.parse("2026-12-04T05:15:53Z") / 1000,
  ];
  const closes = [50, 51, null, 49.98, 52.5];
  const body = {
    chart: {
      result: [
        {
          meta: {
            currency: "AUD",
            symbol: "BHP.AX",
            exchangeName: "ASX",
            instrumentType: "EQUITY",
            firstTradeDate: 570409200,
            regularMarketTime: Date.parse("2026-12-04T05:15:53Z") / 1000,
            gmtoffset: 39600,
            timezone: "AEDT",
            exchangeTimezoneName: "Australia/Sydney",
            regularMarketPrice: 52.5,
            priceHint: 2,
            dataGranularity: "1d",
            range: "",
            validRanges: ["1d", "5d"],
            currentTradingPeriod: {
              pre: { timezone: "AEDT", start: day("2026-12-03", "20:00:00"), end: day("2026-12-03"), gmtoffset: 39600 },
              regular: { timezone: "AEDT", start: day("2026-12-03"), end: Date.parse("2026-12-04T05:12:00Z") / 1000, gmtoffset: 39600 },
              post: { timezone: "AEDT", start: Date.parse("2026-12-04T05:12:00Z") / 1000, end: Date.parse("2026-12-04T05:12:00Z") / 1000, gmtoffset: 39600 },
            },
          },
          timestamp: stamps,
          events: { dividends: { [day("2026-12-02")]: { amount: 0.5, date: day("2026-12-02") } } },
          indicators: {
            quote: [{ open: closes, high: closes, low: closes, close: closes, volume: closes.map(() => 100) }],
            adjclose: [{ adjclose: closes }],
          },
        },
      ],
      error: null,
    },
  };
  const fetch = async (url) => {
    if (/v8\/finance\/chart\/BHP\.AX/.test(String(url))) return Response.json(body);
    if (/getcrumb/.test(String(url))) return new Response("crumb");
    return new Response("{}", { headers: { "set-cookie": "A3=d; Domain=.yahoo.com; Path=/" } });
  };
  const logger = { info() {}, warn() {}, error() {}, debug() {}, dir() {} };
  const client = new YahooFinance({ fetch, logger, cookieJar: new ExtendedCookieJar(), suppressNotices: ["yahooSurvey"] });
  const { isError, text } = await rpc(client, { symbols: "BHP.AX", period1: "2026-12-02", period2: "2026-12-04", sma: [] });
  assert.equal(isError, false, text);
  assert.deepEqual(JSON.parse(text), {
    symbol: "BHP.AX",
    currency: "AUD",
    from: "2026-12-01",
    to: "2026-12-04",
    bars: 3,
    start: 50,
    end: 52.5,
    returnPct: 5,
    maxDrawdownPct: 0,
    bestDayPct: 2.94,
    bestDay: "2026-12-04",
    worstDayPct: 2,
    worstDay: "2026-12-02",
    high: 52.5,
    highDate: "2026-12-04",
    low: 51,
    lowDate: "2026-12-02",
    dividends: 1,
    note: "annualReturnPct left out: under a year. volatilityPct left out: 2 daily returns, needs 20. 1 bar without a price skipped.",
  });
});

test("a note shared by every row is written once; others name their symbols", () => {
  const dates = weekdays("2026-01-02", 30);
  const withGap = rowsOf(dates, walk(30, 1));
  withGap[10] = [dates[10], null, null];
  const out = shapePriceStats(
    [
      { symbol: "AAA", result: chart({ rows: withGap }) },
      { symbol: "BBB", result: chart({ symbol: "BBB", rows: rowsOf(dates, walk(30, 2)) }) },
    ],
    P,
  );
  assert.equal(out.note, "annualReturnPct left out: under a year. AAA: 1 bar without a price skipped.");
});

test("a series that never moves has no beta or correlation, and says why", () => {
  const dates = weekdays("2026-01-02", 30);
  const out = shapePriceStats(
    [
      { symbol: "AAA", result: chart({ rows: rowsOf(dates, walk(30, 1)) }) },
      { symbol: "CASH", result: chart({ symbol: "CASH", rows: dates.map((d) => [d, 1]) }) },
    ],
    { ...P, benchmark: "CASH" },
  );
  assert.ok(!out.columns.includes("beta"));
  assert.match(out.note, /Beta and correlation left out for AAA \(a price that never moved\)\./);
});

test("in a table, a price return equal to the total return is shown, not left as null", () => {
  const dates = weekdays("2026-01-02", 3);
  const out = shapePriceStats(
    [
      { symbol: "DIV", result: chart({ symbol: "DIV", rows: [[dates[0], 100, 98], [dates[1], 101, 100], [dates[2], 102, 102]] }) },
      { symbol: "NODIV", result: chart({ symbol: "NODIV", rows: rowsOf(dates, [100, 110, 121]) }) },
    ],
    P,
  );
  const at = (name) => out.columns.indexOf(name);
  const nodiv = out.rows.find((r) => r[0] === "NODIV");
  assert.notEqual(at("priceReturnPct"), -1);
  assert.equal(nodiv[at("priceReturnPct")], nodiv[at("returnPct")]);
  assert.equal(nodiv[at("priceReturnPct")], 21);
});
