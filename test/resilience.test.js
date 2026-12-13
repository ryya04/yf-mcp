import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpHandler } from "../lib/server.js";
import { createClient } from "../lib/client.js";
import {
  DEFAULTS,
  NetworkError,
  TimeoutError,
  createCallRunner,
  createLimiter,
  createResilientFetch,
  parseRetryAfter,
  readConfig,
} from "../lib/resilience.js";
import { callTool, fakeClock, fakeYahoo, quoteRow, quotes } from "./fake-yahoo.js";

const URL_ = "https://query2.finance.yahoo.com/v7/finance/quote?symbols=AAPL&crumb=c";

// A fetch that answers from a list, one entry per request: a Response, an
// Error to throw, or "hang" for a request that never answers (until it is
// aborted).
function scripted(answers) {
  const calls = [];
  const fetch = (url, init) => {
    calls.push({ url, init });
    const answer = answers[Math.min(calls.length - 1, answers.length - 1)];
    if (answer === "hang") {
      return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
    }
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve(typeof answer === "function" ? answer() : answer.clone());
  };
  return { fetch, calls };
}

const fetchFailed = (code) => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(code), { code }) });

// The fetch and call runner wired as createClient wires them, minus the library.
function setup(answers, { config = DEFAULTS, random = () => 0.5 } = {}) {
  const clock = fakeClock();
  const notes = [];
  const network = scripted(answers);
  const fetch = createResilientFetch({ fetch: network.fetch, clock, random, config, note: (line) => notes.push(line) });
  const run = createCallRunner({ clock, config });
  return { clock, notes, calls: network.calls, get: (init = {}) => run(() => fetch(URL_, init)) };
}

test("retry: a 503 is tried again after a jittered wait, and the second answer is used", async () => {
  const t = setup([new Response("busy", { status: 503 }), Response.json({ ok: 1 })]);
  const response = await t.get();
  assert.equal(response.status, 200);
  assert.equal(t.calls.length, 2);
  // Half the 500 ms backoff plus half of it times random() = 0.5.
  assert.equal(t.clock.elapsed(), 375);
  assert.deepEqual(t.notes, ["retrying query2.finance.yahoo.com/v7/finance/quote after HTTP 503, try 2 of 3"]);
});

test("retry: the waits double, with jitter between half and all of each", async () => {
  for (const [random, expected] of [
    [() => 0, [250, 500]],
    [() => 0.999, [500, 1000]],
  ]) {
    const t = setup([new Response("", { status: 502 })], { random });
    const response = await t.get();
    assert.equal(response.status, 502, "after the last try the answer goes back as it is");
    assert.equal(t.calls.length, 3);
    assert.deepEqual(t.clock.waits.filter((ms) => ms < 10_000), expected);
  }
});

test("retry: network errors are tried again, then reported with their cause", async () => {
  let t = setup([fetchFailed("ECONNRESET"), fetchFailed("ECONNRESET"), Response.json({})]);
  assert.equal((await t.get()).status, 200);
  assert.equal(t.calls.length, 3);
  assert.match(t.notes[0], /after ECONNRESET, try 2 of 3$/);

  t = setup([fetchFailed("ENOTFOUND")]);
  const error = await t.get().catch((e) => e);
  assert.ok(error instanceof NetworkError);
  assert.equal(error.message, "Could not reach Yahoo (ENOTFOUND).");
  assert.equal(error.retries, 2);
  assert.equal(t.calls.length, 3);
});

test("retry: a 429 without Retry-After goes back at once", async () => {
  const t = setup([new Response("Too Many Requests", { status: 429 }), Response.json({})]);
  assert.equal((await t.get()).status, 429);
  assert.equal(t.calls.length, 1);
});

test("retry: a 429 with a short Retry-After is waited out once", async () => {
  const t = setup([new Response("", { status: 429, headers: { "retry-after": "2" } }), Response.json({})]);
  assert.equal((await t.get()).status, 200);
  assert.equal(t.calls.length, 2);
  assert.equal(t.clock.elapsed(), 2000);
});

test("retry: a 429 with a long Retry-After goes back with how long Yahoo asked for", async () => {
  const t = setup([new Response("", { status: 429, headers: { "retry-after": "120" } })]);
  const run = createCallRunner({ clock: t.clock });
  // Seen through the call runner, the time to wait rides on the error.
  const error = await run(async () => {
    const response = await t.get();
    throw Object.assign(new Error("HTTP 429"), { code: response.status });
  }).catch((e) => e);
  assert.equal(t.calls.length, 1);
  assert.equal(error.code, 429);
  assert.equal(error.retryAfterMs, 120_000);
});

