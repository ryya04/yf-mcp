import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { underOneDeadline } from "./client.js";
import { errorText } from "./errors.js";
import { clean } from "./lean.js";
import { CHART_META_KEY, CHART_RESOURCE_URI } from "./show-chart.js";
import { TOOLS } from "./tools.js";
import CHART_HTML from "./ui/chart-html.js";

const INSTRUCTIONS =
  "Yahoo Finance market data, read-only. Use search first when you are not sure of a symbol. " +
  "Symbol forms: US 'AAPL'; share class with a hyphen 'BRK-B'; other markets with a suffix '7203.T', 'SHEL.L', '0700.HK', 'SAP.DE'; " +
  "indices '^GSPC'; currencies 'EURJPY=X'; crypto 'BTC-USD'; futures 'CL=F'. " +
  "Prices may be delayed, and data can be missing for some markets or delisted symbols. " +
  "Read each result's note and error fields: they say what is missing and which call to make next. " +
  "When the user asks to see a chart, call showChart: it displays one and returns only a summary.";

// MCP Apps (SEP-1865): a tool names a ui:// resource, and a host that
// supports the extension renders that page next to the tool's result.
export const UI_EXTENSION = "io.modelcontextprotocol/ui";
export const UI_MIME_TYPE = "text/html;profile=mcp-app";

const ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
};

// Each result is sent once, as compact JSON text. (yahoo-finance2's own
// server also sent it a second time as structuredContent.)
//
// `meta` is for a tool's widget: it travels in the result's _meta, which is
// not part of what the assistant reads.
export function okResult(value, meta) {
  const result = { content: [{ type: "text", text: JSON.stringify(clean(value)) ?? "null" }] };
  if (meta !== undefined) result._meta = { [CHART_META_KEY]: clean(meta) };
  return result;
}

function errorResult(error, tool, input) {
  const hasSymbol = "symbol" in tool.inputSchema || "symbols" in tool.inputSchema;
  const text = errorText(error, { hasSymbol, symbol: input?.symbol });
  return { content: [{ type: "text", text }], isError: true };
}

// `uiOnlyWhenSupported` is for a connection that lasts (stdio): once the
// client has said what it supports, tools with a widget are hidden from one
// that cannot show widgets. The HTTP handler is stateless and never hears
// that, so there those tools are always listed; their text result stands on
// its own. `chartHtml` lets the preview serve a freshly built page.
export function createServer({ client, tools = TOOLS, uiOnlyWhenSupported = false, chartHtml = CHART_HTML }) {
  const server = new McpServer({ name: "yf-mcp", version: "0.4.0" }, { instructions: INSTRUCTIONS });
  const withUi = [];
  for (const tool of tools) {
    const registered = server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: ANNOTATIONS,
        ...(tool.ui && { _meta: { ui: { resourceUri: tool.ui.resourceUri } } }),
      },
      async (input) => {
        try {
          // One deadline for the whole tool call, however many requests it makes.
          const output = await underOneDeadline(client, () => tool.call(client, input));
          return tool.ui ? okResult(output.value, output.meta) : okResult(output);
        } catch (error) {
          return errorResult(error, tool, input);
        }
      },
    );
    if (tool.ui) withUi.push(registered);
  }
  if (withUi.length) {
    // The page is whole in itself: it loads nothing, so it asks for no
    // exceptions to the host's default content security policy.
    server.registerResource(
      "chart",
      CHART_RESOURCE_URI,
      { title: "Price chart", description: "Interactive price chart shown by showChart.", mimeType: UI_MIME_TYPE },
      async (uri) => ({
        contents: [{ uri: uri.href, mimeType: UI_MIME_TYPE, text: chartHtml, _meta: { ui: { prefersBorder: false } } }],
      }),
    );
  }
  if (uiOnlyWhenSupported) {
    server.server.oninitialized = () => {
      const ui = server.server.getClientCapabilities()?.extensions?.[UI_EXTENSION];
      if (!ui?.mimeTypes?.includes(UI_MIME_TYPE)) for (const tool of withUi) tool.disable();
    };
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
