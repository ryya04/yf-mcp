import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { META_KEY, changeAt, changeBetween, errorLine, readResult, toSeries } from "../ui/chart/data.js";
import { blend, positionOf, tangents, withAlpha } from "../ui/chart/draw.js";
import { language, makeFormat, priceDecimals, redMeansUp, strings } from "../ui/chart/format.js";
import { barX, indexAt, niceTicks, priceDomain } from "../ui/chart/scale.js";
import { timeTicks, zonedParts } from "../ui/chart/time.js";
import { RANGE_NAMES } from "../lib/show-chart.js";

// The chart widget's logic, which needs no browser. Its look is checked by
// eye with `npm run ui:preview`.

const sec = (iso) => Date.parse(iso) / 1000;

test("chart ui: price ticks are round numbers inside the range", () => {
  assert.deepEqual(niceTicks(266, 368, 4).ticks, [275, 300, 325, 350]);
  assert.deepEqual(niceTicks(3343, 3393, 4).ticks, [3350, 3360, 3370, 3380, 3390]);
  assert.deepEqual(niceTicks(0.7801, 0.7899, 4), { ticks: [0.782, 0.784, 0.786, 0.788], step: 0.002, decimals: 3 });
  assert.equal(niceTicks(46000, 51500, 4).decimals, 0);
  assert.equal(niceTicks(1.02, 1.09, 3).decimals, 2);
  assert.deepEqual(niceTicks(10, 22, 4), { ticks: [10, 12.5, 15, 17.5, 20], step: 2.5, decimals: 1 });
  for (const [min, max, count] of [[0.00012, 0.00019, 4], [1, 1000000, 5], [99.5, 100.5, 3], [-5, 5, 4]]) {
    const { ticks } = niceTicks(min, max, count);
    assert.ok(ticks.length >= 2 && ticks.length <= count + 2, `${min}..${max}: ${ticks.length} ticks`);
    assert.ok(ticks.every((t) => t >= min && t <= max), `${min}..${max}: ${ticks}`);
  }
  // Never just two labels where a finer round step fits.
  assert.deepEqual(niceTicks(127, 362, 2).ticks, [150, 200, 250, 300, 350]);
  assert.ok(niceTicks(127, 362, 2).ticks.length >= 3);
  assert.deepEqual(niceTicks(5, 5).ticks, []);
  assert.deepEqual(niceTicks(NaN, 5).ticks, []);
});

test("chart ui: the price range leaves room around the closes", () => {
  const data = { n: 3, c: [10, 12, 11] };
  const [lo, hi] = priceDomain(data);
  assert.ok(lo < 10 && lo > 9.5 && hi > 12 && hi < 12.5);
  const [blo] = priceDomain(data, [8]);
  assert.ok(blo < 8, "the previous close stays in view");
  const [flat0, flat1] = priceDomain({ n: 2, c: [50, 50] });
  assert.ok(flat0 < 50 && flat1 > 50, "a flat series still has a range");
  assert.deepEqual(priceDomain({ n: 0, c: [] }), [0, 1]);
});

test("chart ui: the smooth line never rises above or dips below the prices it joins", () => {
  // Level at every peak and trough, so no curve overshoots a turning point.
  assert.deepEqual(tangents([0, 10, 0, 0, 5]), [10, 0, 0, 0, 5]);
  // On a steady climb the slope is the climb.
  assert.deepEqual(tangents([0, 2, 4, 6]), [2, 2, 2, 2]);
  // Between a gentle and a steep step the slope is at most three times the
  // gentler one, which keeps the curve between its two points.
  for (const ys of [[0, 1, 100], [0, 99, 100], [5, 4, -50, -51]]) {
    const m = tangents(ys);
    for (let i = 0; i < ys.length - 1; i++) {
      const step = ys[i + 1] - ys[i];
      assert.ok(Math.abs(m[i]) <= 3 * Math.abs(step) + 1e-9 && Math.abs(m[i + 1]) <= 3 * Math.abs(step) + 1e-9, `${ys} at ${i}`);
    }
  }
  assert.deepEqual(tangents([7]), [0]);
  assert.deepEqual(tangents([]), []);
});

