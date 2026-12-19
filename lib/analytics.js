// Return and risk statistics over daily price history, for the priceStats
// tool. Everything here is a small pure function: no I/O, no clock. The tool
// in lib/tools.js fetches the bars and passes them in.
//
// Conventions (the README section "Price statistics" says the same):
//
// - Bars are daily. Each bar is labelled with its trading date in the
//   exchange's own time zone (meta.exchangeTimezoneName), because Yahoo stamps
//   a daily bar with the session's opening time in UTC, which for Sydney is
//   the previous calendar day. When Yahoo sends two bars for one date (it
//   sends a second "latest price" bar for the current session), the later
//   usable one is kept.
// - A bar without a positive close (and, when the series has adjusted
//   closes, without a positive adjusted close) is skipped, never filled: the
//   next return runs from the previous usable bar to the next one.
// - Returns are measured from the last close before period1 (the "base") to
//   the last close on or before period2, so a period that starts on 1 January
//   counts the first trading day's move. With no earlier close (a new
//   listing), the base is the first close in the period, and a note says so.
// - Total return, volatility, drawdown and best and worst day use Yahoo's
//   adjusted closes (adjclose), which include dividends and splits. The price
//   return, start and end prices, high, low and moving averages use closes,
//   which Yahoo adjusts for splits but not for dividends. Without adjusted
//   closes the closes are used for everything, and a note says dividends are
//   left out.
// - Simple return r_i = P_i / P_{i-1} - 1. Log return l_i = ln(P_i / P_{i-1}).
// - Total return = P_end / P_base - 1.
// - Annualised return = (P_end / P_base) ^ (365.25 / D) - 1, where D is the
//   number of calendar days from the base to the end. Given only when
//   D >= 357 (51 weeks), so a one-year request that ends on a weekend still
//   qualifies and a few months are never scaled up to a year.
// - Volatility = sample standard deviation (divisor n - 1) of daily log
//   returns, times sqrt(N), where N = 252 trading days a year, or 365 for
//   crypto (Yahoo instrumentType CRYPTOCURRENCY), which trades every day.
//   Given only with at least 20 daily returns.
// - Maximum drawdown = min over t of (P_t / max_{s<=t} P_s - 1), on adjusted
//   closes from the base on, with the dates of the peak and the trough.
// - Best and worst day: the largest and smallest simple daily return, dated
//   by the bar that ends it. Across a skipped bar or a holiday the "day"
//   spans from one usable close to the next.
// - High and low: the highest daily high and lowest daily low of the bars in
//   the period (the base bar, which is before period1, is not counted).
// - Simple moving average SMA_n = mean of the last n closes up to the end
//   date, using history from before period1 when needed. Given only when
//   there are n closes. vsSma = last close / SMA_n - 1.
// - Beta and correlation compare log returns of two series on the dates both
//   have closes (from both bases to both ends): each return runs between two
//   consecutive common dates, so a market holiday on one side, or crypto's
//   weekends, fold into the next common day. Correlation is Pearson's;
//   beta = cov(symbol, benchmark) / var(benchmark), both with divisor n - 1.
//   Given only with at least 20 common returns.
// - Returns are in each symbol's own currency; nothing is converted.
// - Percentages are in percent (12.5 means 12.5%) with two decimals; beta
//   and correlation have two decimals; prices keep the decimals Yahoo quotes
//   them in (meta.priceHint).

export const TRADING_DAYS_PER_YEAR = 252;
export const CRYPTO_DAYS_PER_YEAR = 365;
export const MIN_RETURNS = 20;
export const MIN_ANNUAL_DAYS = 357;
const DAY_MS = 86_400_000;

// --- dates -----------------------------------------------------------------

const formatters = new Map();

// The calendar date of `date` in `timeZone`, as YYYY-MM-DD. Falls back to a
// fixed offset in seconds (Yahoo's gmtoffset) when the zone is missing or
// unknown, then to UTC.
export function localDate(date, timeZone, gmtoffset = 0) {
  if (timeZone) {
    let format = formatters.get(timeZone);
    if (format === undefined) {
      try {
        format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
      } catch {
        format = null;
      }
      formatters.set(timeZone, format);
    }
    if (format) return format.format(date);
  }
  return new Date(date.getTime() + (Number(gmtoffset) || 0) * 1000).toISOString().slice(0, 10);
}

