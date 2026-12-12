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

const RATE_LIMITED = "Yahoo is rate-limiting this server. Don't retry right away; tell the user and try again later.";

// Yahoo's own words for an error, kept short: an HTML error page becomes its
// status, and anything long is cut.
function errorMessage(error) {
  const message = (error instanceof Error ? error.message : String(error)).trim();
  if (message.startsWith("<")) return `Yahoo answered with an error page${error?.code ? ` (HTTP ${error.code})` : ""}`;
  return message.length > 300 ? `${message.slice(0, 300)}…` : message;
}

// What the agent can do about an error, when Yahoo's own message doesn't say.
// The patterns are the library's wording for each case; a bare "not found"
// is not enough, since Yahoo also says that when its own endpoints fail.
export function errorHint(error) {
  const message = errorMessage(error);
  if (error?.code === 429 || /too many requests|rate limit|status 429/i.test(message)) return RATE_LIMITED;
  if (/no set-cookie header/i.test(message)) {
    return "Yahoo refused to start a session, which is often a rate limit. Tell the user and try again later.";
  }
  if (/quote not found for symbol|no data found|delisted/i.test(message)) {
    return "Check the symbol with the search tool.";
  }
  if (error?.name === "FailedYahooValidationError") {
    return "Yahoo's answer was not in the expected shape, which often means an unknown symbol or region. Check the symbol with the search tool.";
  }
  return undefined;
}

function errorResult(error) {
  const name = error instanceof Error ? error.name : "Error";
  const message = errorMessage(error).replace(/[\s.!?:;,]+$/, "");
  const hint = errorHint(error);
  const text = [`${name}: ${message}`, hint].filter(Boolean).join(". ");
  return { content: [{ type: "text", text }], isError: true };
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