test("chart ui: bars share the width evenly and the pointer finds its bar", () => {
  assert.equal(barX(0, 4, 0, 400), 50);
  assert.equal(barX(3, 4, 0, 400), 350);
  assert.equal(barX(0, 1, 10, 400), 210);
  assert.equal(indexAt(0, 4, 0, 400), 0);
  assert.equal(indexAt(199, 4, 0, 400), 1);
  assert.equal(indexAt(399, 4, 0, 400), 3);
  assert.equal(indexAt(-50, 4, 0, 400), 0);
  assert.equal(indexAt(5000, 4, 0, 400), 3);
  assert.equal(indexAt(10, 0, 0, 400), -1);
});

test("chart ui: times are read in the exchange's zone, and a bad zone falls back to UTC", () => {
  assert.deepEqual(zonedParts("Asia/Tokyo")(sec("2026-12-10T15:30:00Z")), { y: 2026, m: 12, d: 11, h: 0, min: 30 });
  assert.deepEqual(zonedParts("America/New_York")(sec("2026-07-01T13:30:00Z")), { y: 2026, m: 7, d: 1, h: 9, min: 30 });
  assert.deepEqual(zonedParts("Not/AZone")(sec("2026-12-10T15:30:00Z")), { y: 2026, m: 12, d: 10, h: 15, min: 30 });
});

const daily = (from, days) => Array.from({ length: days }, (_, i) => sec(from) + i * 86400);

test("chart ui: six months of daily bars are labelled by month", () => {
  const times = daily("2026-06-15T13:30:00Z", 180);
  const ticks = timeTicks(times, { timeZone: "America/New_York", interval: "1d", maxTicks: 7 });
  assert.deepEqual(ticks.map((t) => [t.parts.m, t.parts.d, t.level]), [7, 8, 9, 10, 11, 12].map((m) => [m, 1, "month"]));
});

test("chart ui: when months do not fit they are thinned to whole quarters, and January names the year", () => {
  const times = daily("2025-11-20T14:30:00Z", 400);
  const ticks = timeTicks(times, { timeZone: "America/New_York", interval: "1d", maxTicks: 5 });
  assert.deepEqual(ticks.map((t) => `${t.parts.y}-${t.parts.m} ${t.level}`), ["2026-1 year", "2026-4 month", "2026-7 month", "2026-10 month"]);
});

test("chart ui: a day of 5-minute bars is labelled on the hour, skipping a lunch break's half hour", () => {
  // Tokyo: 09:00-11:30 and 12:30-15:30 local.
  const times = [];
  for (let t = sec("2026-12-11T00:00:00Z"); t < sec("2026-12-11T02:30:00Z"); t += 300) times.push(t);
  for (let t = sec("2026-12-11T03:30:00Z"); t <= sec("2026-12-11T06:30:00Z"); t += 300) times.push(t);
  const ticks = timeTicks(times, { timeZone: "Asia/Tokyo", interval: "5m", maxTicks: 8 });
  assert.deepEqual(ticks.map((t) => `${t.parts.h}:${String(t.parts.min).padStart(2, "0")}`), ["10:00", "11:00", "13:00", "14:00", "15:00"]);
  assert.ok(ticks.every((t) => t.level === "hour"));
  const few = timeTicks(times, { timeZone: "Asia/Tokyo", interval: "5m", maxTicks: 3 });
  assert.ok(few.length >= 2 && few.length <= 3, `${few.length} labels for room for 3`);
});

