const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing } = require("../helpers/factories");
const svc = require("../../services/bookings");
const Booking = require("../../models/booking");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z");
});
afterEach(() => clock.reset());

test("availability lists booked nights in [from, to)", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  await svc.createHold({ guestId: guest._id, listingId: listing._id, checkIn: "2026-12-20", checkOut: "2026-12-22", guests: 1 });
  const res = await request(app)
    .get(`/listings/${listing._id}/availability?from=2026-12-15&to=2026-12-31`)
    .set("Accept", "application/json");
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(res.body.bookedNights, ["2026-12-20", "2026-12-21"]);
  assert.strictEqual(res.body.advisory, true);
  assert.strictEqual(res.body.timezone, "Asia/Kolkata");
});

test("an expired hold is reported free even if the sweeper never ran (lazy expiry)", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const { booking } = await svc.createHold({ guestId: guest._id, listingId: listing._id, checkIn: "2026-12-20", checkOut: "2026-12-22", guests: 1 });
  clock.advance(10 * 60 * 1000); // exactly at holdExpiresAt
  const res = await request(app)
    .get(`/listings/${listing._id}/availability?from=2026-12-15&to=2026-12-31`)
    .set("Accept", "application/json");
  assert.deepStrictEqual(res.body.bookedNights, []);
  const after = await Booking.findById(booking._id);
  assert.strictEqual(after.status, "expired");
});

test("invalid ranges are rejected", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  for (const qs of ["from=2026-12-20&to=2026-12-10", "from=bad&to=2026-12-10", "from=2026-01-01&to=2027-12-31"]) {
    const res = await request(app).get(`/listings/${listing._id}/availability?${qs}`).set("Accept", "application/json");
    assert.strictEqual(res.status, 400, qs);
    assert.ok(res.body.error);
  }
  const missing = await request(app).get(`/listings/000000000000000000000000/availability`).set("Accept", "application/json");
  assert.strictEqual(missing.status, 404);
});

test("quote returns the server-side breakdown", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const res = await request(app)
    .get(`/listings/${listing._id}/quote?checkIn=2026-12-20&checkOut=2026-12-23&guests=2`)
    .set("Accept", "application/json");
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.quote.nights, 3);
  assert.ok(Number.isInteger(res.body.quote.totalPaise));
  const bad = await request(app).get(`/listings/${listing._id}/quote?checkIn=2026-12-20&checkOut=2026-12-19`).set("Accept", "application/json");
  assert.strictEqual(bad.status, 400);
});
