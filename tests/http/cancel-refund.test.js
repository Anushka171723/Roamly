const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing, createBooking } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");
const Booking = require("../../models/booking");
const svc = require("../../services/bookings");

const app = db.app;
before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z"); // today 2026-12-13 IST
});
afterEach(() => clock.reset());

async function setup(checkIn, checkOut, extra = {}) {
  const host = await createUser();
  const listing = await createListing(host, { pricing: { nightlyPaise: 100000, cleaningFeePaise: 20000 } });
  const guest = await createUser();
  const booking = await createBooking(listing, guest, { checkIn, checkOut, ...extra });
  return { host, guest, listing, booking };
}

const previewTotal = (html) => Number(/data-refund-preview="(\d+)"/.exec(html)[1]);

test("guest, 7+ days out: preview equals the stored refund (100% nightly + cleaning, tax proportional)", async () => {
  const { guest, booking } = await setup("2026-12-20", "2026-12-23"); // 7 days before
  const agent = await loginAgent(app, guest);
  const preview = await agent.get(`/bookings/${booking._id}/cancel`);
  const shown = previewTotal(preview.text);
  await agent.post(`/bookings/${booking._id}/cancel`).type("form").send({});
  const after = await Booking.findById(booking._id);
  const p = booking.pricing;
  assert.strictEqual(after.refund.totalPaise, shown);
  assert.strictEqual(after.refund.nightlyPaise, p.nightlyAfterDiscountPaise);
  assert.strictEqual(after.refund.cleaningPaise, p.cleaningFeePaise);
  assert.strictEqual(after.refund.servicePaise, 0);
  assert.strictEqual(after.refund.taxPaise, Math.floor((p.taxPaise * (p.nightlyAfterDiscountPaise + p.cleaningFeePaise)) / p.taxableBasePaise));
  assert.strictEqual(after.refund.daysBefore, 7);
});

test("guest, 3-6 days out: 50% nightly; under 3 days: cleaning only", async () => {
  const a = await setup("2026-12-18", "2026-12-20"); // 5 days
  const ra = await svc.cancelBooking(a.booking._id, { userId: a.guest._id, role: "guest" });
  assert.strictEqual(ra.refund.nightlyPaise, Math.floor(a.booking.pricing.nightlyAfterDiscountPaise / 2));
  const b = await setup("2026-12-15", "2026-12-16"); // 2 days
  const rb = await svc.cancelBooking(b.booking._id, { userId: b.guest._id, role: "guest" });
  assert.strictEqual(rb.refund.nightlyPaise, 0);
  assert.strictEqual(rb.refund.cleaningPaise, 20000);
});

test("host cancellation refunds the full total", async () => {
  const { host, booking } = await setup("2026-12-15", "2026-12-17");
  const agent = await loginAgent(app, host);
  await agent.post(`/bookings/${booking._id}/cancel`).type("form").send({});
  const after = await Booking.findById(booking._id);
  assert.strictEqual(after.refund.totalPaise, booking.pricing.totalPaise);
  assert.strictEqual(after.refund.servicePaise, booking.pricing.serviceFeePaise);
});

test("cancelling a hold stores a refund of 0", async () => {
  const { guest, booking } = await setup("2026-12-20", "2026-12-22", { status: "pending_hold" });
  const r = await svc.cancelBooking(booking._id, { userId: guest._id, role: "guest" });
  assert.strictEqual(r.refund.totalPaise, 0);
});

test("cancelling a paid booking refunds the snapshot refund on its payment (simulated)", async () => {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const Payment = require("../../models/payment");
  const { booking } = await svc.createHold({ guestId: guest._id, listingId: listing._id, checkIn: "2026-12-18", checkOut: "2026-12-20", guests: 1 });
  const agent = await loginAgent(app, guest);
  await agent.post(`/bookings/${booking._id}/checkout`).type("form").send({ outcome: "success" });
  const paid = await Booking.findById(booking._id);
  assert.strictEqual(paid.status, "confirmed");

  await agent.post(`/bookings/${booking._id}/cancel`).type("form").send({}); // 5 days before: 50% nightly
  const after = await Booking.findById(booking._id);
  const payment = await Payment.findById(after.payment);
  assert.ok(after.refund.totalPaise > 0);
  assert.strictEqual(payment.refundedPaise(), after.refund.totalPaise);
  assert.strictEqual(payment.status, "partially_refunded");
  assert.strictEqual(payment.refunds[0].amountPaise, after.refund.totalPaise);
});

test("the policy snapshot on the booking is used, not the current config", async () => {
  const strict = { name: "strict_v0", tiers: [{ minDaysBefore: 30, nightlyBps: 10000, cleaningBps: 10000 }, { minDaysBefore: 0, nightlyBps: 0, cleaningBps: 0 }], serviceFeeRefundable: false };
  const { guest, booking } = await setup("2026-12-20", "2026-12-22", { cancellationPolicy: strict });
  const r = await svc.cancelBooking(booking._id, { userId: guest._id, role: "guest" });
  assert.strictEqual(r.refund.policyName, "strict_v0");
  assert.strictEqual(r.refund.totalPaise, 0);
});
