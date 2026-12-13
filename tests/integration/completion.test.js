const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing, createBooking } = require("../helpers/factories");
const Booking = require("../../models/booking");
const svc = require("../../services/bookings");
const sweeper = require("../../services/sweeper");

before(db.connect);
after(db.disconnect);
beforeEach(db.clear);
afterEach(() => clock.reset());

async function confirmedStay() {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  clock.setNow("2026-12-13T06:00:00Z");
  return createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
}

test("completion is derived on read in the listing timezone and persisted", async () => {
  const b = await confirmedStay();
  clock.setNow("2026-12-21T18:29:00Z"); // 23:59 IST on 12-21, the day before checkout
  assert.strictEqual((await svc.completeIfDue(await Booking.findById(b._id))).status, "confirmed");
  clock.setNow("2026-12-21T18:31:00Z"); // 00:01 IST on 12-22, checkout day
  const done = await svc.completeIfDue(await Booking.findById(b._id));
  assert.strictEqual(done.status, "completed");
  assert.ok(done.completedAt);
  assert.strictEqual((await Booking.findById(b._id)).status, "completed");
});

test("the sweep completes stays nobody reads", async () => {
  const b = await confirmedStay();
  clock.setNow("2026-12-22T06:00:00Z");
  const r = await sweeper.sweepOnce();
  assert.strictEqual(r.completed, 1);
  assert.strictEqual((await Booking.findById(b._id)).status, "completed");
});
