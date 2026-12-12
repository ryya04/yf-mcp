import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { clean } from "./lean.js";
import { TOOLS } from "./tools.js";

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

// What the agent can do about an error, when Yahoo's own message doesn't say.
export function errorHint(error) {
  const message = error instanceof Error ? error.message : String(error);
  if (error?.code === 429 || /too many requests|rate limit/i.test(message)) {
    return "Yahoo is rate-limiting this server. Wait a minute before trying again.";
  }
  if (/not found|no data found|delisted/i.test(message)) {
    return "Check the symbol with the search tool.";
  }
  return undefined;
}

function errorResult(error) {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : `Error: ${String(error)}`;
  const hint = errorHint(error);
  return { content: [{ type: "text", text: hint ? `${message.replace(/\.$/, "")}. ${hint}` : message }], isError: true };
}

export function createServer({ client, tools = TOOLS }) {
  const server = new McpServer({ name: "yf-mcp", version: "0.2.0" }, { instructions: INSTRUCTIONS });
  for (const tool of tools) {
    server.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: tool.inputSchema, annotations: ANNOTATIONS },
      async (input) => {
        try {
          return okResult(await tool.call(client, input));
        } catch (error) {
          return errorResult(error);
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
