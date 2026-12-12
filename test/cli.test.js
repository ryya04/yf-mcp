import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const BIN = fileURLToPath(new URL("../bin/yf-mcp.js", import.meta.url));

// Sends JSON-RPC lines over stdio and collects the replies by id.
function stdioSession() {
  const child = spawn(process.execPath, [BIN], { stdio: ["pipe", "pipe", "pipe"] });
  let buffer = "";
  const lines = [];
  const waiters = new Map();
  child.stdout.on("data", (d) => {
    buffer += d;
    let i;
    while ((i = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, i);
      buffer = buffer.slice(i + 1);
      lines.push(line);
      const msg = JSON.parse(line);
      waiters.get(msg.id)?.(msg);
    }
  });
  const send = (msg) =>
    new Promise((resolve) => {
      if (msg.id !== undefined) waiters.set(msg.id, resolve);
      child.stdin.write(JSON.stringify(msg) + "\n");
      if (msg.id === undefined) resolve();
    });
  return { child, send, lines };
}

test("stdio mode answers initialize and lists the tools", { timeout: 20000 }, async () => {
  const { child, send, lines } = stdioSession();
  try {
    const init = await send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } },
    });
    assert.equal(init.result.serverInfo.name, "yf-mcp");
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    assert.equal(init.result.serverInfo.version, pkg.version, "lib/server.js version must match package.json");
    await send({ jsonrpc: "2.0", method: "notifications/initialized" });
    const list = await send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const names = list.result.tools.map((t) => t.name);
    assert.ok(names.includes("quote"));
    assert.ok(names.includes("options"));
    // Every line on stdout is protocol, nothing else.
    for (const line of lines) assert.equal(JSON.parse(line).jsonrpc, "2.0");
  } finally {
    child.kill();
  }
});

test("--http without MCP_SECRET exits with a clear message", { timeout: 20000 }, async () => {
  const env = { ...process.env };
  delete env.MCP_SECRET;
  const child = spawn(process.execPath, [BIN, "--http"], { env });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  const code = await new Promise((r) => child.on("close", r));
  assert.equal(code, 1);
  assert.match(err, /MCP_SECRET is not set/);
});

test("--http serves only /mcp/<secret>, on 127.0.0.1 by default", { timeout: 20000 }, async () => {
  const port = 30000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, MCP_SECRET: "cli-secret", PORT: String(port) };
  delete env.HOST;
  const child = spawn(process.execPath, [BIN, "--http"], { env });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  try {
    for (let i = 0; i < 50 && !err.includes("listening"); i++) await new Promise((r) => setTimeout(r, 100));
    assert.match(err, /listening on http:\/\/127\.0\.0\.1:/);
    const base = `http://127.0.0.1:${port}`;
    const list = (path) =>
      fetch(base + path, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
    const ok = await list("/mcp/cli-secret");
    assert.equal(ok.status, 200);
    assert.ok((await ok.json()).result.tools.some((t) => t.name === "quote"));
    for (const path of ["/other/cli-secret", "/cli-secret", "/mcp/x/cli-secret", "/mcp/wrong"]) {
      const res = await list(path);
      assert.equal(res.status, 404, path);
    }
  } finally {
    child.kill();
  }
});
