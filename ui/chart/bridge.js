// The widget's side of MCP Apps: JSON-RPC 2.0 over postMessage with the host
// that embeds this page (SEP-1865, protocol 2026-01-26).

export const PROTOCOL_VERSION = "2026-01-26";

export function createBridge({ host = window.parent, onNotification, onRequest, timeoutMs = 30000 } = {}) {
  let nextId = 1;
  const pending = new Map();

  const post = (message) => host.postMessage(message, "*");

  window.addEventListener("message", (event) => {
    // Only the embedding host may speak to this page.
    if (event.source !== host) return;
    const message = event.data;
    if (!message || typeof message !== "object" || message.jsonrpc !== "2.0") return;
    if (typeof message.method === "string") {
      if (message.id === undefined || message.id === null) {
        onNotification?.(message.method, message.params ?? {});
        return;
      }
      // A request from the host: answer it, or say the method is unknown.
      Promise.resolve()
        .then(() => {
          if (message.method === "ping") return {};
          const handled = onRequest?.(message.method, message.params ?? {});
          if (handled === undefined) throw Object.assign(new Error("Method not found"), { code: -32601 });
          return handled;
        })
        .then(
          (result) => post({ jsonrpc: "2.0", id: message.id, result }),
          (error) => post({ jsonrpc: "2.0", id: message.id, error: { code: error?.code ?? -32603, message: String(error?.message ?? error) } }),
        );
      return;
    }
    const waiting = pending.get(message.id);
    if (!waiting) return;
    pending.delete(message.id);
    clearTimeout(waiting.timer);
    if (message.error) waiting.reject(new Error(String(message.error.message ?? "Request failed")));
    else waiting.resolve(message.result ?? {});
  });

  return {
    request(method, params = {}, { timeout = timeoutMs } = {}) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error("The host did not answer in time."));
        }, timeout);
        pending.set(id, { resolve, reject, timer });
        post({ jsonrpc: "2.0", id, method, params });
      });
    },
    notify(method, params = {}) {
      post({ jsonrpc: "2.0", method, params });
    },
  };
}
