const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing, createBooking } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z");
});
afterEach(() => clock.reset());

test("booking detail: guest and host 200, third party 404, anonymous -> login, bad id 404", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const stranger = await createUser();
  const booking = await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
  const url = `/bookings/${booking._id}`;

  const g = await (await loginAgent(app, guest)).get(url);
  assert.strictEqual(g.status, 200);
  assert.match(g.text, /data-total-paise/);
  const h = await (await loginAgent(app, host)).get(url);
  assert.strictEqual(h.status, 200);
  assert.match(h.text, /Guest Booking/);

  const strangerAgent = await loginAgent(app, stranger);
  const s = await strangerAgent.get(url);
  assert.strictEqual(s.status, 404);
  assert.ok(!s.text.includes(String(booking._id)), "404 page must not reveal the booking");
  assert.strictEqual((await strangerAgent.get("/bookings/not-an-id")).status, 404);
  assert.strictEqual((await strangerAgent.get("/bookings/000000000000000000000000")).status, 404);

  const anon = await request(app).get(url);
  assert.strictEqual(anon.status, 302);
  assert.strictEqual(anon.headers.location, "/login");
});

test("booking detail shows the paise snapshot, not the current listing price", async () => {
  const host = await createUser();
  const listing = await createListing(host, { pricing: { nightlyPaise: 100000, cleaningFeePaise: 10000 } });
  const guest = await createUser();
  const booking = await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
  listing.pricing.nightlyPaise = 999900;
  await listing.save();
  const res = await (await loginAgent(app, guest)).get(`/bookings/${booking._id}`);
  assert.match(res.text, new RegExp(`data-total-paise="${booking.pricing.totalPaise}"`));
  assert.match(res.text, /₹1,000 base × 2 nights/);
});
