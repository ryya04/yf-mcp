import { AsyncLocalStorage } from "node:async_hooks";

// Timeouts, retries and a concurrency limit for the requests yahoo-finance2
// makes, applied through the fetch it is given, plus a deadline for each
// client call. Clock, randomness and fetch are passed in, so tests run
// without real waiting.

export const DEFAULTS = Object.freeze({
  // A whole client call, retries included. Below the limit most hosts put
  // on one request (Vercel's lowest is 60 seconds once raised from 10), and
  // well above Yahoo's usual answer time of under a second.
  deadlineMs: 20_000,
  // One request. A second try still fits in the deadline.
  attemptTimeoutMs: 10_000,
  // Tries per request, the first included.
  attempts: 3,
  // Requests to Yahoo in flight at once, across all calls. The library's
  // own default, kept small so one agent firing many calls in parallel
  // queues here instead of tripping Yahoo's rate limit.
  concurrency: 4,
  // The wait before the first retry is between half of this and all of it,
  // doubling for each retry after.
  backoffMs: 500,
  // The longest Retry-After this server waits out within a call.
  maxRetryAfterMs: 5_000,
});

// A retry is not started with less than this left before the deadline.
const MIN_ATTEMPT_MS = 1_000;

// Statuses that say Yahoo, or something in front of it, failed this time
// and may not next time.
const RETRY_STATUSES = new Set([500, 502, 503, 504]);

export const realClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
};

// Two settings come from the environment; anything not a whole number in
// range keeps the default.
export function readConfig(env = process.env) {
  return {
    ...DEFAULTS,
    deadlineMs: wholeNumber(env.YF_MCP_DEADLINE_MS, 1_000, 300_000) ?? DEFAULTS.deadlineMs,
    concurrency: wholeNumber(env.YF_MCP_CONCURRENCY, 1, 32) ?? DEFAULTS.concurrency,
  };
}

function wholeNumber(value, min, max) {
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) return undefined;
  const number = Number(value);
  return number >= min && number <= max ? number : undefined;
}

export class TimeoutError extends Error {
  name = "TimeoutError";
}

export class NetworkError extends Error {
  name = "NetworkError";
}

const seconds = (ms) => `${Math.round(ms / 100) / 10} seconds`;

// The call each request belongs to: its deadline, the signal that fires at
// the deadline, and what the requests did, for the error text. Carried with
// AsyncLocalStorage because the library's code sits between the call and
// its requests.
const currentCall = new AsyncLocalStorage();

// Runs one client call under a deadline. A call inside another call (the
// library calling itself, or a caller that already set a deadline) shares
// the outer one. When the deadline passes, every request of the call is
// aborted and the call fails with a TimeoutError, whatever it was waiting on.
export function createCallRunner({ clock = realClock, config = DEFAULTS } = {}) {
  return function runCall(call) {
    if (currentCall.getStore()) return call();
    const controller = new AbortController();
    const context = { deadline: clock.now() + config.deadlineMs, signal: controller.signal, retries: 0 };
    return currentCall.run(context, async () => {
      let timer;
      const expired = new Promise((_, reject) => {
        timer = clock.setTimeout(() => {
          const error = new TimeoutError(`Yahoo did not answer within ${seconds(config.deadlineMs)}.`);
          controller.abort(error);
          reject(error);
        }, config.deadlineMs);
      });
      try {
        return await Promise.race([call(), expired]);
      } catch (error) {
        throw annotate(error, context);
      } finally {
        clock.clearTimeout(timer);
      }
    });
  };
}

// Tells errors.js what was already tried, so the agent is not told to do it
// again.
function annotate(error, context) {
  if (error && typeof error === "object") {
    if (context.retries > 0) error.retries = context.retries;
    if (context.retryAfterMs !== undefined) error.retryAfterMs = context.retryAfterMs;
  }
  return error;
}

