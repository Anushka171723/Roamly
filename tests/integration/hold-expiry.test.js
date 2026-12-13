const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing } = require("../helpers/factories");
const { assertNightInvariants } = require("../helpers/invariants");
const Booking = require("../../models/booking");
const BookingNight = require("../../models/bookingNight");
const svc = require("../../services/bookings");

before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z");
});
afterEach(() => clock.reset());

const stay = { checkIn: "2026-12-20", checkOut: "2026-12-23", guests: 1 };

test("after 10 minutes a second guest takes the dates by lazily expiring the first hold", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const [a, b] = [await createUser(), await createUser()];
  const first = await svc.createHold({ guestId: a._id, listingId: listing._id, ...stay });

  // still active: second guest is refused
  clock.advance(10 * 60 * 1000 - 1);
  await assert.rejects(svc.createHold({ guestId: b._id, listingId: listing._id, ...stay }), (e) => e.statusCode === 409);

  clock.advance(1); // exactly holdExpiresAt
  const second = await svc.createHold({ guestId: b._id, listingId: listing._id, ...stay });
  assert.strictEqual(second.booking.status, "pending_hold");
  const expired = await Booking.findById(first.booking._id);
  assert.strictEqual(expired.status, "expired");
  assert.ok(expired.nightsReleasedAt);
  assert.strictEqual(await BookingNight.countDocuments({ booking: expired._id }), 0);
  assert.strictEqual(await BookingNight.countDocuments({ booking: second.booking._id }), 3);
  await assertNightInvariants();
});

test("confirm works 1 ms before expiry and fails exactly at expiry (and frees the nights)", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const [a, b] = [await createUser(), await createUser()];

  const ok = await svc.createHold({ guestId: a._id, listingId: listing._id, ...stay });
  clock.advance(10 * 60 * 1000 - 1);
  const r = await svc.confirmHold(ok.booking._id, a._id);
  assert.strictEqual(r.booking.status, "confirmed");
  assert.strictEqual(r.already, false);
  assert.strictEqual((await svc.confirmHold(ok.booking._id, a._id)).already, true, "repeat confirm is harmless");

  clock.setNow("2026-12-13T07:00:00Z");
  const late = await svc.createHold({ guestId: b._id, listingId: listing._id, checkIn: "2026-12-26", checkOut: "2026-12-28", guests: 1 });
  clock.advance(10 * 60 * 1000);
  await assert.rejects(svc.confirmHold(late.booking._id, b._id), (e) => e.statusCode === 409 && e.code === "HOLD_EXPIRED");
  const after = await Booking.findById(late.booking._id);
  assert.strictEqual(after.status, "expired");
  assert.strictEqual(await BookingNight.countDocuments({ booking: after._id }), 0);
  await assertNightInvariants();
});

test("only the guest can confirm", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const a = await createUser();
  const { booking } = await svc.createHold({ guestId: a._id, listingId: listing._id, ...stay });
  await assert.rejects(svc.confirmHold(booking._id, host._id), (e) => e.statusCode === 404);
  assert.strictEqual((await Booking.findById(booking._id)).status, "pending_hold");
});

test("confirm and expire racing at the deadline: exactly one wins", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  for (let i = 0; i < 5; i++) {
    await db.clear();
    const h = await createUser();
    const l = await createListing(h);
    const g = await createUser();
    clock.setNow("2026-12-13T06:00:00Z");
    const { booking } = await svc.createHold({ guestId: g._id, listingId: l._id, ...stay });
    clock.advance(10 * 60 * 1000); // at the deadline: expiry allowed, confirm not
    const [c, e] = await Promise.allSettled([svc.confirmHold(booking._id, g._id), svc.expireHold(booking._id)]);
    const final = await Booking.findById(booking._id);
    assert.strictEqual(final.status, "expired");
    assert.strictEqual(c.status, "rejected");
    await assertNightInvariants();
  }
  void listing;
});
