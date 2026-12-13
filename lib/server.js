import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { errorText } from "./errors.js";
import { clean } from "./lean.js";
import { TOOLS } from "./tools.js";

// package.json is the one place the version is written. It is read with fs
// rather than a JSON import, which Node 22 before 22.12 flags as experimental
// on stderr. The Docker image and the traced Vercel function both include
// package.json, so every entry point finds it.
const { version: VERSION } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const INSTRUCTIONS =
  "Yahoo Finance market data. Use search first when you are not sure of a symbol. " +
  "Prices may be delayed, and data can be missing for some markets or delisted symbols.";

const ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
};

// Each result is sent once, as compact JSON text. (yahoo-finance2's own
// server also sent it a second time as structuredContent.)
export function okResult(value) {
  return { content: [{ type: "text", text: JSON.stringify(clean(value)) ?? "null" }] };
}

function errorResult(error, tool, input) {
  const hasSymbol = "symbol" in tool.inputSchema || "symbols" in tool.inputSchema;
  const text = errorText(error, { hasSymbol, symbol: input?.symbol });
  return { content: [{ type: "text", text }], isError: true };
}

export function createServer({ client, tools = TOOLS }) {
  const server = new McpServer({ name: "yf-mcp", version: VERSION }, { instructions: INSTRUCTIONS });
  for (const tool of tools) {
    server.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: tool.inputSchema, annotations: ANNOTATIONS },
      async (input) => {
        try {
          return okResult(await tool.call(client, input));
        } catch (error) {
          return errorResult(error, tool, input);
        }
      },
    );
  }
  return server;
}

// Returns a (Request) => Response handler for MCP over Streamable HTTP.
// Stateless: every request gets a fresh server and transport.
export function createMcpHandler({ client, tools }) {
  return async function handleMcp(request) {
    const server = createServer({ client, tools });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      return await transport.handleRequest(request);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return Response.json({ jsonrpc: "2.0", error: { code: -32603, message }, id: null }, { status: 500 });
    } finally {
      await transport.close();
      try {
        await server.close();
      } catch {
        // nothing to report once the response is built
      }
    }
  };
}
