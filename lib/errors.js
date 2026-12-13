// Turns whatever yahoo-finance2 throws into text an agent can act on: Yahoo's
// own words, kept short, plus what to do next when those words don't say.

const RATE_LIMITED = "Yahoo is rate-limiting this server. Don't retry right away; tell the user and try again later.";
const TRY_LATER = "Tell the user and try again later.";
const ONCE_MORE = "Try once more in a minute; if that fails too, tell the user Yahoo is not answering right now.";
const MAX_LENGTH = 300;

function rawMessage(error) {
  if (typeof error?.message === "string") return error.message.trim();
  return String(error).trim();
}

// The library passes a non-JSON body on, either as the whole message or
// quoted after "Response:". A body that starts with a tag is a web page.
const isWebPage = (message) => /^<|Response: "\s*</.test(message);

// Yahoo writes US share classes with a hyphen (BRK-B), where most other
// sources use a dot (BRK.B), and its search does not connect the two. For a
// symbol of that form with no data, this names the spelling to try.
export function shareClassHint(symbol) {
  const match = /^([A-Za-z]{1,5})\.([A-Za-z])$/.exec(String(symbol ?? "").trim());
  return match ? `If this is a share class, Yahoo writes it with a hyphen: try ${match[1]}-${match[2]}.` : undefined;
}

// Yahoo's ways of saying the session's cookie or crumb is no good. Live, a
// stale crumb gets HTTP 401 with "Invalid Crumb" from quoteSummary and "User
// is unable to access this feature" from quote; the library passes both on as
// a plain Error with Yahoo's description and no status.
export function isSessionRejection(error) {
  return error?.code === 401 || /invalid crumb|invalid cookie|unable to access this feature/i.test(rawMessage(error));
}

// How long Yahoo asked to wait, in words that can be passed on.
function waitWords(ms) {
  const secs = Math.ceil(ms / 1000);
  if (secs < 120) return `${secs} seconds`;
  const minutes = Math.ceil(secs / 60);
  return minutes < 120 ? `${minutes} minutes` : `${Math.ceil(minutes / 60)} hours`;
}

export function isRateLimit(error) {
  return error?.code === 429 || /too many requests|rate limit|status 429/i.test(rawMessage(error));
}

// A web page becomes one line with its status, the library's requests to
// "please report" are dropped (an agent can't), and anything long is cut.
export function errorMessage(error) {
  const status = Number.isInteger(error?.code) ? ` (HTTP ${error.code})` : "";
  const message = rawMessage(error);
  if (isWebPage(message)) return `Yahoo answered with a web page instead of data${status}.`;
  const tidy = message
    .replace(/\s*(Something must have changed, )?please report\.?/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!tidy) return status ? `Yahoo answered with an error and no message${status}.` : "No error message.";
  return tidy.length > MAX_LENGTH ? `${tidy.slice(0, MAX_LENGTH)}…` : tidy;
}

// What the agent can do about an error. The patterns are the library's
// wording for each case, matched against the whole message; a bare "not
// found" is not enough, since Yahoo also says that when its own endpoints
// fail. `hasSymbol` is false for tools that take no symbol, where "check the
// symbol" would send the agent nowhere. `symbol` is the one asked for, when
// the tool takes exactly one.
export function errorHint(error, { hasSymbol = true, symbol } = {}) {
  const message = rawMessage(error);
  // The client sets `retries` when it already tried again (resilience.js),
  // so the agent is not told to do what was just done.
  const retried = error?.retries > 0;
  if (error?.name === "TimeoutError") return `${retried ? "This server already retried. " : ""}${ONCE_MORE}`;
  if (error?.name === "NetworkError") {
    return (
      `This server could not reach Yahoo${retried ? ", even after retrying" : ""}. ` +
      "Try once more in a minute; if that fails too, tell the user Yahoo can't be reached from this server right now."
    );
  }
  if (isRateLimit(error)) {
    return error?.retryAfterMs > 0
      ? `Yahoo is rate-limiting this server and asked it to wait ${waitWords(error.retryAfterMs)}. Don't retry before then; tell the user.`
      : RATE_LIMITED;
  }
  if (/no set-cookie header/i.test(message)) {
    return `Yahoo refused to start a session, which is often a rate limit. ${TRY_LATER}`;
  }
  if (isSessionRejection(error)) {
    // The client has already started a new session and tried again when
    // `sessionRenewed` is set, so a restart would not help either.
    return error?.sessionRenewed
      ? `Yahoo rejected this server's session, and a new one too. ${TRY_LATER}`
      : `Yahoo rejected this server's session. ${TRY_LATER}`;
  }
  if (isWebPage(message) || error?.code >= 500) {
    return `Yahoo is not serving data right now${retried ? ", even after retries" : ""}. ${TRY_LATER}`;
  }
  if (/invalid search query/i.test(message)) {
    return "Yahoo search takes Latin-script text only. Search the company's English name, or use its ticker or ISIN.";
  }
  if (hasSymbol && /quote not found for symbol|no (fundamentals )?data found|delisted/i.test(message)) {
    return ["Check the symbol with search.", shareClassHint(symbol)].filter(Boolean).join(" ");
  }
  if (error?.name === "FailedYahooValidationError") {
    return (
      "Yahoo's answer was not in the shape this server expects." +
      (hasSymbol ? " If the symbol may be wrong, check it with search." : "") +
      (shareClassHint(symbol) ? ` ${shareClassHint(symbol)}` : "") +
      " Otherwise Yahoo has changed something, and retrying won't help."
    );
  }
  return undefined;
}

export function errorText(error, options) {
  const name = error instanceof Error ? error.name : "Error";
  const message = errorMessage(error);
  const hint = errorHint(error, options);
  if (!hint) return `${name}: ${message}`;
  return `${name}: ${message}${/[.!?…]$/.test(message) ? "" : "."} ${hint}`;
}
