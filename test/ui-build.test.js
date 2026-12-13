import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { WIDGETS, buildWidget, outputPath } from "../scripts/build-ui.js";

// The widget pages are built by hand (npm run build:ui) and committed, so
// that nothing is built when the server is installed. These tests keep the
// committed pages honest.

for (const name of WIDGETS) {
  test(`widget ${name}: the committed page is what its sources build`, async () => {
    const committed = readFileSync(outputPath(name), "utf8");
    assert.equal(committed, await buildWidget(name), `lib/ui/${name}-html.js is out of date. Run: npm run build:ui`);
  });

  test(`widget ${name}: the page is whole in itself and small`, async () => {
    const html = (await import(outputPath(name).href)).default;
    assert.match(html, /^<!doctype html>/);
    assert.ok(!html.includes("/*CSS*/") && !html.includes("/*JS*/"), "a placeholder was not filled");
    // Nothing is loaded: the host's default policy allows no network at all.
    assert.doesNotMatch(html, /https?:\/\//, "the page names a URL");
    assert.doesNotMatch(html, /<(link|img|iframe|object|embed)\b|\bsrc=|@import|url\(/i, "the page loads something");
    assert.doesNotMatch(html, /\b(fetch|XMLHttpRequest|WebSocket|EventSource|localStorage|sessionStorage|document\.cookie|eval)\b\s*\(?/, "the page uses an API a sandboxed widget must not need");
    assert.doesNotMatch(html, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, "text from Yahoo must go in as text");
    assert.equal(html.match(/<script/g).length, 1);
    assert.equal(html.match(/<\/script>/g).length, 1);
    assert.ok(html.length < 40_000, `the page is ${html.length} characters`);
  });
}
