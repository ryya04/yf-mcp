// The price chart widget shown by the showChart tool.
import { PROTOCOL_VERSION, createBridge } from "./bridge.js";
import { changeAt, readResult, toSeries } from "./data.js";
import { draw } from "./draw.js";
import { makeFormat, redMeansUp, strings } from "./format.js";
import { indexAt } from "./scale.js";

const TOOL = "showChart";
const RANGES = ["1d", "5d", "1mo", "3mo", "6mo", "ytd", "1y", "5y", "max"];
const $ = (id) => document.getElementById(id);

const el = {
  root: document.documentElement,
  app: $("app"),
  symbol: $("symbol"),
  name: $("name"),
  price: $("price"),
  currency: $("currency"),
  change: $("change"),
  span: $("span"),
  modes: $("modes"),
  expand: $("expand"),
  expandIcon: $("expand-icon"),
  ranges: $("ranges"),
  plot: $("plot"),
  canvas: document.querySelector("#plot canvas"),
  tip: $("tip"),
  message: $("message"),
  notice: $("notice"),
  foot: $("foot"),
  live: $("live"),
  probe: $("probe"),
};

const state = {
  context: {}, // what the host told us about itself
  capabilities: {},
  args: undefined, // the tool call's arguments
  payload: undefined,
  series: undefined,
  mode: "line",
  hover: undefined,
  geometry: undefined,
  loading: undefined, // the range being fetched
  request: 0,
};

let text = strings(navigator.language);
let format = makeFormat({ locale: navigator.language });
let colors;
let frame = 0;

const locale = () => state.context.locale || navigator.language || "en-US";
const canCallTools = () => Boolean(state.capabilities.serverTools);

// ---- Host context: theme, fonts, locale, size ----------------------------

function applyContext(update) {
  Object.assign(state.context, update);
  const context = state.context;
  if (update.styles?.variables) {
    for (const [name, value] of Object.entries(update.styles.variables)) {
      if (name.startsWith("--") && typeof value === "string") el.root.style.setProperty(name, value);
    }
  }
  if (update.styles?.css?.fonts && !$("host-fonts")) {
    const style = document.createElement("style");
    style.id = "host-fonts";
    style.textContent = update.styles.css.fonts;
    document.head.append(style);
  }
  if (context.theme === "light" || context.theme === "dark") {
    el.root.style.colorScheme = context.theme;
    el.root.dataset.theme = context.theme;
  }
  el.root.lang = locale();
  el.root.dataset.updown = redMeansUp(locale()) ? "red-up" : "green-up";
  text = strings(locale());

  const fixedHeight = typeof context.containerDimensions?.height === "number";
  el.root.classList.toggle("fill", fixedHeight || context.displayMode === "fullscreen");
  const inset = context.safeAreaInsets;
  el.app.style.paddingBottom = inset?.bottom ? `${inset.bottom + 8}px` : "";

  colors = undefined;
  renderAll();
}

// The canvas cannot use CSS variables, so each colour is resolved through a
// hidden element.
function readColors() {
  const read = (token) => {
    el.probe.style.color = `var(${token})`;
    return getComputedStyle(el.probe).color;
  };
  return {
    bg: read("--yf-bg"),
    ink: read("--yf-ink"),
    ink2: read("--yf-ink-2"),
    ink3: read("--yf-ink-3"),
    hairline: read("--yf-hairline"),
    up: read("--yf-up"),
    down: read("--yf-down"),
  };
}

// ---- Static chrome: buttons and their labels ------------------------------

function renderChrome() {
  el.ranges.setAttribute("aria-label", text.range);
  el.modes.setAttribute("aria-label", text.chartType);
  if (!el.ranges.childElementCount) {
    for (const range of RANGES) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn";
      button.dataset.range = range;
      el.ranges.append(button);
    }
  }
  for (const button of el.ranges.children) button.textContent = text.ranges[button.dataset.range];
  for (const button of el.modes.children) button.textContent = text[button.dataset.mode];
  const full = state.context.displayMode === "fullscreen";
  el.expand.setAttribute("aria-label", full ? text.collapse : text.expand);
  el.expand.title = full ? text.collapse : text.expand;
  el.expandIcon.setAttribute(
    "d",
    full ? "M13.5 6.5h-4v-4M2.5 9.5h4v4M9.5 6.5 14 2M6.5 9.5 2 14" : "M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9",
  );
  const modes = state.context.availableDisplayModes;
  el.expand.hidden = !(Array.isArray(modes) && modes.includes("fullscreen") && state.series?.n);
  el.ranges.hidden = !canCallTools();
}

