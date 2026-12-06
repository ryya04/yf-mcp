// Hits Monex for real, to catch layout changes. Run with: npm run test:live
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchMonexNav } from "../../lib/funds/monex.js";

for (const code of ["0331418A", "6431119C", "42312162"]) {
  test(`live NAV for ${code}`, async () => {
    const r = await fetchMonexNav(code);
    console.log(JSON.stringify(r));
    assert.ok(r.nav > 0);
    assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(r.name);
    const ageDays = (Date.now() - Date.parse(r.date)) / 86400000;
    assert.ok(ageDays < 10, `基準日 ${r.date} is too old`);
  });
}

test("a fund Monex doesn't sell gives a clear error", async () => {
  await assert.rejects(fetchMonexNav("89311265"), (e) => {
    console.log(e.message);
    return /89311265/.test(e.message);
  });
});
