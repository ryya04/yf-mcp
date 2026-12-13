// The browser half of `npm run ui:preview`: a small MCP Apps host, built on
// the official AppBridge, that shows the chart widget the way a chat client
// would. Bundled by scripts/preview-ui.js; never shipped.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AppBridge, PostMessageTransport, getToolUiResourceUri } from "@modelcontextprotocol/ext-apps/app-bridge";

const query = new URLSearchParams(location.search);
const option = (name, fallback) => query.get(name) ?? fallback;
const log = (line) => {
  const out = document.getElementById("log");
  out.textContent += `${line}\n`;
  out.scrollTop = out.scrollHeight;
};

// Roughly what a host sends: enough to check the widget follows it.
const HOST_STYLES = {
  "--color-background-primary": "light-dark(#faf9f5, #262624)",
  "--color-background-tertiary": "light-dark(#f0eee6, #3a3937)",
  "--color-text-primary": "light-dark(#141413, #faf9f5)",
  "--color-text-secondary": "light-dark(#5e5d59, #c2c0b6)",
  "--color-text-tertiary": "light-dark(#73726c, #9c9a92)",
  "--color-border-tertiary": "light-dark(rgba(31,30,29,0.12), rgba(222,220,209,0.15))",
  "--font-sans": 'ui-serif, Georgia, "Times New Roman", serif',
  "--border-radius-md": "10px",
};

const theme = option("theme", "light");
const frame = document.getElementById("frame");
const stage = document.getElementById("stage");
document.documentElement.dataset.theme = theme;
stage.style.width = option("width", "720") + "px";
for (const input of document.querySelectorAll("[data-option]")) {
  input.value = option(input.dataset.option, input.value);
  input.addEventListener("change", () => {
    query.set(input.dataset.option, input.value);
    location.search = query.toString();
  });
}

const args = { symbol: option("symbol", "AAPL"), range: option("range", "6mo") };
const context = {
  theme,
  locale: option("locale", "en-US"),
  displayMode: "inline",
  availableDisplayModes: ["inline", "fullscreen"],
  containerDimensions: { maxHeight: 4000 },
  platform: "web",
  ...(option("styles", "none") === "host" && { styles: { variables: HOST_STYLES } }),
};

const client = new Client({ name: "yf-mcp preview host", version: "0.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", location.href)));
const { tools } = await client.listTools();
const tool = tools.find((t) => t.name === "showChart");
const uri = getToolUiResourceUri(tool);
const resource = await client.readResource({ uri });
const page = resource.contents[0];
log(`resource ${uri} (${page.mimeType}, ${(page.text.length / 1024).toFixed(1)} kB)`);

const bridge = new AppBridge(
  client,
  { name: "yf-mcp preview host", version: "0.0.0" },
  { serverTools: {}, logging: {}, updateModelContext: { text: {} } },
  { hostContext: context },
);
bridge.onsizechange = ({ height }) => {
  if (height && !stage.classList.contains("full")) frame.style.height = `${height}px`;
  log(`size-changed ${height}`);
};
bridge.onupdatemodelcontext = async (params) => {
  log(`update-model-context ${params.content?.[0]?.text}`);
  return {};
};
bridge.onrequestdisplaymode = async ({ mode }) => {
  stage.classList.toggle("full", mode === "fullscreen");
  if (mode === "fullscreen") frame.style.height = "";
  bridge.sendHostContextChange({
    displayMode: mode,
    containerDimensions: mode === "fullscreen" ? { height: innerHeight, width: innerWidth } : { maxHeight: 4000 },
  });
  log(`display-mode ${mode}`);
  return { mode };
};
bridge.oninitialized = async () => {
  log(`initialized by ${bridge.getAppVersion()?.name}`);
  await bridge.sendToolInput({ arguments: args });
  if (option("cancel", "")) return bridge.sendToolCancelled({ reason: "preview" });
  const result = await client.callTool({ name: "showChart", arguments: args });
  // strip=meta shows what the widget does when a host drops _meta.
  if (option("strip", "") === "meta") delete result._meta;
  log(`tool-result text: ${result.content?.[0]?.text}`);
  await bridge.sendToolResult(result);
  document.body.dataset.ready = "true";
};

// The same policy a host applies when a widget asks for no exceptions.
const csp =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; connect-src 'none'\">";
await bridge.connect(new PostMessageTransport(frame.contentWindow, frame.contentWindow));

// refuse=1 refuses the widget's first tool call, as a busy host might.
// Set after connecting, which installs the handler that forwards calls.
let refusals = Number(option("refuse", "0"));
if (refusals) {
  bridge.oncalltool = async (params) => {
    if (refusals-- > 0) {
      log(`refused tools/call ${params.name}`);
      throw new Error("busy");
    }
    return client.callTool(params);
  };
}

frame.srcdoc = page.text.replace("<head>", `<head>${csp}`);
