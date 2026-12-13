const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing, createBooking } = require("../helpers/factories");
const svc = require("../../services/bookings");
const Booking = require("../../models/booking");

before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z"); // today = 2026-12-13 IST
});
afterEach(() => clock.reset());

test("guest trips are grouped by tab using the listing timezone", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const other = await createUser();
  const up = await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
  const hold = await createBooking(listing, guest, { checkIn: "2026-12-24", checkOut: "2026-12-25", status: "pending_hold" });
  const cur = await createBooking(listing, guest, { checkIn: "2026-12-12", checkOut: "2026-12-14" });
  const listing2 = await createListing(host);
  const pastDue = await createBooking(listing2, guest, { checkIn: "2026-12-10", checkOut: "2026-12-13" }); // checkout today -> completed
  const canc = await createBooking(listing, guest, { checkIn: "2026-12-26", checkOut: "2026-12-27", status: "cancelled" });
  await createBooking(listing, other, { checkIn: "2026-12-28", checkOut: "2026-12-29" });

  const r = await svc.listGuestTrips(guest._id, { tab: "upcoming" });
  assert.deepStrictEqual(r.counts, { upcoming: 2, current: 1, past: 1, cancelled: 1 });
  assert.deepStrictEqual(r.bookings.map((b) => String(b._id)), [String(up._id), String(hold._id)]);
  assert.deepStrictEqual((await svc.listGuestTrips(guest._id, { tab: "current" })).bookings.map((b) => String(b._id)), [String(cur._id)]);
  assert.deepStrictEqual((await svc.listGuestTrips(guest._id, { tab: "past" })).bookings.map((b) => String(b._id)), [String(pastDue._id)]);
  assert.deepStrictEqual((await svc.listGuestTrips(guest._id, { tab: "cancelled" })).bookings.map((b) => String(b._id)), [String(canc._id)]);
  // the completion was persisted (lazy update)
  assert.strictEqual((await Booking.findById(pastDue._id)).status, "completed");
});

test("an expired hold moves to the cancelled/expired tab", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  await createBooking(listing, guest, { checkIn: "2026-12-24", checkOut: "2026-12-25", status: "pending_hold" });
  clock.advance(11 * 60 * 1000);
  const r = await svc.listGuestTrips(guest._id, { tab: "cancelled" });
  assert.strictEqual(r.counts.upcoming, 0);
  assert.strictEqual(r.bookings.length, 1);
  assert.strictEqual(r.bookings[0].status, "expired");
});

test("guest trips paginate at 20", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  for (let i = 0; i < 23; i++) {
    const d = String(15 + (i % 15)).padStart(2, "0");
    const month = i < 15 ? "2027-01" : "2027-02";
    await createBooking(listing, guest, { checkIn: `${month}-${d}`, checkOut: `${month}-${String(Number(d) + 1).padStart(2, "0")}` });
  }
  const p1 = await svc.listGuestTrips(guest._id, { tab: "upcoming", page: 1 });
  const p2 = await svc.listGuestTrips(guest._id, { tab: "upcoming", page: 2 });
  assert.strictEqual(p1.bookings.length, 20);
  assert.strictEqual(p2.bookings.length, 3);
  assert.strictEqual(p1.totalPages, 2);
});

test("host bookings are scoped to the host, filterable, and the listing filter is ownership-checked", async () => {
  const host = await createUser();
  const otherHost = await createUser();
  const a = await createListing(host);
  const b = await createListing(host);
  const foreign = await createListing(otherHost);
  const guest = await createUser();
  await createBooking(a, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });
  await createBooking(b, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22", status: "cancelled" });
  await createBooking(foreign, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" });

  assert.strictEqual((await svc.listHostBookings(host._id)).bookings.length, 2);
  assert.strictEqual((await svc.listHostBookings(host._id, { status: "cancelled" })).bookings.length, 1);
  assert.strictEqual((await svc.listHostBookings(host._id, { listingId: a._id })).bookings.length, 1);
  await assert.rejects(svc.listHostBookings(host._id, { listingId: foreign._id }), (e) => e.statusCode === 404);
  await assert.rejects(svc.listHostBookings(host._id, { status: "bogus" }), (e) => e.statusCode === 400);
});

test("host stats: counts and earnings (nightly + cleaning, minus refunds; no service fee or tax)", async () => {
  const host = await createUser();
  const listing = await createListing(host, { pricing: { nightlyPaise: 100000, cleaningFeePaise: 20000 } });
  const guest = await createUser();
  await createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22" }); // upcoming: 200000 + 20000
  await createBooking(listing, guest, { checkIn: "2026-12-12", checkOut: "2026-12-14" }); // current: 200000 + 20000
  await createBooking(listing, guest, { checkIn: "2026-12-24", checkOut: "2026-12-25", status: "pending_hold" }); // upcoming, no earnings
  // cancelled after confirmation with a refund of 50000 nightly + 20000 cleaning: earns 100000 + 20000 - 70000
  await createBooking(listing, guest, {
    checkIn: "2026-12-26", checkOut: "2026-12-27", status: "cancelled", confirmedAt: new Date(),
    refund: { nightlyPaise: 50000, cleaningPaise: 20000, totalPaise: 70000 },
  });
  // cancelled hold (never confirmed): earns nothing
  await createBooking(listing, guest, { checkIn: "2026-12-28", checkOut: "2026-12-29", status: "cancelled" });

  const s = await svc.hostStats(host._id);
  assert.strictEqual(s.total, 5);
  assert.strictEqual(s.upcoming, 2);
  assert.strictEqual(s.current, 1);
  assert.strictEqual(s.cancelled, 2);
  assert.strictEqual(s.earningsPaise, 220000 + 220000 + 50000);
  const empty = await svc.hostStats(guest._id);
  assert.strictEqual(empty.earningsPaise, 0);
});
