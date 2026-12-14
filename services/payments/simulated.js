// Simulated payment provider: same interface as the Razorpay adapter, no network.
const crypto = require("crypto");
const Payment = require("../../models/payment");

const name = "simulated";

async function createIntent(booking) {
  return Payment.create({
    booking: booking._id,
    guest: booking.guest,
    provider: name,
    status: "created",
    amountPaise: booking.pricing.totalPaise, // server-side snapshot, never the client's number
    currency: "INR",
    providerOrderId: `sim_order_${crypto.randomUUID()}`,
  });
}

// outcome: "success" | "fail". Returns the updated payment. A second success for
// the same booking hits the unique index and is reported as a duplicate.
async function settle(payment, outcome) {
  if (outcome !== "success") {
    payment.status = "failed";
    payment.failureReason = "Simulated card decline";
    return payment.save();
  }
  payment.status = "succeeded";
  payment.providerPaymentId = `sim_pay_${crypto.randomUUID()}`;
  try {
    return await payment.save();
  } catch (err) {
    if (err.code !== 11000) throw err;
    await Payment.updateOne({ _id: payment._id }, { $set: { status: "failed", failureReason: "duplicate_success" }, $unset: { providerPaymentId: "" } });
    const dup = new Error("A payment for this booking already succeeded.");
    dup.code = "DUPLICATE_SUCCESS";
    throw dup;
  }
}

async function refund(payment, amountPaise, reason) {
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) return payment;
  const remaining = payment.amountPaise - payment.refundedPaise();
  if (amountPaise > remaining) throw new Error(`Refund ${amountPaise} exceeds refundable ${remaining}`);
  payment.refunds.push({ amountPaise, providerRefundId: `sim_rfnd_${crypto.randomUUID()}`, status: "processed", reason });
  payment.status = payment.refundedPaise() >= payment.amountPaise ? "refunded" : "partially_refunded";
  return payment.save();
}

module.exports = { name, createIntent, settle, refund };
