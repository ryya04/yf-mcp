// The price chart widget shown by the showChart tool.
import { PROTOCOL_VERSION, createBridge } from "./bridge.js";
import { changeAt, changeBetween, readResult, toSeries } from "./data.js";
import { COMPACT_BELOW, draw } from "./draw.js";
import { language, makeFormat, redMeansUp, strings, STAT_KEYS } from "./format.js";
import { indexAt } from "./scale.js";

// The tool the widget loads another range with: one the assistant never sees.
const TOOL = "showChartData";
const ROUND_THE_CLOCK = ["CRYPTOCURRENCY", "CURRENCY", "FUTURE"];
const RANGES = ["1d", "5d", "1mo", "3mo", "6mo", "ytd", "1y", "5y", "max"];
const $ = (id) => document.getElementById(id);

const el = {
  root: document.documentElement,
  app: $("app"),
  name: $("name"),
  facts: $("facts"),
  price: $("price"),
  change: $("change"),
  span: $("span"),
  extended: $("extended"),
  expand: $("expand"),
  expandIcon: $("expand-icon"),
  ranges: $("ranges"),
  plot: $("plot"),
  canvas: document.querySelector("#plot canvas"),
  tip: $("tip"),
  message: $("message"),
  notice: $("notice"),
  stats: $("stats"),
  foot: $("foot"),
  live: $("live"),
  probe: $("probe"),
};

const state = {
  context: {}, // what the host told us about itself
  capabilities: {},
  ready: false, // the host has answered ui/initialize
  args: undefined, // the tool call's arguments
  payload: undefined,
  series: undefined,
  marketCap: undefined, // { symbol, value }: sent with the first result only
  facts: undefined, // { symbol, values }: today's figures, sent the same way
  closed: false, // the host is taking the page down
  morph: undefined, // { py, scale, start } while the line moves to a new range's shape
  rest: undefined, // { py, scale }: the line and its scale as last drawn at rest
  failed: false, // nothing could be shown: the figures' row gives up its place
  hover: undefined,
  select: undefined, // a measured stretch: { a, b } bar positions
  anchor: undefined, // where a keyboard measurement starts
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
  // A host may send a fixed height on the way into full screen and only the
  // display mode on the way out: the height it sent before no longer holds.
  if (update.displayMode !== undefined && update.containerDimensions === undefined) delete state.context.containerDimensions;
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
  // The words are English or Japanese, whatever the locale: say which.
  el.root.lang = language(locale());
  el.root.dataset.updown = redMeansUp(locale()) ? "red-up" : "green-up";
  text = strings(locale());
  if (update.locale !== undefined) buildFormat();

  const fixedHeight = typeof context.containerDimensions?.height === "number";
  const wasFill = el.root.classList.contains("fill");
  const fill = fixedHeight || context.displayMode === "fullscreen";
  el.root.classList.toggle("fill", fill);
  // Back from a fixed height, the host needs the widget's own height again.
  if (wasFill && !fill) reportSize(true);
  const inset = context.safeAreaInsets;
  el.app.style.paddingBottom = inset?.bottom ? `${inset.bottom + 8}px` : "";

  colors = undefined;
  renderAll();
}

// The canvas cannot use CSS variables, so each colour is resolved through a
// hidden element, then painted and read back: a host may give its colours
// in any notation (oklch, color-mix), and the drawing code wants rgba.
const scratch = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
function readColors() {
  const read = (token) => {
    el.probe.style.color = `var(${token})`;
    scratch.clearRect(0, 0, 1, 1);
    scratch.fillStyle = getComputedStyle(el.probe).color;
    scratch.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = scratch.getImageData(0, 0, 1, 1).data;
    return `rgba(${r}, ${g}, ${b}, ${Number((a / 255).toFixed(3))})`;
  };
  return {
    bg: read("--yf-bg"),
    ink: read("--yf-ink"),
    ink2: read("--yf-ink-2"),
    ink3: read("--yf-ink-3"),
    hairline: read("--yf-hairline"),
    wash: read("--yf-wash"),
    up: read("--yf-up"),
    down: read("--yf-down"),
  };
}

// ---- Static chrome: buttons and their labels ------------------------------

