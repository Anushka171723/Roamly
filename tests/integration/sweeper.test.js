const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing, createBooking } = require("../helpers/factories");
const { assertNightInvariants } = require("../helpers/invariants");
const Booking = require("../../models/booking");
const BookingNight = require("../../models/bookingNight");
const sweeper = require("../../services/sweeper");

before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z");
});
afterEach(() => clock.reset());

async function scenario() {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const hold = await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22", status: "pending_hold" });
  const done = await createBooking(listing, guest, { checkIn: "2026-12-10", checkOut: "2026-12-12" });
  // a cancelled booking whose nights were left behind (simulated crash between status change and release)
  const crashed = await createBooking(listing, guest, { checkIn: "2026-12-24", checkOut: "2026-12-26" });
  await Booking.updateOne({ _id: crashed._id }, { $set: { status: "cancelled", nightsReleasedAt: null } });
  return { hold, done, crashed };
}

test("one sweep expires due holds, completes due stays and reconciles leftover nights", async () => {
  const { hold, done, crashed } = await scenario();
  clock.advance(11 * 60 * 1000);
  const r = await sweeper.sweepOnce();
  assert.deepStrictEqual(r, { expired: 1, completed: 1, reconciled: 1 });
  assert.strictEqual((await Booking.findById(hold._id)).status, "expired");
  assert.strictEqual((await Booking.findById(done._id)).status, "completed");
  assert.strictEqual(await BookingNight.countDocuments({ booking: { $in: [hold._id, crashed._id] } }), 0);
  assert.ok((await Booking.findById(crashed._id)).nightsReleasedAt);
  await assertNightInvariants();
});

test("two concurrent sweeps give the same end state without errors", async () => {
  const { hold, done, crashed } = await scenario();
  clock.advance(11 * 60 * 1000);
  const [r1, r2] = await Promise.all([sweeper.sweepOnce(), sweeper.sweepOnce()]);
  assert.strictEqual(r1.expired + r2.expired, 1);
  assert.strictEqual(r1.completed + r2.completed, 1);
  assert.strictEqual((await Booking.findById(hold._id)).status, "expired");
  assert.strictEqual((await Booking.findById(done._id)).status, "completed");
  assert.strictEqual(await BookingNight.countDocuments({ booking: crashed._id }), 0);
  await assertNightInvariants();
});

test("start/stop does not keep the process alive", () => {
  const t = sweeper.start(1000);
  assert.strictEqual(t.hasRef(), false);
  sweeper.stop();
});
