import YahooFinance from "yahoo-finance2";
import { createYahooFinanceMcpWebHandler } from "yahoo-finance2/mcp";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
const mcp = createYahooFinanceMcpWebHandler({
  client: yahooFinance,
  path: "/mcp",
  allowedHosts: [], // Vercel host varies; access is gated by the secret path instead
});

async function handle(request) {
  const url = new URL(request.url);
  const secret = url.pathname.split("/").pop();
  if (!process.env.MCP_SECRET || secret !== process.env.MCP_SECRET) {
    return new Response("Not Found", { status: 404 });
  }
  // Health check: GET ?check=SYMBOL returns a plain quote
  const check = url.searchParams.get("check");
  if (request.method === "GET" && check) {
    try {
      const q = await yahooFinance.quote(check.split(","));
      const rows = (Array.isArray(q) ? q : [q]).map((x) => ({ symbol: x.symbol, price: x.regularMarketPrice, currency: x.currency, time: x.regularMarketTime }));
      return Response.json(rows);
    } catch (e) {
      return Response.json({ error: String(e) }, { status: 502 });
    }
  }
  url.pathname = "/mcp";
  return mcp(new Request(url, request));
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
