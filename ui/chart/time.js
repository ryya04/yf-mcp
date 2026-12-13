// Time axis maths in the exchange's own time zone. Pure functions.

export function safeTimeZone(timeZone) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return "UTC";
  }
}

// A function from epoch seconds to { y, m, d, h, min } in `timeZone`.
export function zonedParts(timeZone) {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: safeTimeZone(timeZone),
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  });
  return (seconds) => {
    const out = {};
    for (const part of format.formatToParts(seconds * 1000)) {
      if (part.type === "year") out.y = Number(part.value);
      else if (part.type === "month") out.m = Number(part.value);
      else if (part.type === "day") out.d = Number(part.value);
      else if (part.type === "hour") out.h = Number(part.value) % 24;
      else if (part.type === "minute") out.min = Number(part.value);
    }
    return out;
  };
}

const INTRADAY = new Set(["1m", "2m", "5m", "15m", "30m", "60m", "90m", "1h"]);
export const isIntraday = (interval) => INTRADAY.has(interval);

const STRIDES = {
  hour: [1, 2, 3, 4, 6, 12],
  day: [1, 2, 5, 7, 14],
  month: [1, 2, 3, 6],
  year: [1, 2, 5, 10, 20, 25, 50],
};

// Where to label the time axis: the bars at which the hour, day, month or
// year turns over, at the finest of those that fits `maxTicks` labels.
// Returns [{ index, level, parts }], level being what the label should name.
export function timeTicks(times, { timeZone, interval, maxTicks = 6 }) {
  const parts = zonedParts(timeZone);
  const levels = isIntraday(interval) ? ["hour", "day", "month", "year"] : ["day", "month", "year"];
  const turns = { hour: [], day: [], month: [], year: [] };
  let prev;
  for (let index = 0; index < times.length; index++) {
    const p = parts(times[index]);
    if (prev) {
      const tick = { index, parts: p };
      if (p.y !== prev.y) turns.year.push(tick);
      if (p.y !== prev.y || p.m !== prev.m) turns.month.push(tick);
      if (p.y !== prev.y || p.m !== prev.m || p.d !== prev.d) turns.day.push(tick);
      if (p.y !== prev.y || p.m !== prev.m || p.d !== prev.d || p.h !== prev.h) turns.hour.push(tick);
    }
    prev = p;
  }
  // The coarsest level that still gives at least two labels, or failing that
  // the finest one with any; then thinned to fit.
  let level = levels.find((l) => turns[l].length <= maxTicks && turns[l].length >= 2);
  if (!level) level = [...levels].reverse().find((l) => turns[l].length >= 2) ?? levels.find((l) => turns[l].length) ?? levels[0];
  let list = turns[level];
  // An hour label belongs on the hour; a session that resumes at half past
  // (after a lunch break) is not one, unless that leaves too few.
  if (level === "hour") {
    const onTheHour = list.filter((t) => t.parts.min === 0);
    if (onTheHour.length >= 2) list = onTheHour;
  }
  if (list.length > maxTicks) {
    const need = list.length / maxTicks;
    const stride = STRIDES[level].find((s) => s >= need) ?? Math.ceil(need);
    if (level === "hour") list = list.filter((t) => t.parts.h % stride === 0);
    else if (level === "month") list = list.filter((t) => (t.parts.m - 1) % stride === 0);
    else if (level === "year") list = list.filter((t) => t.parts.y % stride === 0);
    else list = list.filter((_, k) => k % stride === 0);
  }
  return list.map((t) => ({ index: t.index, level: level === "month" && t.parts.m === 1 ? "year" : level, parts: t.parts }));
}
