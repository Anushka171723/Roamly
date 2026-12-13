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

async function setup() {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const req = { guestId: guest._id, listingId: listing._id, checkIn: "2026-12-20", checkOut: "2026-12-22", guests: 2, idempotencyKey: "key-123" };
  return { listing, guest, req };
}

test("same key + same request returns the original booking", async () => {
  const { req } = await setup();
  const first = await svc.createHold(req);
  const second = await svc.createHold({ ...req, listingId: String(req.listingId), guests: "2" });
  assert.strictEqual(second.replay, true);
  assert.ok(second.booking._id.equals(first.booking._id));
  assert.strictEqual(await Booking.countDocuments(), 1);
  assert.strictEqual(await BookingNight.countDocuments(), 2);
});

test("same key + different request is a 409 and leaves the original untouched", async () => {
  const { req } = await setup();
  const first = await svc.createHold(req);
  await assert.rejects(
    svc.createHold({ ...req, checkOut: "2026-12-23" }),
    (e) => e.statusCode === 409 && e.code === "IDEMPOTENCY_CONFLICT"
  );
  const original = await Booking.findById(first.booking._id);
  assert.strictEqual(original.checkOut, "2026-12-22");
  assert.strictEqual(original.status, "pending_hold");
  assert.strictEqual(await Booking.countDocuments(), 1);
});

test("the same key from a different guest is independent", async () => {
  const { req, listing } = await setup();
  await svc.createHold(req);
  const other = await createUser();
  await svc.createHold({ ...req, guestId: other._id, checkIn: "2026-12-24", checkOut: "2026-12-26", listingId: listing._id });
  assert.strictEqual(await Booking.countDocuments(), 2);
});

test("5 concurrent retries with the same key create exactly one booking", async () => {
  const { req } = await setup();
  const results = await Promise.allSettled(Array.from({ length: 5 }, () => svc.createHold(req)));
  const fulfilled = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
  assert.strictEqual(fulfilled.length, 5, JSON.stringify(results.filter((r) => r.status === "rejected").map((r) => r.reason.message)));
  const ids = new Set(fulfilled.map((r) => String(r.booking._id)));
  assert.strictEqual(ids.size, 1);
  assert.strictEqual(fulfilled.filter((r) => !r.replay).length, 1);
  assert.strictEqual(await Booking.countDocuments(), 1);
  assert.strictEqual(await BookingNight.countDocuments(), 2);
  await assertNightInvariants();
});