function renderChrome() {
  el.ranges.setAttribute("aria-label", text.range);
  el.plot.setAttribute("aria-roledescription", text.chart);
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
  const full = state.context.displayMode === "fullscreen";
  el.expand.setAttribute("aria-label", full ? text.collapse : text.expand);
  el.expand.title = full ? text.collapse : text.expand;
  el.expandIcon.setAttribute(
    "d",
    full ? "M13.5 6.5h-4v-4M2.5 9.5h4v4M9.5 6.5 14 2M6.5 9.5 2 14" : "M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9",
  );
  const modes = state.context.availableDisplayModes;
  el.expand.hidden = !(Array.isArray(modes) && modes.includes("fullscreen") && state.series?.n);
  // Shown from the first paint, so the page does not grow when the host
  // answers; taken away only once the host has said it cannot fetch.
  el.ranges.hidden = state.ready && !canCallTools();
}

// ---- Rendering -------------------------------------------------------------

function activeRange() {
  return state.loading ?? state.payload?.range ?? state.args?.range ?? "6mo";
}

// What the change is measured over, in words.
function spanText() {
  const { payload, series } = state;
  if (payload.range === "max") return text.since(format.month(series.t[0]));
  if (payload.range !== "1d") return text.spans[payload.range] ?? "";
  // On a one-day chart the dashed line is the previous close: say so.
  const last = series.t[series.r1];
  const day = ROUND_THE_CLOCK.includes(payload.instrumentType)
    ? text.day24
    : format.sameDay(last, Date.now() / 1000)
      ? text.spans["1d"]
      : format.day(last);
  return `${day} · ${text.prevClose} ${format.price(series.baseline)}`;
}

const arrow = (dir) => (dir > 0 ? "▲ " : dir < 0 ? "▼ " : "");
const changeText = ({ abs, pct, dir, price }) =>
  abs === undefined ? "" : `${arrow(dir)}${format.change(abs, price)} (${format.percent(pct)})`;

function renderHeader() {
  const payload = state.payload;
  const series = state.series;
  const symbol = payload?.symbol ?? String(state.args?.symbol ?? "").toUpperCase();
  el.name.textContent = payload?.name ?? symbol;
  const facts = [];
  if (payload) {
    if (payload.name && payload.name !== symbol) facts.push(symbol);
    // Yahoo's name for where crypto and currencies trade says nothing.
    if (payload.exchange && !ROUND_THE_CLOCK.includes(payload.instrumentType)) facts.push(payload.exchange);
    if (state.marketCap?.symbol === symbol) facts.push(text.marketCap(format.cap(state.marketCap.value, payload.currency)));
    if (payload.currency) facts.push(payload.currency);
  }
  el.facts.textContent = facts.join(" · ");
  renderQuote();
  for (const button of el.ranges.children) {
    const range = button.dataset.range;
    button.setAttribute("aria-pressed", String(range === activeRange()));
    if (state.loading === range) button.setAttribute("aria-busy", "true");
    else button.removeAttribute("aria-busy");
  }
  el.app.classList.toggle("is-loading", Boolean(state.loading) && Boolean(series?.n));

  const parts = [text.source];
  if (payload?.asOf) parts.push(text.asOf(format.asOf(payload.asOf)));
  parts.push(text.delayed);
  el.foot.textContent = payload ? parts.join(" · ") : "";

  const name = String(payload?.name ?? symbol).replace(/[.。]+$/, "");
  el.plot.setAttribute("aria-label", payload ? `${text.chartOf(name)} ${text.keys}` : text.loading);
}

// On a phone the page is narrow, and a readout floating over the plot would
// cover the line under the finger.
const compact = () => el.plot.clientWidth > 0 && el.plot.clientWidth < COMPACT_BELOW;

// The price line of the heading. On a phone it is also the readout: while a
// point is touched it shows that point, and while a stretch is measured, the
// change across it.
function renderQuote() {
  const series = state.series;
  if (!series?.n) {
    el.price.textContent = "";
    el.change.textContent = "";
    el.span.textContent = "";
    el.extended.textContent = "";
    return;
  }
  const measured = compact() ? selection() : undefined;
  const at = compact() && !measured && Number.isInteger(state.hover) ? state.hover : undefined;
  const change = measured ?? changeAt(series, at);
  el.price.textContent = format.price(measured ? series.c[measured.to] : change.price);
  el.change.textContent = changeText(change);
  el.change.dataset.dir = String(change.dir);
  if (measured) el.span.textContent = format.between(series.t[measured.from], series.t[measured.to]);
  else if (at !== undefined) el.span.textContent = describe(at).when;
  else el.span.textContent = spanText();
  // Trading after the close, against that close.
  const after = !measured && at === undefined && series.r1 < series.n - 1 ? changeBetween(series, series.r1, series.n - 1) : undefined;
  el.extended.textContent = after?.abs === undefined ? "" : `${text.afterHours} ${format.price(after.price)} (${format.percent(after.pct)})`;
}