// ---- Rendering -------------------------------------------------------------

function activeRange() {
  return state.loading ?? state.payload?.range ?? state.args?.range ?? "6mo";
}

function renderHeader() {
  const payload = state.payload;
  const series = state.series;
  el.symbol.textContent = payload?.symbol ?? String(state.args?.symbol ?? "").toUpperCase();
  el.name.textContent = payload?.name && payload.name !== payload.symbol ? payload.name : "";
  if (series?.n) {
    const { price, abs, pct, dir } = changeAt(series);
    el.price.textContent = format.price(price);
    el.currency.textContent = payload.currency ?? "";
    const arrow = dir > 0 ? "▲ " : dir < 0 ? "▼ " : "";
    el.change.textContent = abs === undefined ? "" : `${arrow}${format.change(abs, price)} (${format.percent(pct)})`;
    el.change.dataset.dir = String(dir);
    // On a one-day chart the dashed line is the previous close: say so.
    const span = text.spans[payload.range] ?? "";
    el.span.textContent = payload.range === "1d" ? `${span} · ${text.prevClose} ${format.price(series.baseline)}` : span;
  } else {
    el.price.textContent = "";
    el.currency.textContent = "";
    el.change.textContent = "";
    el.span.textContent = "";
  }
  for (const button of el.ranges.children) {
    const range = button.dataset.range;
    button.setAttribute("aria-pressed", String(range === activeRange()));
    if (state.loading === range) button.setAttribute("aria-busy", "true");
    else button.removeAttribute("aria-busy");
  }
  el.modes.hidden = !series?.hasRange;
  for (const button of el.modes.children) button.setAttribute("aria-pressed", String(button.dataset.mode === state.mode));
  el.app.classList.toggle("is-loading", Boolean(state.loading) && Boolean(series?.n));

  const parts = [text.source];
  if (payload?.asOf) parts.push(`${text.asOf} ${format.asOf(payload.asOf)}`);
  parts.push(text.delayed);
  el.foot.textContent = payload ? parts.join(" · ") : "";

  const label = payload ? `${text.chartOf} ${payload.name ?? payload.symbol}. ${text.keys}` : text.loading;
  el.plot.setAttribute("aria-label", label);
}

function renderPlot() {
  frame = 0;
  const rect = el.plot.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return;
  colors ??= readColors();
  const payload = state.payload;
  state.geometry = draw(el.canvas, {
    width: rect.width,
    height: rect.height,
    dpr: Math.min(3, window.devicePixelRatio || 1),
    series: state.series,
    mode: state.series?.hasRange ? state.mode : "line",
    hover: state.hover,
    colors,
    font: getComputedStyle(document.body).fontFamily,
    format,
    interval: payload?.interval,
    timeZone: payload?.timezone,
    showBaseline: payload?.range === "1d",
  });
  renderTip();
}

function schedulePlot() {
  if (!frame) frame = requestAnimationFrame(renderPlot);
}

function renderAll() {
  renderChrome();
  renderHeader();
  schedulePlot();
}

function row(list, term, value) {
  const dt = document.createElement("dt");
  dt.textContent = term;
  const dd = document.createElement("dd");
  dd.textContent = value;
  list.append(dt, dd);
}

function describe(index) {
  const s = state.series;
  const rows = [];
  if (state.mode === "candles" && s.hasRange) {
    rows.push([text.open, format.price(s.o[index])], [text.high, format.price(s.h[index])], [text.low, format.price(s.l[index])]);
  }
  rows.push([text.close, format.price(s.c[index])]);
  if (s.v[index]) rows.push([text.volume, format.volume(s.v[index])]);
  for (const event of s.events.get(index) ?? []) {
    rows.push(event.kind === "dividend" ? [text.dividend, format.amount(event.amount)] : [text.split, String(event.ratio ?? "")]);
  }
  return { when: format.bar(s.t[index]), rows };
}

