import YahooFinance from "yahoo-finance2";
import { ExtendedCookieJar } from "yahoo-finance2/lib/cookieJar";
import { getCrumbClear } from "yahoo-finance2/lib/getCrumb";
import { isSessionRejection } from "./errors.js";
import { createLogger, createRedactor, throwHttpErrors, writeStderr } from "./logger.js";
import { createCallRunner, createResilientFetch, readConfig } from "./resilience.js";

// One yahoo-finance2 client, set up the same way for every entry point.
//
// The library keeps its session (cookies and the crumb that must go with
// them) per cookie jar, and once a crumb has served two calls it is pinned
// for the life of the jar: if Yahoo later rejects it, every call fails until
// the process restarts. So the client gets a jar of its own, and a call that
// Yahoo answers with a session rejection clears that jar and runs once more
// with a fresh cookie and crumb.
//
// Every call has a deadline, and its requests a timeout, retries and a
// shared concurrency limit (see resilience.js). Logs go to stderr only, with
// the crumb blanked out (see logger.js).
//
// `env` holds the settings (YF_MCP_DEADLINE_MS, YF_MCP_CONCURRENCY). The
// other options are for tests: `fetch`, `write` (one log line), `clock` and
// `random`.
export function createClient({ env = process.env, fetch, write = writeStderr, clock, random } = {}) {
  const config = readConfig(env);
  const cookieJar = new ExtendedCookieJar();
  const redactor = createRedactor();
  const send = createResilientFetch({
    fetch: (url, init) => {
      redactor.learn(url);
      return (fetch ?? globalThis.fetch)(url, init);
    },
    clock,
    random,
    config,
    note: (line) => write(`yf-mcp: ${line}`),
  });
  const yahooFinance = new YahooFinance({
    cookieJar,
    fetch: throwHttpErrors(send),
    logger: createLogger({ write, redact: redactor.redact }),
    // The library's queue would start a waiting request from inside another
    // call's request, outside the waiting call's deadline. Unlimited, it
    // starts each one at once, and resilience.js does the limiting.
    queue: { concurrency: Infinity },
    // With this on, the library asks the npm registry for its latest version
    // whenever it logs a failed result check, with the global fetch. That is
    // the only request it makes that is not to Yahoo, and nobody asked for it.
    versionCheck: false,
    // historical() is served through chart() by the library; its notice
    // about that is for library users, not for this server's logs.
    suppressNotices: ["yahooSurvey", "ripHistorical"],
  });
  const session = createSession(() => getCrumbClear(cookieJar));
  const runCall = createCallRunner({ clock, config });
  const client = wrapMethods(yahooFinance, (call) => runCall(() => session.run(call)), {
    // Runs `work` under one deadline, shared by every client call inside it,
    // for a tool that makes more than one call.
    withDeadline: (work) => runCall(work),
  });
  resilient.add(client);
  return client;
}

// The clients made here. Anything else handed to the server as a client (a
// plain yahoo-finance2 instance, a test's fake) has no deadline to share.
const resilient = new WeakSet();

// Runs `work` under one deadline when `client` came from createClient, and
// as it is otherwise.
export function underOneDeadline(client, work) {
  return resilient.has(client) ? client.withDeadline(work) : work();
}

// Counts sessions so that calls rejected together start one new session
// between them, not one each: only a call that saw the current session
// clears it, and the others wait for that and run again.
export function createSession(clear) {
  let generation = 0;
  let clearing = null;
  async function renew(seen) {
    if (seen === generation) {
      generation += 1;
      clearing = Promise.resolve(clear()).finally(() => {
        clearing = null;
      });
    }
    await clearing;
  }
  return {
    async run(call) {
      const seen = generation;
      try {
        return await call();
      } catch (error) {
        if (!isSessionRejection(error)) throw error;
        await renew(seen);
        try {
          return await call();
        } catch (again) {
          if (again && typeof again === "object") again.sessionRenewed = true;
          throw again;
        }
      }
    },
  };
}

// Every public method of the client (quote, search, ...) goes through `run`.
// The library's own internal calls (historical() calling chart()) use the
// unwrapped instance, so they are not run twice. `extras` are added as is.
function wrapMethods(target, run, extras = {}) {
  return new Proxy(target, {
    get(object, name) {
      if (Object.hasOwn(extras, name)) return extras[name];
      const value = Reflect.get(object, name, object);
      if (typeof value !== "function" || typeof name !== "string" || name.startsWith("_") || name === "constructor") {
        return value;
      }
      return (...args) => run(() => value.apply(object, args));
    },
  });
}