// The measured stretch as the drawing code wants it.
function selection() {
  const s = state.series;
  if (!state.select || !s?.n) return undefined;
  const change = changeBetween(s, state.select.a, state.select.b);
  return change.from === change.to ? undefined : change;
}

function renderPlot() {
  frame = 0;
  const rect = el.plot.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return;
  colors ??= readColors();
  const payload = state.payload;
  // One price is not a chart: the message says so instead.
  const series = state.series?.n > 1 ? state.series : undefined;
  // How far a change of range has come: quick at first, easing to rest.
  const elapsed = state.morph ? Math.min(1, (performance.now() - state.morph.start) / MORPH_MS) : 1;
  const eased = 1 - (1 - elapsed) ** 3;
  state.geometry = draw(el.canvas, {
    width: rect.width,
    height: rect.height,
    dpr: Math.min(3, window.devicePixelRatio || 1),
    series,
    dir: series ? changeAt(series).dir : 0,
    hover: state.hover,
    select: selection(),
    colors,
    font: getComputedStyle(document.body).fontFamily,
    format,
    interval: payload?.interval,
    timeZone: payload?.timezone,
    showBaseline: payload?.range === "1d",
    morph: state.morph && { ...state.morph, k: eased },
  });
  // The next range starts from this line, where it has come to rest.
  if (!state.morph) state.rest = state.geometry?.py && (({ py, scale, axis, volume, dots }) => ({ py, scale, axis, volume, dots }))(state.geometry);
  if (state.morph) {
    if (eased >= 1) state.morph = undefined;
    schedulePlot();
  }
  renderTip();
}

function schedulePlot() {
  if (!frame) frame = requestAnimationFrame(renderPlot);
}

// Today's figures and the year's range. They do not follow the range on
// show. The row keeps its place while the first figures are on their way,
// and goes when a chart turns out to have none.
function renderStats() {
  const facts = state.payload && state.facts?.symbol === state.payload.symbol ? state.facts.values : undefined;
  el.stats.hidden = state.failed || (Boolean(state.payload) && !facts);
  el.stats.replaceChildren();
  for (const key of facts ? STAT_KEYS : []) {
    const cell = document.createElement("div");
    const dt = document.createElement("dt");
    dt.textContent = text.stats[key];
    const dd = document.createElement("dd");
    dd.textContent = format.stat(key, facts[key]);
    cell.append(dt, dd);
    el.stats.append(cell);
  }
}

function renderAll() {
  renderChrome();
  renderHeader();
  renderStats();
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
  const rows = [[text.close, format.price(s.c[index])]];
  if (s.v[index]) rows.push([text.volume, format.volume(s.v[index])]);
  for (const event of s.events.get(index) ?? []) {
    rows.push(event.kind === "dividend" ? [text.dividend, format.amount(event.amount)] : [text.split, String(event.ratio ?? "")]);
  }
  const session = index < s.r0 ? text.preMarket : index > s.r1 ? text.afterHours : undefined;
  return { when: session ? `${format.bar(s.t[index])} · ${session}` : format.bar(s.t[index]), rows };
}

// Puts the tooltip beside (or, for a measurement, over) the bars it is
// about, inside the plot, and clear of the line where there is room.
function placeTip(x0, x1) {
  const g = state.geometry;
  const width = el.tip.offsetWidth;
  const height = el.tip.offsetHeight;
  const right = g.left + g.width;
  let left;
  if (x0 === x1) {
    left = x0 + 12;
    if (left + width > right) left = x0 - 12 - width;
  } else {
    left = (x0 + x1) / 2 - width / 2;
  }
  left = Math.max(g.left, Math.min(right - width, left));
  // At the top, unless the line passes under it there and the foot of the
  // price area is free.
  const from = indexAt(left, g.n, g.left, g.width);
  const to = indexAt(left + width, g.n, g.left, g.width);
  let highest = Infinity;
  let lowest = -Infinity;
  for (let i = from; i <= to; i++) {
    const y = g.y(state.series.c[i]);
    if (y < highest) highest = y;
    if (y > lowest) lowest = y;
  }
  const foot = g.priceBottom - height;
  const top = highest > height + 4 || lowest > foot - 4 ? 0 : foot;
  el.tip.style.left = `${left}px`;
  el.tip.style.top = `${Math.max(0, top)}px`;
}

