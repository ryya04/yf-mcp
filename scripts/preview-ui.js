#!/usr/bin/env node
// Shows the chart widget in a browser, inside a small MCP Apps host built on
// the official bridge, for working on its look. Run: npm run ui:preview
//
//   --fixture   replay recorded Yahoo answers instead of calling Yahoo
//   PORT        default 4173
//
// The page takes ?symbol=&range=&theme=light|dark&locale=&width=&styles=host
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import YahooFinance from "yahoo-finance2";
import { ExtendedCookieJar } from "yahoo-finance2/lib/cookieJar";
import { createClient } from "../lib/client.js";
import { createNodeServer } from "../lib/node-http.js";
import { createServer as createMcp } from "../lib/server.js";
import { TOOLS } from "../lib/tools.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildWidget } from "./build-ui.js";

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>yf-mcp widget preview</title>
<style>
  html { color-scheme: light; background: #fff; color: #1a1a18; font: 14px/1.5 system-ui, sans-serif; }
  html[data-theme="dark"] { color-scheme: dark; background: #1f1e1d; color: #f3f2ee; }
  body { margin: 0; padding: 24px; }
  form { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 24px; font-size: 12px; opacity: .8; }
  #stage { max-width: 100%; }
  #stage.full { position: fixed; inset: 0; z-index: 1; width: auto !important; background: inherit; }
  #stage.full iframe { height: 100%; }
  iframe { display: block; width: 100%; height: 0; border: 0; }
  p { max-width: 720px; }
  pre { margin-top: 32px; font-size: 11px; opacity: .6; white-space: pre-wrap; max-height: 160px; overflow: auto; }
</style></head><body>
<form>
  <label>symbol <input data-option="symbol" value="AAPL" size="8"></label>
  <label>theme <select data-option="theme"><option>light</option><option>dark</option></select></label>
  <label>locale <select data-option="locale"><option>en-US</option><option>ja-JP</option><option>de-DE</option></select></label>
  <label>width <select data-option="width"><option>720</option><option>520</option><option>360</option></select></label>
  <label>host styles <select data-option="styles"><option>none</option><option>host</option></select></label>
</form>
<p>Here is the chart you asked for.</p>
<div id="stage"><iframe id="frame" sandbox="allow-scripts" title="Price chart"></iframe></div>
<p>The text of the conversation continues below the widget.</p>
<pre id="log"></pre>
<script type="module" src="/host.js"></script>
</body></html>`;

// Answers every chart request with the recorded AAPL one.
function fixtureClient() {
  const recording = JSON.parse(readFileSync(new URL("../test/fixtures/budget/chart.json", import.meta.url), "utf8"));
  const fetch = async (url) => {
    if (/\/v8\/finance\/chart\//.test(String(url))) return Response.json(recording.responses[0].body);
    if (/getcrumb/.test(String(url))) return new Response("crumb");
    return new Response("", { headers: { "set-cookie": "A3=d; Domain=.yahoo.com; Path=/" } });
  };
  const logger = { info() {}, warn() {}, error() {}, debug() {}, dir() {} };
  return new YahooFinance({ fetch, logger, cookieJar: new ExtendedCookieJar(), suppressNotices: ["yahooSurvey"] });
}

const client = process.argv.includes("--fixture") ? fixtureClient() : createClient();

// The widget is rebuilt on every read, so an edit shows on reload.
async function mcp(request) {
  const html = (await import(`data:text/javascript,${encodeURIComponent(await buildWidget("chart"))}`)).default;
  const server = createMcp({ client, tools: TOOLS, chartHtml: html });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}

async function hostScript() {
  const out = await build({
    entryPoints: [fileURLToPath(new URL("preview-host.js", import.meta.url))],
    bundle: true,
    format: "esm",
    target: "es2022",
    write: false,
    logLevel: "silent",
  });
  return out.outputFiles[0].text;
}

const port = Number(process.env.PORT ?? 4173);
createNodeServer(async (request) => {
  const { pathname } = new URL(request.url);
  if (pathname === "/mcp") return mcp(request);
  if (pathname === "/host.js") return new Response(await hostScript(), { headers: { "content-type": "text/javascript" } });
  if (pathname === "/") return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8" } });
  return new Response("Not Found", { status: 404 });
}).listen(port, "127.0.0.1", () => console.error(`Preview on http://127.0.0.1:${port}/`));
