// Razorpay (test mode) adapter. Uses the REST API via Node's built-in fetch.
// Secrets come only from environment variables and are never logged:
//   RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET
// The HTTP transport is replaceable so tests run with a mock (no network).
const crypto = require("crypto");
const Payment = require("../../models/payment");

const name = "razorpay";
const API_BASE = "https://api.razorpay.com/v1";

function credentials() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) throw new Error("Razorpay keys are not configured");
  return { keyId, keySecret };
}

async function fetchTransport(method, path, body) {
  const { keyId, keySecret } = credentials();
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error((data.error && data.error.description) || `Razorpay API error ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

let transport = fetchTransport;
function setTransport(fn) {
  transport = fn || fetchTransport;
}

function hmacHex(secret, message) {
  return crypto.createHmac("sha256", secret).update(message).digest("hex");
}

function safeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

// Checkout signature: HMAC_SHA256(order_id + "|" + payment_id, key_secret).
// orderId must be OUR stored order id, not the one echoed by the browser.
function verifyCheckoutSignature(orderId, paymentId, signature) {
  const { keySecret } = credentials();
  return safeEqualHex(hmacHex(keySecret, `${orderId}|${paymentId}`), signature);
}

// Webhook signature: HMAC_SHA256(raw request body, webhook secret).
function verifyWebhookSignature(rawBody, signature) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) return false;
  return safeEqualHex(hmacHex(secret, rawBody), signature);
}

// One server-created order per hold, amount = snapshotted total (paise).
async function createIntent(booking) {
  const amount = booking.pricing.totalPaise;
  const existing = await Payment.findOne({ booking: booking._id, provider: name, status: "created", amountPaise: amount });
  if (existing) return existing;
  const order = await transport("POST", "/orders", {
    amount,
    currency: "INR",
    receipt: String(booking._id),
    notes: { bookingId: String(booking._id) },
  });
  if (order.amount !== amount || order.currency !== "INR") {
    throw new Error("Razorpay order amount does not match the booking snapshot");
  }
  return Payment.create({
    booking: booking._id,
    guest: booking.guest,
    provider: name,
    status: "created",
    amountPaise: amount,
    currency: "INR",
    providerOrderId: order.id,
  });
}

async function fetchPayment(paymentId) {
  return transport("GET", `/payments/${encodeURIComponent(paymentId)}`);
}

async function refund(payment, amountPaise, reason) {
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) return payment;
  const remaining = payment.amountPaise - payment.refundedPaise();
  if (amountPaise > remaining) throw new Error(`Refund ${amountPaise} exceeds refundable ${remaining}`);
  if (!payment.providerPaymentId) throw new Error("Cannot refund a payment without a provider payment id");
  const r = await transport("POST", `/payments/${encodeURIComponent(payment.providerPaymentId)}/refund`, {
    amount: amountPaise,
    notes: { reason: reason || "booking refund", bookingId: String(payment.booking) },
  });
  payment.refunds.push({
    amountPaise,
    providerRefundId: r.id,
    status: r.status === "processed" ? "processed" : "pending",
    reason,
  });
  payment.status = payment.refundedPaise() >= payment.amountPaise ? "refunded" : "partially_refunded";
  return payment.save();
}

module.exports = {
  name,
  createIntent,
  fetchPayment,
  refund,
  verifyCheckoutSignature,
  verifyWebhookSignature,
  setTransport,
  hmacHex,
};