function renderTip() {
  const s = state.series;
  const g = state.geometry;
  const measured = selection();
  renderQuote();
  if (!s?.n || !g?.n || (!measured && !Number.isInteger(state.hover)) || compact()) {
    el.tip.hidden = true;
    return;
  }
  const delta = el.tip.querySelector(".delta");
  const list = el.tip.querySelector("dl");
  list.replaceChildren();
  el.tip.classList.toggle("measure", Boolean(measured));
  if (measured) {
    delta.textContent = changeText(measured);
    delta.dataset.dir = String(measured.dir);
    el.tip.querySelector(".when").textContent = format.between(s.t[measured.from], s.t[measured.to]);
  } else {
    const { when, rows } = describe(state.hover);
    el.tip.querySelector(".when").textContent = when;
    for (const [term, value] of rows) row(list, term, value);
  }
  el.tip.hidden = false;
  if (measured) placeTip(g.x(measured.from), g.x(measured.to));
  else placeTip(g.x(state.hover), g.x(state.hover));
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

// Measures from bar a to bar b; with no bars, ends the measurement.
function setSelect(a, b, announce) {
  state.select = Number.isInteger(a) && Number.isInteger(b) ? { a, b } : undefined;
  if (!state.select) state.anchor = undefined;
  schedulePlot();
  const measured = announce && selection();
  if (measured) el.live.textContent = `${format.between(state.series.t[measured.from], state.series.t[measured.to])}: ${changeText(measured)}`;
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

function buildFormat() {
  const payload = state.payload ?? {};
  format = makeFormat({ locale: locale(), timeZone: payload.timezone, interval: payload.interval, priceHint: payload.priceHint, currency: payload.currency });
}

// A change of range moves the line into its new shape instead of swapping
// it, unless the reader asked for no motion.
const MORPH_MS = 320;
const stillness = window.matchMedia?.("(prefers-reduced-motion: reduce)");

function setPayload(payload) {
  state.morph = state.rest && !stillness?.matches ? { ...state.rest, start: performance.now() } : undefined;
  state.failed = false;
  state.payload = payload;
  state.series = toSeries(payload);
  if (Number.isFinite(payload.marketCap)) state.marketCap = { symbol: payload.symbol, value: payload.marketCap };
  if (payload.facts && typeof payload.facts === "object") state.facts = { symbol: payload.symbol, values: payload.facts };
  state.hover = undefined;
  state.select = undefined;
  state.anchor = undefined;
  buildFormat();
  showNotice();
  const n = state.series.n;
  showMessage(n > 1 ? undefined : n ? text.onePrice : text.noData);
  renderAll();
}

// Says the new view aloud, for a reader who cannot see it change.
function announceView() {
  const s = state.series;
  if (!s?.n) return;
  const change = changeAt(s);
  // Spoken without the arrow: the sign says the direction.
  const moved = change.abs === undefined ? "" : `, ${format.change(change.abs, change.price)} (${format.percent(change.pct)})`;
  el.live.textContent = `${spanText()}: ${format.price(change.price)} ${state.payload.currency ?? ""}${moved}`;
}

// Handles a result, whether the host pushed it or the widget asked for it.
function accept(result, range) {
  const read = readResult(result);
  if (read.kind === "data") {
    setPayload(read.payload);
    return true;
  }
  if ((read.kind === "summary" || read.kind === "older") && canCallTools() && !range) {
    // The host kept only the assistant's text, or this is a result from
    // before the page changed: ask for the rows, at the bar size asked for.
    const symbol = read.summary?.symbol ?? state.args?.symbol;
    load(read.summary?.range ?? state.args?.range ?? "6mo", { symbol, quiet: true, interval: state.args?.interval });
    return true;
  }
  // An old copy of this page cannot be mended by asking again.
  if (read.kind === "stale" || read.kind === "older") {
    state.failed = true;
    showNotice();
    showMessage(text.stale);
    renderAll();
    return false;
  }
  fail(read.kind === "error" ? read.message : text.failed, range);
  return false;
}

function fail(message, range) {
  state.failed = !state.series?.n;
  const retry = canCallTools() && (range || state.args?.symbol) ? () => load(range ?? activeRange()) : undefined;
  if (state.series?.n) showNotice(message, retry);
  else showMessage(message, retry);
  renderAll();
}

// Asks the server for another range, through the host. The answer comes back
// to the widget only.
async function load(range, { symbol, quiet, interval, again = true } = {}) {
  const target = symbol ?? state.payload?.symbol ?? state.args?.symbol;
  if (!target || !canCallTools() || state.closed) return;
  const id = ++state.request;
  state.loading = range;
  state.failed = false;
  showNotice();
  if (!state.series?.n) showMessage(text.loading);
  renderAll();
  let ok = false;
  try {
    const result = await bridge.request("tools/call", { name: TOOL, arguments: { symbol: target, range, ...(interval && { interval }), ...(state.facts?.symbol !== target && { facts: true }) } });
    if (id !== state.request || state.closed) return;
    // A refusal can come back as an error result too.
    if (result?.isError && again) throw new Error("refused");
    state.loading = undefined;
    ok = accept(result, range);
  } catch (error) {
    if (id !== state.request || state.closed) return;
    if (again) {
      // One refusal is often the host being busy: ask once more before
      // saying so.
      await new Promise((done) => setTimeout(done, 1500));
      if (id === state.request && !state.closed) return load(range, { symbol, quiet, interval, again: false });
      return;
    }
    state.loading = undefined;
    fail(text.failed, range);
  }
  if (ok && !quiet) {
    tellModel();
    announceView();
  }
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
  // The range on show can be asked for again when it never arrived.
  if (range && (range !== activeRange() || (!state.series && !state.loading))) load(range);
});

async function setDisplayMode(mode) {
  try {
    const result = await bridge.request("ui/request-display-mode", { mode });
    if (result?.mode) applyContext({ displayMode: result.mode });
  } catch {
    // The host said no; nothing changes.
  }
}
el.expand.addEventListener("click", () => setDisplayMode(state.context.displayMode === "fullscreen" ? "inline" : "fullscreen"));

function pointerIndex(event) {
  const g = state.geometry;
  if (!g?.n) return undefined;
  const rect = el.plot.getBoundingClientRect();
  return indexAt(event.clientX - rect.left, g.n, g.left, g.width);
}

// Moving over the chart reads off one price. Dragging across it (or, on a
// touch screen, putting down two fingers) measures the change between two.
// The measurement stays until the next press.
let drag; // { id, from } while a mouse or pen button is down
const fingers = new Map(); // touch pointer id → bar position
let touched; // { id, from } while one finger is down
let lastTap; // { at, x } of the last tap, to tell a double tap
// A double tap, generously: a host that watches for its own double-tap
// gesture can hold the second tap back for a third of a second or more.
// And a tap on the point already being read, however much later, lets go
// of it too.
function isSecondTap(event) {
  const moved = Math.abs(event.clientX - lastTap.x);
  if (event.timeStamp - lastTap.at < 700 && moved < 48) return true;
  return moved < 20 && (Number.isInteger(state.hover) || Boolean(state.select));
}

el.plot.addEventListener("pointerdown", (event) => {
  const index = pointerIndex(event);
  if (index === undefined) return;
  if (event.pointerType === "touch") {
    fingers.set(event.pointerId, index);
    if (fingers.size === 2) {
      const [a, b] = fingers.values();
      touched = undefined;
      state.hover = undefined;
      setSelect(a, b);
    } else if (lastTap && isSecondTap(event)) {
      // A second tap in the same place puts the chart back as it was shown.
      lastTap = undefined;
      touched = undefined;
      setSelect();
      setHover(undefined);
    } else {
      // One finger: a tap reads a point, a drag measures from where it began.
      touched = { id: event.pointerId, from: index };
      lastTap = { at: event.timeStamp, x: event.clientX };
      setSelect();
      setHover(index);
    }
    return;
  }
  if (event.button !== 0) return;
  setSelect();
  drag = { id: event.pointerId, from: index };
  el.plot.setPointerCapture?.(event.pointerId);
  setHover(index);
});
el.plot.addEventListener("pointermove", (event) => {
  const index = pointerIndex(event);
  if (index === undefined) return;
  if (event.pointerType === "touch") {
    if (!fingers.has(event.pointerId)) return;
    fingers.set(event.pointerId, index);
    if (fingers.size === 2) {
      const [a, b] = fingers.values();
      setSelect(a, b);
    } else if (touched?.id === event.pointerId && index !== touched.from) {
      lastTap = undefined; // a drag is not a tap
      state.hover = undefined;
      setSelect(touched.from, index);
    } else if (!state.select) setHover(index);
    return;
  }
  if (drag?.id === event.pointerId && index !== drag.from) {
    state.hover = undefined;
    setSelect(drag.from, index);
  } else if (!state.select) setHover(index);
});
const release = (event) => {
  fingers.delete(event.pointerId);
  if (touched?.id === event.pointerId) touched = undefined;
  if (drag?.id === event.pointerId) drag = undefined;
};
el.plot.addEventListener("pointerup", release);
el.plot.addEventListener("pointercancel", release);
el.plot.addEventListener("pointerleave", (event) => {
  if (event.pointerType !== "touch" && !drag) setHover(undefined);
});
el.plot.addEventListener("blur", () => setHover(undefined));
// With a mouse, a double click does what a double tap does.
el.plot.addEventListener("dblclick", () => {
  setSelect();
  setHover(undefined);
});
el.plot.addEventListener("keydown", (event) => {
  const n = state.series?.n;
  if (!n) return;
  if (event.key === "Escape") {
    if (state.select || Number.isInteger(state.hover) || Number.isInteger(state.anchor)) {
      setSelect();
      setHover(undefined);
    } else if (state.context.displayMode === "fullscreen") setDisplayMode("inline");
    return;
  }
  // Where the reader is: the moving end of a measurement, or the crosshair.
  const at = state.select ? state.select.b : state.hover;
  if (event.key === " " || event.key === "Enter") {
    if (!Number.isInteger(at)) return;
    event.preventDefault();
    state.select = undefined;
    state.anchor = at;
    setHover(at);
    el.live.textContent = text.measureFrom(format.bar(state.series.t[at]));
    return;
  }
  const jump = event.shiftKey ? 10 : 1;
  let next;
  if (event.key === "ArrowLeft") next = Number.isInteger(at) ? at - jump : n - 1;
  else if (event.key === "ArrowRight") next = Number.isInteger(at) ? at + jump : n - 1;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = n - 1;
  else return;
  event.preventDefault();
  next = Math.max(0, Math.min(n - 1, next));
  if (Number.isInteger(state.anchor) && next !== state.anchor) {
    state.hover = undefined;
    setSelect(state.anchor, next, true);
    state.anchor = state.select.a;
  } else {
    state.select = undefined;
    setHover(next, true);
    schedulePlot();
  }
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
      // It replaces whatever range was on its way.
      state.request++;
      state.loading = undefined;
      accept(params);
    } else if (method === "ui/notifications/tool-cancelled") {
      if (!state.payload) {
        state.failed = true;
        showMessage(text.cancelled);
        renderAll();
      }
    } else if (method === "ui/notifications/host-context-changed") {
      applyContext(params);
    }
  },
  onRequest(method) {
    if (method === "ui/resource-teardown") {
      // Nothing more is asked of the host, and no answer still on its way
      // is drawn.
      state.closed = true;
      state.request++;
      return {};
    }
    return undefined;
  },
});

// The host sizes the frame to what the widget reports, once the two have
// shaken hands. `again` reports a height the host has already been told.
let reported = 0;
function reportSize(again) {
  if (!state.ready || el.root.classList.contains("fill")) return;
  const height = Math.ceil(el.app.getBoundingClientRect().height);
  if (height && (again || height !== reported)) {
    reported = height;
    bridge.notify("ui/notifications/size-changed", { height });
  }
}

renderChrome();
renderAll();
showMessage(text.loading);

bridge
  .request("ui/initialize", {
    protocolVersion: PROTOCOL_VERSION,
    appInfo: { name: "yf-mcp chart", version: "0.4.0" },
    appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
  })
  .then((result) => {
    state.capabilities = result.hostCapabilities ?? {};
    state.ready = true;
    applyContext(result.hostContext ?? {});
    bridge.notify("ui/notifications/initialized", {});
    new ResizeObserver(() => reportSize()).observe(el.app);
  })
  .catch(() => {
    // No host answered. The page stays as it is.
  });
