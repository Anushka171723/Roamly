const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const request = require("supertest");
const db = require("../helpers/db");
const { createUser, createListing } = require("../helpers/factories");
const safeJson = require("../../utils/safeJson");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(db.clear);

const PAYLOAD = "</script><script>window.__xss=1</script>";

test("a malicious listing title or location renders as inert text", async () => {
  const host = await createUser();
  const listing = await createListing(host, { title: PAYLOAD, location: `Goa${PAYLOAD}`, description: `<img src=x onerror=alert(1)>` });
  const res = await request(app).get(`/listings/${listing._id}`);
  assert.strictEqual(res.status, 200);
  assert.ok(!res.text.includes("<script>window.__xss"), "payload must not appear as a live script tag");
  assert.ok(!res.text.includes("<img src=x onerror"), "description must be escaped");
  // the inline data block carries the escaped form
  assert.ok(res.text.includes("\\u003c/script\\u003e\\u003cscript\\u003ewindow.__xss=1"));
  // index cards too
  const index = await request(app).get("/listings");
  assert.ok(!index.text.includes("<script>window.__xss"));
});

test("safeJson escapes every script-breaking character", () => {
  const out = safeJson({ a: "</script>&\u2028\u2029<!--" });
  assert.ok(!/[<>&\u2028\u2029]/.test(out));
  assert.deepStrictEqual(JSON.parse(out), { a: "</script>&\u2028\u2029<!--" });
});

test("map popup is built with text nodes, never HTML strings", () => {
  const js = fs.readFileSync(path.join(__dirname, "..", "..", "public", "js", "map.js"), "utf8");
  assert.ok(!/setHTML\s*\(/.test(js), "map.js must not use setHTML");
  assert.ok(!/innerHTML/.test(js));
  assert.match(js, /textContent/);
  assert.match(js, /setDOMContent/);
});
