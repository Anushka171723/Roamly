const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing, createBooking } = require("../helpers/factories");
const Payment = require("../../models/payment");
const simulated = require("../../services/payments/simulated");
const payments = require("../../services/payments");

before(db.connect);
after(db.disconnect);
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z");
});
afterEach(() => clock.reset());

async function hold() {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  return createBooking(listing, guest, { checkIn: "2026-12-20", checkOut: "2026-12-22", status: "pending_hold" });
}

test("createIntent uses the snapshot total", async () => {
  const booking = await hold();
  const p = await simulated.createIntent(booking);
  assert.strictEqual(p.amountPaise, booking.pricing.totalPaise);
  assert.strictEqual(p.provider, "simulated");
  assert.strictEqual(p.status, "created");
});

test("only one succeeded payment per booking", async () => {
  const booking = await hold();
  const a = await simulated.createIntent(booking);
  const b = await simulated.createIntent(booking);
  await simulated.settle(a, "success");
  await assert.rejects(simulated.settle(b, "success"), (e) => e.code === "DUPLICATE_SUCCESS");
  assert.strictEqual(await Payment.countDocuments({ booking: booking._id, status: "succeeded" }), 1);
});

test("refunds are recorded and can never exceed the payment", async () => {
  const booking = await hold();
  let p = await simulated.settle(await simulated.createIntent(booking), "success");
  p = await simulated.refund(p, 1000, "partial");
  assert.strictEqual(p.status, "partially_refunded");
  await assert.rejects(simulated.refund(p, p.amountPaise, "too much"), /exceeds/);
  p = await simulated.refund(p, p.amountPaise - 1000, "rest");
  assert.strictEqual(p.status, "refunded");
  assert.strictEqual(p.refundedPaise(), p.amountPaise);
});

test("simulated is the active provider unless Razorpay is selected and configured", () => {
  const saved = { ...process.env };
  try {
    delete process.env.PAYMENTS_PROVIDER;
    assert.strictEqual(payments.activeProviderName(), "simulated");
    process.env.PAYMENTS_PROVIDER = "razorpay";
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    assert.strictEqual(payments.activeProviderName(), "simulated", "no keys -> stay simulated");
    process.env.RAZORPAY_KEY_ID = "rzp_test_dummy";
    process.env.RAZORPAY_KEY_SECRET = "dummy";
    assert.strictEqual(payments.activeProviderName(), "razorpay");
  } finally {
    for (const k of ["PAYMENTS_PROVIDER", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"]) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});