// Whole calendar days from one YYYY-MM-DD to another.
export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

// YYYY-MM-DD shifted by whole days.
export function addDays(day, days) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

// The same calendar date one year earlier; 29 February becomes 28 February.
export function oneYearBefore(day) {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
  return `${y - 1}-${String(m).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

// Calendar days to fetch before period1: enough for the longest moving
// average (5 trading days a week, plus room for holidays), and never less
// than three weeks, so there is a close before period1 to start from even
// after a long market holiday.
export function lookbackDays(smaWindows = []) {
  const longest = Math.max(0, ...smaWindows);
  return Math.max(21, Math.ceil((longest * 7) / 5) + 20);
}

// The dates to measure between and the wider range to fetch, from the
// tool's optional period1 and period2 and today's UTC date. period2 left out
// means up to tomorrow (UTC), so a market whose local date is already ahead
// of UTC still gets today's bar; period1 left out means one year before
// period2 (or before today). The fetch reaches back for moving averages and
// a close before period1, and two days past period2 because a bar's UTC
// timestamp can fall on the next calendar day.
export function resolvePeriod({ period1, period2, sma: windows = [] }, today) {
  const end = period2 ?? addDays(today, 1);
  const start = period1 ?? oneYearBefore(period2 ?? today);
  if (start > end) throw new Error(`period1 (${start}) is after period2 (${end}). Pass period1 on or before period2.`);
  return {
    period1: start,
    period2: end,
    fetchFrom: addDays(start, -lookbackDays(windows)),
    fetchTo: addDays(end, 2),
  };
}

// --- statistics ------------------------------------------------------------

export function mean(values) {
  if (!values.length) return undefined;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

// Sample standard deviation, divisor n - 1. Undefined for fewer than two values.
export function sampleStdDev(values) {
  if (values.length < 2) return undefined;
  const m = mean(values);
  let ss = 0;
  for (const v of values) ss += (v - m) ** 2;
  return Math.sqrt(ss / (values.length - 1));
}

// Sample covariance, divisor n - 1.
export function sampleCovariance(x, y) {
  if (x.length !== y.length || x.length < 2) return undefined;
  const mx = mean(x);
  const my = mean(y);
  let s = 0;
  for (let i = 0; i < x.length; i++) s += (x[i] - mx) * (y[i] - my);
  return s / (x.length - 1);
}

// Pearson correlation. Undefined when either side has no variation.
export function correlation(x, y) {
  const cov = sampleCovariance(x, y);
  const sx = sampleStdDev(x);
  const sy = sampleStdDev(y);
  if (cov === undefined || !sx || !sy) return undefined;
  return Math.max(-1, Math.min(1, cov / (sx * sy)));
}

// cov(asset, benchmark) / var(benchmark). Undefined when the benchmark is flat.
export function beta(asset, benchmark) {
  const cov = sampleCovariance(asset, benchmark);
  const sb = sampleStdDev(benchmark);
  if (cov === undefined || !sb) return undefined;
  return cov / (sb * sb);
}

export function simpleReturns(prices) {
  const out = [];
  for (let i = 1; i < prices.length; i++) out.push(prices[i] / prices[i - 1] - 1);
  return out;
}

export function logReturns(prices) {
  const out = [];
  for (let i = 1; i < prices.length; i++) out.push(Math.log(prices[i] / prices[i - 1]));
  return out;
}

export function totalReturn(prices) {
  return prices.length < 2 ? undefined : prices[prices.length - 1] / prices[0] - 1;
}

// (end / start) ^ (365.25 / days) - 1.
export function annualisedReturn(start, end, days) {
  return days > 0 ? (end / start) ** (365.25 / days) - 1 : undefined;
}

// Sample standard deviation of daily log returns, times sqrt(periodsPerYear).
export function annualisedVolatility(prices, periodsPerYear) {
  const sd = sampleStdDev(logReturns(prices));
  return sd === undefined ? undefined : sd * Math.sqrt(periodsPerYear);
}

// The deepest fall from a running peak: { drawdown, peak, trough } with
// drawdown <= 0 and peak and trough as indexes into `prices`. A series that
// never falls has drawdown 0 and no indexes.
export function maxDrawdown(prices) {
  let peak = 0;
  let worst = { drawdown: 0 };
  for (let i = 1; i < prices.length; i++) {
    if (prices[i] > prices[peak]) {
      peak = i;
      continue;
    }
    const dd = prices[i] / prices[peak] - 1;
    if (dd < worst.drawdown) worst = { drawdown: dd, peak, trough: i };
  }
  return worst;
}

// Index (into the returns) of the largest and smallest value; first wins ties.
export function extremes(values) {
  if (!values.length) return undefined;
  let max = 0;
  let min = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i] > values[max]) max = i;
    if (values[i] < values[min]) min = i;
  }
  return { max, min };
}

// Mean of the last n values, or undefined with fewer than n.
export function sma(values, n) {
  return values.length < n ? undefined : mean(values.slice(-n));
}

// Two series of { date, value } (each sorted by date) as two lists of log
// returns between consecutive dates both have.
export function alignedLogReturns(a, b) {
  const byDate = new Map(b.map((p) => [p.date, p.value]));
  const pairs = a.filter((p) => byDate.has(p.date)).map((p) => [p.value, byDate.get(p.date)]);
  return {
    a: logReturns(pairs.map((p) => p[0])),
    b: logReturns(pairs.map((p) => p[1])),
  };
}

// --- rounding --------------------------------------------------------------

// Rounds to `places` decimals, half away from zero, without the float error
// of Math.round(x * 100) / 100 (1.005 -> 1.01, not 1). Never returns -0.
// Scaling first and trimming the product to 15 significant digits turns
// 100.49999999999999 back into the 100.5 it was meant to be.
export function round(x, places = 2) {
  if (!Number.isFinite(x)) return undefined;
  const f = 10 ** places;
  const r = (Math.round(Number((Math.abs(x) * f).toPrecision(15))) / f) * Math.sign(x);
  return r === 0 ? 0 : r;
}

export const pct = (fraction) => (fraction === undefined ? undefined : round(fraction * 100, 2));

// --- series ----------------------------------------------------------------

const usable = (v) => Number.isFinite(v) && v > 0;

// A yahoo-finance2 chart() result (return: "array") as a daily series:
// { symbol, currency, timeZone, perYear, priceHint, adjusted, bars, dividends,
//   splits, live }. Each bar is { date, close, adj, high, low, ok }. `adj` is
// the adjusted close, or the close when Yahoo sent no adjusted closes
// (`adjusted` false). `live` is the date of a last bar whose session has not
// closed yet.
export function toSeries(result, requested) {
  const meta = result?.meta ?? {};
  const timeZone = meta.exchangeTimezoneName;
  const day = (date) => localDate(date instanceof Date ? date : new Date(date), timeZone, meta.gmtoffset);
  const quotes = Array.isArray(result?.quotes) ? result.quotes : [];
  const adjusted = quotes.some((q) => usable(q?.adjclose));
  const byDate = new Map();
  for (const q of quotes) {
    if (!q?.date) continue;
    const close = q.close;
    const adj = adjusted ? q.adjclose : q.close;
    const bar = {
      date: day(q.date),
      close,
      adj,
      high: Number.isFinite(q.high) ? q.high : undefined,
      low: Number.isFinite(q.low) ? q.low : undefined,
      ok: usable(close) && usable(adj),
    };
    // Later bars replace earlier ones for the same date, unless the later
    // one has no price and the earlier one does.
    const seen = byDate.get(bar.date);
    if (!seen || bar.ok || !seen.ok) byDate.set(bar.date, bar);
  }
  const bars = [...byDate.values()].sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
  const events = result?.events ?? {};
  const dividends = (events.dividends ?? []).filter((d) => d?.date).map((d) => day(d.date));
  const splits = (events.splits ?? [])
    .filter((s) => s?.date)
    .map((s) => ({ date: day(s.date), ratio: s.splitRatio ?? `${s.numerator}:${s.denominator}` }));
  // The last bar is still trading when Yahoo's latest price falls inside
  // today's regular session (it equals the session end once it has closed)
  // and is on the same date as that bar.
  let live;
  const regular = meta.currentTradingPeriod?.regular;
  const t = meta.regularMarketTime instanceof Date ? meta.regularMarketTime : undefined;
  const last = bars.at(-1);
  if (last && t && regular?.start instanceof Date && regular?.end instanceof Date) {
    if (t >= regular.start && t < regular.end && day(t) === last.date) live = last.date;
  }
  const hint = Number.isInteger(meta.priceHint) ? Math.max(0, Math.min(8, meta.priceHint)) : 2;
  return {
    symbol: meta.symbol ?? requested,
    currency: meta.currency,
    timeZone,
    perYear: meta.instrumentType === "CRYPTOCURRENCY" ? CRYPTO_DAYS_PER_YEAR : TRADING_DAYS_PER_YEAR,
    priceHint: hint,
    adjusted,
    bars,
    dividends,
    splits,
    live,
  };
}

// Splits are already taken out of Yahoo's closes, so the ratio of adjusted
// close to close only moves at dividends, and by little. A move of more than
// 20% from one bar to the next looks like a split left in the closes, and
// anything read from them (price return, prices, high, low, averages) would
// be wrong. Returns the date of the first such bar, or undefined.
export function unadjustedJump(bars) {
  for (let i = 1; i < bars.length; i++) {
    const before = bars[i - 1].adj / bars[i - 1].close;
    const after = bars[i].adj / bars[i].close;
    if (Math.abs(after / before - 1) > 0.2) return bars[i].date;
  }
  return undefined;
}

// Statistics for one series between two YYYY-MM-DD dates, both inclusive.
// Returns { row, notes, points } where points are the { date, value }
// adjusted closes used, for beta and correlation; or { error } when the
// period has no closes.
export function summarize(series, { period1, period2, sma: windows = [] }) {
  const notes = [];
  const usableBars = series.bars.filter((b) => b.ok && b.date <= period2);
  const inPeriod = series.bars.filter((b) => b.date >= period1 && b.date <= period2);
  const skipped = inPeriod.filter((b) => !b.ok).length;
  const window = inPeriod.filter((b) => b.ok);
  if (!window.length) {
    return { error: `No prices from ${period1} to ${period2}: no trading days then, or outside this symbol's history.` };
  }
  const base = usableBars.filter((b) => b.date < period1).at(-1);
  if (!base) notes.push(`No close before ${period1}, so returns start from the first close in the period`);
  const used = base ? [base, ...window] : window;
  const first = used[0];
  const last = used.at(-1);
  const prices = used.map((b) => b.adj);
  const hint = series.priceHint;
  const jump = unadjustedJump(used);
  const consistent = jump === undefined;
  const row = { symbol: series.symbol, currency: series.currency, from: first.date, to: last.date, bars: used.length };
  if (consistent) {
    row.start = round(first.close, hint);
    row.end = round(last.close, hint);
  }
  if (used.length < 2) {
    notes.push("Only one close, so no returns");
  } else {
    row.returnPct = pct(totalReturn(prices));
    if (consistent) {
      const priceReturn = pct(last.close / first.close - 1);
      if (priceReturn !== row.returnPct) row.priceReturnPct = priceReturn;
    }
    const days = daysBetween(first.date, last.date);
    if (days >= MIN_ANNUAL_DAYS) row.annualReturnPct = pct(annualisedReturn(prices[0], prices.at(-1), days));
    else notes.push("annualReturnPct left out: under a year");
    const returns = prices.length - 1;
    if (returns >= MIN_RETURNS) row.volatilityPct = pct(annualisedVolatility(prices, series.perYear));
    else notes.push(`volatilityPct left out: ${returns} daily return${returns === 1 ? "" : "s"}, needs ${MIN_RETURNS}`);
    const dd = maxDrawdown(prices);
    row.maxDrawdownPct = pct(dd.drawdown);
    if (dd.trough !== undefined) {
      row.drawdownPeak = used[dd.peak].date;
      row.drawdownTrough = used[dd.trough].date;
    }
    const daily = simpleReturns(prices);
    const { max, min } = extremes(daily);
    row.bestDayPct = pct(daily[max]);
    row.bestDay = used[max + 1].date;
    row.worstDayPct = pct(daily[min]);
    row.worstDay = used[min + 1].date;
  }
  if (consistent) {
    let high;
    let low;
    for (const b of used) {
      if (b.date < period1) continue;
      if (b.high !== undefined && (!high || b.high > high.high)) high = b;
      if (b.low !== undefined && (!low || b.low < low.low)) low = b;
    }
    if (high) Object.assign(row, { high: round(high.high, hint), highDate: high.date });
    if (low) Object.assign(row, { low: round(low.low, hint), lowDate: low.date });
    const closes = usableBars.map((b) => b.close);
    for (const n of windows) {
      const average = sma(closes, n);
      if (average === undefined) {
        notes.push(`sma${n} left out: ${closes.length} closes up to ${last.date}, needs ${n}`);
        continue;
      }
      // The average reaches back before period1, so check those closes too.
      const early = unadjustedJump(usableBars.slice(-n));
      if (early) {
        notes.push(`sma${n} left out: closes and adjusted closes jump apart on ${early}, as at a split Yahoo left in the closes`);
        continue;
      }
      row[`sma${n}`] = round(average, hint);
      row[`vsSma${n}Pct`] = pct(last.close / average - 1);
    }
  } else {
    notes.push(
      `Closes and adjusted closes jump apart on ${jump}, as at a split Yahoo left in the closes, so only returns from adjusted closes are given (no prices, high, low or averages)`,
    );
  }
  const dividends = series.dividends.filter((d) => d > first.date && d <= last.date).length;
  if (dividends) row.dividends = dividends;
  const splits = series.splits.filter((s) => s.date > first.date && s.date <= last.date);
  if (splits.length) row.splits = splits.map((s) => `${s.date} ${s.ratio}`).join(", ");
  if (!series.adjusted) notes.push("No adjusted closes from Yahoo, so returns leave out dividends");
  if (skipped) notes.push(`${skipped} bar${skipped === 1 ? "" : "s"} without a price skipped`);
  if (series.live && series.live === last.date) {
    notes.push(`${last.date} is still trading, so the end is the latest price, not a close`);
  }
  return { row, notes, points: used.map((b) => ({ date: b.date, value: b.adj })) };
}

