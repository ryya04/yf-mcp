import { createYahooFinanceMcpServer } from "yahoo-finance2/mcp";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import * as z from "zod";
import { fetchMonexNav } from "./funds/monex.js";

const MAX_CODES = 10;

function textResult(value) {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    structuredContent: { result: value },
  };
}

export function registerFundNavTool(server, { fetch } = {}) {
  server.registerTool(
    "fundNav",
    {
      title: "Japanese fund NAV",
      description:
        "Get the latest 基準価額 (NAV) of Japanese mutual funds by 協会コード, the 8-character " +
        "code from the Investment Trusts Association (e.g. 0331418A). Data comes from Monex " +
        "Securities' public fund pages, so funds Monex doesn't sell are not available. nav is " +
        "yen per 10,000 units (口); navPerUnit is yen per unit. date is the 基準日.",
      inputSchema: {
        codes: z
          .union([z.string(), z.array(z.string()).min(1).max(MAX_CODES)])
          .describe(`One 協会コード or up to ${MAX_CODES} of them.`),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ codes }) => {
      const list = Array.isArray(codes) ? codes : [codes];
      const results = [];
      // One request at a time, to go easy on Monex.
      for (const code of list) {
        try {
          results.push(await fetchMonexNav(code, { fetch }));
        } catch (e) {
          results.push({ code: String(code), error: e?.message ?? String(e) });
        }
      }
      const out = textResult(results);
      if (results.every((r) => r.error)) out.isError = true;
      return out;
    },
  );
}

// Returns a (Request) => Response handler for MCP over Streamable HTTP,
// with the yahoo-finance2 tools plus any optional tools that are turned on.
export function createMcpHandler({ client, fundNav = false, fetch } = {}) {
  return async function handleMcp(request) {
    const server = createYahooFinanceMcpServer({ client });
    if (fundNav) registerFundNavTool(server, { fetch });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      return await transport.handleRequest(request);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return Response.json(
        { jsonrpc: "2.0", error: { code: -32603, message }, id: null },
        { status: 500 },
      );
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
