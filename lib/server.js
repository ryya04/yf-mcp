import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { underOneDeadline } from "./client.js";
import { errorText } from "./errors.js";
import { clean } from "./lean.js";
import { TOOLS } from "./tools.js";

const INSTRUCTIONS =
  "Yahoo Finance market data, read-only. Use search first when you are not sure of a symbol. " +
  "Symbol forms: US 'AAPL'; share class with a hyphen 'BRK-B'; other markets with a suffix '7203.T', 'SHEL.L', '0700.HK', 'SAP.DE'; " +
  "indices '^GSPC'; currencies 'EURJPY=X'; crypto 'BTC-USD'; futures 'CL=F'. " +
  "Prices may be delayed, and data can be missing for some markets or delisted symbols. " +
  "Read each result's note and error fields: they say what is missing and which call to make next.";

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
  const server = new McpServer({ name: "yf-mcp", version: "0.3.0" }, { instructions: INSTRUCTIONS });
  for (const tool of tools) {
    server.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: tool.inputSchema, annotations: ANNOTATIONS },
      async (input) => {
        try {
          // One deadline for the whole tool call, however many requests it makes.
          return okResult(await underOneDeadline(client, () => tool.call(client, input)));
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