test("retry: other client errors and non-GET requests are not tried again", async () => {
  let t = setup([new Response("", { status: 404 }), Response.json({})]);
  assert.equal((await t.get()).status, 404);
  assert.equal(t.calls.length, 1);
  t = setup([new Response("", { status: 503 }), Response.json({})]);
  assert.equal((await t.get({ method: "POST" })).status, 503);
  assert.equal(t.calls.length, 1);
});

test("timeout: a request that hangs is cut off and tried again", async () => {
  const t = setup(["hang", Response.json({})]);
  assert.equal((await t.get()).status, 200);
  assert.equal(t.calls.length, 2);
  assert.equal(t.clock.elapsed(), 10_000 + 375);
  assert.match(t.notes[0], /after a timeout, try 2 of 3$/);
  assert.ok(t.calls[0].init.signal.aborted, "the hung request was aborted");
});

test("deadline: a call that keeps hanging ends at the deadline with a TimeoutError", async () => {
  const t = setup(["hang"]);
  const error = await t.get().catch((e) => e);
  assert.ok(error instanceof TimeoutError);
  assert.equal(error.message, "Yahoo did not answer within 20 seconds.");
  assert.equal(t.clock.elapsed(), 20_000);
  // The second try got what was left of the deadline, and no third started.
  assert.equal(t.calls.length, 2);
  assert.equal(error.retries, 1);
  assert.ok(t.calls.every(({ init }) => init.signal.aborted));
});

test("deadline: no retry is started that could not finish in time", async () => {
  const config = { ...DEFAULTS, deadlineMs: 1_200 };
  const t = setup([new Response("", { status: 503 }), Response.json({})], { config });
  assert.equal((await t.get()).status, 503);
  assert.equal(t.calls.length, 1);
});

test("deadline: a call waiting for a free slot gives up at its deadline", async () => {
  const clock = fakeClock();
  const config = { ...DEFAULTS, concurrency: 1 };
  const network = scripted(["hang"]);
  const fetch = createResilientFetch({ fetch: network.fetch, clock, config });
  const first = createCallRunner({ clock, config })(() => fetch(URL_)).catch((e) => e);
  const second = createCallRunner({ clock, config: { ...config, deadlineMs: 3_000 } })(() => fetch(URL_)).catch((e) => e);
  const error = await second;
  assert.ok(error instanceof TimeoutError);
  assert.equal(clock.elapsed(), 3_000);
  // The second call never got the slot, so it sent nothing.
  assert.equal(network.calls.length, 1);
  assert.ok((await first) instanceof TimeoutError);
});

test("concurrency: at most the configured number of requests are in flight", async () => {
  let inFlight = 0;
  let most = 0;
  const release = [];
  const fetch = () => {
    inFlight++;
    most = Math.max(most, inFlight);
    return new Promise((resolve) => release.push(() => resolve(Response.json({})))).finally(() => inFlight--);
  };
  const clock = fakeClock();
  const config = { ...DEFAULTS, concurrency: 2 };
  const limited = createResilientFetch({ fetch, clock, config });
  const run = createCallRunner({ clock, config });
  const all = Promise.all([1, 2, 3, 4, 5].map(() => run(() => limited(URL_))));
  for (let done = 0; done < 5; done++) {
    while (!release.length) await new Promise((resolve) => setImmediate(resolve));
    assert.ok(inFlight <= 2);
    release.shift()();
  }
  assert.equal((await all).length, 5);
  assert.equal(most, 2);
});

test("limiter: a freed slot goes to the next in line, not to a newcomer", async () => {
  const limit = createLimiter(1);
  const order = [];
  let releaseFirst;
  const first = limit(undefined, () => new Promise((resolve) => (releaseFirst = resolve)));
  const second = limit(undefined, async () => order.push("second"));
  releaseFirst();
  const third = limit(undefined, async () => order.push("third"));
  await Promise.all([first, second, third]);
  assert.deepEqual(order, ["second", "third"]);
});

