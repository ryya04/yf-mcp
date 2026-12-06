import YahooFinance from "yahoo-finance2";
import { createHandler } from "../../lib/handler.js";
import { createMcpHandler } from "../../lib/server.js";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

// Optional Japanese fund NAV tool. Off unless FUND_NAV_SOURCE=monex (see README).
const mcp = createMcpHandler({
  client: yahooFinance,
  fundNav: process.env.FUND_NAV_SOURCE === "monex",
});

const handle = createHandler({
  getSecret: () => process.env.MCP_SECRET,
  mcp,
  client: yahooFinance,
});

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
