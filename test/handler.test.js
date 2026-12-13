import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler, secretMatches } from "../lib/handler.js";

const SECRET = "s3cret-path-value";

function setup({ secret = SECRET, quote } = {}) {
  const calls = [];
  const mcp = async (req) => {
    calls.push(req);
    return new Response("mcp ok");
  };
  const client = { quote: quote ?? (async (syms) => syms.map((s) => ({ symbol: s, exchange: "NMS", marketState: "CLOSED", regularMarketPrice: 1, currency: "USD", regularMarketTime: "t" }))) };
  const handle = createHandler({ getSecret: () => secret, mcp, client });
  return { handle, calls };
}

test("secretMatches", () => {
  assert.equal(secretMatches("abc", "abc"), true);
  assert.equal(secretMatches("abd", "abc"), false);
  assert.equal(secretMatches("ab", "abc"), false);
  assert.equal(secretMatches("", ""), false);
  assert.equal(secretMatches("abc", undefined), false);
  assert.equal(secretMatches(undefined, "abc"), false);
});

test("wrong secret gets 404 and never reaches MCP", async () => {
  const { handle, calls } = setup();
  const res = await handle(new Request("https://x.test/api/mcp/nope", { method: "POST" }));
  assert.equal(res.status, 404);
  assert.equal(calls.length, 0);
});

test("unset secret rejects everything, including an empty path segment", async () => {
  const { handle, calls } = setup({ secret: undefined });
  for (const path of ["/api/mcp/", "/api/mcp/undefined", "/api/mcp/x"]) {
    const res = await handle(new Request("https://x.test" + path, { method: "POST" }));
    assert.equal(res.status, 404, path);
  }
  assert.equal(calls.length, 0);
});

test("right secret is forwarded to MCP at /mcp with query kept", async () => {
  const { handle, calls } = setup();
  const res = await handle(new Request(`https://x.test/api/mcp/${SECRET}?a=1`, { method: "POST", body: "{}" }));
  assert.equal(await res.text(), "mcp ok");
  assert.equal(calls.length, 1);
  const fwd = new URL(calls[0].url);
  assert.equal(fwd.pathname, "/mcp");
  assert.equal(fwd.search, "?a=1");
  assert.equal(calls[0].method, "POST");
});

test("health check returns plain quotes", async () => {
  const { handle, calls } = setup();
  const res = await handle(new Request(`https://x.test/api/mcp/${SECRET}?check=AAPL,MSFT`));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), [
    { symbol: "AAPL", price: 1, currency: "USD", time: "t" },
    { symbol: "MSFT", price: 1, currency: "USD", time: "t" },
  ]);
  assert.equal(calls.length, 0);
});

test("health check gives an error row to a symbol without a quote", async () => {
  // BRK.B: Yahoo sends a placeholder with no exchange, market state or price.
  const quote = async (syms, _opts, moduleOptions) => {
    assert.deepEqual(moduleOptions, { validateResult: false });
    return [
      { symbol: "AAPL", exchange: "NMS", marketState: "CLOSED", regularMarketPrice: 1, currency: "USD", regularMarketTime: "t" },
      { symbol: "BRK.B", quoteType: "EQUITY" },
    ];
  };
  const { handle } = setup({ quote });
  const res = await handle(new Request(`https://x.test/api/mcp/${SECRET}?check=AAPL,%20BRK.B`));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), [
    { symbol: "AAPL", price: 1, currency: "USD", time: "t" },
    {
      symbol: "BRK.B",
      error: "No quote: unknown or delisted symbol. Check it with search. If this is a share class, Yahoo writes it with a hyphen: try BRK-B.",
    },
  ]);
});

test("health check refuses an empty or oversized list without calling Yahoo", async () => {
  let called = 0;
  const { handle } = setup({ quote: async () => (called++, []) });
  for (const check of [",", "%20", " , ,", Array.from({ length: 51 }, (_, i) => `S${i}`).join(",")]) {
    const res = await handle(new Request(`https://x.test/api/mcp/${SECRET}?check=${check}`));
    assert.equal(res.status, 400, check);
    assert.match((await res.json()).error, /1 to 50 symbols/);
  }
  assert.equal(called, 0);
});

test("health check gives times as ISO strings with milliseconds", async () => {
  // Unchecked rows keep Yahoo's epoch seconds; monitors have always seen this format.
  const quote = async () => [{ symbol: "AAPL", exchange: "NMS", marketState: "CLOSED", regularMarketPrice: 5, currency: "USD", regularMarketTime: 1765486800 }];
  const { handle } = setup({ quote });
  const res = await handle(new Request(`https://x.test/api/mcp/${SECRET}?check=AAPL`));
  assert.deepEqual(await res.json(), [{ symbol: "AAPL", price: 5, currency: "USD", time: "2025-12-11T21:00:00.000Z" }]);
});

test("health check reports upstream errors as 502", async () => {
  const { handle } = setup({ quote: async () => { throw new Error("boom"); } });
  const res = await handle(new Request(`https://x.test/api/mcp/${SECRET}?check=AAPL`));
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /boom/);
});
