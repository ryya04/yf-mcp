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

const isPayload = (p) => p && typeof p === "object" && p.v === 1 && Array.isArray(p.rows);

// One tool result is one of:
//   { kind: "data", payload }   rows to draw
//   { kind: "summary", summary } the assistant's summary only: the widget
//                                has to ask for its rows
//   { kind: "error", message }
export function readResult(result) {
  const text = firstText(result);
  if (result?.isError) return { kind: "error", message: errorLine(text) };
  const fromMeta = result?._meta?.[META_KEY];
  if (isPayload(fromMeta)) return { kind: "data", payload: fromMeta };
  const json = text === undefined ? undefined : parse(text);
  if (isPayload(json)) return { kind: "data", payload: json };
  if (json && typeof json === "object" && typeof json.symbol === "string") return { kind: "summary", summary: json };
  return { kind: "error", message: "The chart data could not be read." };
}

// Column arrays, with rows that have no close left out, and each dividend
// and split tied to the bar it falls in.
export function toSeries(payload) {
  const t = [];
  const o = [];
  const h = [];
  const l = [];
  const c = [];
  const v = [];
  for (const row of payload.rows) {
    if (!Array.isArray(row) || !isNum(row[0]) || !isNum(row[4])) continue;
    t.push(row[0]);
    c.push(row[4]);
    o.push(isNum(row[1]) ? row[1] : row[4]);
    h.push(isNum(row[2]) ? Math.max(row[2], row[4]) : row[4]);
    l.push(isNum(row[3]) ? Math.min(row[3], row[4]) : row[4]);
    v.push(isNum(row[5]) && row[5] > 0 ? row[5] : 0);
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
  return { n, t, o, h, l, c, v, events, baseline, hasVolume: v.some((x) => x > 0), hasRange: h.some((x, i) => x !== l[i]) };
}

// Change of the last close (or the close at `index`) against the baseline.
export function changeAt(series, index = series.n - 1) {
  const price = series.c[index];
  const base = series.baseline;
  if (!isNum(price) || !isNum(base) || base === 0) return { price, abs: undefined, pct: undefined, dir: 0 };
  const abs = price - base;
  return { price, abs, pct: abs / base, dir: Math.abs(abs) < 1e-12 ? 0 : Math.sign(abs) };
}
