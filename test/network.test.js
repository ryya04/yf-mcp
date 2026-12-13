import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "../lib/client.js";
import { callTool, fakeYahoo } from "./fake-yahoo.js";

test("network: a failed result check makes no request beyond Yahoo", async (t) => {
  // The library's version check uses the global fetch, not the injected one.
  const global = t.mock.method(globalThis, "fetch", async () => Response.json({ version: "99.0.0" }));
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "log", () => {});
  const yahoo = fakeYahoo({ routes: [[/quoteSummary/, () => Response.json({ quoteSummary: { result: [{ price: [] }], error: null } })]] });
  const { isError, text } = await callTool(createClient({ fetch: yahoo.fetch }), "quoteSummary", { symbol: "AAPL", modules: ["price"] });
  assert.equal(isError, true);
  assert.match(text, /^FailedYahooValidationError/);
  // The check runs in the background after the error is logged.
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(global.mock.callCount(), 0);
  for (const { url } of yahoo.log) assert.match(new URL(url).hostname, /(^|\.)yahoo\.com$/);
});
