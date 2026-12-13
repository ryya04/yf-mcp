import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "../lib/client.js";
import { createLogger, createRedactor } from "../lib/logger.js";
import { callTool, fakeClock, fakeYahoo } from "./fake-yahoo.js";

const CRUMB = "s3cretCrumb42";

// Records what the library prints to the console and what the client logs
// (its `write`) while `run` runs, without letting it through. (Mocking
// process.stdout.write itself would swallow the test runner's own messages,
// which travel on stdout; the library never writes to it directly.)
async function captureOutput(t, run) {
  const out = { stdout: [], stderr: [] };
  for (const name of ["log", "info", "debug", "dir", "table"]) {
    t.mock.method(console, name, (...args) => out.stdout.push(args.map(String).join(" ")));
  }
  for (const name of ["error", "warn", "trace"]) {
    t.mock.method(console, name, (...args) => out.stderr.push(args.map(String).join(" ")));
  }
  try {
    return { result: await run((line) => out.stderr.push(line)), out };
  } finally {
    t.mock.restoreAll();
  }
}

const failures = [
  ["a web page with HTTP 500", () => new Response("<html><body>Oops</body></html>", { status: 500 }), /^HTTPError: Yahoo answered with a web page instead of data \(HTTP 500\)\./],
  ["a 429 in plain text", () => new Response("Too Many Requests\r\n", { status: 429, statusText: "Too Many Requests" }), /^HTTPError: Too Many Requests\. Yahoo is rate-limiting this server\./],
  ["a 404 with JSON that is not Yahoo's error shape", () => Response.json({ message: "gone" }, { status: 404 }), /^HTTPError: \{"message":"gone"\}$/],
];

for (const [what, respond, expected] of failures) {
  test(`logs: ${what} leaves no crumb in any output and keeps the error text`, async (t) => {
    const yahoo = fakeYahoo({ crumbs: [CRUMB], routes: [[/quoteSummary/, respond]] });
    const { result, out } = await captureOutput(t, (write) =>
      callTool(createClient({ fetch: yahoo.fetch, write, clock: fakeClock() }), "quoteSummary", { symbol: "AAPL" }),
    );
    assert.equal(result.isError, true);
    assert.match(result.text, expected);
    assert.ok(yahoo.dataRequests()[0].url.includes(`crumb=${CRUMB}`), "the crumb was in the request URL");
    assert.deepEqual(out.stdout, []);
    assert.doesNotMatch(out.stderr.join("\n"), new RegExp(CRUMB));
    assert.doesNotMatch(result.text, new RegExp(CRUMB));
  });
}

test("logs: Yahoo's own JSON errors still reach the library's parsing", async (t) => {
  const body = { quoteSummary: { result: null, error: { code: "Not Found", description: "Quote not found for symbol: NOPE" } } };
  const yahoo = fakeYahoo({ crumbs: [CRUMB], routes: [[/quoteSummary/, () => Response.json(body, { status: 404 })]] });
  const { result, out } = await captureOutput(t, (write) => callTool(createClient({ fetch: yahoo.fetch, write }), "quoteSummary", { symbol: "NOPE" }));
  assert.equal(result.text, "Error: Quote not found for symbol: NOPE. Check the symbol with search.");
  assert.deepEqual(out.stdout, []);
  assert.deepEqual(out.stderr, []);
});

test("logs: the library's validation report goes to the logger, on stderr, without the crumb", async (t) => {
  const lines = [];
  const yahoo = fakeYahoo({
    crumbs: [CRUMB],
    // An answer the library's schema rejects, holding the request URL in
    // the field the report quotes.
    // options, because quoteSummary no longer asks the library to check.
    routes: [[/finance\/options/, (url) => Response.json({ optionChain: { result: [{ underlyingSymbol: "AAPL", expirationDates: [], strikes: [], hasMiniOptions: false, options: [], quote: { symbol: "AAPL", quoteType: url.href } }], error: null } })]],
  });
  const client = createClient({ fetch: yahoo.fetch, write: (line) => lines.push(line) });
  const { result, out } = await captureOutput(t, () => callTool(client, "options", { symbol: "AAPL" }));
  assert.equal(result.isError, true);
  assert.match(result.text, /^FailedYahooValidationError/);
  assert.ok(lines.length > 0, "the report was logged");
  assert.match(lines[0], /^yahoo-finance2 error: /);
  // The library also prints the schema with a bare console.log here, which
  // bin/yf-mcp.js sends to stderr under stdio. It holds no crumb.
  assert.doesNotMatch(out.stdout.join("\n") + out.stderr.join("\n"), new RegExp(CRUMB));
  assert.match(lines.join("\n"), /crumb=\[redacted\]/, "the report quoted the URL");
  assert.doesNotMatch(lines.join("\n"), new RegExp(CRUMB));
});

test("logger: sends info, warn, error and dir to the one writer and drops debug", () => {
  const lines = [];
  const logger = createLogger({ write: (line) => lines.push(line) });
  logger.debug("New crumb: abc");
  logger.info("a", 1);
  logger.warn("b");
  logger.error("c", { d: 2 });
  logger.dir({ e: [3] });
  assert.deepEqual(lines, [
    "yahoo-finance2 info: a 1",
    "yahoo-finance2 warn: b",
    "yahoo-finance2 error: c { d: 2 }",
    "yahoo-finance2: { e: [ 3 ] }",
  ]);
});

test("logger: blanks crumbs it has seen and any crumb parameter", () => {
  const redactor = createRedactor();
  redactor.learn(`https://query2.finance.yahoo.com/v7/finance/quote?symbols=AAPL&crumb=${CRUMB}`);
  redactor.learn("not a url");
  const lines = [];
  const logger = createLogger({ write: (line) => lines.push(line), redact: redactor.redact });
  logger.error(`https://query1.finance.yahoo.com/x?crumb=other&y=1`);
  logger.error(`the crumb is ${CRUMB}`);
  logger.dir({ crumb: CRUMB });
  assert.deepEqual(lines, [
    "yahoo-finance2 error: https://query1.finance.yahoo.com/x?crumb=[redacted]&y=1",
    "yahoo-finance2 error: the crumb is [redacted]",
    "yahoo-finance2: { crumb: '[redacted]' }",
  ]);
});
