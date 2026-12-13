// A fake Yahoo for tests that run the real yahoo-finance2 through
// createClient. It hands out cookies and crumbs the way Yahoo does and lets a
// test decide which crumbs Yahoo accepts and what each data URL answers.
// (node --test also loads this file; it has no tests of its own.)
import { createMcpHandler } from "../lib/server.js";

export const quoteRow = (symbol, extra = {}) => ({
  symbol,
  language: "en-US",
  region: "US",
  quoteType: "EQUITY",
  triggerable: true,
  marketState: "CLOSED",
  tradeable: false,
  exchange: "NMS",
  fullExchangeName: "NasdaqGS",
  market: "us_market",
  sourceInterval: 15,
  exchangeDataDelayedBy: 0,
  exchangeTimezoneName: "America/New_York",
  exchangeTimezoneShortName: "EST",
  gmtOffSetMilliseconds: -18000000,
  esgPopulated: false,
  priceHint: 2,
  regularMarketPrice: 5,
  ...extra,
});

export const quotes = (rows) => Response.json({ quoteResponse: { result: rows, error: null } });

// What Yahoo sent live for a stale crumb (2026-12-13).
export const invalidCrumb = () =>
  Response.json({ finance: { result: null, error: { code: "Unauthorized", description: "Invalid Crumb" } } }, { status: 401 });

// `crumbs` are handed out in order, one per crumb request. `accepted` says
// which of them data requests may use; any other gets `rejected()`. `routes`
// maps a URL pattern to (url, init) => Response for data requests.
export function fakeYahoo({ crumbs = ["crumb-1"], accepted = crumbs, rejected = invalidCrumb, routes = [] } = {}) {
  const log = [];
  let handedOut = 0;
  const fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    log.push({ url: String(input), init });
    if (url.hostname === "finance.yahoo.com") {
      return new Response("<html></html>", { headers: { "set-cookie": "A3=session; Domain=.yahoo.com; Path=/; Max-Age=3600" } });
    }
    if (url.pathname === "/v1/test/getcrumb") {
      return new Response(crumbs[Math.min(handedOut++, crumbs.length - 1)]);
    }
    const crumb = url.searchParams.get("crumb");
    if (crumb !== null && !accepted.includes(crumb)) return rejected(url, init);
    for (const [pattern, respond] of routes) if (pattern.test(String(input))) return respond(url, init);
    return Response.json({ error: `no route for ${url.pathname}` }, { status: 404 });
  };
  return {
    fetch,
    log,
    crumbRequests: () => log.filter(({ url }) => url.includes("/v1/test/getcrumb")).length,
    dataRequests: () => log.filter(({ url }) => url.includes("query2.finance.yahoo.com")),
  };
}

export async function callTool(client, name, args) {
  const res = await createMcpHandler({ client })(
    new Request("https://x.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
  );
  const { result } = await res.json();
  return { isError: result.isError === true, text: result.content[0].text };
}

// A clock for createClient whose timers fire in order of their due time as
// soon as nothing else is running, so waits take no real time. "Nothing
// else running" is twenty turns of the event loop with the timer still
// due, which is plenty here: the fakes do no real I/O. `waits` lists every
// timer's length in the order set.
export function fakeClock(start = Date.UTC(2026, 11, 14, 15)) {
  let now = start;
  let lastId = 0;
  let pumping = false;
  const timers = new Map();
  const waits = [];
  const idle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (timers.size) {
        await idle();
        if (!timers.size) break;
        const [id, timer] = [...timers].reduce((a, b) => (b[1].at < a[1].at ? b : a));
        timers.delete(id);
        now = Math.max(now, timer.at);
        timer.fn();
      }
    } finally {
      pumping = false;
    }
  }
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = ++lastId;
      timers.set(id, { fn, at: now + ms });
      waits.push(ms);
      pump();
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    waits,
    elapsed: () => now - start,
  };
}