test("parseRetryAfter: reads seconds and HTTP dates", () => {
  const now = Date.UTC(2026, 11, 14, 15);
  assert.equal(parseRetryAfter("3", now), 3000);
  assert.equal(parseRetryAfter(new Date(now + 90_000).toUTCString(), now), 90_000);
  assert.equal(parseRetryAfter(new Date(now - 90_000).toUTCString(), now), 0);
  assert.equal(parseRetryAfter("soon", now), undefined);
  assert.equal(parseRetryAfter(null, now), undefined);
});

test("readConfig: two settings, each falling back to its default", () => {
  assert.deepEqual(readConfig({}), DEFAULTS);
  const set = readConfig({ YF_MCP_DEADLINE_MS: "8000", YF_MCP_CONCURRENCY: "2" });
  assert.equal(set.deadlineMs, 8000);
  assert.equal(set.concurrency, 2);
  for (const bad of ["", "abc", "-5", "1.5", "0", "999999999"]) {
    const config = readConfig({ YF_MCP_DEADLINE_MS: bad, YF_MCP_CONCURRENCY: bad });
    assert.equal(config.deadlineMs, DEFAULTS.deadlineMs, bad);
    assert.equal(config.concurrency, DEFAULTS.concurrency, bad);
  }
});

// Through the real library and the MCP server.

test("client: a 503 from Yahoo is retried and the tool answers", async () => {
  let failures = 1;
  const yahoo = fakeYahoo({
    routes: [[/v7\/finance\/quote/, () => (failures-- > 0 ? new Response("<html>busy</html>", { status: 503 }) : quotes([quoteRow("AAPL")]))]],
  });
  const lines = [];
  const client = createClient({ fetch: yahoo.fetch, clock: fakeClock(), random: () => 0.5, write: (line) => lines.push(line), env: {} });
  const { isError, text } = await callTool(client, "quote", { symbols: "AAPL" });
  assert.equal(isError, false, text);
  assert.equal(yahoo.dataRequests().length, 2);
  assert.deepEqual(lines, ["yf-mcp: retrying query2.finance.yahoo.com/v7/finance/quote after HTTP 503, try 2 of 3"]);
});

test("client: the crumb request is retried too", async () => {
  let failures = 1;
  const base = fakeYahoo({ routes: [[/v7\/finance\/quote/, () => quotes([quoteRow("AAPL")])]] });
  const fetch = (url, init) =>
    /getcrumb/.test(url) && failures-- > 0 ? Promise.reject(fetchFailed("ECONNRESET")) : base.fetch(url, init);
  const client = createClient({ fetch, clock: fakeClock(), write: () => {}, env: {} });
  const { isError, text } = await callTool(client, "quote", { symbols: "AAPL" });
  assert.equal(isError, false, text);
});

test("client: YF_MCP_DEADLINE_MS sets the deadline of each call", async () => {
  const yahoo = fakeYahoo({ routes: [[/v7\/finance\/quote/, (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)))]] });
  const clock = fakeClock();
  const client = createClient({ fetch: yahoo.fetch, clock, write: () => {}, env: { YF_MCP_DEADLINE_MS: "5000" } });
  const { isError, text } = await callTool(client, "quote", { symbols: "AAPL" });
  assert.equal(isError, true);
  assert.match(text, /^TimeoutError: Yahoo did not answer within 5 seconds\./);
  assert.equal(clock.elapsed(), 5000);
});

test("client: many calls at once keep to the concurrency limit", async () => {
  let inFlight = 0;
  let most = 0;
  const base = fakeYahoo({ routes: [[/v7\/finance\/quote/, () => quotes([quoteRow("AAPL")])]] });
  const fetch = async (url, init) => {
    inFlight++;
    most = Math.max(most, inFlight);
    await new Promise((resolve) => setImmediate(resolve));
    inFlight--;
    return base.fetch(url, init);
  };
  const client = createClient({ fetch, clock: fakeClock(), write: () => {}, env: { YF_MCP_CONCURRENCY: "2" } });
  const results = await Promise.all(Array.from({ length: 8 }, () => callTool(client, "quote", { symbols: "AAPL" })));
  for (const { isError, text } of results) assert.equal(isError, false, text);
  assert.equal(most, 2);
});

// What the agent reads when retries run out or the deadline passes.

async function toolError(route, { env = {}, symbols = "AAPL" } = {}) {
  const yahoo = fakeYahoo({ routes: [[/v7\/finance\/quote/, route]] });
  const client = createClient({ fetch: yahoo.fetch, clock: fakeClock(), random: () => 0.5, write: () => {}, env });
  const { isError, text } = await callTool(client, "quote", { symbols });
  assert.equal(isError, true, text);
  return text;
}

