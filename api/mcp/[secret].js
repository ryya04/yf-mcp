import YahooFinance from "yahoo-finance2";
import { createHandler } from "../../lib/handler.js";
import { createMcpHandler } from "../../lib/server.js";

// historical() is served through chart() by the library; its notice about
// that is for library users, not for this server's logs.
const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey", "ripHistorical"] });
// Access is gated by the secret path, so no Host or Origin checks here.
const mcp = createMcpHandler({ client: yahooFinance });

const handle = createHandler({
  getSecret: () => process.env.MCP_SECRET,
  mcp,
  client: yahooFinance,
});

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
