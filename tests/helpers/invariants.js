const assert = require("node:assert");
const Booking = require("../../models/booking");
const BookingNight = require("../../models/bookingNight");
const { NIGHT_OWNING_STATUSES } = require("../../services/bookingState");

// Booking invariants I1-I3: no night owned twice (index), nights only owned by
// live bookings, and every active booking owns exactly its nights.
async function assertNightInvariants() {
  const nights = await BookingNight.find().lean();
  const seen = new Set();
  for (const n of nights) {
    const key = `${n.listing}:${n.night}`;
    assert.ok(!seen.has(key), `night ${key} owned twice`);
    seen.add(key);
  }
  const ownerIds = [...new Set(nights.map((n) => String(n.booking)))];
  const owners = await Booking.find({ _id: { $in: ownerIds } }).lean();
  assert.strictEqual(owners.length, ownerIds.length, "night owned by a missing booking");
  for (const b of owners) {
    assert.ok(NIGHT_OWNING_STATUSES.includes(b.status), `booking ${b._id} in ${b.status} still owns nights`);
  }
  const active = await Booking.find({ status: { $in: ["pending_hold", "confirmed"] } }).lean();
  for (const b of active) {
    const count = await BookingNight.countDocuments({ booking: b._id });
    assert.strictEqual(count, b.nights, `booking ${b._id} owns ${count} nights, expected ${b.nights}`);
  }
}

module.exports = { assertNightInvariants };
