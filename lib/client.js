import YahooFinance from "yahoo-finance2";

// One yahoo-finance2 client, set up the same way for every entry point.
// historical() is served through chart() by the library; its notice about
// that is for library users, not for this server's logs.
export function createClient() {
  return new YahooFinance({ suppressNotices: ["yahooSurvey", "ripHistorical"] });
}