function renderTip() {
  const s = state.series;
  const g = state.geometry;
  if (!s?.n || !g?.n || !Number.isInteger(state.hover)) {
    el.tip.hidden = true;
    return;
  }
  const { when, rows } = describe(state.hover);
  el.tip.querySelector(".when").textContent = when;
  const list = el.tip.querySelector("dl");
  list.replaceChildren();
  for (const [term, value] of rows) row(list, term, value);
  el.tip.hidden = false;
  // Beside the crosshair, on whichever side has room.
  const x = g.x(state.hover);
  const width = el.tip.offsetWidth;
  const plotWidth = el.plot.clientWidth;
  let left = x + 12;
  if (left + width > plotWidth) left = x - 12 - width;
  el.tip.style.left = `${Math.max(0, Math.min(plotWidth - width, left))}px`;
  // Above the price if there is room, else below it, so the tooltip never
  // sits on the point it describes.
  const y = g.y(state.series.c[state.hover]);
  const height = el.tip.offsetHeight;
  const top = y - height - 14 >= 0 ? y - height - 14 : y + 14;
  el.tip.style.top = `${Math.max(0, Math.min(el.plot.clientHeight - height, top))}px`;
}

function setHover(index, announce) {
  if (index === state.hover) return;
  state.hover = index;
  schedulePlot();
  if (announce && Number.isInteger(index)) {
    const { when, rows } = describe(index);
    el.live.textContent = `${when}: ${rows.map(([term, value]) => `${term} ${value}`).join(", ")}`;
  }
}

function showMessage(message, retry) {
  const [label, button] = el.message.children;
  el.message.hidden = !message;
  label.textContent = message ?? "";
  button.hidden = !retry;
  button.textContent = text.retry;
  button.onclick = retry ?? null;
}

function showNotice(message, retry) {
  const [label, button] = el.notice.children;
  el.notice.hidden = !message;
  label.textContent = message ?? "";
  button.textContent = text.retry;
  button.onclick = retry ?? null;
}

// ---- Data -------------------------------------------------------------------

function setPayload(payload) {
  state.payload = payload;
  state.series = toSeries(payload);
  state.hover = undefined;
  format = makeFormat({ locale: locale(), timeZone: payload.timezone, interval: payload.interval, priceHint: payload.priceHint });
  showNotice();
  showMessage(state.series.n ? undefined : text.noData);
  renderAll();
}

// Handles a result, whether the host pushed it or the widget asked for it.
function accept(result, range) {
  const read = readResult(result);
  if (read.kind === "data") {
    setPayload(read.payload);
    return true;
  }
  if (read.kind === "summary" && canCallTools() && !range) {
    // The host kept only the assistant's text: ask for the rows.
    load(read.summary.range ?? state.args?.range ?? "6mo", { symbol: read.summary.symbol, quiet: true });
    return true;
  }
  fail(read.kind === "error" ? read.message : text.failed, range);
  return false;
}

function fail(message, range) {
  const retry = canCallTools() && (range || state.args?.symbol) ? () => load(range ?? activeRange()) : undefined;
  if (state.series?.n) showNotice(message, retry);
  else showMessage(message, retry);
  renderAll();
}

// Asks the server for another range, through the host. The answer comes back
// to the widget only.
async function load(range, { symbol, quiet } = {}) {
  const target = symbol ?? state.payload?.symbol ?? state.args?.symbol;
  if (!target || !canCallTools()) return;
  const id = ++state.request;
  state.loading = range;
  showNotice();
  if (!state.series?.n) showMessage(text.loading);
  renderAll();
  let ok = false;
  try {
    const result = await bridge.request("tools/call", { name: TOOL, arguments: { symbol: target, range, widget: true } });
    if (id !== state.request) return;
    state.loading = undefined;
    ok = accept(result, range);
  } catch (error) {
    if (id !== state.request) return;
    state.loading = undefined;
    fail(text.failed, range);
  }
  if (ok && !quiet) tellModel();
}