// Beta and correlation of `a` against `b` ({ date, value } lists), or a
// reason they are left out.
export function compare(a, b) {
  const r = alignedLogReturns(a, b);
  if (r.a.length < MIN_RETURNS) {
    return { reason: `${r.a.length} common daily return${r.a.length === 1 ? "" : "s"}, needs ${MIN_RETURNS}` };
  }
  const slope = beta(r.a, r.b);
  const rho = correlation(r.a, r.b);
  if (slope === undefined || rho === undefined) return { reason: "a price that never moved" };
  return { beta: round(slope, 2), correlation: round(rho, 2), n: r.a.length };
}

// Column order for rows and tables.
export const STAT_COLUMNS = [
  "symbol",
  "currency",
  "from",
  "to",
  "bars",
  "start",
  "end",
  "returnPct",
  "priceReturnPct",
  "annualReturnPct",
  "volatilityPct",
  "maxDrawdownPct",
  "drawdownPeak",
  "drawdownTrough",
  "bestDayPct",
  "bestDay",
  "worstDayPct",
  "worstDay",
  "high",
  "highDate",
  "low",
  "lowDate",
];
const TAIL_COLUMNS = ["beta", "correlation", "dividends", "splits"];

function columnsFor(rows, windows) {
  const smaColumns = windows.flatMap((n) => [`sma${n}`, `vsSma${n}Pct`]);
  const all = [...STAT_COLUMNS, ...smaColumns, ...TAIL_COLUMNS];
  return all.filter((c) => rows.some((r) => r[c] !== undefined));
}

