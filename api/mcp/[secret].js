import { createClient } from "../../lib/client.js";
import { createHandler } from "../../lib/handler.js";
import { createMcpHandler } from "../../lib/server.js";

const yahooFinance = createClient();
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
