const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const mongoose = require("mongoose");
const db = require("../helpers/db");
const { run } = require("../../scripts/migrate-booking-engine");

before(db.connect);
after(db.disconnect);
beforeEach(db.clear);

const now = new Date("2026-12-13T06:00:00Z");
const silent = () => {};
const id = () => new mongoose.Types.ObjectId();

async function seedLegacy() {
  const c = mongoose.connection.db;
  const listingId = id();
  await c.collection("listings").insertOne({ _id: listingId, title: "Old", price: 1500, owner: id() });
  const base = { listing: listingId, guest: id(), host: id(), guests: 2, nightlyRate: 1500, numberOfNights: 2, cleaningFee: 150, serviceFee: 450, totalPrice: 3600 };
  const future = { _id: id(), ...base, checkIn: new Date("2026-12-20T00:00:00Z"), checkOut: new Date("2026-12-22T00:00:00Z"), status: "confirmed" };
  // overlaps `future` (a real double-booking from the old race)
  const overlap = { _id: id(), ...base, checkIn: new Date("2026-12-21T00:00:00Z"), checkOut: new Date("2026-12-23T00:00:00Z"), status: "confirmed" };
  const pending = { _id: id(), ...base, checkIn: new Date("2026-12-25T00:00:00Z"), checkOut: new Date("2026-12-27T00:00:00Z"), status: "pending" };
  await c.collection("bookings").insertMany([future, overlap, pending]);
  return { listingId, future, overlap, pending };
}

test("dry run (default) writes nothing and reports", async () => {
  await seedLegacy();
  const c = mongoose.connection.db;
  const before = JSON.stringify(await c.collection("bookings").find().sort({ _id: 1 }).toArray());
  const report = await run({ now, log: silent });
  assert.strictEqual(report.mode, "dry-run");
  assert.strictEqual(report.listings.length, 1);
  assert.strictEqual(report.bookings.length, 3);
  assert.strictEqual(JSON.stringify(await c.collection("bookings").find().sort({ _id: 1 }).toArray()), before);
  assert.strictEqual(await c.collection("bookingnights").countDocuments(), 0);
  assert.strictEqual((await c.collection("listings").findOne()).pricing, undefined);
});

test("--apply requires a confirmed backup", async () => {
  await assert.rejects(run({ apply: true, now, log: silent }), /backup/);
});

test("apply converts, claims nights, reports collisions, deletes nothing, and is idempotent", async () => {
  const { future, overlap, pending } = await seedLegacy();
  const c = mongoose.connection.db;
  const report = await run({ apply: true, backupConfirmed: true, now, log: silent });

  const listing = await c.collection("listings").findOne();
  assert.strictEqual(listing.pricing.nightlyPaise, 150000);
  assert.strictEqual(listing.pricing.cleaningFeePaise, 15000);
  assert.strictEqual(listing.price, 1500, "legacy field kept");

  const f = await c.collection("bookings").findOne({ _id: future._id });
  assert.strictEqual(f.checkIn, "2026-12-20");
  assert.strictEqual(f.pricing.totalPaise, 360000);
  assert.strictEqual(f.legacy.totalPrice, 3600);
  assert.strictEqual((await c.collection("bookings").findOne({ _id: pending._id })).status, "expired");

  assert.strictEqual(await c.collection("bookingnights").countDocuments({ booking: future._id }), 2);
  assert.strictEqual(await c.collection("bookingnights").countDocuments({ booking: overlap._id }), 0);
  assert.strictEqual(report.collisions.length, 1);
  assert.strictEqual(report.collisions[0].booking, String(overlap._id));
  assert.strictEqual(await c.collection("bookings").countDocuments(), 3, "nothing deleted");

  const second = await run({ apply: true, backupConfirmed: true, now, log: silent });
  assert.strictEqual(second.listings.length, 0);
  assert.strictEqual(second.bookings.length, 0);
  assert.strictEqual(second.nightClaims.length, 0);
});