test("chart ui: five days of intraday bars are labelled by day, a long history by round years", () => {
  const times = [];
  for (const day of ["07", "08", "09", "10", "11"]) for (let i = 0; i < 26; i++) times.push(sec(`2026-12-${day}T14:30:00Z`) + i * 900);
  const days = timeTicks(times, { timeZone: "America/New_York", interval: "15m", maxTicks: 6 });
  assert.deepEqual(days.map((t) => [t.parts.d, t.level]), [[8, "day"], [9, "day"], [10, "day"], [11, "day"]]);
  const months = Array.from({ length: 504 }, (_, i) => Date.UTC(1985, i, 1, 5) / 1000);
  const years = timeTicks(months, { timeZone: "America/New_York", interval: "1mo", maxTicks: 6 });
  assert.deepEqual(years.map((t) => t.parts.y), [1990, 2000, 2010, 2020]);
  assert.ok(years.every((t) => t.level === "year"));
});

test("chart ui: one bar, or none, has no labels and does not throw", () => {
  assert.deepEqual(timeTicks([], { timeZone: "UTC", interval: "1d" }), []);
  assert.deepEqual(timeTicks([sec("2026-12-11T00:00:00Z")], { timeZone: "UTC", interval: "1d" }), []);
});

const PAYLOAD = {
  v: 2,
  symbol: "AAPL",
  range: "6mo",
  interval: "1d",
  baseline: 100,
  rows: [
    [1000, 110, 500],
    [2000, null, null],
    [3000, 105, 0],
    [4000, 120, 700],
  ],
  dividends: [{ t: 3500, amount: 0.27 }, { t: 10, amount: 0.1 }],
  splits: [{ t: 4000, ratio: "4:1" }],
};

test("chart ui: reads the rows from _meta, from the text, or learns it has to ask", () => {
  const summary = { symbol: "AAPL", range: "1y", last: 1 };
  const withMeta = { content: [{ type: "text", text: JSON.stringify(summary) }], _meta: { [META_KEY]: PAYLOAD } };
  assert.equal(readResult(withMeta).payload, PAYLOAD);
  assert.deepEqual(readResult({ content: [{ type: "text", text: JSON.stringify(PAYLOAD) }] }).payload, PAYLOAD);
  assert.deepEqual(readResult({ content: [{ type: "text", text: JSON.stringify(summary) }] }), { kind: "summary", summary });
  for (const bad of [undefined, {}, { content: [] }, { content: [{ type: "text", text: "not json" }] }, { content: [{ type: "text", text: "[1]" }] }]) {
    assert.equal(readResult(bad).kind, "error", JSON.stringify(bad));
  }
  // Rows in a newer shape mean the host is showing an old copy of the page:
  // it says so, and does not draw them wrongly. Rows in an older shape are a
  // result kept from before the page changed, and can be asked for again.
  assert.equal(readResult({ content: [{ type: "text", text: JSON.stringify({ v: 3, rows: [] }) }] }).kind, "stale");
  assert.equal(readResult({ _meta: { [META_KEY]: { v: 1, rows: [] } } }).kind, "older");
});

test("chart ui: a tool error is shown without its label or its advice to the assistant", () => {
  const error = { isError: true, content: [{ type: "text", text: "Error: No data found, symbol may be delisted. Check the symbol with search." }] };
  assert.deepEqual(readResult(error), { kind: "error", message: "No data found, symbol may be delisted." });
  assert.equal(errorLine("Yahoo is rate limiting. If the symbol may be wrong, check it with search."), "Yahoo is rate limiting.");
  assert.equal(errorLine(undefined), "The request failed.");
  assert.equal(errorLine("x".repeat(900)).length, 300);
});

test("chart ui: rows become columns, without the bars that have no close", () => {
  const s = toSeries(PAYLOAD);
  assert.equal(s.n, 3);
  assert.deepEqual(s.t, [1000, 3000, 4000]);
  assert.deepEqual(s.c, [110, 105, 120]);
  assert.deepEqual(s.v, [500, 0, 700]);
  assert.equal(s.hasVolume, true);
  assert.deepEqual([s.r0, s.r1], [0, 2], "with no hours marked, every bar is regular trading");
  // Each event sits on the last bar that starts at or before it.
  assert.deepEqual([...s.events.keys()].sort(), [0, 1, 2]);
  assert.equal(s.events.get(1)[0].kind, "dividend");
  assert.equal(s.events.get(2)[0].ratio, "4:1");
  assert.deepEqual(changeAt(s), { price: 120, abs: 20, pct: 0.2, dir: 1 });
  assert.equal(changeAt(s, 1).dir, 1);
});

