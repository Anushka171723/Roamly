// Confirmation now happens through checkout (checkout replaced the interim
// POST /bookings/:id/confirm). Every scenario the interim route covered is kept
// here, exercised through the checkout flow.
const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");
const Booking = require("../../models/booking");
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

const pay = (agent, booking) => agent.post(`/bookings/${booking._id}/checkout`).type("form").send({ outcome: "success" });

test("hold -> checkout -> confirmed; repeating is a harmless redirect (idempotent retry)", async () => {
  const { guest, booking } = await holdFor();
  const agent = await loginAgent(app, guest);
  const page = await agent.get(`/bookings/${booking._id}`);
  assert.match(page.text, new RegExp(`href="/bookings/${booking._id}/checkout"`));
  const res = await pay(agent, booking);
  assert.strictEqual(res.status, 303);
  assert.strictEqual(res.headers.location, `/bookings/${booking._id}`);
  assert.strictEqual((await Booking.findById(booking._id)).status, "confirmed");
  const again = await pay(agent, booking);
  assert.strictEqual(again.status, 303);
  assert.strictEqual(await Payment.countDocuments({ booking: booking._id, status: "succeeded" }), 1);
});

test("unauthorized confirm is rejected: host 403, stranger 404, booking untouched", async () => {
  const { host, stranger, booking } = await holdFor();
  assert.strictEqual((await pay(await loginAgent(app, host), booking)).status, 403);
  assert.strictEqual((await pay(await loginAgent(app, stranger), booking)).status, 404);
  assert.strictEqual((await Booking.findById(booking._id)).status, "pending_hold");
  assert.strictEqual(await Payment.countDocuments(), 0);
});

test("an expired hold cannot be confirmed and says the dates were released", async () => {
  const { guest, booking } = await holdFor();
  const agent = await loginAgent(app, guest);
  clock.advance(10 * 60 * 1000);
  const res = await pay(agent, booking);
  assert.strictEqual(res.status, 409);
  assert.match(res.text, /dates were released/);
  assert.strictEqual((await Booking.findById(booking._id)).status, "expired");
});

test("a late payment (hold expired before the payment succeeded) is refunded, not confirmed", async () => {
  const { booking } = await holdFor();
  const checkout = require("../../services/checkout");
  const simulated = require("../../services/payments/simulated");
  const payment = await simulated.settle(await simulated.createIntent(booking), "success");
  clock.advance(10 * 60 * 1000 + 1);
  await assert.rejects(checkout.confirmPaidBooking(booking, payment), (e) => e.code === "HOLD_EXPIRED");
  assert.strictEqual((await Payment.findById(payment._id)).status, "refunded");
  assert.strictEqual((await Booking.findById(booking._id)).status, "expired");
});

test("the old interim confirm route no longer exists", async () => {
  const { guest, booking } = await holdFor();
  const res = await (await loginAgent(app, guest)).post(`/bookings/${booking._id}/confirm`);
  assert.strictEqual(res.status, 404);
  assert.strictEqual((await Booking.findById(booking._id)).status, "pending_hold");
});