// The priceStats result. `fetched` lists, per symbol in the order asked
// (benchmark last when it is not one of them), { symbol, result } from
// chart() or { symbol, error } with the error text to show. One symbol on
// its own comes back as one object keyed like the table columns (or one
// error row); anything more as a table.
export function shapePriceStats(fetched, { period1, period2, sma: windows = [], benchmark }) {
  const id = (s) => String(s ?? "").toUpperCase();
  const errors = [];
  const stats = [];
  for (const f of fetched) {
    const series = f.error ? undefined : toSeries(f.result, f.symbol);
    const s = series ? summarize(series, { period1, period2, sma: windows }) : f;
    if (s.error) errors.push({ symbol: f.symbol, error: s.error });
    else stats.push({ ...s, asked: f.symbol, timeZone: series.timeZone });
  }
  const isBench = (s) => benchmark !== undefined && id(s.asked) === id(benchmark);
  const bench = stats.find(isBench);
  const others = stats.filter((s) => !isBench(s));
  const notes = [];
  // Time zones of the series behind every beta and correlation given.
  const zones = new Set();

  if (benchmark !== undefined && !bench) {
    notes.push(`No beta or correlation: no prices for benchmark ${benchmark}.`);
  } else if (bench) {
    const short = [];
    for (const s of others) {
      const c = compare(s.points, bench.points);
      if (c.reason) {
        short.push(`${s.row.symbol} (${c.reason})`);
        continue;
      }
      Object.assign(s.row, { beta: c.beta, correlation: c.correlation });
      zones.add(s.timeZone).add(bench.timeZone);
    }
    if (short.length) notes.push(`Beta and correlation left out for ${short.join(", ")}.`);
  }

  // Pairwise correlations between the symbols, each pair on its own common
  // dates. The benchmark's are in the rows already.
  let correlations;
  if (others.length >= 2) {
    const short = [];
    const rows = others.map((s, i) =>
      others.map((t, j) => {
        if (i === j) return 1;
        const c = compare(s.points, t.points);
        if (c.reason) {
          if (i < j) short.push(`${s.row.symbol}/${t.row.symbol} (${c.reason})`);
          return null;
        }
        zones.add(s.timeZone).add(t.timeZone);
        return c.correlation;
      }),
    );
    correlations = { symbols: others.map((s) => s.row.symbol), rows };
    if (short.length) notes.push(`Correlation left out for ${short.join(", ")}.`);
  }
  zones.delete(undefined);
  if (zones.size > 1) {
    notes.push(
      `Correlations pair daily closes taken at different times of day (${[...zones].join(", ")}), which understates them and beta.`,
    );
  }
  // The same note for several symbols is written once, naming them, or with
  // no names when it applies to every row.
  const bySymbolNote = new Map();
  for (const s of stats) for (const n of s.notes) bySymbolNote.set(n, [...(bySymbolNote.get(n) ?? []), s.row.symbol]);
  for (const [n, who] of bySymbolNote) {
    const text = `${n}.`;
    notes.push(who.length === stats.length ? text : `${who.join(", ")}: ${text}`);
  }
  const currencies = [...new Set(stats.map((s) => s.row.currency).filter(Boolean))];
  if (currencies.length > 1) notes.push(`Each symbol is in its own currency (${currencies.join(", ")}); nothing is converted.`);

  const rows = [...others, ...(bench ? [bench] : [])].map((s) => s.row);
  const columns = columnsFor(rows, windows);
  const note = notes.length ? { note: notes.join(" ") } : {};
  if (fetched.length === 1) {
    if (errors.length) return errors[0];
    return { ...Object.fromEntries(columns.map((c) => [c, rows[0][c]])), ...note };
  }
  return {
    ...(bench && { benchmark: bench.row.symbol }),
    columns,
    // A row's price return is left off when it equals its total return; in a
    // table that would read as missing, so it is filled in from returnPct.
    rows: rows.map((r) => columns.map((c) => r[c] ?? (c === "priceReturnPct" ? r.returnPct : undefined) ?? null)),
    ...(correlations && { correlations }),
    ...(errors.length && { errors }),
    ...note,
  };
}