test("chart ui: a stretch is measured between its two bars, whichever was picked first", () => {
  const s = toSeries(PAYLOAD);
  assert.deepEqual(changeBetween(s, 0, 2), { from: 0, to: 2, price: 120, abs: 10, pct: 10 / 110, dir: 1 });
  assert.deepEqual(changeBetween(s, 2, 0), changeBetween(s, 0, 2));
  assert.equal(changeBetween(s, 0, 1).dir, -1);
  assert.equal(changeBetween(s, 1, 1).dir, 0);
  assert.equal(changeBetween(toSeries({ v: 2, rows: [[1, 0, 1], [2, 5, 1]] }), 0, 1).pct, undefined);
});

test("chart ui: bars outside regular hours are told apart, and the change is the regular session's", () => {
  const day = { v: 2, baseline: 100, regular: [2000, 4000], rows: [[1000, 101, 1], [2000, 105, 1], [3000, 110, 1], [4000, 112, 1], [5000, 113, 1]] };
  const s = toSeries(day);
  assert.deepEqual([s.r0, s.r1], [1, 2]);
  assert.equal(changeAt(s).price, 110);
  assert.equal(changeAt(s).abs, 10);
  // After hours is measured from the regular close.
  assert.equal(changeBetween(s, s.r1, s.n - 1).abs, 3);
  // Hours that match no bar, or are not numbers, mark nothing.
  assert.deepEqual([toSeries({ ...day, regular: [9000, 9999] }).r0, toSeries({ ...day, regular: [9000, 9999] }).r1], [0, 4]);
  assert.equal(toSeries({ ...day, regular: "x" }).r1, 4);
});

test("chart ui: odd payloads do not throw", () => {
  const empty = toSeries({ v: 2, rows: [] });
  assert.equal(empty.n, 0);
  assert.equal(empty.hasVolume, false);
  assert.equal(changeAt(empty).dir, 0);
  const junk = toSeries({ v: 2, rows: [null, "x", [1], [1, "5"], [5, 1]], dividends: "no", splits: [null, {}] });
  assert.equal(junk.n, 1);
  assert.equal(junk.baseline, 1);
  assert.equal(changeAt(toSeries({ v: 2, baseline: 0, rows: [[1, 1, 1]] })).pct, undefined);
});

