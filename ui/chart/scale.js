// Price axis maths. Pure functions, tested in test/ui-logic.test.js.

// Round steps a reader can count in: 1, 2, 2.5 or 5 times a power of ten.
const STEPS = [1, 2, 2.5, 5, 10];

// About `count` ticks inside [min, max]. Returns { ticks, step, decimals }.
export function niceTicks(min, max, count = 4) {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return { ticks: [], step: 0, decimals: 0 };
  // The smallest round step that gives no more than one tick over `count`.
  const span = max - min;
  const power = 10 ** Math.floor(Math.log10(span / Math.max(1, count + 1)));
  const step = STEPS.map((s) => s * power).find((s) => span / s <= count + 1);
  let decimals = 0;
  while (decimals < 8 && Math.abs(step * 10 ** decimals - Math.round(step * 10 ** decimals)) > 1e-9) decimals++;
  const ticks = [];
  const first = Math.ceil(min / step - 1e-9);
  for (let k = first; k * step <= max + step * 1e-9; k++) ticks.push(Number((k * step).toFixed(12)));
  return { ticks, step, decimals };
}

// The price range to draw: what the marks span, with room above and below so
// nothing touches the plot's edge. `extra` values (the previous close) are
// kept in view too.
export function priceDomain(data, mode, extra = []) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < data.n; i++) {
    const lo = mode === "candles" ? (data.l[i] ?? data.c[i]) : data.c[i];
    const hi = mode === "candles" ? (data.h[i] ?? data.c[i]) : data.c[i];
    if (lo < min) min = lo;
    if (hi > max) max = hi;
  }
  for (const v of extra) {
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min)) return [0, 1];
  const pad = max > min ? (max - min) * 0.08 : Math.abs(max) * 0.01 || 1;
  return [min - pad, max + pad];
}

// Bars sit at whole positions, so time with no trading takes no room.
export function barX(i, n, left, width) {
  if (n <= 1) return left + width / 2;
  const step = width / n;
  return left + step * (i + 0.5);
}

export function indexAt(px, n, left, width) {
  if (n <= 0) return -1;
  const i = Math.floor(((px - left) / width) * n);
  return Math.max(0, Math.min(n - 1, i));
}
