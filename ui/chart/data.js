// Reads a showChart result into what the chart draws. Pure functions.

export const META_KEY = "yf-mcp/chart";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

function firstText(result) {
  const block = Array.isArray(result?.content) ? result.content.find((c) => c?.type === "text" && typeof c.text === "string") : undefined;
  return block?.text;
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// A tool error is written for the assistant. For the reader: no "Error:"
// label, and no advice about which tool to call next.
export function errorLine(text) {
  const line = String(text ?? "")
    .replace(/^\s*Error:\s*/i, "")
    .replace(/\s*(If the symbol may be wrong, )?check (it|the symbol) with search\.?/gi, "")
    .trim();
  return (line || "The request failed.").slice(0, 300);
}

// The shape of rows this page draws: PAYLOAD_VERSION in lib/show-chart.js.
export const PAYLOAD_VERSION = 2;
const hasRows = (p) => p && typeof p === "object" && Number.isInteger(p.v) && Array.isArray(p.rows);
const isPayload = (p) => hasRows(p) && p.v === PAYLOAD_VERSION;

// One tool result is one of:
//   { kind: "data", payload }   rows to draw
//   { kind: "summary", summary } the assistant's summary only: the widget
//                                has to ask for its rows
//   { kind: "stale" }           rows in a shape this page was not built
//                                for: the host is showing an old copy of it
//   { kind: "error", message }
export function readResult(result) {
  const text = firstText(result);
  if (result?.isError) return { kind: "error", message: errorLine(text) };
  const fromMeta = result?._meta?.[META_KEY];
  if (isPayload(fromMeta)) return { kind: "data", payload: fromMeta };
  const json = text === undefined ? undefined : parse(text);
  if (isPayload(json)) return { kind: "data", payload: json };
  // Rows in another shape: from a newer server than this page, which only a
  // new page can draw, or from an older one, which can be asked for again.
  const other = hasRows(fromMeta) ? fromMeta : hasRows(json) ? json : undefined;
  if (other) return { kind: other.v > PAYLOAD_VERSION ? "stale" : "older" };
  if (json && typeof json === "object" && typeof json.symbol === "string") return { kind: "summary", summary: json };
  return { kind: "error", message: "The chart data could not be read." };
}

// Column arrays, with rows that have no close left out, and each dividend
// and split tied to the bar it falls in.
export function toSeries(payload) {
  const t = [];
  const c = [];
  const v = [];
  for (const row of payload.rows) {
    if (!Array.isArray(row) || !isNum(row[0]) || !isNum(row[1])) continue;
    t.push(row[0]);
    c.push(row[1]);
    v.push(isNum(row[2]) && row[2] > 0 ? row[2] : 0);
  }
  const n = t.length;
  const events = new Map();
  const place = (list, kind) => {
    for (const e of Array.isArray(list) ? list : []) {
      if (!isNum(e?.t) || !n) continue;
      // The last bar that starts at or before the event.
      let lo = 0;
      let hi = n - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (t[mid] <= e.t) lo = mid;
        else hi = mid - 1;
      }
      const at = events.get(lo) ?? [];
      at.push({ kind, amount: e.amount, ratio: e.ratio });
      events.set(lo, at);
    }
  };
  place(payload.dividends, "dividend");
  place(payload.splits, "split");
  const baseline = isNum(payload.baseline) ? payload.baseline : c[0];
  // r0..r1 are the regular session's first and last bars: the whole chart,
  // unless the payload marks trading outside regular hours.
  let r0 = 0;
  let r1 = n - 1;
  if (Array.isArray(payload.regular) && isNum(payload.regular[0]) && isNum(payload.regular[1])) {
    const first = t.findIndex((s) => s >= payload.regular[0] && s < payload.regular[1]);
    const last = t.findLastIndex((s) => s >= payload.regular[0] && s < payload.regular[1]);
    if (first >= 0) [r0, r1] = [first, last];
  }
  return { n, t, c, v, events, baseline, r0, r1, hasVolume: v.some((x) => x > 0) };
}

// Change of the regular session's last close (or the close at `index`)
// against the baseline.
export function changeAt(series, index = series.r1) {
  const price = series.c[index];
  const base = series.baseline;
  if (!isNum(price) || !isNum(base) || base === 0) return { price, abs: undefined, pct: undefined, dir: 0 };
  const abs = price - base;
  return { price, abs, pct: abs / base, dir: Math.abs(abs) < 1e-12 ? 0 : Math.sign(abs) };
}

// Change between two bars' closes, whichever order they are given in:
// { from, to, abs, pct, dir }, where from and to are bar positions.
export function changeBetween(series, a, b) {
  const from = Math.min(a, b);
  const to = Math.max(a, b);
  const base = series.c[from];
  const price = series.c[to];
  if (!isNum(price) || !isNum(base) || base === 0) return { from, to, price, abs: undefined, pct: undefined, dir: 0 };
  const abs = price - base;
  return { from, to, price, abs, pct: abs / base, dir: Math.abs(abs) < 1e-12 ? 0 : Math.sign(abs) };
}