test("chart ui: numbers and dates follow the locale and the exchange's zone", () => {
  const en = makeFormat({ locale: "en-US", timeZone: "America/New_York", interval: "1d", priceHint: 2 });
  assert.equal(en.price(338.654), "338.65");
  assert.equal(en.price(47948.15), "47,948.15");
  assert.equal(en.price(0.78491), "0.7849");
  assert.equal(en.price(undefined), "–");
  assert.equal(en.change(47.52, 338.65), "+47.52");
  assert.equal(en.change(-2.78, 338.65), "-2.78");
  assert.equal(en.percent(0.16321), "+16.32%");
  assert.equal(en.percent(0), "0.00%");
  assert.equal(en.volume(35330000), "35.3M");
  assert.equal(en.cap(3.06e12, "USD"), "$3.06T");
  assert.equal(en.cap(3.06e12, "not a currency"), "3.06T");
  assert.match(en.between(sec("2026-08-11T13:30:00Z"), sec("2026-10-12T13:30:00Z")), /^Aug 11\s–\sOct 12, 2026$/);
  assert.equal(en.month(sec("1962-01-02T14:30:00Z")), "Jan 1962");
  assert.equal(en.sameDay(sec("2026-12-11T14:30:00Z"), sec("2026-12-11T20:55:00Z")), true);
  // 03:00 UTC is still the evening before in New York.
  assert.equal(en.sameDay(sec("2026-12-11T20:55:00Z"), sec("2026-12-12T03:00:00Z")), true);
  assert.equal(en.sameDay(sec("2026-12-11T20:55:00Z"), sec("2026-12-12T14:30:00Z")), false);
  assert.equal(en.bar(sec("2026-10-08T13:30:00Z")), "Thu, Oct 8, 2026");
  assert.equal(en.tick(sec("2026-10-01T13:30:00Z"), "month"), "Oct");
  assert.equal(en.tick(sec("2026-01-02T14:30:00Z"), "year"), "2026");
  // The row under the chart.
  assert.equal(en.stat("open", 125.33), "125.33");
  assert.equal(en.stat("volume", 271591579), "272M");
  assert.equal(en.stat("pe", 13.6982), "13.70");
  assert.equal(en.stat("yield", 0.00414), "0.41%");
  assert.equal(en.stat("pe", undefined), "–");
  const de = makeFormat({ locale: "de-DE", timeZone: "Europe/Berlin", interval: "5m", priceHint: 2 });
  assert.equal(de.price(1234.5), "1.234,50");
  assert.match(de.bar(sec("2026-12-11T09:05:00Z")), /10:05/);
  const ja = makeFormat({ locale: "ja-JP", timeZone: "Asia/Tokyo", interval: "1mo", priceHint: 2 });
  assert.equal(ja.bar(sec("2026-11-30T15:00:00Z")), "2026年12月");
  assert.equal(ja.volume(42364900), "4240万");
  // The words are English for an Arabic reader, so the digits are Latin too.
  const ar = makeFormat({ locale: "ar-EG", timeZone: "Africa/Cairo", interval: "1d", priceHint: 2 });
  assert.match(ar.price(238.76), /^[0-9.,٫٬]+$/);
  assert.match(ar.price(238.76), /238/);
  assert.match(ar.bar(sec("2026-10-08T13:30:00Z")), /2026/);
  // Nothing a host sends may throw.
  const odd = makeFormat({ locale: "xx-not-a-locale-", timeZone: "Mars/Olympus", interval: undefined, priceHint: 99 });
  assert.equal(odd.price(1.5), "1.50");
  assert.ok(odd.asOf(sec("2026-12-11T21:00:00Z")).length > 5);
});

test("chart ui: price decimals follow Yahoo's hint, with more for prices under 1", () => {
  assert.equal(priceDecimals(2, 338.65), 2);
  assert.equal(priceDecimals(4, 1.0843), 4);
  assert.equal(priceDecimals(2, 0.5), 4);
  // Four significant digits, however small: 0.00001230.
  assert.equal(priceDecimals(2, 0.0000123), 8);
  assert.equal(priceDecimals(5, 0.000008123), 9);
  assert.equal(priceDecimals(undefined, 10), 2);
  assert.equal(priceDecimals(-1, 10), 2);
});

test("chart ui: red means up for Japanese, Chinese and Korean readers only", () => {
  for (const locale of ["ja", "ja-JP", "zh-CN", "zh-Hant-TW", "ko-KR"]) assert.equal(redMeansUp(locale), true, locale);
  for (const locale of ["en-US", "de-DE", "jam", "kok", undefined, ""]) assert.equal(redMeansUp(locale), false, String(locale));
});

test("chart ui: both languages have every label, and a label for every range", () => {
  const en = strings("en-GB");
  const ja = strings("ja-JP");
  assert.notEqual(en, ja);
  assert.equal(strings(undefined), en);
  assert.equal(strings("fr-FR"), en);
  assert.deepEqual(Object.keys(ja).sort(), Object.keys(en).sort());
  // The page's lang attribute names the language of the words, not the locale.
  assert.deepEqual(["ja-JP", "en-GB", "de-DE", "ar-EG", undefined].map(language), ["ja", "en", "en", "en", "en"]);
  for (const table of [en, ja]) {
    assert.deepEqual(Object.keys(table.ranges), RANGE_NAMES);
    // 1d names its day and max its first month, so they have no fixed words.
    assert.deepEqual(Object.keys(table.spans), RANGE_NAMES.filter((r) => r !== "max"));
    for (const [key, value] of Object.entries(table)) {
      if (typeof value === "string") assert.ok(value.length, key);
      if (typeof value === "function") assert.match(value("X"), /X/, key);
    }
  }
  assert.equal(en.chartOf("Apple Inc"), "Price chart of Apple Inc.");
  assert.equal(ja.asOf("12月11日 15:30 JST"), "12月11日 15:30 JST時点");
});

