import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient, createSession } from "../lib/client.js";
import { callTool, fakeYahoo, quoteRow, quotes } from "./fake-yahoo.js";

// The real yahoo-finance2 over a fake Yahoo: the session handling under test
// is the library's own cookie jar and crumb cache.

const quoteRoute = [/v7\/finance\/quote/, () => quotes([quoteRow("AAPL")])];
const unableToAccess = () =>
  Response.json(
    {
      finance: {
        result: null,
        error: { code: "Unauthorized", description: "User is unable to access this feature - https://bit.ly/yahoo-finance-api-feedback" },
      },
    },
    { status: 401 },
  );

test("session: a rejected crumb is replaced and the call succeeds", async () => {
  const yahoo = fakeYahoo({ crumbs: ["stale", "fresh"], accepted: ["fresh"], routes: [quoteRoute] });
  const client = createClient({ fetch: yahoo.fetch });
  const { isError, text } = await callTool(client, "quote", { symbols: "AAPL" });
  assert.equal(isError, false, text);
  assert.equal(JSON.parse(text)[0].regularMarketPrice, 5);
  assert.equal(yahoo.crumbRequests(), 2);
  assert.deepEqual(
    yahoo.dataRequests().map(({ url }) => new URL(url).searchParams.get("crumb")),
    ["stale", "fresh"],
  );
});

test("session: quote's wording for a stale session is recognised too", async () => {
  const yahoo = fakeYahoo({ crumbs: ["stale", "fresh"], accepted: ["fresh"], rejected: unableToAccess, routes: [quoteRoute] });
  const { isError, text } = await callTool(createClient({ fetch: yahoo.fetch }), "quote", { symbols: "AAPL" });
  assert.equal(isError, false, text);
  assert.equal(yahoo.crumbRequests(), 2);
});

test("session: a crumb the library has pinned is still replaced when Yahoo rejects it", async () => {
  // After a crumb has served two calls the library returns it from a cached
  // promise without looking at the cookie jar again, so clearing cookies alone
  // would not be enough.
  const accepted = ["first", "second"];
  const yahoo = fakeYahoo({ crumbs: ["first", "second"], accepted, routes: [quoteRoute] });
  const client = createClient({ fetch: yahoo.fetch });
  for (let i = 0; i < 3; i++) assert.equal((await callTool(client, "quote", { symbols: "AAPL" })).isError, false);
  assert.equal(yahoo.crumbRequests(), 1);
  accepted.shift(); // Yahoo stops accepting "first"
  const { isError, text } = await callTool(client, "quote", { symbols: "AAPL" });
  assert.equal(isError, false, text);
  assert.equal(yahoo.crumbRequests(), 2);
  // The new session sticks.
  assert.equal((await callTool(client, "quote", { symbols: "AAPL" })).isError, false);
  assert.equal(yahoo.crumbRequests(), 2);
});

test("session: a new session that is rejected too ends the call with an error that says so", async () => {
  const yahoo = fakeYahoo({ crumbs: ["a", "b", "c"], accepted: [], routes: [quoteRoute] });
  const { isError, text } = await callTool(createClient({ fetch: yahoo.fetch }), "quote", { symbols: "AAPL" });
  assert.equal(isError, true);
  assert.equal(text, "Error: Invalid Crumb. Yahoo rejected this server's session, and a new one too. Tell the user and try again later.");
  // One new session per call, not a loop.
  assert.equal(yahoo.crumbRequests(), 2);
  assert.equal(yahoo.dataRequests().length, 2);
});

test("session: calls rejected together start one new session between them", async () => {
  const accepted = ["stale", "fresh"];
  const yahoo = fakeYahoo({ crumbs: ["stale", "fresh"], accepted, routes: [quoteRoute] });
  const client = createClient({ fetch: yahoo.fetch });
  // Get the crumb in place first, so the parallel calls share it.
  assert.equal((await callTool(client, "quote", { symbols: "AAPL" })).isError, false);
  accepted.shift();
  const results = await Promise.all([1, 2, 3].map(() => callTool(client, "quote", { symbols: "AAPL" })));
  for (const { isError, text } of results) assert.equal(isError, false, text);
  assert.equal(yahoo.crumbRequests(), 2);
});

test("session: an HTTP 401 without Yahoo's JSON counts as a rejection", async () => {
  const yahoo = fakeYahoo({
    crumbs: ["stale", "fresh"],
    accepted: ["fresh"],
    rejected: () => new Response("Unauthorized", { status: 401 }),
    routes: [quoteRoute],
  });
  const { isError, text } = await callTool(createClient({ fetch: yahoo.fetch }), "quote", { symbols: "AAPL" });
  assert.equal(isError, false, text);
  assert.equal(yahoo.crumbRequests(), 2);
});

test("session: other errors are not retried", async () => {
  let clears = 0;
  const session = createSession(() => clears++);
  let calls = 0;
  await assert.rejects(
    session.run(async () => {
      calls++;
      throw Object.assign(new Error("Quote not found for symbol: NOPE"), { code: 404 });
    }),
    /Quote not found/,
  );
  assert.equal(calls, 1);
  assert.equal(clears, 0);
});
