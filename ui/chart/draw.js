// Draws the chart on a canvas. Everything here is geometry and paint; the
// numbers come from scale.js and time.js.
import { barX, niceTicks, priceDomain } from "./scale.js";
import { timeTicks } from "./time.js";

const AXIS_H = 24; // room for the time labels
const LABEL_PX = 11;
const END = 4; // on a phone, what the dot on the latest price needs at the right edge
const SIDE = 16; // on a phone, what is written inside the plot keeps the page's margin
export const COMPACT_BELOW = 480; // narrower than this, the scale moves inside the plot
const half = (v) => Math.round(v) + 0.5; // a 1px line on the pixel grid

// view: { width, height, dpr, series, dir, hover, select, colors, font,
//         format, interval, timeZone, showBaseline }
// `dir` is the sign of the change the chart shows: it colours the line.
// `select` is a measured stretch, { from, to, dir } in bar positions.
// Returns the geometry the pointer code needs: { left, width, n, ... }.
// Between an old line's height at `at` (0 to 1 across the plot) and a new
// height, `k` of the way there.
export function blend(old, at, to, k) {
  if (!old?.length) return to;
  const pos = at * (old.length - 1);
  const i = Math.floor(pos);
  const from = i >= old.length - 1 ? old[old.length - 1] : old[i] + (old[i + 1] - old[i]) * (pos - i);
  return from + (to - from) * k;
}

// Where a moment falls among bar times `t` (ascending, `n` of them), as a
// position that may lie between two bars, or beyond either end at the bars'
// average spacing: a date from before a chart began sits off to its left.
export function positionOf(t, n, time) {
  if (n < 2) return 0;
  const pace = (t[n - 1] - t[0]) / (n - 1) || 1;
  if (time <= t[0]) return (time - t[0]) / pace;
  if (time >= t[n - 1]) return n - 1 + (time - t[n - 1]) / pace;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= time) lo = mid;
    else hi = mid;
  }
  return lo + (time - t[lo]) / (t[hi] - t[lo] || 1);
}

