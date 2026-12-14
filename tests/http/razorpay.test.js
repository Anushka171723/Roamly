// Razorpay test-mode integration, fully mocked: no network, no real keys.
// The env values below are dummies so the provider switches on inside this process only.
process.env.PAYMENTS_PROVIDER = "razorpay";
process.env.RAZORPAY_KEY_ID = "rzp_test_dummy_key";
process.env.RAZORPAY_KEY_SECRET = "dummy_key_secret_for_tests";
process.env.RAZORPAY_WEBHOOK_SECRET = "dummy_webhook_secret_for_tests";

const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const db = require("../helpers/db");
const clock = require("../../utils/clock");
const { createUser, createListing } = require("../helpers/factories");
const { loginAgent } = require("../helpers/auth");
const Booking = require("../../models/booking");
const Payment = require("../../models/payment");
const PaymentEvent = require("../../models/paymentEvent");
const svc = require("../../services/bookings");
const rp = require("../../services/payments/razorpay");

const app = db.app;
let calls;
let remotePayments;
let failRefunds;

before(db.connect);
after(async () => {
  rp.setTransport(null);
  await db.disconnect();
});
beforeEach(async () => {
  await db.clear();
  clock.setNow("2026-12-13T06:00:00Z");
  calls = [];
  remotePayments = new Map();
  failRefunds = false;
  let n = 0;
  rp.setTransport(async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === "POST" && path === "/orders") return { id: `order_${++n}`, amount: body.amount, currency: body.currency, status: "created" };
    if (method === "GET" && path.startsWith("/payments/")) return remotePayments.get(decodeURIComponent(path.split("/")[2]));
    if (method === "POST" && /\/refund$/.test(path)) {
      if (failRefunds) throw new Error("gateway down");
      return { id: `rfnd_${++n}`, amount: body.amount, status: "processed" };
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
});
afterEach(() => clock.reset());

async function setup(stay = { checkIn: "2026-12-20", checkOut: "2026-12-22" }) {
  const host = await createUser();
  const listing = await createListing(host);
  const guest = await createUser();
  const { booking } = await svc.createHold({ guestId: guest._id, listingId: listing._id, ...stay, guests: 1 });
  const agent = await loginAgent(app, guest);
  return { host, guest, booking, agent };
}

const sig = (orderId, paymentId) => rp.hmacHex(process.env.RAZORPAY_KEY_SECRET, `${orderId}|${paymentId}`);
const order = (agent, booking) => agent.post(`/bookings/${booking._id}/razorpay/order`).set("Accept", "application/json").send({});
const verify = (agent, booking, body) => agent.post(`/bookings/${booking._id}/razorpay/verify`).set("Accept", "application/json").send(body);
function webhook(eventId, body, secret = process.env.RAZORPAY_WEBHOOK_SECRET) {
  const raw = JSON.stringify(body);
  return request(app)
    .post("/webhooks/razorpay")
    .set("Content-Type", "application/json")
    .set("X-Razorpay-Event-Id", eventId)
    .set("X-Razorpay-Signature", rp.hmacHex(secret, raw))
    .send(raw);
}
const captured = (id, orderId, amount) => ({ id, order_id: orderId, amount, currency: "INR", status: "captured" });

test("order is created on the server from the snapshot total and reused for the same hold", async () => {
  const { booking, agent } = await setup();
  const page = await agent.get(`/bookings/${booking._id}/checkout`);
  assert.match(page.text, /id="rzpPay"/);
  assert.doesNotMatch(page.text, /dummy_key_secret_for_tests/, "secret must never be rendered");

  const r1 = await order(agent, booking);
  assert.strictEqual(r1.status, 200);
  assert.strictEqual(r1.body.amount, booking.pricing.totalPaise);
  assert.strictEqual(r1.body.keyId, "rzp_test_dummy_key");
  assert.strictEqual(calls[0].body.amount, booking.pricing.totalPaise);
  const r2 = await order(agent, booking);
  assert.strictEqual(r2.body.orderId, r1.body.orderId);
  assert.strictEqual(calls.filter((c) => c.path === "/orders").length, 1);
});

test("valid signature + captured payment confirms; bad signature or mismatched amount does not", async () => {
  const { booking, agent } = await setup();
  const { body: o } = await order(agent, booking);

  const bad = await verify(agent, booking, { razorpay_order_id: o.orderId, razorpay_payment_id: "pay_1", razorpay_signature: "0".repeat(64) });
  assert.strictEqual(bad.status, 400);
  assert.strictEqual((await Booking.findById(booking._id)).status, "pending_hold");

  remotePayments.set("pay_1", captured("pay_1", o.orderId, o.amount - 1));
  const mismatch = await verify(agent, booking, { razorpay_order_id: o.orderId, razorpay_payment_id: "pay_1", razorpay_signature: sig(o.orderId, "pay_1") });
  assert.strictEqual(mismatch.status, 400);
  assert.strictEqual((await Booking.findById(booking._id)).status, "pending_hold");

  remotePayments.set("pay_2", captured("pay_2", o.orderId, o.amount));
  // signature computed with the browser's order id must not matter: we use our stored id
  const ok = await verify(agent, booking, { razorpay_order_id: "order_forged", razorpay_payment_id: "pay_2", razorpay_signature: sig(o.orderId, "pay_2") });
  assert.strictEqual(ok.status, 200, ok.text);
  const after = await Booking.findById(booking._id);
  assert.strictEqual(after.status, "confirmed");
  const payment = await Payment.findById(after.payment);
  assert.strictEqual(payment.status, "succeeded");
  assert.strictEqual(payment.providerPaymentId, "pay_2");
});

test("a frontend 'success' alone never confirms the booking", async () => {
  const { booking, agent } = await setup();
  const { body: o } = await order(agent, booking);
  // simulated-style success post is refused when Razorpay is the provider
  assert.strictEqual((await agent.post(`/bookings/${booking._id}/checkout`).type("form").send({ outcome: "success" })).status, 400);
  // the checkout handler's payload without a signature
  assert.strictEqual((await verify(agent, booking, { razorpay_order_id: o.orderId, razorpay_payment_id: "pay_x" })).status, 400);
  // a valid signature but the gateway says the payment is not captured
  remotePayments.set("pay_y", { ...captured("pay_y", o.orderId, o.amount), status: "authorized" });
  assert.strictEqual((await verify(agent, booking, { razorpay_order_id: o.orderId, razorpay_payment_id: "pay_y", razorpay_signature: sig(o.orderId, "pay_y") })).status, 409);
  assert.strictEqual((await Booking.findById(booking._id)).status, "pending_hold");
});

test("webhook: bad signature 400; captured event confirms once; duplicates are ignored", async () => {
  const { booking, agent } = await setup();
  const { body: o } = await order(agent, booking);
  const event = { event: "payment.captured", payload: { payment: { entity: captured("pay_w", o.orderId, o.amount) } } };

  const forged = await webhook("evt_1", event, "wrong_secret");
  assert.strictEqual(forged.status, 400);
  assert.strictEqual((await Booking.findById(booking._id)).status, "pending_hold");

  const first = await webhook("evt_1", event);
  assert.strictEqual(first.status, 200);
  assert.strictEqual((await Booking.findById(booking._id)).status, "confirmed");
  const dup = await webhook("evt_1", event);
  assert.strictEqual(dup.status, 200);
  assert.strictEqual(dup.body.duplicate, true);
  // a second delivery under a new id is still processed only once (idempotent confirm)
  assert.strictEqual((await webhook("evt_2", event)).status, 200);
  assert.strictEqual(await PaymentEvent.countDocuments(), 2);
  assert.strictEqual(await Payment.countDocuments({ booking: booking._id, status: "succeeded" }), 1);
});

test("a capture that arrives after the hold expired is refunded, not confirmed", async () => {
  const { booking, agent } = await setup();
  const { body: o } = await order(agent, booking);
  clock.advance(10 * 60 * 1000);
  const res = await webhook("evt_late", { event: "payment.captured", payload: { payment: { entity: captured("pay_late", o.orderId, o.amount) } } });
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await Booking.findById(booking._id)).status, "expired");
  const payment = await Payment.findOne({ providerOrderId: o.orderId });
  assert.strictEqual(payment.status, "refunded");
  const refundCall = calls.find((c) => c.path === "/payments/pay_late/refund");
  assert.ok(refundCall, "refund API called");
  assert.strictEqual(refundCall.body.amount, o.amount);
});

