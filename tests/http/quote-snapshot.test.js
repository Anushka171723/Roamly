const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const request = require("supertest");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");
const Booking = require("../../models/booking");
const Listing = require("../../models/listing");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z");
});
afterEach(() => clock.reset());

test("the quote equals the booking snapshot, and the snapshot survives price changes", async () => {
  const host = await createUser();
  const listing = await createListing(host, {
    pricing: { nightlyPaise: 250000, cleaningFeePaise: 50000, weekendMultiplierBps: 12000, weeklyDiscountBps: 1000, monthlyDiscountBps: 2000 },
  });
  const params = { checkIn: "2026-12-17", checkOut: "2026-12-25", guests: "2" }; // 8 nights incl. a weekend
  const q = await request(app)
    .get(`/listings/${listing._id}/quote?checkIn=${params.checkIn}&checkOut=${params.checkOut}&guests=2`)
    .set("Accept", "application/json");
  assert.strictEqual(q.status, 200);
  assert.strictEqual(q.body.quote.version, "v2");
  assert.strictEqual(q.body.quote.lengthDiscountBps, 1000);

  const agent = await loginAgent(app, await createUser());
  const res = await agent.post("/bookings").type("form").send({ listingId: String(listing._id), ...params, idempotencyKey: `snap-${Date.now()}` });
  assert.strictEqual(res.status, 303);
  const booking = await Booking.findOne().lean();
  assert.deepStrictEqual(booking.pricing, q.body.quote);
  assert.deepStrictEqual(booking.cancellationPolicy.tiers.map((t) => t.minDaysBefore), [7, 3, 0]);

  await Listing.updateOne({ _id: listing._id }, { $set: { "pricing.nightlyPaise": 999900, "pricing.cleaningFeePaise": 1 } });
  const after = await Booking.findById(booking._id).lean();
  assert.deepStrictEqual(after.pricing, booking.pricing);
  const page = await agent.get(`/bookings/${booking._id}`);
  assert.match(page.text, new RegExp(`data-total-paise="${booking.pricing.totalPaise}"`));
  assert.match(page.text, /Taxes \(illustrative 12%, not GST\)/);
});

test("no pricing formula remains in any view or browser script", () => {
  const roots = [path.join(__dirname, "..", "..", "views"), path.join(__dirname, "..", "..", "public", "js")];
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ejs|js)$/.test(e.name)) files.push(p);
    }
  };
  roots.forEach(walk);
  const formula = /(\*\s*0?\.(1|15|12|18)\b)|(nightlyRate\s*\*)|(price\s*\*\s*\d)/;
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    assert.ok(!formula.test(text), `pricing arithmetic found in ${path.relative(process.cwd(), f)}`);
  }
});
