#!/usr/bin/env node
// yf-mcp outside Vercel.
//   yf-mcp          MCP over stdio, for Claude Desktop, Claude Code and other local clients
//   yf-mcp --http   MCP over Streamable HTTP at /mcp/<MCP_SECRET>, on PORT (default 3000)
import { createClient } from "../lib/client.js";

const args = process.argv.slice(2);

if (args.includes("--help") || args.includes("-h")) {
  console.error(`Usage:
  yf-mcp          Serve MCP over stdio (for local clients)
  yf-mcp --http   Serve MCP over HTTP at /mcp/<MCP_SECRET>

Environment for --http:
  MCP_SECRET  required, a long random string (openssl rand -hex 32)
  PORT        default 3000
  HOST        default 127.0.0.1 (this machine only); 0.0.0.0 listens on all interfaces

Environment for both:
  YF_MCP_DEADLINE_MS   longest one tool call may take, default 20000
  YF_MCP_CONCURRENCY   most requests to Yahoo at once, default 4`);
  process.exit(0);
}

if (args.includes("--http")) {
  const { createHandler } = await import("../lib/handler.js");
  const { createMcpHandler } = await import("../lib/server.js");
  const { createNodeServer } = await import("../lib/node-http.js");

  if (!process.env.MCP_SECRET) {
    console.error("MCP_SECRET is not set. Generate one with: openssl rand -hex 32");
    process.exit(1);
  }
  const client = createClient();
  const handleSecret = createHandler({
    getSecret: () => process.env.MCP_SECRET,
    mcp: createMcpHandler({ client }),
    client,
  });
  // Only /mcp/<secret> is served; every other path is a 404.
  const handle = (request) =>
    /^\/mcp\/[^/]+$/.test(new URL(request.url).pathname)
      ? handleSecret(request)
      : new Response("Not Found", { status: 404 });
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? "127.0.0.1";
  const server = createNodeServer(handle);
  server.listen(port, host, () => {
    console.error(`yf-mcp listening on http://${host}:${port}/mcp/<MCP_SECRET>`);
  });
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
} else {
  // stdout carries the protocol, so anything a library prints goes to stderr.
  console.log = console.error;
  console.info = console.error;
  const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
  const { createServer } = await import("../lib/server.js");
  const server = createServer({ client: createClient(), uiOnlyWhenSupported: true });
  await server.connect(new StdioServerTransport());
}