const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));

test("error text: the deadline says Yahoo did not answer and what to do", async () => {
  assert.equal(
    await toolError(hang),
    "TimeoutError: Yahoo did not answer within 20 seconds. This server already retried. Try once more in a minute; if that fails too, tell the user Yahoo is not answering right now.",
  );
  // With a deadline too short for a second try, it does not claim one.
  assert.equal(
    await toolError(hang, { env: { YF_MCP_DEADLINE_MS: "4000" } }),
    "TimeoutError: Yahoo did not answer within 4 seconds. Try once more in a minute; if that fails too, tell the user Yahoo is not answering right now.",
  );
});

test("error text: a network failure names its cause", async () => {
  assert.equal(
    await toolError(() => {
      throw fetchFailed("ECONNREFUSED");
    }),
    "NetworkError: Could not reach Yahoo (ECONNREFUSED). This server could not reach Yahoo, even after retrying. Try once more in a minute; if that fails too, tell the user Yahoo can't be reached from this server right now.",
  );
});

test("error text: Yahoo failing every try says the retries were made", async () => {
  assert.equal(
    await toolError(() => new Response("<html>down</html>", { status: 503 })),
    "HTTPError: Yahoo answered with a web page instead of data (HTTP 503). Yahoo is not serving data right now, even after retries. Tell the user and try again later.",
  );
});

test("error text: a rate limit passes on how long Yahoo asked to wait", async () => {
  assert.equal(
    await toolError(() => new Response("Too Many Requests", { status: 429, headers: { "retry-after": "300" } })),
    "HTTPError: Too Many Requests. Yahoo is rate-limiting this server and asked it to wait 5 minutes. Don't retry before then; tell the user.",
  );
  assert.equal(
    await toolError(() => new Response("Too Many Requests", { status: 429, headers: { "retry-after": "30" } })),
    "HTTPError: Too Many Requests. Yahoo is rate-limiting this server and asked it to wait 30 seconds. Don't retry before then; tell the user.",
  );
  assert.equal(
    await toolError(() => new Response("Too Many Requests", { status: 429 })),
    "HTTPError: Too Many Requests. Yahoo is rate-limiting this server. Don't retry right away; tell the user and try again later.",
  );
});

test("client: withDeadline gives several calls one deadline between them", async () => {
  const clock = fakeClock();
  // Each quote takes 9 seconds: under the request timeout, but three of them
  // do not fit in one 20 second deadline.
  const yahoo = fakeYahoo({
    routes: [[/v7\/finance\/quote/, () => new Promise((resolve) => clock.setTimeout(() => resolve(quotes([quoteRow("AAPL")])), 9_000))]],
  });
  const client = createClient({ fetch: yahoo.fetch, clock, write: () => {}, env: {} });
  const quote = () => client.quote("AAPL", {}, { validateResult: false });
  const error = await client.withDeadline(async () => {
    await quote();
    await quote();
    await quote();
  }).catch((e) => e);
  assert.ok(error instanceof TimeoutError);
  assert.equal(clock.elapsed(), 20_000);
  // Outside withDeadline each call has its own.
  await quote();
  await quote();
  await quote();
  assert.equal(clock.elapsed(), 47_000);
});

test("server: a tool that makes two calls gets one deadline for both", async () => {
  const clock = fakeClock();
  // trendingSymbols asks for the list (9 seconds here), then for quotes,
  // which never answer in time. With a deadline of its own the second call
  // would run to 29 seconds.
  const slow = (ms, body) => () => new Promise((resolve) => clock.setTimeout(() => resolve(body()), ms));
  const yahoo = fakeYahoo({
    routes: [
      [/finance\/trending/, slow(9_000, () => Response.json({ finance: { result: [{ count: 1, quotes: [{ symbol: "AAPL" }], jobTimestamp: 1, startInterval: 1 }], error: null } }))],
      [/v7\/finance\/quote/, slow(60_000, () => quotes([quoteRow("AAPL")]))],
    ],
  });
  const client = createClient({ fetch: yahoo.fetch, clock, write: () => {}, env: {} });
  const res = await createMcpHandler({ client })(
    new Request("https://x.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "trendingSymbols", arguments: {} } }),
    }),
  );
  await res.json();
  // 9 seconds, then one 10 second try; no retry starts with a second left.
  assert.equal(clock.elapsed(), 19_000);
});
