import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fetchMonexNav, htmlToText, normalizeCode, parseMonexPage } from "../lib/funds/monex.js";

const SAMPLE = readFileSync(new URL("./fixtures/monex-sample.html", import.meta.url), "utf8");

test("parses NAV, date, change and name, ignoring scripts", () => {
  assert.deepEqual(parseMonexPage(SAMPLE), {
    name: "eMAXIS Slim 全世界株式(オール・カントリー)",
    nav: 37156,
    navPerUnit: 3.7156,
    currency: "JPY",
    date: "2026-12-04",
    change: 32,
    changePercent: 0.09,
  });
});

test("handles a fall shown with a minus sign", () => {
  const html = "<p>基準価額 9,522円 （基準日：2026年12月04日） 前日比：－86円 (－0.91%)</p>";
  const r = parseMonexPage(html);
  assert.equal(r.nav, 9522);
  assert.equal(r.change, -86);
  assert.equal(r.changePercent, -0.91);
  assert.equal(r.name, null);
});

test("returns null when there is no NAV", () => {
  assert.equal(parseMonexPage("<html><title>エラー</title><p>該当するファンドがありません</p></html>"), null);
});

test("htmlToText decodes entities and full-width characters", () => {
  assert.equal(htmlToText("<b>Ａ&amp;Ｂ</b>&nbsp;（１２３）"), "A&B (123)");
});

test("normalizeCode accepts 8 letters or digits and upper-cases them", () => {
  assert.equal(normalizeCode(" 0331418a "), "0331418A");
  assert.throws(() => normalizeCode("0331418"), /協会コード/);
  assert.throws(() => normalizeCode("../../x/"), /協会コード/);
  assert.throws(() => normalizeCode(undefined), /協会コード/);
});

function fakeFetch(status, body, contentType = "text/html; charset=UTF-8") {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return new Response(body, { status, headers: { "content-type": contentType } });
  };
  fn.calls = calls;
  return fn;
}

test("fetchMonexNav returns a full record", async () => {
  const fetch = fakeFetch(200, SAMPLE);
  const r = await fetchMonexNav("0331418a", { fetch });
  assert.equal(fetch.calls[0].url, "https://fund.monex.co.jp/detail/0331418A");
  assert.match(fetch.calls[0].init.headers["user-agent"], /yf-mcp/);
  assert.equal(r.code, "0331418A");
  assert.equal(r.nav, 37156);
  assert.equal(r.source, "monex");
  assert.equal(r.url, "https://fund.monex.co.jp/detail/0331418A");
});

test("fetchMonexNav explains a 404", async () => {
  await assert.rejects(fetchMonexNav("89311265", { fetch: fakeFetch(404, "") }), /may not sell this fund/);
});

test("fetchMonexNav explains other HTTP errors", async () => {
  await assert.rejects(fetchMonexNav("89311265", { fetch: fakeFetch(503, "") }), /HTTP 503/);
});

test("fetchMonexNav explains a page without a NAV", async () => {
  await assert.rejects(fetchMonexNav("89311265", { fetch: fakeFetch(200, "<p>no fund</p>") }), /No 基準価額 found/);
});

test("fetchMonexNav explains network failures", async () => {
  const fetch = async () => { throw new TypeError("fetch failed"); };
  await assert.rejects(fetchMonexNav("0331418A", { fetch }), /Couldn't reach Monex.*fetch failed/);
});

test("fetchMonexNav rejects a bad code without fetching", async () => {
  const fetch = fakeFetch(200, SAMPLE);
  await assert.rejects(fetchMonexNav("abc", { fetch }), /協会コード/);
  assert.equal(fetch.calls.length, 0);
});
