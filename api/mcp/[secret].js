import YahooFinance from "yahoo-finance2";
import { createYahooFinanceMcpWebHandler } from "yahoo-finance2/mcp";
import { createHandler } from "../../lib/handler.js";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
const mcp = createYahooFinanceMcpWebHandler({
  client: yahooFinance,
  path: "/mcp",
  allowedHosts: [], // Vercel host varies; access is gated by the secret path instead
});

const handle = createHandler({
  getSecret: () => process.env.MCP_SECRET,
  mcp,
  client: yahooFinance,
});

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
