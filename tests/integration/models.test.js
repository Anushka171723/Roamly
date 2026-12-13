const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const mongoose = require("mongoose");
const db = require("../helpers/db");
const Booking = require("../../models/booking");
const BookingNight = require("../../models/bookingNight");

before(db.connect);
after(db.disconnect);
beforeEach(db.clear);

const id = () => new mongoose.Types.ObjectId();

function bookingDoc(extra = {}) {
  return {
    listing: id(),
    guest: id(),
    host: id(),
    checkIn: "2026-12-20",
    checkOut: "2026-12-22",
    nights: 2,
    guests: 2,
    ...extra,
  };
}

test("duplicate {listing, night} is rejected by the database", async () => {
  const listing = id();
  await BookingNight.create({ listing, night: "2026-12-20", booking: id() });
  await assert.rejects(
    BookingNight.create({ listing, night: "2026-12-20", booking: id() }),
    (err) => err.code === 11000
  );
  // a different night or a different listing is fine
  await BookingNight.create({ listing, night: "2026-12-21", booking: id() });
  await BookingNight.create({ listing: id(), night: "2026-12-20", booking: id() });
  assert.strictEqual(await BookingNight.countDocuments(), 3);
});

test("idempotency index is unique per guest and ignores bookings without a key", async () => {
  const guest = id();
  await Booking.create(bookingDoc({ guest }));
  await Booking.create(bookingDoc({ guest })); // two keyless bookings do not collide
  await Booking.create(bookingDoc({ guest, idempotencyKey: "k1" }));
  await Booking.create(bookingDoc({ guest: id(), idempotencyKey: "k1" })); // other guest, same key: ok
  await assert.rejects(Booking.create(bookingDoc({ guest, idempotencyKey: "k1" })), (err) => err.code === 11000);
});

test("all design indexes exist", async () => {
  const nightIdx = await BookingNight.collection.indexes();
  const unique = nightIdx.find((i) => JSON.stringify(i.key) === JSON.stringify({ listing: 1, night: 1 }));
  assert.ok(unique && unique.unique, "unique {listing, night} index missing");

  const bookingIdx = (await Booking.collection.indexes()).map((i) => JSON.stringify(i.key));
  for (const key of [
    { guest: 1, idempotencyKey: 1 },
    { guest: 1, checkIn: -1 },
    { host: 1, checkIn: -1 },
    { listing: 1, status: 1, checkOut: 1 },
    { status: 1, holdExpiresAt: 1 },
    { status: 1, nightsReleasedAt: 1 },
  ]) {
    assert.ok(bookingIdx.includes(JSON.stringify(key)), `missing index ${JSON.stringify(key)}`);
  }
});

test("status enum and default", async () => {
  const b = await Booking.create(bookingDoc());
  assert.strictEqual(b.status, "pending_hold");
  await assert.rejects(Booking.create(bookingDoc({ status: "pending" })));
});

test("legacy Date-typed check-in values read back as YYYY-MM-DD", async () => {
  const _id = id();
  await Booking.collection.insertOne({
    _id,
    ...bookingDoc(),
    checkIn: new Date("2026-12-20T00:00:00Z"),
    checkOut: new Date("2026-12-22T00:00:00Z"),
    status: "confirmed",
  });
  const b = await Booking.findById(_id);
  assert.strictEqual(b.checkIn, "2026-12-20");
  assert.strictEqual(b.checkOut, "2026-12-22");
});