test("cancelling a paid booking calls the refund API with the snapshot refund and records it", async () => {
  const { booking, agent } = await setup({ checkIn: "2026-12-18", checkOut: "2026-12-20" }); // 5 days out: 50% nightly
  const { body: o } = await order(agent, booking);
  remotePayments.set("pay_c", captured("pay_c", o.orderId, o.amount));
  await verify(agent, booking, { razorpay_order_id: o.orderId, razorpay_payment_id: "pay_c", razorpay_signature: sig(o.orderId, "pay_c") });

  await agent.post(`/bookings/${booking._id}/cancel`).type("form").send({});
  const after = await Booking.findById(booking._id);
  const payment = await Payment.findById(after.payment);
  const call = calls.find((c) => c.path === "/payments/pay_c/refund");
  assert.strictEqual(call.body.amount, after.refund.totalPaise);
  assert.strictEqual(payment.refunds[0].providerRefundId.startsWith("rfnd_"), true);
  assert.strictEqual(payment.refundedPaise(), after.refund.totalPaise);

  const refundEvt = await webhook("evt_r", { event: "refund.processed", payload: { refund: { entity: { id: payment.refunds[0].providerRefundId } } } });
  assert.strictEqual(refundEvt.status, 200);
});

test("a failed refund call leaves the payment refund_pending for retry", async () => {
  const { booking, agent } = await setup();
  const { body: o } = await order(agent, booking);
  remotePayments.set("pay_f", captured("pay_f", o.orderId, o.amount));
  await verify(agent, booking, { razorpay_order_id: o.orderId, razorpay_payment_id: "pay_f", razorpay_signature: sig(o.orderId, "pay_f") });
  failRefunds = true;
  await agent.post(`/bookings/${booking._id}/cancel`).type("form").send({});
  const payment = await Payment.findOne({ providerOrderId: o.orderId });
  assert.strictEqual(payment.status, "refund_pending");
  assert.strictEqual((await Booking.findById(booking._id)).status, "cancelled");
});
