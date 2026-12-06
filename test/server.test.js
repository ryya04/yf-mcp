import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getYahooFinanceMcpToolNames } from "yahoo-finance2/mcp";
import { createMcpHandler } from "../lib/server.js";

const SAMPLE = readFileSync(new URL("./fixtures/monex-sample.html", import.meta.url), "utf8");

async function rpc(handler, method, params = {}) {
  const res = await handler(new Request("https://x.test/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }));
  assert.equal(res.status, 200);
  return (await res.json()).result;
}

const client = {};

test("without fundNav the tool list is exactly yahoo-finance2's", async () => {
  const { tools } = await rpc(createMcpHandler({ client }), "tools/list");
  assert.deepEqual(tools.map((t) => t.name), getYahooFinanceMcpToolNames());
});

test("with fundNav the tool is added", async () => {
  const { tools } = await rpc(createMcpHandler({ client, fundNav: true }), "tools/list");
  assert.ok(tools.some((t) => t.name === "fundNav"));
  assert.equal(tools.length, getYahooFinanceMcpToolNames().length + 1);
});

test("fundNav returns results and per-code errors", async () => {
  const fetch = async (url) =>
    url.endsWith("0331418A")
      ? new Response(SAMPLE, { headers: { "content-type": "text/html; charset=UTF-8" } })
      : new Response("", { status: 404 });
  const handler = createMcpHandler({ client, fundNav: true, fetch });
  const r = await rpc(handler, "tools/call", { name: "fundNav", arguments: { codes: ["0331418A", "89311265"] } });
  assert.equal(r.isError, undefined);
  const [ok, missing] = r.structuredContent.result;
  assert.equal(ok.nav, 37156);
  assert.equal(ok.date, "2026-12-04");
  assert.match(missing.error, /may not sell/);
});

test("fundNav marks the call as an error when every code fails", async () => {
  const fetch = async () => new Response("", { status: 404 });
  const handler = createMcpHandler({ client, fundNav: true, fetch });
  const r = await rpc(handler, "tools/call", { name: "fundNav", arguments: { codes: "89311265" } });
  assert.equal(r.isError, true);
});

test("fundNav rejects more than 10 codes", async () => {
  const handler = createMcpHandler({ client, fundNav: true, fetch: async () => new Response("") });
  const codes = Array.from({ length: 11 }, (_, i) => `0000000${i % 10}`);
  const r = await rpc(handler, "tools/call", { name: "fundNav", arguments: { codes } });
  assert.equal(r.isError, true);
});
