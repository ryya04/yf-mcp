import { readFileSync } from "node:fs";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { underOneDeadline } from "./client.js";
import { errorText } from "./errors.js";
import { clean } from "./lean.js";
import { CHART_RESOURCE_PATTERN, CHART_RESOURCE_URI } from "./show-chart.js";
import { TOOLS } from "./tools.js";
import CHART_HTML from "./ui/chart-html.js";

// package.json is the one place the version is written. It is read with fs
// rather than a JSON import, which Node 22 before 22.12 flags as experimental
// on stderr. The Docker image and the traced Vercel function both include
// package.json, so every entry point finds it.
const { version: VERSION } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const INSTRUCTIONS =
  "Yahoo Finance market data, read-only. Use search first when you are not sure of a symbol. " +
  "Symbol forms: US 'AAPL'; share class with a hyphen 'BRK-B'; other markets with a suffix '7203.T', 'SHEL.L', '0700.HK', 'SAP.DE'; " +
  "indices '^GSPC'; currencies 'EURJPY=X'; crypto 'BTC-USD'; futures 'CL=F'. " +
  "Prices may be delayed, and data can be missing for some markets or delisted symbols. " +
  "Read each result's note and error fields: they say what is missing and which call to make next.";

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
// `meta` is for a tool's widget: it travels in the result's _meta under
// `metaKey`, which is not part of what the assistant reads.
export function okResult(value, meta, metaKey) {
  const result = { content: [{ type: "text", text: JSON.stringify(clean(value)) ?? "null" }] };
  if (meta !== undefined) result._meta = { [metaKey]: clean(meta) };
  return result;
}

// What tools/list says about a tool's widget. Hosts from before the
// extension settled read the page's address from "ui/resourceUri"; a tool
// only the widget calls is not announced to them.
function uiMeta({ resourceUri, visibility }) {
  if (visibility) return { ui: { resourceUri, visibility } };
  return { ui: { resourceUri }, "ui/resourceUri": resourceUri };
}

function errorResult(error, tool, input) {
  const hasSymbol = "symbol" in tool.inputSchema || "symbols" in tool.inputSchema;
  const text = errorText(error, { hasSymbol, symbol: input?.symbol });
  return { content: [{ type: "text", text }], isError: true };
}

// `uiOnlyWhenSupported` is for a connection that lasts (stdio): once the
// client has said what it supports, tools with a widget and the widget's
// page are hidden from one that cannot show widgets. The HTTP handler is stateless and never hears
// that, so there those tools are always listed; their text result stands on
// its own. `chartHtml` lets the preview serve a freshly built page.
export function createServer({ client, tools = TOOLS, uiOnlyWhenSupported = false, chartHtml = CHART_HTML }) {
  const server = new McpServer({ name: "yf-mcp", version: VERSION }, { instructions: INSTRUCTIONS });
  const withUi = [];
  // Set over stdio for a client that cannot show widgets.
  let hidden = false;
  for (const tool of tools) {
    const registered = server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: ANNOTATIONS,
        ...(tool.ui && { _meta: uiMeta(tool.ui) }),
      },
      async (input) => {
        try {
          // One deadline for the whole tool call, however many requests it makes.
          const output = await underOneDeadline(client, () => tool.call(client, input));
          return tool.ui?.metaKey ? okResult(output.value, output.meta, tool.ui.metaKey) : okResult(output);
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
    const about = { title: "Price chart", description: "Interactive price chart shown by showChart.", mimeType: UI_MIME_TYPE };
    const page = async (uri) => {
      if (hidden) throw new McpError(ErrorCode.InvalidParams, `Resource ${uri.href} not found`);
      return { contents: [{ uri: uri.href, mimeType: UI_MIME_TYPE, text: chartHtml, _meta: { ui: { prefersBorder: false } } }] };
    };
    withUi.push(server.registerResource("chart", CHART_RESOURCE_URI, about, page));
    // An earlier page's address still gets the current page: a host may ask
    // for the one it remembers. These do not appear in resources/list.
    server.registerResource("chart-earlier", new ResourceTemplate(CHART_RESOURCE_PATTERN, { list: undefined }), about, page);
  }
  if (uiOnlyWhenSupported) {
    server.server.oninitialized = () => {
      const ui = server.server.getClientCapabilities()?.extensions?.[UI_EXTENSION];
      if (ui?.mimeTypes?.includes(UI_MIME_TYPE)) return;
      // The SDK cannot switch a template off, so the page itself refuses.
      hidden = true;
      for (const item of withUi) item.disable();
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
