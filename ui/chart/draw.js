// Draws the chart on a canvas. Everything here is geometry and paint; the
// numbers come from scale.js and time.js.
import { barX, niceTicks, priceDomain } from "./scale.js";
import { timeTicks } from "./time.js";

const AXIS_H = 24; // room for the time labels
const LABEL_PX = 11;
const half = (v) => Math.round(v) + 0.5; // a 1px line on the pixel grid

// view: { width, height, dpr, series, mode, hover, colors, font, format,
//         interval, timeZone, showBaseline }
// Returns the geometry the pointer code needs: { left, width, n }.
export function draw(canvas, view) {
  const { width, height, dpr, series, mode, colors, format } = view;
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
  const [lo, hi] = priceDomain(series, mode, extra);
  const top = 8;
  const bottom = height - AXIS_H;
  const volumeH = series.hasVolume ? Math.max(28, Math.round((bottom - top) * 0.16)) : 0;
  const priceBottom = bottom - (volumeH ? volumeH + 10 : 0);
  const { ticks, decimals } = niceTicks(lo, hi, Math.max(2, Math.min(5, Math.floor((priceBottom - top) / 44))));
  const labels = ticks.map((t) => format.axisPrice(t, decimals));
  const gutter = Math.ceil(Math.max(28, ...labels.map((l) => ctx.measureText(l).width))) + 10;
  const left = 0;
  const plotW = Math.max(10, width - gutter - left);
  const y = (v) => top + ((hi - v) / (hi - lo)) * (priceBottom - top);
  const x = (i) => barX(i, n, left, plotW);
  const step = plotW / n;

  // Guides and price labels: recessive, behind the data.
  ctx.lineWidth = 1;
  ctx.strokeStyle = colors.hairline;
  ctx.fillStyle = colors.ink3;
  ctx.textAlign = "left";
  ticks.forEach((t, k) => {
    const py = half(y(t));
    ctx.beginPath();
    ctx.moveTo(left, py);
    ctx.lineTo(left + plotW, py);
    ctx.stroke();
    ctx.fillText(labels[k], left + plotW + 8, py);
  });

  // Volume, in its own band under the prices.
  if (volumeH) {
    let max = 0;
    for (let i = 0; i < n; i++) if (series.v[i] > max) max = series.v[i];
    const w = Math.max(1, Math.min(14, Math.floor(step * 0.7)));
    for (let i = 0; i < n; i++) {
      if (!series.v[i]) continue;
      const h = Math.max(1, (series.v[i] / max) * volumeH);
      if (mode === "candles") {
        ctx.globalAlpha = 0.45;
        ctx.fillStyle = series.c[i] >= series.o[i] ? colors.up : colors.down;
      } else {
        ctx.globalAlpha = 0.3;
        ctx.fillStyle = colors.ink3;
      }
      ctx.fillRect(Math.round(x(i) - w / 2), bottom - h, w, h);
    }
    ctx.globalAlpha = 1;
  }

  // The previous close, on a one-day chart.
  if (view.showBaseline && series.baseline >= lo && series.baseline <= hi) {
    const py = half(y(series.baseline));
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = colors.ink3;
    ctx.beginPath();
    ctx.moveTo(left, py);
    ctx.lineTo(left + plotW, py);
    ctx.stroke();
    ctx.restore();
  }

  if (mode === "candles") {
    const w = Math.max(1, Math.min(14, Math.floor(step * 0.7)));
    for (let i = 0; i < n; i++) {
      const up = series.c[i] >= series.o[i];
      const cx = Math.round(x(i));
      ctx.fillStyle = up ? colors.up : colors.down;
      const yh = y(series.h[i]);
      const yl = y(series.l[i]);
      ctx.fillRect(cx, Math.round(yh), 1, Math.max(1, Math.round(yl) - Math.round(yh)));
      const yo = y(series.o[i]);
      const yc = y(series.c[i]);
      const bodyTop = Math.round(Math.min(yo, yc));
      ctx.fillRect(cx - Math.floor(w / 2), bodyTop, w, Math.max(1, Math.round(Math.max(yo, yc)) - bodyTop));
    }
  } else {
    // One neutral line, with a faint wash under it.
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      if (i === 0) ctx.moveTo(x(i), y(series.c[i]));
      else ctx.lineTo(x(i), y(series.c[i]));
    }
    if (n > 1) {
      ctx.save();
      ctx.lineTo(x(n - 1), priceBottom);
      ctx.lineTo(x(0), priceBottom);
      ctx.closePath();
      const wash = ctx.createLinearGradient(0, top, 0, priceBottom);
      wash.addColorStop(0, withAlpha(colors.ink, 0.1));
      wash.addColorStop(1, withAlpha(colors.ink, 0));
      ctx.fillStyle = wash;
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        if (i === 0) ctx.moveTo(x(i), y(series.c[i]));
        else ctx.lineTo(x(i), y(series.c[i]));
      }
    }
    ctx.lineWidth = 1.75;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = colors.ink;
    ctx.stroke();
    // The last price, marked.
    dot(ctx, x(n - 1), y(series.c[n - 1]), 3, colors.ink, colors.bg);
  }

  // Time axis.
  ctx.lineWidth = 1;
  ctx.strokeStyle = colors.hairline;
  ctx.beginPath();
  ctx.moveTo(left, half(bottom));
  ctx.lineTo(left + plotW, half(bottom));
  ctx.stroke();
  ctx.fillStyle = colors.ink3;
  ctx.textBaseline = "middle";
  const marks = timeTicks(series.t, { timeZone: view.timeZone, interval: view.interval, maxTicks: Math.max(2, Math.floor(plotW / 84)) });
  let lastRight = -Infinity;
  for (const mark of marks) {
    const text = format.tick(series.t[mark.index], mark.level);
    const w = ctx.measureText(text).width;
    // A label starts at its bar; near the right edge it is pulled back in.
    const lx = Math.min(x(mark.index) - step / 2, left + plotW - w);
    if (lx < lastRight + 10) continue;
    ctx.textAlign = "left";
    ctx.fillText(text, Math.max(left, lx), bottom + AXIS_H / 2 + 1);
    lastRight = Math.max(left, lx) + w;
  }

  // Dividends and splits: small marks on the axis. A ring is a dividend, a
  // filled dot a split; the tooltip says which.
  const markR = series.events.size > 12 ? 2 : 3.5;
  for (const [index, list] of series.events) {
    const cx = x(index);
    const split = list.some((e) => e.kind === "split");
    ctx.beginPath();
    ctx.arc(cx, half(bottom), markR, 0, Math.PI * 2);
    ctx.fillStyle = split ? colors.ink2 : colors.bg;
    ctx.fill();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = colors.ink2;
    ctx.stroke();
  }

  // Crosshair.
  const hover = view.hover;
  if (Number.isInteger(hover) && hover >= 0 && hover < n) {
    const cx = half(x(hover));
    ctx.lineWidth = 1;
    ctx.strokeStyle = colors.ink3;
    ctx.beginPath();
    ctx.moveTo(cx, top);
    ctx.lineTo(cx, bottom);
    ctx.stroke();
    if (mode !== "candles") dot(ctx, x(hover), y(series.c[hover]), 4, colors.ink, colors.bg);
  }

  return { left, width: plotW, n, top, bottom, x, y };
}

// A marker with a ring of the surface colour, so it reads over the line.
function dot(ctx, cx, cy, r, fill, ring) {
  ctx.beginPath();
  ctx.arc(cx, cy, r + 2, 0, Math.PI * 2);
  ctx.fillStyle = ring;
  ctx.fill();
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