// After the reader changes the view, the assistant is told what is on
// screen, so a follow-up question is about the right chart.
function tellModel() {
  const summary = state.payload?.summary;
  if (!summary || !state.capabilities.updateModelContext) return;
  const { note, ...shown } = summary;
  bridge
    .request("ui/update-model-context", { content: [{ type: "text", text: `The chart widget now shows: ${JSON.stringify(shown)}` }] })
    .catch(() => {});
}

// ---- Input -------------------------------------------------------------------

el.ranges.addEventListener("click", (event) => {
  const range = event.target.closest("button")?.dataset.range;
  if (range && range !== activeRange()) load(range);
});

el.modes.addEventListener("click", (event) => {
  const mode = event.target.closest("button")?.dataset.mode;
  if (!mode || mode === state.mode) return;
  state.mode = mode;
  renderAll();
});

el.expand.addEventListener("click", async () => {
  const mode = state.context.displayMode === "fullscreen" ? "inline" : "fullscreen";
  try {
    const result = await bridge.request("ui/request-display-mode", { mode });
    if (result?.mode) applyContext({ displayMode: result.mode });
  } catch {
    // The host said no; nothing changes.
  }
});

function pointerIndex(event) {
  const g = state.geometry;
  if (!g?.n) return undefined;
  const rect = el.plot.getBoundingClientRect();
  return indexAt(event.clientX - rect.left, g.n, g.left, g.width);
}
el.plot.addEventListener("pointermove", (event) => setHover(pointerIndex(event)));
el.plot.addEventListener("pointerdown", (event) => setHover(pointerIndex(event)));
el.plot.addEventListener("pointerleave", (event) => {
  if (event.pointerType !== "touch") setHover(undefined);
});
el.plot.addEventListener("blur", () => setHover(undefined));
el.plot.addEventListener("keydown", (event) => {
  const n = state.series?.n;
  if (!n) return;
  const at = Number.isInteger(state.hover) ? state.hover : n - 1;
  const jump = event.shiftKey ? 10 : 1;
  let next;
  if (event.key === "ArrowLeft") next = Number.isInteger(state.hover) ? at - jump : n - 1;
  else if (event.key === "ArrowRight") next = Number.isInteger(state.hover) ? at + jump : n - 1;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = n - 1;
  else if (event.key === "Escape") {
    setHover(undefined);
    return;
  } else return;
  event.preventDefault();
  setHover(Math.max(0, Math.min(n - 1, next)), true);
});

new ResizeObserver(schedulePlot).observe(el.plot);

// ---- Host --------------------------------------------------------------------

const bridge = createBridge({
  onNotification(method, params) {
    if (method === "ui/notifications/tool-input") {
      state.args = params.arguments ?? {};
      if (!state.payload) showMessage(text.loading);
      renderAll();
    } else if (method === "ui/notifications/tool-result") {
      accept(params);
    } else if (method === "ui/notifications/tool-cancelled") {
      if (!state.payload) showMessage(text.cancelled);
    } else if (method === "ui/notifications/host-context-changed") {
      applyContext(params);
    }
  },
  onRequest(method) {
    if (method === "ui/resource-teardown") return {};
    return undefined;
  },
});

// The host sizes the frame to what the widget reports.
let reported = 0;
new ResizeObserver(() => {
  if (el.root.classList.contains("fill")) return;
  const height = Math.ceil(el.app.getBoundingClientRect().height);
  if (height && height !== reported) {
    reported = height;
    bridge.notify("ui/notifications/size-changed", { height });
  }
}).observe(el.app);

renderChrome();
renderAll();
showMessage(text.loading);

bridge
  .request("ui/initialize", {
    protocolVersion: PROTOCOL_VERSION,
    appInfo: { name: "yf-mcp chart", version: "1.0.0" },
    appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
  })
  .then((result) => {
    state.capabilities = result.hostCapabilities ?? {};
    applyContext(result.hostContext ?? {});
    bridge.notify("ui/notifications/initialized", {});
  })
  .catch(() => {
    // No host answered. The page stays as it is.
  });
