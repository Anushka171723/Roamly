const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");
const { assertNightInvariants } = require("../helpers/invariants");
const Booking = require("../../models/booking");
const BookingNight = require("../../models/bookingNight");
const Payment = require("../../models/payment");
const svc = require("../../services/bookings");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z");
});
afterEach(() => clock.reset());

async function holdFor() {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const stranger = await createUser();
  const { booking } = await svc.createHold({ guestId: guest._id, listingId: listing._id, checkIn: "2026-12-20", checkOut: "2026-12-22", guests: 1 });
  return { host, guest, stranger, booking };
}

test("checkout page shows the snapshot and the hold; simulated success confirms", async () => {
  const { guest, booking } = await holdFor();
  const agent = await loginAgent(app, guest);
  const detail = await agent.get(`/bookings/${booking._id}`);
  assert.match(detail.text, new RegExp(`href="/bookings/${booking._id}/checkout"`));

  const page = await agent.get(`/bookings/${booking._id}/checkout`);
  assert.strictEqual(page.status, 200);
  assert.match(page.text, new RegExp(`data-total-paise="${booking.pricing.totalPaise}"`));
  assert.match(page.text, /data-hold-expires=/);

  // a tampered client amount is ignored
  const res = await agent.post(`/bookings/${booking._id}/checkout`).type("form").send({ outcome: "success", amount: "1", amountPaise: "1" });
  assert.strictEqual(res.status, 303);
  const after = await Booking.findById(booking._id);
  assert.strictEqual(after.status, "confirmed");
  const payment = await Payment.findById(after.payment);
  assert.strictEqual(payment.status, "succeeded");
  assert.strictEqual(payment.amountPaise, booking.pricing.totalPaise);
});

test("a failed payment keeps the hold; the guest can retry", async () => {
  const { guest, booking } = await holdFor();
  const agent = await loginAgent(app, guest);
  const fail = await agent.post(`/bookings/${booking._id}/checkout`).type("form").send({ outcome: "fail" });
  assert.strictEqual(fail.status, 303);
  assert.match(fail.headers.location, /\/checkout$/);
  assert.strictEqual((await Booking.findById(booking._id)).status, "pending_hold");
  assert.strictEqual(await Payment.countDocuments({ status: "failed" }), 1);
  await agent.post(`/bookings/${booking._id}/checkout`).type("form").send({ outcome: "success" });
  assert.strictEqual((await Booking.findById(booking._id)).status, "confirmed");
});

test("double submit creates exactly one succeeded payment", async () => {
  const { guest, booking } = await holdFor();
  const agent = await loginAgent(app, guest);
  const results = await Promise.all(
    Array.from({ length: 4 }, () => agent.post(`/bookings/${booking._id}/checkout`).type("form").send({ outcome: "success" }))
  );
  assert.ok(results.every((r) => r.status === 303), results.map((r) => r.status).join(","));
  assert.strictEqual(await Payment.countDocuments({ booking: booking._id, status: "succeeded" }), 1);
  assert.strictEqual((await Booking.findById(booking._id)).status, "confirmed");
  const again = await agent.post(`/bookings/${booking._id}/checkout`).type("form").send({ outcome: "success" });
  assert.strictEqual(again.status, 303);
  // paying an already-confirmed booking creates no new payment at all
  const countBefore = await Payment.countDocuments({ booking: booking._id });
  await agent.post(`/bookings/${booking._id}/checkout`).type("form").send({ outcome: "success" });
  assert.strictEqual(await Payment.countDocuments({ booking: booking._id }), countBefore);
  assert.strictEqual(await Payment.countDocuments({ booking: booking._id, status: "succeeded" }), 1);
});

test("an expired hold is rejected at checkout and the dates are released", async () => {
  const { guest, booking } = await holdFor();
  const agent = await loginAgent(app, guest);
  clock.advance(10 * 60 * 1000);
  const page = await agent.get(`/bookings/${booking._id}/checkout`);
  assert.strictEqual(page.status, 303);
  const res = await agent.post(`/bookings/${booking._id}/checkout`).type("form").send({ outcome: "success" });
  assert.strictEqual(res.status, 409);
  assert.match(res.text, /dates were released/);
  assert.strictEqual((await Booking.findById(booking._id)).status, "expired");
  assert.strictEqual(await BookingNight.countDocuments({ booking: booking._id }), 0);
  assert.strictEqual(await Payment.countDocuments({ status: "succeeded" }), 0);
  await assertNightInvariants();
});

test("a payment that succeeds after the hold expired is refunded, not confirmed", async () => {
  const { guest, booking } = await holdFor();
  const checkout = require("../../services/checkout");
  const simulated = require("../../services/payments/simulated");
  const payment = await simulated.settle(await simulated.createIntent(booking), "success");
  clock.advance(10 * 60 * 1000);
  await assert.rejects(checkout.confirmPaidBooking(booking, payment), (e) => e.code === "HOLD_EXPIRED");
  const p = await Payment.findById(payment._id);
  assert.strictEqual(p.status, "refunded");
  assert.strictEqual(p.refundedPaise(), p.amountPaise);
  assert.strictEqual((await Booking.findById(booking._id)).status, "expired");
  void guest;
});

test("host gets 403 and strangers 404 at checkout; the interim confirm route is gone", async () => {
  const { host, guest, stranger, booking } = await holdFor();
  const hostAgent = await loginAgent(app, host);
  const strangerAgent = await loginAgent(app, stranger);
  assert.strictEqual((await hostAgent.get(`/bookings/${booking._id}/checkout`)).status, 403);
  assert.strictEqual((await hostAgent.post(`/bookings/${booking._id}/checkout`).type("form").send({ outcome: "success" })).status, 403);
  assert.strictEqual((await strangerAgent.post(`/bookings/${booking._id}/checkout`).type("form").send({ outcome: "success" })).status, 404);
  assert.strictEqual((await (await loginAgent(app, guest)).post(`/bookings/${booking._id}/confirm`)).status, 404);
  assert.strictEqual((await Booking.findById(booking._id)).status, "pending_hold");
});
