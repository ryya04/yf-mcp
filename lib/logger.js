import { formatWithOptions, inspect } from "node:util";

// What yahoo-finance2 may write to the logs. Two rules: never on stdout,
// which carries the protocol under stdio, and never the session crumb,
// which together with the cookie is a credential for Yahoo.

const REDACTED = "[redacted]";

// Remembers every crumb seen in a request URL, and blanks those values and
// any `crumb=` parameter out of a log line.
export function createRedactor() {
  const secrets = new Set();
  return {
    learn(url) {
      try {
        const crumb = new URL(String(url)).searchParams.get("crumb");
        if (crumb) secrets.add(crumb);
      } catch {
        // not a URL; nothing to learn
      }
    },
    redact(text) {
      let out = String(text).replace(/(crumb=)[^&\s"'<>]+/gi, `$1${REDACTED}`);
      for (const secret of secrets) out = out.split(secret).join(REDACTED);
      return out;
    },
  };
}

export const writeStderr = (line) => {
  process.stderr.write(`${line}\n`);
};

// A logger in the shape yahoo-finance2 takes. The library's default sends
// info() to stdout. debug() is dropped: the library uses it for the crumb
// itself ("New crumb: ...") and for request URLs, nothing an operator needs.
export function createLogger({ write = writeStderr, redact = (text) => text } = {}) {
  const emit =
    (level) =>
    (...args) =>
      write(redact(`yahoo-finance2 ${level}: ${formatWithOptions({ colors: false, depth: 5 }, ...args)}`));
  return {
    debug() {},
    info: emit("info"),
    warn: emit("warn"),
    error: emit("error"),
    dir: (value) => write(redact(`yahoo-finance2: ${inspect(value, { colors: false, depth: 5 })}`)),
  };
}

export class HTTPError extends Error {
  name = "HTTPError";
}

// yahoo-finance2 prints the full request URL, crumb included, with a bare
// console.error when Yahoo answers a data request with an error status and a
// body that is not Yahoo's JSON error. No logger option reaches that line,
// so this wrapper answers those responses first: it throws the same HTTPError
// (Yahoo's body as the message, the status as `code`) that the library would
// have thrown just after printing. Yahoo's JSON errors ({"finance": {"error":
// {...}}}) are handed back untouched, since the library turns them into an
// error before it gets to the print. The session requests (redirect: manual)
// expect redirects and error statuses and are left alone too.
export function throwHttpErrors(fetch) {
  return async function fetchWithHttpErrors(url, init = {}) {
    const response = await fetch(url, init);
    if (response.ok || init.redirect === "manual") return response;
    const text = await response.text();
    if (isYahooErrorBody(text)) {
      return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
    }
    const error = new HTTPError(text || response.statusText);
    error.code = response.status;
    throw error;
  };
}

// The shape the library turns into an error itself: one key, holding an
// `error` with a string `code`.
function isYahooErrorBody(text) {
  try {
    const body = JSON.parse(text);
    const keys = body && typeof body === "object" ? Object.keys(body) : [];
    return keys.length === 1 && typeof body[keys[0]]?.error?.code === "string";
  } catch {
    return false;
  }
}
