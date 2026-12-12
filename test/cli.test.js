import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