export function draw(canvas, view) {
  const { width, height, dpr, series, colors, format } = view;
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!series || !series.n) return { left: 0, width, n: 0 };

  const n = series.n;
  ctx.font = `${LABEL_PX}px ${view.font}`;
  ctx.textBaseline = "middle";

  // Price scale, and a right gutter just wide enough for its labels.
  const extra = view.showBaseline ? [series.baseline] : [];
  const [lo, hi] = priceDomain(series, extra);
  const top = 8;
  const bottom = height - AXIS_H;
  // On a narrow screen the plot runs the full width: the scale's labels sit
  // inside it, over their guides, and there are fewer of them.
  const compact = width < COMPACT_BELOW;
  const volumeH = series.hasVolume ? Math.max(compact ? 22 : 28, Math.round((bottom - top) * (compact ? 0.12 : 0.16))) : 0;
  const priceBottom = bottom - (volumeH ? volumeH + 10 : 0);
  const { ticks, decimals } = niceTicks(lo, hi, Math.max(2, Math.min(compact ? 3 : 5, Math.floor((priceBottom - top) / 44))));
  const labels = ticks.map((t) => format.axisPrice(t, decimals));
  // The previous close is named in the gutter too, at the end of its line.
  const baseLabel = view.showBaseline && series.baseline >= lo && series.baseline <= hi ? format.price(series.baseline) : undefined;
  const gutter = compact ? 6 : Math.ceil(Math.max(28, ...[...labels, baseLabel ?? ""].map((l) => ctx.measureText(l).width))) + (baseLabel ? 14 : 10);
  // A label inside the plot: on the surface's colour, so the line passing
  // under it does not cut through the figures.
  // A label inside the plot, at the left: the latest price, at the right,
  // stays clear. It is drawn under the line, and on nothing: the page has no
  // surface of its own, and the host's may not be the colour it names.
  const inside = (label, py, color) => {
    ctx.save();
    ctx.textAlign = "left";
    ctx.fillStyle = color;
    ctx.fillText(label, SIDE, py);
    ctx.restore();
  };
  const later = [];
  // On a phone the line runs from the screen's very edge to its other edge,
  // less the room the latest price's dot needs: the first bar's centre is at
  // 0 and the last one's at width - END, so half a bar hangs off either side.
  const edgeToEdge = compact && n > 1;
  const plotW = edgeToEdge ? ((width - END) * n) / (n - 1) : Math.max(10, width - gutter);
  const left = edgeToEdge ? -plotW / (2 * n) : 0;
  // Where the guides and the axis run: the plot's width, which on a phone
  // is the screen's.
  const lineFrom = edgeToEdge ? 0 : left;
  const lineTo = edgeToEdge ? width : left + plotW;
  const y = (v) => top + ((hi - v) / (hi - lo)) * (priceBottom - top);
  const x = (i) => barX(i, n, left, plotW);
  const step = plotW / n;

  // Guides and price labels: recessive, behind the data.
  ctx.lineWidth = 1;
  ctx.strokeStyle = colors.hairline;
  ctx.fillStyle = colors.ink3;
  ctx.textAlign = "left";
  const baseY = baseLabel === undefined ? undefined : half(y(series.baseline));
  // On the way from another range, the scale glides too: a guide sits
  // between where its price was on the old scale and where it is on the
  // new one. The old scale's guides fade out as this one's fade in.
  const was = view.morph?.scale;
  const glide = was ? view.morph.k : 1;
  const yOn = (v, low, high) => top + ((high - v) / (high - low)) * (priceBottom - top);
  const guideY = (v) => (was ? yOn(v, was.lo, was.hi) + (y(v) - yOn(v, was.lo, was.hi)) * glide : y(v));
  const guide = (value, label, alpha) => {
    const py = half(guideY(value));
    if (alpha <= 0.02 || py < top - 1 || py > priceBottom + 1) return;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(lineFrom, py);
    ctx.lineTo(lineTo, py);
    ctx.stroke();
    // A label gives way to the previous close's when the two would touch.
    if (baseY === undefined || Math.abs(py - baseY) > 16) {
      // Inside the plot it sits just above its guide (below, at the very top).
      if (compact) inside(label, py - 8 < top ? py + 9 : py - 8, colors.ink3);
      else ctx.fillText(label, left + plotW + 8, py);
    }
    ctx.globalAlpha = 1;
  };
  if (was && glide < 1) was.ticks.forEach((t, k) => guide(t, was.labels[k], 1 - glide));
  ticks.forEach((t, k) => guide(t, labels[k], glide));

  // Volume, in its own band under the prices.
  // On the way from another range the old bars fade out as these fade in.
  const fade = view.morph ? view.morph.k : 1;
  const volume = [];
  if (volumeH) {
    let max = 0;
    for (let i = 0; i < n; i++) if (series.v[i] > max) max = series.v[i];
    const w = Math.max(1, Math.min(14, Math.floor(step * 0.7)));
    for (let i = 0; i < n; i++) {
      if (!series.v[i]) continue;
      volume.push([Math.round(x(i) - w / 2), Math.max(1, (series.v[i] / max) * volumeH), w]);
    }
  }
  ctx.fillStyle = colors.ink3;
  for (const [bars, alpha] of [
    [fade < 1 ? (view.morph.volume ?? []) : [], 1 - fade],
    [volume, fade],
  ]) {
    ctx.globalAlpha = 0.3 * alpha;
    for (const [bx, h, w] of bars) ctx.fillRect(bx, bottom - h, w, h);
  }
  ctx.globalAlpha = 1;

  // The previous close, on a one-day chart.
  if (baseLabel !== undefined) {
    const py = baseY;
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = colors.ink3;
    ctx.beginPath();
    ctx.moveTo(lineFrom, py);
    // On a phone its price sits on the line itself: the dashes stop at it.
    ctx.lineTo(compact ? width - SIDE - Math.ceil(ctx.measureText(baseLabel).width) - 12 : lineTo, py);
    ctx.stroke();
    ctx.restore();
    // Its price, on a tab at the end of the line, a step stronger than the
    // scale's own labels.
    const w = Math.ceil(ctx.measureText(baseLabel).width) + 8;
    const tab = () => {
      const at = compact ? width - w - SIDE : left + plotW + 4;
      ctx.fillStyle = colors.wash;
      ctx.beginPath();
      ctx.roundRect(at, py - 9, w, 18, 4);
      ctx.fill();
      ctx.fillStyle = colors.ink2;
      ctx.textAlign = "left";
      ctx.fillText(baseLabel, at + 4, py);
    };
    if (compact) later.push(tab);
    else tab();
  }

  // The line takes the colour of the change it shows, with a wash of it
  // underneath. Trading outside regular hours is drawn in grey, without one.
  const settled = series.c.map(y);
  // On the way from another range's line: each point starts at the height
  // the old line had at the same place across the plot.
  const py = view.morph ? settled.map((v, i) => blend(view.morph.py, n > 1 ? i / (n - 1) : 0, v, view.morph.k)) : settled;
  const slopes = tangents(py);
  const path = (from, to) => curve(ctx, x, py, slopes, from, to);
  // On a phone the latest price's dot sits a little in from the edge so that
  // it is whole. The line and its wash carry on level to the edge itself, so
  // no strip of the screen is left bare beside them.
  const tail = (i) => {
    if (edgeToEdge) ctx.lineTo(width, py[i]);
  };
  const r0 = series.r0;
  const r1 = series.r1;
  const tone = view.dir > 0 ? colors.up : view.dir < 0 ? colors.down : colors.ink;
  if (r1 > r0) {
    ctx.beginPath();
    path(r0, r1);
    if (r1 === n - 1) tail(r1);
    ctx.lineTo(r1 === n - 1 && edgeToEdge ? width : x(r1), priceBottom);
    ctx.lineTo(x(r0), priceBottom);
    ctx.closePath();
    const wash = ctx.createLinearGradient(0, top, 0, priceBottom);
    wash.addColorStop(0, withAlpha(tone, 0.22));
    wash.addColorStop(1, withAlpha(tone, 0));
    ctx.fillStyle = wash;
    ctx.fill();
  }
  ctx.lineWidth = 1.75;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  for (const [from, to, stroke] of [
    [0, r0, colors.ink3],
    [r1, n - 1, colors.ink3],
    [r0, r1, tone],
  ]) {
    if (to <= from) continue;
    ctx.beginPath();
    path(from, to);
    if (to === n - 1) tail(to);
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
  // The scale's labels, over the line where they sit inside the plot.
  for (const paint of later) paint();
  // The last price, marked.
  // (Without its ring there: it would cut the line that runs on past it.)
  dot(ctx, x(n - 1), py[n - 1], 3, r1 === n - 1 ? tone : colors.ink3, edgeToEdge ? undefined : colors.bg);

  // Time axis.
  ctx.lineWidth = 1;
  ctx.strokeStyle = colors.hairline;
  ctx.beginPath();
  ctx.moveTo(lineFrom, half(bottom));
  ctx.lineTo(lineTo, half(bottom));
  ctx.stroke();
  ctx.fillStyle = colors.ink3;
  ctx.textBaseline = "middle";
  const marks = timeTicks(series.t, { timeZone: view.timeZone, interval: view.interval, maxTicks: Math.max(2, Math.floor(plotW / 84)) });
  // On the way from another range the dates glide as the scale does: a date
  // sits between where its moment was across the old plot and where it is
  // across this one, so a longer range's dates come in from the side while
  // the old ones close up and fade.
  const then = view.morph?.axis;
  const turn = then ? view.morph.k : 1;
  const xNow = (time) => barX(positionOf(series.t, n, time), n, left, plotW);
  const xThen = (time) => barX(positionOf(then.t, then.n, time), then.n, then.left, then.width);
  const labelY = bottom + AXIS_H / 2 + 1;
  ctx.textAlign = "left";
  if (then && turn < 1) {
    ctx.globalAlpha = 1 - turn;
    for (const old of then.labels) ctx.fillText(old.text, old.lx + (xNow(old.time) - xThen(old.time)) * turn, labelY);
  }
  const drawn = [];
  let lastRight = -Infinity;
  ctx.globalAlpha = turn;
  for (const mark of marks) {
    const text = format.tick(series.t[mark.index], mark.level);
    const w = ctx.measureText(text).width;
    // A label starts at its bar; near the right edge it is pulled back in.
    const edge = compact ? SIDE : 0;
    const lx = Math.max(edge, Math.min(x(mark.index) - step / 2, width - edge - w));
    if (lx < lastRight + 10) continue;
    const time = series.t[mark.index];
    ctx.fillText(text, then && turn < 1 ? lx + (xThen(time) - xNow(time)) * (1 - turn) : lx, labelY);
    drawn.push({ time, text, lx });
    lastRight = lx + w;
  }
  ctx.globalAlpha = 1;

  // Dividends and splits: small marks on the axis. A ring is a dividend, a
  // filled dot a split; the tooltip says which.
  // Dividends too many to tell apart are left to the tooltip.
  const dividends = [...series.events.values()].filter((list) => !list.some((e) => e.kind === "split")).length;
  const crowded = dividends * 16 > plotW;
  const markR = 3.5;
  const dots = [];
  for (const [index, list] of series.events) {
    const split = list.some((e) => e.kind === "split");
    if (!split && crowded) continue;
    dots.push([x(index), split]);
  }
  // They fade as the volume does on a change of range.
  for (const [marks, alpha] of [
    [fade < 1 ? (view.morph.dots ?? []) : [], 1 - fade],
    [dots, fade],
  ]) {
    ctx.globalAlpha = alpha;
    for (const [cx, split] of marks) {
      ctx.beginPath();
      ctx.arc(cx, half(bottom), markR, 0, Math.PI * 2);
      ctx.fillStyle = split ? colors.ink2 : colors.bg;
      ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = colors.ink2;
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  // A measured stretch: its two ends, and a wash of the direction's colour
  // between them.
  const select = view.select;
  const hover = select ? undefined : view.hover;
  if (select && select.from >= 0 && select.to < n && select.from < select.to) {
    const tone = select.dir > 0 ? colors.up : select.dir < 0 ? colors.down : colors.ink3;
    ctx.fillStyle = withAlpha(tone, 0.26);
    ctx.beginPath();
    path(select.from, select.to);
    ctx.lineTo(x(select.to), priceBottom);
    ctx.lineTo(x(select.from), priceBottom);
    ctx.closePath();
    ctx.fill();
    ctx.save();
    ctx.setLineDash([2, 3]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = colors.ink2;
    for (const i of [select.from, select.to]) {
      ctx.beginPath();
      ctx.moveTo(half(x(i)), top);
      ctx.lineTo(half(x(i)), bottom);
      ctx.stroke();
    }
    ctx.restore();
    for (const i of [select.from, select.to]) dot(ctx, x(i), py[i], 4, tone, colors.bg);
  }

  // Crosshair.
  if (Number.isInteger(hover) && hover >= 0 && hover < n) {
    const cx = half(x(hover));
    ctx.lineWidth = 1;
    ctx.strokeStyle = colors.ink3;
    ctx.beginPath();
    ctx.moveTo(cx, top);
    ctx.lineTo(cx, bottom);
    ctx.stroke();
    dot(ctx, x(hover), py[hover], 4, hover >= r0 && hover <= r1 ? tone : colors.ink3, colors.bg);
  }

  return { left, width: plotW, n, top, bottom, priceBottom, x, y, py: settled, scale: { lo, hi, ticks, labels }, axis: { t: series.t, n, left, width: plotW, labels: drawn }, volume, dots };
}

// The line is drawn as a smooth curve through every price. These are the
// slopes it passes each point with (bars are evenly spaced, so in y per
// bar): level at a peak or a trough, so the curve never rises above or dips
// below the prices it joins.
export function tangents(py) {
  const n = py.length;
  const m = new Array(n).fill(0);
  if (n < 2) return m;
  m[0] = py[1] - py[0];
  m[n - 1] = py[n - 1] - py[n - 2];
  for (let i = 1; i < n - 1; i++) {
    const before = py[i] - py[i - 1];
    const after = py[i + 1] - py[i];
    m[i] = before * after > 0 ? (2 * before * after) / (before + after) : 0;
  }
  return m;
}

// Adds the curve from bar `from` to bar `to` to the current path.
function curve(ctx, x, py, m, from, to) {
  ctx.moveTo(x(from), py[from]);
  for (let i = from; i < to; i++) {
    const third = (x(i + 1) - x(i)) / 3;
    ctx.bezierCurveTo(x(i) + third, py[i] + m[i] / 3, x(i + 1) - third, py[i + 1] - m[i + 1] / 3, x(i + 1), py[i + 1]);
  }
}

// A marker with a ring of the surface colour, so it reads over the line.
function dot(ctx, cx, cy, r, fill, ring) {
  if (ring) {
    ctx.beginPath();
    ctx.arc(cx, cy, r + 2, 0, Math.PI * 2);
    ctx.fillStyle = ring;
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

// The same colour at another opacity. Computed colours come as rgb() or
// rgba(); anything else is left as it is.
export function withAlpha(color, alpha) {
  const parts = /^rgba?\(([^)]+)\)$/.exec(String(color).trim())?.[1].split(/[\s,/]+/).filter(Boolean);
  if (!parts || parts.length < 3) return alpha === 0 ? "rgba(0,0,0,0)" : color;
  return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha})`;
}
