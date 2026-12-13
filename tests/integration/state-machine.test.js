const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const mongoose = require("mongoose");
const db = require("../helpers/db");
const Booking = require("../../models/booking");
const { TRANSITIONS, canTransition, transition } = require("../../services/bookingState");

before(db.connect);
after(db.disconnect);
beforeEach(db.clear);

const id = () => new mongoose.Types.ObjectId();
const make = (status) =>
  Booking.create({ listing: id(), guest: id(), host: id(), checkIn: "2026-12-20", checkOut: "2026-12-21", nights: 1, guests: 1, status });

test("the transition table is exactly the designed one", () => {
  assert.deepStrictEqual(TRANSITIONS, {
    pending_hold: ["confirmed", "expired", "conflict", "cancelled"],
    confirmed: ["completed", "cancelled"],
    completed: [],
    expired: [],
    conflict: [],
    cancelled: [],
  });
});

test("every allowed edge succeeds and every other edge is rejected", async () => {
  const statuses = Booking.STATUSES;
  for (const from of statuses) {
    for (const to of statuses) {
      const b = await make(from);
      if (canTransition(from, to)) {
        const r = await transition(b._id, from, to);
        assert.ok(r, `${from} -> ${to} should succeed`);
        assert.strictEqual(r.status, to);
      } else {
        await assert.rejects(transition(b._id, from, to), /Illegal booking transition/, `${from} -> ${to} should be illegal`);
        assert.strictEqual((await Booking.findById(b._id)).status, from);
      }
    }
  }
});

test("compare-and-set: the stored status must match", async () => {
  const b = await make("confirmed");
  assert.strictEqual(await transition(b._id, "pending_hold", "expired"), null);
  assert.strictEqual((await Booking.findById(b._id)).status, "confirmed");
});

test("two concurrent transitions on one booking: exactly one wins", async () => {
  for (let i = 0; i < 10; i++) {
    const b = await make("pending_hold");
    const results = await Promise.all([
      transition(b._id, "pending_hold", "confirmed"),
      transition(b._id, "pending_hold", "expired"),
      transition(b._id, "pending_hold", "cancelled"),
    ]);
    assert.strictEqual(results.filter(Boolean).length, 1);
  }
});
