// Razorpay (test mode) endpoints. Booking confirmation requires a verified
// checkout signature AND a server-side payment fetch, or a verified webhook.
const Booking = require("../models/booking");
const Payment = require("../models/payment");
const PaymentEvent = require("../models/paymentEvent");
const httpError = require("../utils/httpError");
const clock = require("../utils/clock");
const svc = require("../services/bookings");
const checkout = require("../services/checkout");
const payments = require("../services/payments");

function razorpay() {
  if (payments.activeProviderName() !== "razorpay") {
    throw httpError(400, "Razorpay is not enabled in this environment.", "PROVIDER_DISABLED");
  }
  return payments.providerFor("razorpay");
}

// POST /bookings/:id/razorpay/order (guest only): server-created order from the snapshot.
module.exports.createOrder = async (req, res) => {
  const rp = razorpay();
  const booking = await svc.refreshStatus(req.booking);
  if (booking.status !== "pending_hold") {
    throw httpError(409, booking.status === "expired"
      ? "Your 10-minute hold expired and the dates were released. Please book again."
      : `This booking is ${booking.status}.`, booking.status === "expired" ? "HOLD_EXPIRED" : "INVALID_STATE");
  }
  const payment = await rp.createIntent(booking);
  res.json({
    keyId: process.env.RAZORPAY_KEY_ID, // public key id only; never the secret
    orderId: payment.providerOrderId,
    amount: payment.amountPaise,
    currency: payment.currency,
    bookingId: String(booking._id),
    timeoutSeconds: Math.max(1, Math.floor((booking.holdExpiresAt.getTime() - clock.now().getTime()) / 1000)),
  });
};

// POST /bookings/:id/razorpay/verify (guest only)
module.exports.verify = async (req, res) => {
  const rp = razorpay();
  const { razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body || {};
  if (typeof paymentId !== "string" || typeof signature !== "string") {
    throw httpError(400, "Missing payment details.", "BAD_REQUEST");
  }
  // Use OUR stored order id, never the one echoed by the browser.
  const payment = await Payment.findOne({ booking: req.booking._id, provider: "razorpay" }).sort({ createdAt: -1 });
  if (!payment) throw httpError(400, "No Razorpay order for this booking.", "NO_ORDER");
  if (!rp.verifyCheckoutSignature(payment.providerOrderId, paymentId, signature)) {
    throw httpError(400, "Payment signature verification failed.", "BAD_SIGNATURE");
  }
  const remote = await rp.fetchPayment(paymentId);
  if (remote.order_id !== payment.providerOrderId || remote.amount !== payment.amountPaise || remote.currency !== "INR") {
    throw httpError(400, "Payment does not match this booking.", "PAYMENT_MISMATCH");
  }
  if (remote.status !== "captured") {
    throw httpError(409, "Payment is not captured yet; the booking will confirm when Razorpay notifies us.", "NOT_CAPTURED");
  }
  const result = await checkout.confirmFromProviderPayment(payment, paymentId);
  if (result.lateRefund) {
    throw httpError(409, "Your hold expired before payment completed. The payment is being refunded.", "HOLD_EXPIRED");
  }
  res.json({ status: result.booking.status, bookingId: String(result.booking._id) });
};

// POST /webhooks/razorpay: raw body, HMAC-verified, de-duplicated by event id.
module.exports.webhook = async (req, res) => {
  const rp = payments.providerFor("razorpay");
  const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  if (!raw || !rp.verifyWebhookSignature(raw, req.get("x-razorpay-signature"))) {
    return res.status(400).json({ error: "invalid signature" });
  }
  const eventId = req.get("x-razorpay-event-id");
  if (!eventId) return res.status(400).json({ error: "missing event id" });
  let event;
  try {
    event = JSON.parse(raw);
  } catch (e) {
    return res.status(400).json({ error: "invalid JSON" });
  }
  try {
    await PaymentEvent.create({ provider: "razorpay", eventId, type: event.event });
  } catch (err) {
    if (err.code === 11000) return res.status(200).json({ duplicate: true });
    throw err;
  }

  const payload = event.payload || {};
  if (event.event === "payment.captured" || event.event === "order.paid") {
    const entity = payload.payment && payload.payment.entity;
    if (entity && entity.status === "captured") {
      const payment = await Payment.findOne({ provider: "razorpay", providerOrderId: entity.order_id });
      if (payment && entity.amount === payment.amountPaise && entity.currency === "INR") {
        await checkout.confirmFromProviderPayment(payment, entity.id);
      }
    }
  } else if (event.event === "refund.processed") {
    const entity = payload.refund && payload.refund.entity;
    if (entity) {
      await Payment.updateOne(
        { provider: "razorpay", "refunds.providerRefundId": entity.id },
        { $set: { "refunds.$.status": "processed" } }
      );
    }
  }
  await PaymentEvent.updateOne({ provider: "razorpay", eventId }, { $set: { processedAt: new Date() } });
  res.status(200).json({ ok: true });
};

module.exports._Booking = Booking;
