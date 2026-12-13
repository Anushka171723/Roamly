const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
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

test("guest trips page shows only the guest's own trips, in the right tab", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const other = await createUser();
  const mine = await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
  const past = await createBooking(listing, guest, { checkIn: "2026-12-01", checkOut: "2026-12-03" });
  const theirs = await createBooking(listing, other, { checkIn: "2026-12-24", checkOut: "2026-12-26" });

  const agent = await loginAgent(app, guest);
  const up = await agent.get("/bookings");
  assert.strictEqual(up.status, 200);
  assert.ok(up.text.includes(`data-booking-id="${mine._id}"`));
  assert.ok(!up.text.includes(`data-booking-id="${past._id}"`));
  assert.ok(!up.text.includes(String(theirs._id)), "another guest's trip leaked");
  assert.match(up.text, /data-count="past">1</);

  const pastTab = await agent.get("/bookings?tab=past");
  assert.ok(pastTab.text.includes(`data-booking-id="${past._id}"`));
  assert.match(pastTab.text, /Completed/);
});

test("host dashboard shows only the host's bookings, filters, and paise stats", async () => {
  const host = await createUser();
  const otherHost = await createUser();
  const mine = await createListing(host, { pricing: { nightlyPaise: 100000, cleaningFeePaise: 20000 } });
  const foreign = await createListing(otherHost);
  const guest = await createUser();
  const b1 = await createBooking(mine, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
  const b2 = await createBooking(foreign, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });

  const agent = await loginAgent(app, host);
  const res = await agent.get("/bookings/host/bookings");
  assert.strictEqual(res.status, 200);
  assert.ok(res.text.includes(`data-booking-id="${b1._id}"`));
  assert.ok(!res.text.includes(String(b2._id)));
  assert.match(res.text, /data-stat="earnings" data-paise="220000"/);
  assert.match(res.text, /data-stat="upcoming">1</);

  const filtered = await agent.get("/bookings/host/bookings?status=cancelled");
  assert.ok(!filtered.text.includes(`data-booking-id="${b1._id}"`));
  const foreignFilter = await agent.get(`/bookings/host/bookings?listingId=${foreign._id}`);
  assert.strictEqual(foreignFilter.status, 404);
});

test("my listings shows per-listing counts and earnings from one aggregation", async () => {
  const host = await createUser();
  const listing = await createListing(host, { pricing: { nightlyPaise: 100000, cleaningFeePaise: 20000 } });
  const guest = await createUser();
  await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
  const agent = await loginAgent(app, host);
  const res = await agent.get("/listings/mylistings");
  assert.strictEqual(res.status, 200);
  assert.match(res.text, /1 bookings/);
  assert.match(res.text, /₹2,200 earned/);
});
