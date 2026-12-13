const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const mongoose = require("mongoose");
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
  clock.setNow("2026-12-13T06:00:00Z"); // 11:30 IST on 2026-12-13
});
afterEach(() => clock.reset());

async function setup() {
  const host = await createUser();
  const listing = await createListing(host);
  return { host, listing };
}

test("a hold owns exactly its nights for 10 minutes", async () => {
  const { listing } = await setup();
  const guest = await createUser();
  const { booking, replay } = await svc.createHold({
    guestId: guest._id, listingId: listing._id, checkIn: "2026-12-20", checkOut: "2026-12-23", guests: 2,
  });
  assert.strictEqual(replay, false);
  assert.strictEqual(booking.status, "pending_hold");
  assert.strictEqual(booking.nights, 3);
  assert.strictEqual(booking.holdExpiresAt.toISOString(), "2026-12-13T06:10:00.000Z");
  const nights = await BookingNight.find({ booking: booking._id }).sort({ night: 1 }).lean();
  assert.deepStrictEqual(nights.map((n) => n.night), ["2026-12-20", "2026-12-21", "2026-12-22"]);
  assert.ok(Number.isInteger(booking.pricing.totalPaise));
  await assertNightInvariants();
});

test("an overlapping request becomes a conflict with no nights", async () => {
  const { listing } = await setup();
  const [a, b] = [await createUser(), await createUser()];
  await svc.createHold({ guestId: a._id, listingId: listing._id, checkIn: "2026-12-20", checkOut: "2026-12-23", guests: 1 });
  await assert.rejects(
    svc.createHold({ guestId: b._id, listingId: listing._id, checkIn: "2026-12-22", checkOut: "2026-12-25", guests: 1 }),
    (err) => err.statusCode === 409 && err.code === "DATES_UNAVAILABLE"
  );
  const loser = await Booking.findOne({ guest: b._id });
  assert.strictEqual(loser.status, "conflict");
  assert.ok(loser.nightsReleasedAt);
  assert.strictEqual(await BookingNight.countDocuments({ booking: loser._id }), 0);
  await assertNightInvariants();
});

test("a partial claim is cleaned up (night 3 of 5 already taken)", async () => {
  const { host, listing } = await setup();
  const other = await createUser();
  const blocker = await Booking.create({
    listing: listing._id, guest: other._id, host: host._id, checkIn: "2026-12-22", checkOut: "2026-12-23",
    nights: 1, guests: 1, status: "confirmed",
  });
  await BookingNight.create({ listing: listing._id, night: "2026-12-22", booking: blocker._id });

  const guest = await createUser();
  await assert.rejects(
    svc.createHold({ guestId: guest._id, listingId: listing._id, checkIn: "2026-12-20", checkOut: "2026-12-25", guests: 1 }),
    (err) => err.statusCode === 409
  );
  const loser = await Booking.findOne({ guest: guest._id });
  assert.strictEqual(await BookingNight.countDocuments({ booking: loser._id }), 0, "nights 20 and 21 must be released");
  assert.strictEqual(await BookingNight.countDocuments({ listing: listing._id }), 1);
  await assertNightInvariants();
});

test("adjacent stays both succeed (checkout day is not occupied)", async () => {
  const { listing } = await setup();
  const [a, b] = [await createUser(), await createUser()];
  const first = await svc.createHold({ guestId: a._id, listingId: listing._id, checkIn: "2026-12-20", checkOut: "2026-12-22", guests: 1 });
  const second = await svc.createHold({ guestId: b._id, listingId: listing._id, checkIn: "2026-12-22", checkOut: "2026-12-24", guests: 1 });
  assert.strictEqual(first.booking.status, "pending_hold");
  assert.strictEqual(second.booking.status, "pending_hold");
  assert.strictEqual(await BookingNight.countDocuments({ listing: listing._id }), 4);
  await assertNightInvariants();
});

test("20 parallel holds for the same dates: exactly one wins", async () => {
  const { listing } = await setup();
  const guests = [];
  for (let i = 0; i < 20; i++) guests.push(await createUser());
  const results = await Promise.allSettled(
    guests.map((g) =>
      svc.createHold({ guestId: g._id, listingId: listing._id, checkIn: "2026-12-20", checkOut: "2026-12-25", guests: 1 })
    )
  );
  const ok = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");
  assert.strictEqual(ok.length, 1, "exactly one hold must succeed");
  assert.strictEqual(rejected.length, 19);
  for (const r of rejected) assert.strictEqual(r.reason.statusCode, 409);

  const winner = ok[0].value.booking;
  assert.strictEqual(await Booking.countDocuments({ status: "pending_hold" }), 1);
  assert.strictEqual(await Booking.countDocuments({ status: "conflict" }), 19);
  const nights = await BookingNight.find({ listing: listing._id }).lean();
  assert.strictEqual(nights.length, 5);
  assert.ok(nights.every((n) => n.booking.equals(winner._id)));
  await assertNightInvariants();
});

test("business rules: own listing 403, past/invalid dates and guests 400", async () => {
  const { host, listing } = await setup();
  const guest = await createUser();
  const base = { guestId: guest._id, listingId: listing._id, checkIn: "2026-12-20", checkOut: "2026-12-22", guests: 1 };
  await assert.rejects(svc.createHold({ ...base, guestId: host._id }), (e) => e.statusCode === 403);
  await assert.rejects(svc.createHold({ ...base, checkIn: "2026-12-12" }), (e) => e.code === "PAST_DATE");
  await assert.rejects(svc.createHold({ ...base, checkIn: "2026-02-30" }), (e) => e.code === "INVALID_DATE");
  await assert.rejects(svc.createHold({ ...base, checkOut: "2026-12-20" }), (e) => e.code === "INVALID_RANGE");
  await assert.rejects(svc.createHold({ ...base, checkOut: "2027-01-20" }), (e) => e.code === "TOO_LONG");
  await assert.rejects(svc.createHold({ ...base, checkIn: "2027-12-20", checkOut: "2027-12-22" }), (e) => e.code === "TOO_FAR");
  await assert.rejects(svc.createHold({ ...base, guests: 9 }), (e) => e.code === "INVALID_GUESTS");
  await assert.rejects(svc.createHold({ ...base, listingId: new mongoose.Types.ObjectId() }), (e) => e.statusCode === 404);
  await assert.rejects(svc.createHold({ ...base, listingId: "nope" }), (e) => e.statusCode === 404);
  // today (in IST) is allowed; 30 nights is allowed
  await svc.createHold({ ...base, checkIn: "2026-12-13", checkOut: "2026-12-14" });
  await svc.createHold({ ...base, checkIn: "2027-01-01", checkOut: "2027-01-31" });
  assert.strictEqual(await Booking.countDocuments(), 2);
});

test("'today' is evaluated in the listing timezone", async () => {
  const { listing } = await setup();
  const guest = await createUser();
  clock.setNow("2026-12-13T18:31:00Z"); // already 2026-12-14 in IST
  await assert.rejects(
    svc.createHold({ guestId: guest._id, listingId: listing._id, checkIn: "2026-12-13", checkOut: "2026-12-15", guests: 1 }),
    (e) => e.code === "PAST_DATE"
  );
  const ok = await svc.createHold({ guestId: guest._id, listingId: listing._id, checkIn: "2026-12-14", checkOut: "2026-12-15", guests: 1 });
  assert.strictEqual(ok.booking.checkIn, "2026-12-14");
});