test("chart ui: a computed colour can be drawn at another opacity", () => {
  assert.equal(withAlpha("rgb(26, 26, 24)", 0.1), "rgba(26, 26, 24, 0.1)");
  assert.equal(withAlpha("rgba(0, 0, 0, 0.8)", 0), "rgba(0, 0, 0, 0)");
  assert.equal(withAlpha("rgb(243 242 238)", 0.5), "rgba(243, 242, 238, 0.5)");
  assert.equal(withAlpha("color(srgb 1 0 0)", 0.5), "color(srgb 1 0 0)");
  assert.equal(withAlpha("color(srgb 1 0 0)", 0), "rgba(0,0,0,0)");
});

// ---- Design tokens -----------------------------------------------------------

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("design tokens: text and data colours are readable on both fallback surfaces", () => {
  const css = readFileSync(new URL("../ui/tokens.css", import.meta.url), "utf8");
  const pair = (token) => {
    const match = new RegExp(`${token}:[^;]*light-dark\\((#[0-9a-f]{6}),\\s*(#[0-9a-f]{6})\\)`, "i").exec(css);
    assert.ok(match, `${token} has no light-dark() hex pair`);
    return [match[1], match[2]];
  };
  const [bgLight, bgDark] = pair("--yf-bg");
  const design = readFileSync(new URL("../ui/DESIGN.md", import.meta.url), "utf8");
  for (const token of ["--yf-ink", "--yf-ink-2", "--yf-ink-3", "--yf-green", "--yf-red"]) {
    const [light, dark] = pair(token);
    const ratios = [contrast(light, bgLight), contrast(dark, bgDark)];
    for (const ratio of ratios) assert.ok(ratio >= 4.5, `${token}: ${ratio.toFixed(2)} is under 4.5`);
    // The table in DESIGN.md states these.
    const row = `| \`${token}\` | ${ratios[0].toFixed(1)} | ${ratios[1].toFixed(1)} |`;
    assert.ok(design.includes(row), `ui/DESIGN.md should have the row: ${row}`);
  }
});

test("chart ui: a change of range moves each point from the old line's height at the same place", () => {
  const old = [100, 200, 300];
  // At the start the new line lies on the old one, whatever its point count.
  assert.equal(blend(old, 0, 50, 0), 100);
  assert.equal(blend(old, 0.25, 50, 0), 150);
  assert.equal(blend(old, 1, 50, 0), 300);
  // Halfway, and at rest.
  assert.equal(blend(old, 0.5, 100, 0.5), 150);
  assert.equal(blend(old, 0.5, 100, 1), 100);
  // With no line before it, a point is where it belongs from the start.
  assert.equal(blend(undefined, 0.5, 80, 0), 80);
  assert.equal(blend([], 0.5, 80, 0.3), 80);
});

test("chart ui: a moment has a place among the bars, between them or beyond either end", () => {
  const t = [100, 200, 400, 500];
  assert.equal(positionOf(t, 4, 100), 0);
  assert.equal(positionOf(t, 4, 300), 1.5, "halfway through a gap");
  assert.equal(positionOf(t, 4, 500), 3);
  // Beyond the ends, at the bars' average spacing (400 / 3 apart).
  assert.equal(positionOf(t, 4, 100 - 400 / 3), -1);
  assert.equal(positionOf(t, 4, 500 + 800 / 3), 5);
  assert.equal(positionOf([7], 1, 3), 0);
});
