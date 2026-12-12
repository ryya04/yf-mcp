import { test } from "node:test";
import assert from "node:assert/strict";
import { createNodeServer } from "../lib/node-http.js";

async function serve(handle) {
  const server = createNodeServer(handle);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise((r) => server.close(r)) };
}

test("passes method, path, query, headers and body to the handler", async () => {
  let seen;
  const { base, close } = await serve(async (req) => {
    seen = { method: req.method, url: new URL(req.url), type: req.headers.get("content-type"), body: await req.text() };
    return Response.json({ ok: true }, { status: 201, headers: { "x-test": "yes" } });
  });
  try {
    const res = await fetch(`${base}/mcp/abc?check=AAPL`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"a":1}',
    });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get("x-test"), "yes");
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal(seen.method, "POST");
    assert.equal(seen.url.pathname, "/mcp/abc");
    assert.equal(seen.url.searchParams.get("check"), "AAPL");
    assert.equal(seen.type, "application/json");
    assert.equal(seen.body, '{"a":1}');
  } finally {
    await close();
  }
});

test("a GET reaches the handler with no body", async () => {
  let body;
  const { base, close } = await serve(async (req) => {
    body = req.body;
    return new Response("hi");
  });
  try {
    const res = await fetch(`${base}/x`);
    assert.equal(await res.text(), "hi");
    assert.equal(body, null);
  } finally {
    await close();
  }
});

test("a handler that throws gives a 500, not a crash", async () => {
  const { base, close } = await serve(async () => {
    throw new Error("boom");
  });
  const original = console.error;
  console.error = () => {};
  try {
    const res = await fetch(`${base}/x`);
    assert.equal(res.status, 500);
  } finally {
    console.error = original;
    await close();
  }
});

test("a body over 1 MB is refused with 413", async () => {
  let called = false;
  const { base, close } = await serve(async () => {
    called = true;
    return new Response("no");
  });
  try {
    const res = await fetch(`${base}/x`, { method: "POST", body: "x".repeat(1024 * 1024 + 1) });
    assert.equal(res.status, 413);
    assert.equal(called, false);
  } finally {
    await close();
  }
});
