import YahooFinance from "yahoo-finance2";
import { ExtendedCookieJar } from "yahoo-finance2/lib/cookieJar";
import { getCrumbClear } from "yahoo-finance2/lib/getCrumb";
import { isSessionRejection } from "./errors.js";
import { createLogger, createRedactor, throwHttpErrors } from "./logger.js";

// One yahoo-finance2 client, set up the same way for every entry point.
//
// The library keeps its session (cookies and the crumb that must go with
// them) per cookie jar, and once a crumb has served two calls it is pinned
// for the life of the jar: if Yahoo later rejects it, every call fails until
// the process restarts. So the client gets a jar of its own, and a call that
// Yahoo answers with a session rejection clears that jar and runs once more
// with a fresh cookie and crumb.
//
// Logs go to stderr only, with the crumb blanked out (see logger.js).
// `fetch` and `write` (one log line) are for tests.
export function createClient({ fetch, write } = {}) {
  const cookieJar = new ExtendedCookieJar();
  const redactor = createRedactor();
  const send = (url, init) => {
    redactor.learn(url);
    return (fetch ?? globalThis.fetch)(url, init);
  };
  const yahooFinance = new YahooFinance({
    cookieJar,
    fetch: throwHttpErrors(send),
    logger: createLogger({ write, redact: redactor.redact }),
    // With this on, the library asks the npm registry for its latest version
    // whenever it logs a failed result check, with the global fetch. That is
    // the only request it makes that is not to Yahoo, and nobody asked for it.
    versionCheck: false,
    // historical() is served through chart() by the library; its notice
    // about that is for library users, not for this server's logs.
    suppressNotices: ["yahooSurvey", "ripHistorical"],
  });
  const session = createSession(() => getCrumbClear(cookieJar));
  return wrapMethods(yahooFinance, (call) => session.run(call));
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
// unwrapped instance, so they are not run twice.
function wrapMethods(target, run) {
  return new Proxy(target, {
    get(object, name) {
      const value = Reflect.get(object, name, object);
      if (typeof value !== "function" || typeof name !== "string" || name.startsWith("_") || name === "constructor") {
        return value;
      }
      return (...args) => run(() => value.apply(object, args));
    },
  });
}
