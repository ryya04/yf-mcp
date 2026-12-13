import { createHash, timingSafeEqual } from "node:crypto";
import { shapeQuotes } from "./lean.js";

// Compare the secret from the URL with the configured one in constant time.
// Hashing first gives equal-length buffers, so the length of the real secret
// doesn't leak either.
export function secretMatches(given, expected) {
  if (typeof expected !== "string" || expected.length === 0) return false;
  if (typeof given !== "string") return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

const MAX_CHECK = 50;

// Builds the request handler. `getSecret` is read on every request so a
// changed environment variable takes effect without a code change.
export function createHandler({ getSecret, mcp, client }) {
  return async function handle(request) {
    const url = new URL(request.url);
    const given = url.pathname.split("/").pop();
    if (!secretMatches(given, getSecret())) {
      return new Response("Not Found", { status: 404 });
    }
    // Health check: GET ?check=AAPL,MSFT returns plain quotes.
    const check = url.searchParams.get("check");
    if (request.method === "GET" && check) {
      try {
        // Unchecked, so a symbol Yahoo has no quote for gets an error row
        // instead of failing the whole check.
        const symbols = check.split(",").map((part) => part.trim()).filter(Boolean);
        if (!symbols.length || symbols.length > MAX_CHECK) {
          return Response.json({ error: `Give 1 to ${MAX_CHECK} symbols, e.g. ?check=AAPL,MSFT` }, { status: 400 });
        }
        const quotes = await client.quote(symbols, { return: "array" }, { validateResult: false });
        const rows = shapeQuotes(quotes, ["regularMarketPrice", "currency", "regularMarketTime"], symbols).map((x) =>
          x.error
            ? x
            : { symbol: x.symbol, price: x.regularMarketPrice, currency: x.currency, time: x.regularMarketTime },
        );
        return Response.json(rows);
      } catch (e) {
        return Response.json({ error: String(e) }, { status: 502 });
      }
    }
    url.pathname = "/mcp";
    return mcp(new Request(url, request));
  };
}
