// Shared by the canary and the fixture recorder: runs tools through the real
// MCP handler with the real client, and watches every request the library
// makes so a run can tell "Yahoo blocked us" from "a promise broke".
import { createClient } from "../lib/client.js";
import { createMcpHandler } from "../lib/server.js";

export function createRunner({ client = createClient() } = {}) {
  const handler = createMcpHandler({ client });
  let id = 0;
  return async function callTool(name, args = {}) {
    id += 1;
    const res = await handler(
      new Request("https://canary.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    const body = await res.json();
    if (!body.result) throw new Error(`MCP request failed: ${JSON.stringify(body.error ?? body)}`);
    const text = body.result.content?.[0]?.text ?? "";
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { isError: body.result.isError === true, text, json, meta: body.result._meta };
  };
}

// The crumb is a session token; it never goes into a report or a fixture.
export const redact = (url) => String(url).replace(/([?&]crumb=)[^&]*/g, "$1REDACTED");

// Statuses that mean Yahoo is turning this runner away, not answering the
// question: rate limits, refusals, and its own outages. 999 is what Yahoo
// sends to addresses it has blocked.
export const BLOCKING_STATUSES = new Set([401, 403, 429, 999]);
export const isBlockingStatus = (status) => BLOCKING_STATUSES.has(status) || status >= 500;
const isDataHost = (url) => /^https:\/\/query\d\.finance\.yahoo\.com\//.test(url);

// Wraps globalThis.fetch (the library looks it up on every request) and
// records each request: host and path, status, and for Yahoo's data
// endpoints the body. `inject`, when given, answers instead of the network,
// which is how the canary's own tests simulate a block or a broken answer.
export function tapFetch({ inject } = {}) {
  const original = globalThis.fetch;
  const log = [];
  globalThis.fetch = async (input, init) => {
    const url = redact(typeof input === "string" ? input : input.url);
    const entry = { url, status: 0 };
    log.push(entry);
    try {
      const response = inject ? await inject(String(input?.url ?? input), init) : await original(input, init);
      entry.status = response.status;
      if (isDataHost(url)) {
        const text = await response.clone().text();
        entry.chars = text.length;
        entry.html = /^\s*</.test(text);
        try {
          entry.body = JSON.parse(text);
        } catch {
          // a web page or an empty body; `html` and `chars` say enough
        }
      }
      return response;
    } catch (error) {
      entry.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      throw error;
    }
  };
  return {
    log,
    // Entries recorded since `mark`, a length of `log` taken earlier.
    since: (mark) => log.slice(mark),
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

// The library writes request URLs (crumb included) to the console when Yahoo
// answers with an error. Keep those lines, redacted, instead of printing them.
export function quietConsole() {
  const saved = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug, dir: console.dir };
  const lines = [];
  const keep = (...args) => lines.push(redact(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")).slice(0, 500));
  for (const key of Object.keys(saved)) console[key] = keep;
  return {
    lines,
    restore: () => Object.assign(console, saved),
    // For the canary's own output while the console is quiet.
    print: (text) => process.stdout.write(`${text}\n`),
  };
}