// Wraps fetch with a per-request timeout, retries with backoff, and the
// concurrency limit. Only GET and HEAD are retried; the library's one POST
// (accepting Yahoo's cookie consent form) is not.
//
// Retried: network errors, timeouts, and HTTP 500, 502, 503 and 504.
//
// A 429 is not retried unless Yahoo says, in Retry-After, that a short wait
// is enough. Yahoo rate-limits by address, and the limit lasts minutes, not
// seconds: a retry within the deadline almost never succeeds, counts as one
// more request against the limit, and makes the agent wait for an answer
// that is the same. So the 429 goes back at once, with how long Yahoo asked
// to wait when it said.
//
// `note` gets one line per retry, for the logs. It names the host and path,
// never the query, which holds the crumb.
export function createResilientFetch({ fetch, clock = realClock, random = Math.random, config = DEFAULTS, note = () => {} }) {
  const limit = createLimiter(config.concurrency);

  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        clock.clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = clock.setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  // One try, cut off after the attempt timeout or at the call's deadline,
  // whichever comes first. The timeout covers the wait for the response
  // headers; the deadline covers reading the body too.
  async function attempt(url, init, context) {
    const timeoutMs = Math.min(config.attemptTimeoutMs, context.deadline - clock.now());
    const controller = new AbortController();
    const timer = clock.setTimeout(
      () => controller.abort(new TimeoutError(`Yahoo did not answer within ${seconds(timeoutMs)}.`)),
      timeoutMs,
    );
    const signals = [controller.signal, context.signal, init.signal].filter(Boolean);
    const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    if (signal.aborted) throw signal.reason;
    // Also race the signal, in case a fetch does not honour it.
    const aborted = new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    try {
      return await Promise.race([fetch(url, { ...init, signal }), aborted]);
    } finally {
      clock.clearTimeout(timer);
    }
  }

  function backoff(retry) {
    const cap = config.backoffMs * 2 ** (retry - 1);
    return Math.round(cap / 2 + (random() * cap) / 2);
  }

  return async function resilientFetch(url, init = {}) {
    const context = currentCall.getStore() ?? { deadline: clock.now() + config.deadlineMs, retries: 0 };
    const method = String(init.method ?? "GET").toUpperCase();
    const retryable = method === "GET" || method === "HEAD";
    for (let tries = 1; ; tries++) {
      let response;
      let failure;
      try {
        response = await limit(context.signal, () => attempt(url, init, context));
      } catch (error) {
        if (context.signal?.aborted) throw context.signal.reason;
        failure = error;
      }
      const verdict = response ? judge(response, clock.now(), config) : { retry: true };
      const waitMs = verdict.waitMs ?? backoff(tries);
      const giveUp =
        !verdict.retry || !retryable || tries >= config.attempts || clock.now() + waitMs + MIN_ATTEMPT_MS > context.deadline;
      if (giveUp) {
        if (verdict.retryAfterMs !== undefined) context.retryAfterMs = verdict.retryAfterMs;
        if (response) return response;
        if (failure instanceof TimeoutError) throw failure;
        throw new NetworkError(`Could not reach Yahoo (${networkDetail(failure)}).`, { cause: failure });
      }
      const target = new URL(String(url));
      const reason = response ? `HTTP ${response.status}` : failure instanceof TimeoutError ? "a timeout" : networkDetail(failure);
      note(`retrying ${target.host}${target.pathname} after ${reason}, try ${tries + 1} of ${config.attempts}`);
      response?.body?.cancel().catch(() => {});
      await sleep(waitMs, context.signal);
      context.retries += 1;
    }
  };
}

// Whether a response is worth another try, and after how long.
function judge(response, now, config) {
  if (RETRY_STATUSES.has(response.status)) return { retry: true };
  if (response.status === 429) {
    const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"), now);
    if (retryAfterMs !== undefined && retryAfterMs <= config.maxRetryAfterMs) return { retry: true, waitMs: retryAfterMs };
    return { retry: false, retryAfterMs };
  }
  return { retry: false };
}

// Retry-After is either whole seconds or an HTTP date.
export function parseRetryAfter(value, now) {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  if (/^\s*\d+\s*$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

// Node's fetch says only "fetch failed"; the cause has the useful part.
function networkDetail(error) {
  const cause = error?.cause;
  return String(cause?.code ?? cause?.message ?? error?.message ?? error);
}

// At most `max` tasks at once; the rest wait in order. A waiting task whose
// signal fires leaves the queue with the signal's reason. A finished task
// hands its slot straight to the next in line, so a newcomer cannot slip in
// between.
export function createLimiter(max) {
  let active = 0;
  const waiting = [];
  return async function limit(signal, task) {
    if (active < max) {
      active += 1;
    } else {
      await new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason);
        const entry = () => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        };
        const onAbort = () => {
          waiting.splice(waiting.indexOf(entry), 1);
          reject(signal.reason);
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        waiting.push(entry);
      });
    }
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  };
}
